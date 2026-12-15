import { Prisma, NotificationType } from "@prisma/client"
import prisma from "../../config/prisma"
import { sendNotification, SendNotificationParams } from "../../utils/sendNotification"
import ApiError from "../../utils/apiError"
import { uploadToCloudinary, deleteFromCloudinary } from "../../middleware/upload.middleware"
import { CreatePostInput, UpdatePostInput } from "./posts.validation"
import { IMedia } from "../../types/models.types"

interface MessageResult {
  message: string
}

// Reusable Prisma include for post queries (replaces Mongoose .populate())
const postInclude = (currentUserId?: string) => ({
  author: { select: { id: true, username: true, profilePicture: true } },
  taggedUsers: { select: { id: true, username: true, profilePicture: true } },
  ...(currentUserId
    ? { likes: { where: { id: currentUserId }, select: { id: true } } }
    : {}),
})

// ─── Create post ──────────────────────────────────────────────────────────────
export const createPostService = async (
  userId: string,
  data: CreatePostInput,
  files?: Express.Multer.File[]
) => {
  let media: IMedia[] = []
  if (files && files.length > 0) {
    media = await Promise.all(
      files.map(async (file) => {
        const { url, publicId } = await uploadToCloudinary(file, "nexus/posts")
        const type = file.mimetype.startsWith("image")
          ? "image"
          : file.mimetype.startsWith("video")
          ? "video"
          : file.mimetype.startsWith("audio")
          ? "audio"
          : "document"
        return { url, publicId, type, originalName: file.originalname } as IMedia
      })
    )
  }

  // Validation (replaces Mongoose PostSchema.pre("save") hook)
  if (!data.text && media.length === 0) {
    throw new ApiError(400, "Post must have either text or media")
  }

  const post = await prisma.post.create({
    data: {
      authorId: userId,
      text: data.text || "",
      media: media as unknown as Prisma.InputJsonValue,
      tags: data.tags || [],
      location: data.location ? (data.location as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
      ...(data.taggedUsers && data.taggedUsers.length > 0
        ? { taggedUsers: { connect: data.taggedUsers.map((id) => ({ id })) } }
        : {}),
    },
    include: postInclude(),
  })

  // Create tag notifications
  if (data.taggedUsers && data.taggedUsers.length > 0) {
    const taggedUsersInDb = await prisma.user.findMany({
      where: {
        id: { in: data.taggedUsers, not: userId },
      },
      select: { id: true },
    })

    const sendNotificationsParams = taggedUsersInDb.map((taggedUser) => ({
      recipientId: taggedUser.id,
      senderId: userId,
      type: "tag_post" as NotificationType,
      postId: post.id,
    }))

    await Promise.all(sendNotificationsParams.map((params) => sendNotification(params)))
  }

  return { post }
}

// ─── Get post by id ───────────────────────────────────────────────────────────
export const getPostService = async (postId: string, currentUserId?: string) => {
  const post = await prisma.post.findUnique({
    where: { id: postId },
    include: postInclude(currentUserId),
  })

  if (!post) throw new ApiError(404, "Post not found")

  const isLiked = currentUserId ? (post as any).likes?.length > 0 : false

  return {
    post,
    commentsCount: post.commentsCount,
    likesCount: post.likesCount,
    isLiked,
  }
}

// ─── Update post ──────────────────────────────────────────────────────────────
export const updatePostService = async (
  postId: string,
  userId: string,
  data: UpdatePostInput
) => {
  const existingPost = await prisma.post.findUnique({
    where: { id: postId },
    include: { taggedUsers: { select: { id: true } } },
  })
  if (!existingPost) throw new ApiError(404, "Post not found")

  if (existingPost.authorId !== userId) {
    throw new ApiError(403, "You are not authorized to update this post")
  }

  const previousTaggedUserIds = existingPost.taggedUsers.map((u) => u.id)

  const post = await prisma.post.update({
    where: { id: postId },
    data: {
      ...(data.text !== undefined ? { text: data.text } : {}),
      ...(data.tags ? { tags: data.tags } : {}),
      ...(data.location === null
        ? { location: Prisma.JsonNull }
        : data.location
        ? { location: data.location as unknown as Prisma.InputJsonValue }
        : {}),
      ...(data.taggedUsers
        ? { taggedUsers: { set: data.taggedUsers.map((id) => ({ id })) } }
        : {}),
    },
    include: postInclude(),
  })

  // Send notification to newly tagged users
  if (data.taggedUsers) {
    const newlyTaggedIds = data.taggedUsers.filter((id) => !previousTaggedUserIds.includes(id))

    if (newlyTaggedIds.length > 0) {
      const newlyTaggedUsersInDb = await prisma.user.findMany({
        where: { id: { in: newlyTaggedIds, not: userId } },
        select: { id: true },
      })

      const sendNotificationsParams = newlyTaggedUsersInDb.map((taggedUser) => ({
        recipientId: taggedUser.id,
        senderId: userId,
        type: "tag_post" as NotificationType,
        postId: post.id,
      }))

      await Promise.all(sendNotificationsParams.map((params) => sendNotification(params)))
    }
  }

  return { post }
}

// ─── Delete post ──────────────────────────────────────────────────────────────
export const deletePostService = async (
  postId: string,
  userId: string,
  userRole: string,
  reason?: string
): Promise<MessageResult> => {
  const post = await prisma.post.findUnique({ where: { id: postId } })
  if (!post) throw new ApiError(404, "Post not found")

  const isAuthor = post.authorId === userId
  const isModOrAdmin = userRole === "moderator" || userRole === "admin"

  if (!isAuthor && !isModOrAdmin) {
    throw new ApiError(403, "You are not authorized to delete this post")
  }

  if (!isAuthor && isModOrAdmin) {
    const sendNotificationParams: SendNotificationParams = {
      recipientId: post.authorId,
      senderId: undefined,
      type: "delete_post",
      postId: post.id,
      reason,
      emailSubject: "Nexus: Your post was removed.",
      emailHtml: `
           <h1>Content Review</h1>
           <p>Your post was reviewed and has been removed for violating community guidelines.</p>
           ${post.text ? `<blockquote>${post.text.slice(0, 200)}${post.text.length > 200 ? "..." : ""}</blockquote>` : "<p><em>[Media post]</em></p>"}    
           <p><strong>Reason:</strong> ${reason}</p>
           <p>If you believe this was a mistake, please contact support.</p>`,
    }
    await sendNotification(sendNotificationParams)
  }

  const media = (post.media as unknown as IMedia[]) || []
  await Promise.all(media.map((m) => deleteFromCloudinary(m.publicId)))

  await prisma.post.delete({ where: { id: postId } })

  return { message: "Post deleted successfully" }
}

// ─── Like post ────────────────────────────────────────────────────────────────
export const likePostService = async (postId: string, userId: string): Promise<MessageResult> => {
  const post = await prisma.$transaction(async (tx) => {
    const existing = await tx.post.findUnique({
      where: { id: postId },
      include: { likes: { where: { id: userId }, select: { id: true } } },
    })

    if (!existing) throw new ApiError(404, "Post not found")
    if (existing.likes.length > 0) throw new ApiError(400, "You have already liked this post")

    return tx.post.update({
      where: { id: postId },
      data: {
        likes: { connect: { id: userId } },
        likesCount: { increment: 1 },
      },
    })
  })

  if (post.authorId !== userId) {
    await sendNotification({
      recipientId: post.authorId,
      senderId: userId,
      type: "like_post",
      postId: post.id,
    })
  }

  return { message: "Post liked" }
}

// ─── Unlike post ──────────────────────────────────────────────────────────────
export const unlikePostService = async (postId: string, userId: string): Promise<MessageResult> => {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.post.findUnique({
      where: { id: postId },
      include: { likes: { where: { id: userId }, select: { id: true } } },
    })

    if (!existing) throw new ApiError(404, "Post not found")
    if (existing.likes.length === 0) throw new ApiError(400, "You have not liked this post")

    return tx.post.update({
      where: { id: postId },
      data: {
        likes: { disconnect: { id: userId } },
        likesCount: { decrement: 1 },
      },
    })
  })

  return { message: "Post unliked" }
}

