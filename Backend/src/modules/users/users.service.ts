import bcrypt from "bcryptjs"
import { Prisma } from "@prisma/client"
import prisma from "../../config/prisma"
import ApiError from "../../utils/apiError"
import { findRecentRefreshSuccessor, lockSessionUser } from "../../utils/sessionTokens"
import { uploadToCloudinary, deleteFromCloudinary } from "../../middleware/upload.middleware"
import { UpdateProfileInput, UpdateNotificationSettingsInput, UpdatePasswordInput, UpdatePreferencesInput } from "./users.validation"

// Explicit select object for safe user fields (replaces Mongoose `.select("-password -refreshTokens ...")`)
const safeUserSelect = {
  id: true,
  username: true,
  email: true,
  profilePicture: true,
  bio: true,
  role: true,
  isVerified: true,
  isBanned: true,
  notifications: true,
  permissions: true,
  referralCount: true,
  referredBy: true,
  preferences: true,
  stripeSubscriptionId: true,
  createdAt: true,
  updatedAt: true,
} as const

// ─── Get own profile ──────────────────────────────────────────────────────────
export const getMyProfileService = async (userId: string) => {
  const [user, passwordExists, followersCount, followingCount] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: safeUserSelect,
    }),
    // Filter-only count query so we never load the password hash into memory
    prisma.user.count({
      where: { id: userId, password: { not: null } },
    }),
    prisma.follow.count({ where: { followingId: userId } }),
    prisma.follow.count({ where: { followerId: userId } }),
  ])

  if (!user) throw new ApiError(404, "User not found")

  // hasPassword is needed by the frontend security tab to hide password change for Google OAuth accounts
  return { user, hasPassword: passwordExists > 0, followersCount, followingCount }
}

// ─── Update own profile ───────────────────────────────────────────────────────
// PUT request: does not update password, preferences or notification settings.
export const updateProfileService = async (
  userId: string,
  data: UpdateProfileInput,
  file?: Express.Multer.File
) => {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new ApiError(404, "User not found")

  // Check if username is taken when changing it
  if (data.username && data.username !== user.username) {
    const existingUsername = await prisma.user.findUnique({ where: { username: data.username } })
    if (existingUsername) throw new ApiError(409, "Username already taken")
  }

  let profilePicture = user.profilePicture

  // Handle profile picture upload
  if (file) {
    if (user.profilePicture) {
      const publicId = user.profilePicture.split("/").pop()?.split(".")[0]
      if (publicId) await deleteFromCloudinary(`nexus/avatars/${publicId}`)
    }

    const { url } = await uploadToCloudinary(file, "nexus/avatars")
    profilePicture = url
  }

  try {
    const safeUser = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.username ? { username: data.username } : {}),
        ...(data.bio !== undefined ? { bio: data.bio } : {}),
        profilePicture,
      },
      select: safeUserSelect,
    })

    return { user: safeUser }
  } catch (err: any) {
    // P2002 is Prisma's unique constraint violation code (replaces MongoDB's 11000)
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new ApiError(409, "Username already taken")
    }
    throw err
  }
}

// ─── Update account notification settings ─────────────────────────────────────
export const updateNotificationSettingsService = async (
  userId: string,
  data: UpdateNotificationSettingsInput
): Promise<{ notifications: { email: boolean; push: boolean } }> => {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new ApiError(404, "User not found")

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { notifications: data },
    select: { notifications: true },
  })

  return { notifications: updated.notifications as { email: boolean; push: boolean } }
}

// ─── Update account password service ──────────────────────────────────────────
export const updatePasswordService = async (
  currentRefreshToken: string,
  userId: string,
  data: UpdatePasswordInput
): Promise<{ message: string }> => {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new ApiError(404, "User not found")

  if (!user.password) {
    throw new ApiError(400, "This account uses Google login and has no password")
  }

  // Verify current password using bcryptjs (replaces Mongoose user.comparePassword)
  const isCurrentPasswordCorrect = await bcrypt.compare(data.currentPassword, user.password)
  if (!isCurrentPasswordCorrect) {
    throw new ApiError(401, "Current password is incorrect")
  }

  // Hash new password explicitly (replaces Mongoose pre("save") hook)
  const salt = await bcrypt.genSalt(10)
  const hashedPassword = await bcrypt.hash(data.newPassword, salt)

  // A refresh may have rotated the current session while the password was being hashed.
  await prisma.$transaction(async (tx) => {
    const latest = await lockSessionUser(tx, userId)
    if (!latest) throw new ApiError(404, "User not found")
    if (latest.password !== user.password) throw new ApiError(409, "Password changed. Please try again.")
    const current = latest.refreshTokens.includes(currentRefreshToken)
      ? currentRefreshToken
      : currentRefreshToken && findRecentRefreshSuccessor(latest.refreshTokens, currentRefreshToken, userId)
    await tx.user.update({
      where: { id: userId },
      data: { password: hashedPassword, refreshTokens: current ? [current] : [] },
    })
  }, { isolationLevel: "ReadCommitted" })

  return { message: "Password updated successfully. Note: You will be logged out of all other devices." }
}

