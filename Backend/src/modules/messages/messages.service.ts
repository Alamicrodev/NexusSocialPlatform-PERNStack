import { Prisma } from "@prisma/client"
import prisma from "../../config/prisma"
import { emitNewMessage } from "../../socket/emitNewMessage"
import ApiError from "../../utils/apiError"
import { uploadToCloudinary } from "../../middleware/upload.middleware"
import { IMedia } from "../../types/models.types"

interface MessageResult {
  message: string
}

// ─── Get or create conversation ───────────────────────────────────────────────
export const getOrCreateConversationService = async (
  userId: string,
  targetUsername: string
) => {
  const targetUser = await prisma.user.findUnique({ where: { username: targetUsername } })
  if (!targetUser) throw new ApiError(404, "User not found")

  if (targetUser.id === userId) {
    throw new ApiError(400, "You cannot message yourself")
  }

  // Find existing 1-on-1 conversation where both users are participants
  let conversation = await prisma.conversation.findFirst({
    where: {
      AND: [
        { participants: { some: { id: userId } } },
        { participants: { some: { id: targetUser.id } } },
      ],
    },
    include: {
      participants: { select: { id: true, username: true, profilePicture: true } },
    },
  })

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: {
        participants: {
          connect: [{ id: userId }, { id: targetUser.id }],
        },
      },
      include: {
        participants: { select: { id: true, username: true, profilePicture: true } },
      },
    })
  }

  return { conversation }
}

// ─── Get unread messages count ────────────────────────────────────────────────
export const getUnreadMessageCountService = async (userId: string): Promise<number> => {
  return prisma.message.count({
    where: {
      conversation: { participants: { some: { id: userId } } },
      read: false,
      senderId: { not: userId },
    },
  })
}

// ─── Get all conversations for user ───────────────────────────────────────────
export const getConversationsService = async (
  userId: string,
  page: number,
  limit: number
) => {
  const where: Prisma.ConversationWhereInput = {
    participants: { some: { id: userId } },
  }

  const [conversations, total] = await Promise.all([
    prisma.conversation.findMany({
      where,
      include: {
        participants: { select: { id: true, username: true, profilePicture: true } },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1, // Only fetch the latest message for the conversation list
        },
        _count: {
          select: {
            messages: {
              where: { read: false, senderId: { not: userId } },
            },
          },
        },
      },
      orderBy: { lastMessage: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.conversation.count({ where }),
  ])

  const formatted = conversations.map((conv) => ({
    id: conv.id,
    participants: conv.participants,
    lastMessage: conv.messages[0] ?? null,
    unreadCount: conv._count.messages,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
  }))

  return { conversations: formatted, total, page, limit }
}

// ─── Get a single conversation ────────────────────────────────────────────────
export const getConversationService = async (conversationId: string, userId: string) => {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      participants: { select: { id: true, username: true, profilePicture: true } },
    },
  })

  if (!conversation) throw new ApiError(404, "Conversation not found")

  if (!conversation.participants.some((p) => p.id === userId)) {
    throw new ApiError(403, "Not authorized")
  }

  return { conversation }
}

// ─── Get messages in a conversation ───────────────────────────────────────────
export const getMessagesService = async (
  conversationId: string,
  userId: string,
  page: number,
  limit: number
) => {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { participants: { select: { id: true } } },
  })
  if (!conversation) throw new ApiError(404, "Conversation not found")

  if (!conversation.participants.some((p) => p.id === userId)) {
    throw new ApiError(403, "Not authorized")
  }

  const [messagesDesc, total] = await Promise.all([
    prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.message.count({ where: { conversationId } }),
  ])

  // Reverse so oldest in the page is first (for prepending as user scrolls up)
  const messages = messagesDesc.reverse()

  return { messages, total, page, limit }
}

// ─── Send message ─────────────────────────────────────────────────────────────
export const sendMessageService = async (
  conversationId: string,
  userId: string,
  content: string,
  file?: Express.Multer.File,
  location?: { name: string; lat: number; lng: number }
) => {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { participants: { select: { id: true } } },
  })
  if (!conversation) throw new ApiError(404, "Conversation not found")

  if (!conversation.participants.some((p) => p.id === userId)) {
    throw new ApiError(403, "Not authorized")
  }

  let media: IMedia | undefined = undefined
  if (file) {
    const { url, publicId } = await uploadToCloudinary(file, "nexus/messages")
    const type = (file.mimetype.startsWith("image")
      ? "image"
      : file.mimetype.startsWith("video")
      ? "video"
      : file.mimetype.startsWith("audio")
      ? "audio"
      : "document") as IMedia["type"]
    media = { url, publicId, type, originalName: file.originalname }
  }

  // Validation (replaces Mongoose MessageSchema.pre("save") hook)
  if (!content && !media && !location) {
    throw new ApiError(400, "Message must have content, media or location")
  }

  const savedMessage = await prisma.$transaction(async (tx) => {
    const msg = await tx.message.create({
      data: {
        conversationId,
        senderId: userId,
        content: content || "",
        media: media ? (media as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        location: location ? (location as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        read: false,
      },
    })

    await tx.conversation.update({
      where: { id: conversationId },
      data: { lastMessage: new Date() },
    })

    return msg
  })

  const recipientId = conversation.participants.find((p) => p.id !== userId)?.id
  if (recipientId) {
    emitNewMessage(conversationId, recipientId, savedMessage)
  }

  return { message: savedMessage }
}

// ─── Mark messages as read ────────────────────────────────────────────────────
export const markMessagesAsReadService = async (
  conversationId: string,
  userId: string
): Promise<MessageResult> => {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { participants: { select: { id: true } } },
  })
  if (!conversation) throw new ApiError(404, "Conversation not found")

  if (!conversation.participants.some((p) => p.id === userId)) {
    throw new ApiError(403, "Not authorized")
  }

  await prisma.message.updateMany({
    where: {
      conversationId,
      senderId: { not: userId },
      read: false,
    },
    data: { read: true },
  })

  return { message: "Messages marked as read" }
}

// ─── Get Unread Messages Count ────────────────────────────────────────────────
export const getUnreadMessagesCountService = async (
  userId: string,
  _conversationId?: string
): Promise<{ unreadCount: number }> => {
  const unreadCount = await getUnreadMessageCountService(userId)
  return { unreadCount }
}

// ─── Delete message ───────────────────────────────────────────────────────────
export const deleteMessageService = async (
  conversationId: string,
  messageId: string,
  userId: string
): Promise<MessageResult> => {
  const message = await prisma.message.findFirst({
    where: { id: messageId, conversationId },
  })
  if (!message) throw new ApiError(404, "Message not found")

  if (message.senderId !== userId) {
    throw new ApiError(403, "You can only delete your own messages")
  }

  const media = message.media as unknown as IMedia | null
  if (media?.publicId) {
    const { deleteFromCloudinary } = await import("../../middleware/upload.middleware")
    await deleteFromCloudinary(media.publicId)
  }

  await prisma.message.delete({ where: { id: messageId } })

  return { message: "Message deleted" }
}

// ─── Delete conversation ──────────────────────────────────────────────────────
export const deleteConversationService = async (
  conversationId: string,
  userId: string
): Promise<MessageResult> => {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { participants: { select: { id: true } } },
  })
  if (!conversation) throw new ApiError(404, "Conversation not found")

  if (!conversation.participants.some((p) => p.id === userId)) {
    throw new ApiError(403, "Not authorized")
  }

  await prisma.conversation.delete({ where: { id: conversationId } })

  return { message: "Conversation deleted" }
}
