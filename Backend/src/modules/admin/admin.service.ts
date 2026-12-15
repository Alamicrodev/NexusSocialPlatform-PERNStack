import { Prisma, Role } from "@prisma/client"
import prisma from "../../config/prisma"
import ApiError from "../../utils/apiError"
import sendEmail from "../../utils/sendEmail"
import { sendNotification } from "../../utils/sendNotification"
import {
  BanUserInput,
  UpdateUserRoleInput,
  UpdateUserPermissionsInput,
  SendEmailInput,
} from "./admin.validation"

interface MessageResult {
  message: string
}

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

// ─── Search users ─────────────────────────────────────────────────────────────
export const adminSearchUsersService = async (
  query: string,
  page: number,
  limit: number
) => {
  const where: Prisma.UserWhereInput = query
    ? {
        OR: [
          { username: { contains: query, mode: "insensitive" } },
          { email: { contains: query, mode: "insensitive" } },
        ],
      }
    : {}

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: safeUserSelect,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.user.count({ where }),
  ])

  return { users, total, page, limit }
}

// ─── Get user by username ─────────────────────────────────────────────────────
export const adminGetUserService = async (username: string) => {
  const user = await prisma.user.findUnique({
    where: { username },
    select: safeUserSelect,
  })

  if (!user) throw new ApiError(404, "User not found")

  return { user }
}

// ─── Ban user ─────────────────────────────────────────────────────────────────
export const banUserService = async (
  username: string,
  data: BanUserInput,
  adminId: string
): Promise<MessageResult> => {
  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new ApiError(404, "User not found")

  if (user.role === "admin") {
    throw new ApiError(403, "You cannot ban another admin")
  }

  if (user.id === adminId) {
    throw new ApiError(400, "You cannot ban yourself")
  }

  if (user.isBanned) {
    throw new ApiError(400, "User is already banned")
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      isBanned: true,
      refreshTokens: [],
    },
  })

  await sendEmail({
    to: user.email,
    subject: "Your Nexus account has been banned",
    html: `
      <h1>Account Banned</h1>
      <p>Your account has been banned for the following reason:</p>
      <p>${data.reason}</p>
      <p>If you believe this is a mistake, please contact support.</p>
    `,
  })

  return { message: `User ${username} has been banned` }
}

// ─── Unban user ───────────────────────────────────────────────────────────────
export const unbanUserService = async (username: string): Promise<MessageResult> => {
  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new ApiError(404, "User not found")

  if (!user.isBanned) {
    throw new ApiError(400, "User is not banned")
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { isBanned: false },
  })

  await sendEmail({
    to: user.email,
    subject: "Your Nexus account has been unbanned",
    html: `
      <h1>Account Unbanned</h1>
      <p>Your account has been unbanned. You can now login again.</p>
    `,
  })

  return { message: `User ${username} has been unbanned` }
}

// ─── Update user role ─────────────────────────────────────────────────────────
export const updateUserRoleService = async (
  username: string,
  data: UpdateUserRoleInput,
  adminId: string
): Promise<MessageResult> => {
  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new ApiError(404, "User not found")

  if (user.id === adminId) {
    throw new ApiError(400, "You cannot change your own role")
  }

  const oldRole = user.role
  const newRole = data.role as Role

  await prisma.user.update({
    where: { id: user.id },
    data: { role: newRole },
  })

  await sendNotification({
    recipientId: user.id,
    senderId: undefined,
    type: "role_updated",
    emailSubject: "Nexus: Role Updated",
    emailHtml: `
      <h1>Role Update</h1>
      <p>Your role has been changed from <strong>${oldRole}</strong> to <strong>${newRole}</strong>.</p>
    `,
  })

  return { message: `User ${username} role updated to ${data.role}` }
}

// ─── Update user permissions ──────────────────────────────────────────────────
export const updateUserPermissionsService = async (
  username: string,
  data: UpdateUserPermissionsInput
): Promise<MessageResult> => {
  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new ApiError(404, "User not found")

  const oldPermissions: string[] = [...user.permissions]
  const newPermissions: string[] = data.permissions
  const added = newPermissions.filter((p) => !oldPermissions.includes(p))
  const removed = oldPermissions.filter((p) => !newPermissions.includes(p))

  if (added.length === 0 && removed.length === 0) {
    return { message: `No Changes in Permissions` }
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { permissions: data.permissions },
  })

  const list = (items: string[]) =>
    `<ul>${items.map((p) => `<li>${p}</li>`).join("")}</ul>`

  await sendNotification({
    recipientId: user.id,
    senderId: undefined,
    type: "permissions_updated",
    emailSubject: "Nexus: Your permissions have been updated",
    emailHtml: `
      <h1>Permissions Update</h1>
      ${added.length ? `<p>Permissions granted:</p>${list(added)}` : ""}
      ${removed.length ? `<p>Permissions removed:</p>${list(removed)}` : ""}
    `,
  })

  return { message: `User ${username} permissions updated` }
}

// ─── Get user notifications ───────────────────────────────────────────────────
export const adminGetUserNotificationsService = async (
  username: string,
  page: number,
  limit: number
) => {
  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new ApiError(404, "User not found")

  const [notifications, total] = await Promise.all([
    prisma.notification.findMany({
      where: { recipientId: user.id },
      include: {
        sender: { select: { id: true, username: true, profilePicture: true } },
        post: { select: { id: true, text: true, media: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.notification.count({ where: { recipientId: user.id } }),
  ])

  return { notifications, total, page, limit }
}

// ─── Delete user notification ─────────────────────────────────────────────────
export const adminDeleteNotificationService = async (
  notificationId: string
): Promise<MessageResult> => {
  const notification = await prisma.notification.findUnique({ where: { id: notificationId } })
  if (!notification) throw new ApiError(404, "Notification not found")

  await prisma.notification.delete({ where: { id: notificationId } })

  return { message: "Notification deleted" }
}

// ─── Send email to specific users ─────────────────────────────────────────────
export const sendEmailToUsersService = async (
  data: SendEmailInput
): Promise<MessageResult> => {
  const users = await prisma.user.findMany({
    where: {
      isBanned: false,
      ...(data.userIds && data.userIds.length > 0 ? { id: { in: data.userIds } } : {}),
    },
    select: { email: true, username: true },
  })

  if (users.length === 0) {
    throw new ApiError(404, "No users found")
  }

  const batchSize = 50
  for (let i = 0; i < users.length; i += batchSize) {
    const batch = users.slice(i, i + batchSize)
    await Promise.all(
      batch.map((user) =>
        sendEmail({
          to: user.email,
          subject: data.subject,
          html: data.html,
        })
      )
    )
  }

  return { message: `Email sent to ${users.length} users` }
}
