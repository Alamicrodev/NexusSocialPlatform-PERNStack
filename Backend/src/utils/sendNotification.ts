import { NotificationType } from "@prisma/client"
import prisma from "../config/prisma"
import { emitNotification } from "../socket/emitNotification"
import sendEmail from "./sendEmail"

export interface SendNotificationParams {
  recipientId: string
  senderId?: string
  type: NotificationType
  postId?: string
  commentId?: string
  blogSlug?: string
  reportId?: string
  reason?: string
  emailSubject?: string
  emailHtml?: string
}

const EMAIL_NOTIFICATION_TYPES: NotificationType[] = [
  "report_reviewed",
  "delete_post",
  "delete_comment",
  "delete_blog",
  "archive_blog",
  "role_updated",
  "permissions_updated",
]

export const sendNotification = async (params: SendNotificationParams): Promise<void> => {
  const {
    recipientId,
    senderId,
    type,
    postId,
    commentId,
    blogSlug,
    reportId,
    reason,
    emailSubject,
    emailHtml,
  } = params

  const recipient = await prisma.user.findUnique({
    where: { id: recipientId },
    select: { notifications: true, email: true },
  })
  if (!recipient) return

  const notification = await prisma.notification.create({
    data: {
      recipientId,
      senderId: senderId || null,
      type,
      postId: postId || null,
      commentId: commentId || null,
      blog: blogSlug || null,
      reportId: reportId || null,
      reason: reason || null,
    },
  })

  const notifPrefs = (recipient.notifications as { email?: boolean; push?: boolean }) || {}

  if (notifPrefs.push) {
    emitNotification(recipientId, notification as any)
  }

  if (
    notifPrefs.email &&
    EMAIL_NOTIFICATION_TYPES.includes(type) &&
    emailSubject &&
    emailHtml
  ) {
    await sendEmail({
      to: recipient.email,
      subject: emailSubject,
      html: emailHtml,
    })
  }
}
