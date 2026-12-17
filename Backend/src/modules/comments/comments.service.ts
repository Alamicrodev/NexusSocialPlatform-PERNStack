import { Prisma, NotificationType } from "@prisma/client"
import prisma from "../../config/prisma"
import { sendNotification, SendNotificationParams } from "../../utils/sendNotification"
import ApiError from "../../utils/apiError"
import { uploadToCloudinary, deleteFromCloudinary } from "../../middleware/upload.middleware"
import { CreateCommentInput, UpdateCommentInput } from "./comments.validation"
import { IMedia } from "../../types/models.types"

interface MessageResult {
  message: string
}

// Keep Prisma's foreign-key names behind the API contract expected by the frontend.
const normalizeComment = <T extends { postId: string; parentId: string | null }>(comment: T) => ({
  ...comment,
  post: comment.postId,
  parent: comment.parentId ?? undefined,
})

// ─── Create comment ───────────────────────────────────────────────────────────
export const createCommentService = async (
  userId: string,
  postId: string,
  data: CreateCommentInput,
  file?: Express.Multer.File,
  hasMediaPermission?: boolean
) => {
  const post = await prisma.post.findUnique({ where: { id: postId } })
  if (!post) throw new ApiError(404, "Post not found")

  let media: IMedia | undefined = undefined
  if (file) {
    if (!hasMediaPermission) {
      throw new ApiError(403, "You don't have permission to post media in comments")
    }
    const { url, publicId } = await uploadToCloudinary(file, "nexus/comments")
    const type = file.mimetype.startsWith("image")
      ? "image"
      : file.mimetype.startsWith("video")
      ? "video"
      : file.mimetype.startsWith("audio")
      ? "audio"
      : "document"
    media = { url, publicId, type, originalName: file.originalname }
  }

  // Validation (replaces Mongoose CommentSchema.pre("save") hook)
  if (!data.text && !media) {
    throw new ApiError(400, "Comment must have either text or media")
  }

  // Parent comment verifications
  const parentComment = data.parent
    ? await prisma.comment.findUnique({ where: { id: data.parent } })
    : null
  if (data.parent && !parentComment) throw new ApiError(404, "Parent comment not found")

  if (parentComment && parentComment.postId !== postId) {
    throw new ApiError(400, "Parent comment does not belong to this post")
  }
  if (parentComment && parentComment.parentId) {
    throw new ApiError(400, "You can only reply to top level comments")
  }

  // Create comment + increment post.commentsCount atomically in a transaction
  const comment = await prisma.$transaction(async (tx) => {
    const created = await tx.comment.create({
      data: {
        authorId: userId,
        postId,
        text: data.text || "",
        media: media ? (media as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        parentId: data.parent || null,
        replyToUserId: data.replyToUser || null,
        ...(data.taggedUsers && data.taggedUsers.length > 0
          ? { taggedUsers: { connect: data.taggedUsers.map((id) => ({ id })) } }
          : {}),
      },
    })

    await tx.post.update({
      where: { id: postId },
      data: { commentsCount: { increment: 1 } },
    })

    return created
  })

  // ─── Notifications ─────────────────────────────────────────────────────────
  if (post.authorId !== userId) {
    await sendNotification({
      recipientId: post.authorId,
      senderId: userId,
      type: "comment",
      postId,
      commentId: comment.id,
    })
  }

  if (data.parent && parentComment && parentComment.authorId !== userId) {
    await sendNotification({
      recipientId: parentComment.authorId,
      senderId: userId,
      type: "reply",
      postId,
      commentId: comment.id,
    })
  }

  if (
    data.replyToUser &&
    data.replyToUser !== userId &&
    data.replyToUser !== parentComment?.authorId
  ) {
    await sendNotification({
      recipientId: data.replyToUser,
      senderId: userId,
      type: "reply",
      postId,
      commentId: comment.id,
    })
  }

  if (data.taggedUsers && data.taggedUsers.length > 0) {
    const taggedUsersInDb = await prisma.user.findMany({
      where: { id: { in: data.taggedUsers, not: userId } },
      select: { id: true },
    })

    const notificationsParams = taggedUsersInDb.map((taggedUser) => ({
      recipientId: taggedUser.id,
      senderId: userId,
      type: "tag_comment" as NotificationType,
      postId,
      commentId: comment.id,
    }))
    await Promise.all(notificationsParams.map((params) => sendNotification(params)))
  }

  return { comment: normalizeComment(comment) }
}

// ─── Get comments for a post ──────────────────────────────────────────────────
export const getPostCommentsService = async (
  postId: string,
  page: number,
  limit: number,
  currentUserId?: string
) => {
  const post = await prisma.post.findUnique({ where: { id: postId } })
  if (!post) throw new ApiError(404, "Post not found")

  const where: Prisma.CommentWhereInput = { postId, parentId: null }

  // Prisma `_count: { select: { replies: true } }` replaces MongoDB's $match + $group aggregation!
  const [comments, total] = await Promise.all([
    prisma.comment.findMany({
      where,
      include: {
        author: { select: { id: true, username: true, profilePicture: true } },
        _count: { select: { replies: true } },
        ...(currentUserId
          ? { likes: { where: { id: currentUserId }, select: { id: true } } }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.comment.count({ where }),
  ])

  const commentsWithCount = comments.map((comment: any) => {
    const { likes, _count, ...rest } = comment
    return normalizeComment({
      ...rest,
      isLiked: currentUserId ? (likes?.length ?? 0) > 0 : false,
      repliesCount: _count.replies,
    })
  })

  return { comments: commentsWithCount, total, page, limit }
}

// ─── Get replies for a comment ────────────────────────────────────────────────
export const getCommentRepliesService = async (
  commentId: string,
  page: number,
  limit: number
) => {
  const comment = await prisma.comment.findUnique({ where: { id: commentId } })
  if (!comment) throw new ApiError(404, "Comment not found")

  if (comment.parentId) {
    throw new ApiError(400, "Can only get replies for top level comments")
  }

  const where: Prisma.CommentWhereInput = { parentId: commentId }

  const [replies, total] = await Promise.all([
    prisma.comment.findMany({
      where,
      include: {
        author: { select: { id: true, username: true, profilePicture: true } },
        replyToUser: { select: { id: true, username: true } },
      },
      orderBy: { createdAt: "asc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.comment.count({ where }),
  ])

  const commentsWithParent = replies.map(normalizeComment)

  return { comments: commentsWithParent, total, page, limit }
}

// ─── Update comment ───────────────────────────────────────────────────────────
export const updateCommentService = async (
  commentId: string,
  userId: string,
  data: UpdateCommentInput
) => {
  const existing = await prisma.comment.findUnique({ where: { id: commentId } })
  if (!existing) throw new ApiError(404, "Comment not found")

  if (existing.authorId !== userId) {
    throw new ApiError(403, "You are not authorized to update this comment")
  }

  const comment = await prisma.comment.update({
    where: { id: commentId },
    data: {
      text: data.text,
      isEdited: true,
    },
  })

  return { comment: normalizeComment(comment) }
}

// ─── Delete comment ───────────────────────────────────────────────────────────
export const deleteCommentService = async (
  commentId: string,
  userId: string,
  userRole: string,
  reason?: string
): Promise<MessageResult> => {
  const comment = await prisma.comment.findUnique({ where: { id: commentId } })
  if (!comment) throw new ApiError(404, "Comment not found")

  const isAuthor = comment.authorId === userId
  const isModOrAdmin = userRole === "moderator" || userRole === "admin"

  if (!isAuthor && !isModOrAdmin) {
    throw new ApiError(403, "You are not authorized to delete this comment")
  }

  if (!isAuthor && isModOrAdmin) {
    const sendNotificationParams: SendNotificationParams = {
      recipientId: comment.authorId,
      senderId: undefined,
      type: "delete_comment",
      reason,
      postId: comment.postId,
      commentId: comment.id,
      emailSubject: "Nexus: Your comment was removed.",
      emailHtml: `<h1>Content Review</h1>
          <p>Your comment was reviewed and has been removed for violating guidelines. </p>
          ${comment.text ? `<blockquote>${comment.text}</blockquote>` : "<p><em>[Media comment]</em></p>"} 
          <p>Reason: ${reason} </p>`,
    }
    await sendNotification(sendNotificationParams)
  }

  const media = comment.media as unknown as IMedia | null
  if (media?.publicId) {
    await deleteFromCloudinary(media.publicId)
  }

  // Count replies so we decrement post.commentsCount accurately, then delete comment
  // (onDelete: Cascade in schema.prisma automatically deletes child replies too)
  await prisma.$transaction(async (tx) => {
    const repliesCount = await tx.comment.count({ where: { parentId: commentId } })
    await tx.post.update({
      where: { id: comment.postId },
      data: { commentsCount: { decrement: 1 + repliesCount } },
    })
    await tx.comment.delete({ where: { id: commentId } })
  })

  return { message: "Comment deleted successfully" }
}

// ─── Like comment ─────────────────────────────────────────────────────────────
export const likeCommentService = async (
  commentId: string,
  userId: string
): Promise<MessageResult> => {
  const comment = await prisma.$transaction(async (tx) => {
    const existing = await tx.comment.findUnique({
      where: { id: commentId },
      include: { likes: { where: { id: userId }, select: { id: true } } },
    })

    if (!existing) throw new ApiError(404, "Comment not found")
    if (existing.likes.length > 0) throw new ApiError(400, "You have already liked this comment")

    return tx.comment.update({
      where: { id: commentId },
      data: {
        likes: { connect: { id: userId } },
        likesCount: { increment: 1 },
      },
    })
  })

  if (comment.authorId !== userId) {
    await sendNotification({
      recipientId: comment.authorId,
      senderId: userId,
      type: "like_comment",
      postId: comment.postId,
      commentId: comment.id,
    })
  }

  return { message: "Comment liked" }
}

// ─── Unlike comment ───────────────────────────────────────────────────────────
export const unlikeCommentService = async (
  commentId: string,
  userId: string
): Promise<MessageResult> => {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.comment.findUnique({
      where: { id: commentId },
      include: { likes: { where: { id: userId }, select: { id: true } } },
    })

    if (!existing) throw new ApiError(404, "Comment not found")
    if (existing.likes.length === 0) throw new ApiError(400, "You have not liked this comment")

    return tx.comment.update({
      where: { id: commentId },
      data: {
        likes: { disconnect: { id: userId } },
        likesCount: { decrement: 1 },
      },
    })
  })

  return { message: "Comment unliked" }
}