// Helper function — add isLiked to posts
const addIsLiked = (posts: any[], currentUserId?: string) => {
  return posts.map((post) => {
    const { likes, ...rest } = post
    return {
      ...rest,
      isLiked: currentUserId ? (likes?.length ?? 0) > 0 : false,
    }
  })
}

// ─── Get global feed ──────────────────────────────────────────────────────────
export const getGlobalFeedService = async (page: number, limit: number, currentUserId?: string) => {
  const [posts, total] = await Promise.all([
    prisma.post.findMany({
      include: postInclude(currentUserId),
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.post.count(),
  ])

  return { posts: addIsLiked(posts, currentUserId), total, page, limit }
}

// ─── Get personal feed ────────────────────────────────────────────────────────
export const getPersonalFeedService = async (userId: string, page: number, limit: number) => {
  const following = await prisma.follow.findMany({
    where: { followerId: userId },
    select: { followingId: true },
  })
  const followingIds = following.map((f) => f.followingId)
  followingIds.push(userId)

  const where: Prisma.PostWhereInput = { authorId: { in: followingIds } }

  const [posts, total] = await Promise.all([
    prisma.post.findMany({
      where,
      include: postInclude(userId),
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.post.count({ where }),
  ])

  return { posts: addIsLiked(posts, userId), total, page, limit }
}

// ─── Get user posts ───────────────────────────────────────────────────────────
export const getUserPostsService = async (
  username: string,
  page: number,
  limit: number,
  currentUserId: string | undefined
) => {
  const user = await prisma.user.findUnique({ where: { username } })
  if (!user) throw new ApiError(404, "User not found")

  const where: Prisma.PostWhereInput = { authorId: user.id }

  const [posts, total] = await Promise.all([
    prisma.post.findMany({
      where,
      include: postInclude(currentUserId),
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.post.count({ where }),
  ])

  return { posts: addIsLiked(posts, currentUserId), total, page, limit }
}

// ─── Get posts by tag ─────────────────────────────────────────────────────────
export const getPostsByTagService = async (
  tag: string,
  page: number,
  limit: number,
  currentUserId: string | undefined
) => {
  // Prisma `has` filters PostgreSQL text[] arrays
  const where: Prisma.PostWhereInput = { tags: { has: tag } }

  const [posts, total] = await Promise.all([
    prisma.post.findMany({
      where,
      include: postInclude(currentUserId),
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.post.count({ where }),
  ])

  return { posts: addIsLiked(posts, currentUserId), total, page, limit }
}
