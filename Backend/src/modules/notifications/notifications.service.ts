import prisma from "../../config/prisma"
import ApiError from "../../utils/apiError"

interface MessageResult {
  message: string
}

// Keep the notification API fields aligned with the Mongoose response shape used by the frontend.
const normalizeNotification = <T extends {
  recipientId: string
  commentId: string | null
  reportId: string | null
}>(notification: T) => ({
  ...notification,
  recipient: notification.recipientId,
  comment: notification.commentId ?? undefined,
  report: notification.reportId ?? undefined,
})

// ─── Get notifications ────────────────────────────────────────────────────────
export const getNotificationsService = async (
  userId: string,
  page: number,
  limit: number
) => {
  const [notifications, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { recipientId: userId },
      include: {
        sender: { select: { id: true, username: true, profilePicture: true } },
        post: { select: { id: true, text: true, media: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.notification.count({ where: { recipientId: userId } }),
    prisma.notification.count({ where: { recipientId: userId, read: false } }),
  ])

  return { notifications: notifications.map(normalizeNotification), total, unreadCount, page, limit }
}

// ─── Mark notification as read ────────────────────────────────────────────────
export const markAsReadService = async (
  notificationId: string,
  userId: string
): Promise<MessageResult> => {
  const notification = await prisma.notification.findUnique({ where: { id: notificationId } })
  if (!notification) throw new ApiError(404, "Notification not found")

  if (notification.recipientId !== userId) {
    throw new ApiError(403, "Not authorized")
  }

  await prisma.notification.update({
    where: { id: notificationId },
    data: { read: true },
  })

  return { message: "Notification marked as read" }
}

// ─── Mark all notifications as read ───────────────────────────────────────────
export const markAllAsReadService = async (userId: string): Promise<MessageResult> => {
  await prisma.notification.updateMany({
    where: { recipientId: userId, read: false },
    data: { read: true },
  })

  return { message: "All notifications marked as read" }
}

// ─── Delete notification ──────────────────────────────────────────────────────
export const deleteNotificationService = async (
  notificationId: string,
  userId: string,
  userRole: string
): Promise<MessageResult> => {
  const notification = await prisma.notification.findUnique({ where: { id: notificationId } })
  if (!notification) throw new ApiError(404, "Notification not found")

  const isRecipient = notification.recipientId === userId
  const isAdmin = userRole === "admin"

  if (!isRecipient && !isAdmin) {
    throw new ApiError(403, "Not authorized")
  }

  await prisma.notification.delete({ where: { id: notificationId } })

  return { message: "Notification deleted" }
}

// ─── Delete all notifications ─────────────────────────────────────────────────
export const deleteAllNotificationsService = async (userId: string): Promise<MessageResult> => {
  await prisma.notification.deleteMany({ where: { recipientId: userId } })
  return { message: "All notifications deleted" }
}

// ─── Get unread count ─────────────────────────────────────────────────────────
export const getUnreadCountService = async (userId: string): Promise<{ unreadCount: number }> => {
  const unreadCount = await prisma.notification.count({
    where: { recipientId: userId, read: false },
  })
  return { unreadCount }
}