// ─── Update own preferences service ───────────────────────────────────────────
export const updatePreferencesService = async (
  userId: string,
  data: UpdatePreferencesInput
): Promise<{ preferences: { theme: string; language: string } }> => {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new ApiError(404, "User not found")

  const currentPrefs = (user.preferences as { theme?: string; language?: string }) || {}
  const newPrefs = {
    theme: data.theme ?? currentPrefs.theme ?? "system",
    language: data.language ?? currentPrefs.language ?? "en",
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { preferences: newPrefs },
    select: { preferences: true },
  })

  return { preferences: updated.preferences as { theme: string; language: string } }
}

// ─── Search users ─────────────────────────────────────────────────────────────
export const searchUsersService = async (query: string, page: number, limit: number) => {
  const where: Prisma.UserWhereInput = {
    OR: [
      { username: { contains: query, mode: "insensitive" } }, // PostgreSQL ILIKE
      { bio: { contains: query, mode: "insensitive" } },
    ],
    isVerified: true,
    isBanned: false,
  }

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: { id: true, username: true, profilePicture: true, bio: true },
      skip: (page - 1) * limit,
      take: limit, // Prisma uses `take` instead of Mongoose's `limit`
    }),
    prisma.user.count({ where }),
  ])

  return { users, total, page, limit }
}

// ─── Get public profile ───────────────────────────────────────────────────────
export const getUserProfileService = async (username: string, currentUserId?: string) => {
  const user = await prisma.user.findUnique({
    where: { username },
    select: { id: true, username: true, profilePicture: true, bio: true, createdAt: true },
  })
  if (!user) throw new ApiError(404, "User not found")

  const [followersCount, followingCount, isFollowing] = await Promise.all([
    prisma.follow.count({ where: { followingId: user.id } }),
    prisma.follow.count({ where: { followerId: user.id } }),
    currentUserId
      ? prisma.follow
          .findUnique({
            where: {
              followerId_followingId: {
                followerId: currentUserId,
                followingId: user.id,
              },
            },
          })
          .then((f) => !!f)
      : Promise.resolve(false),
  ])

  return { user, followersCount, followingCount, isFollowing }
}

// ─── Get followers ────────────────────────────────────────────────────────────
export const getFollowersService = async (username: string, page: number, limit: number) => {
  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new ApiError(404, "User not found")

  const [followers, total] = await Promise.all([
    prisma.follow.findMany({
      where: { followingId: user.id },
      include: {
        follower: { select: { id: true, username: true, profilePicture: true, bio: true } },
      },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.follow.count({ where: { followingId: user.id } }),
  ])

  return { users: followers.map((f) => f.follower), total, page, limit }
}

// ─── Get following ────────────────────────────────────────────────────────────
export const getFollowingService = async (username: string, page: number, limit: number) => {
  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new ApiError(404, "User not found")

  const [following, total] = await Promise.all([
    prisma.follow.findMany({
      where: { followerId: user.id },
      include: {
        following: { select: { id: true, username: true, profilePicture: true, bio: true } },
      },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.follow.count({ where: { followerId: user.id } }),
  ])

  return { users: following.map((f) => f.following), total, page, limit }
}

// ─── Follow user ──────────────────────────────────────────────────────────────
export const followUserService = async (followerId: string, username: string): Promise<{ message: string }> => {
  const userToFollow = await prisma.user.findUnique({ where: { username } })
  if (!userToFollow) throw new ApiError(404, "User not found")

  if (userToFollow.id === followerId) {
    throw new ApiError(400, "You cannot follow yourself")
  }

  // Follow model's @@unique([followerId, followingId]) handles duplicate follows
  await prisma.follow.create({
    data: {
      followerId,
      followingId: userToFollow.id,
    },
  })

  return { message: `You are now following ${username}` }
}

// ─── Unfollow user ────────────────────────────────────────────────────────────
export const unfollowUserService = async (followerId: string, username: string): Promise<{ message: string }> => {
  const userToUnfollow = await prisma.user.findUnique({ where: { username } })
  if (!userToUnfollow) throw new ApiError(404, "User not found")

  try {
    await prisma.follow.delete({
      where: {
        followerId_followingId: {
          followerId,
          followingId: userToUnfollow.id,
        },
      },
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new ApiError(400, "You are not following this user")
    }
    throw err
  }

  return { message: `You have unfollowed ${username}` }
}
