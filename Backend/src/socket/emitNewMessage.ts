import { getIO } from "./socket"

// Sends a message to a conversation room, named with the conversation ID.
export const emitNewMessage = (
  conversationId: string,
  recipientId: string,
  message: any
): void => {
  try {
    const io = getIO()
    // emit to conversation room
    io.to(conversationId).emit("newMessage", {
      id: message.id || message.id?.toString() || "",
      conversationId,
      content: message.content,
      media: message.media,
      location: message.location,
      sender: message.senderId || message.sender?.toString(),
      createdAt: message.createdAt,
    })

    // emit to recipient's personal room for unread count update
    io.to(recipientId).emit("newMessageNotification", {
      conversationId,
      sender: message.senderId || message.sender?.toString(),
    })
  } catch (err) {
    console.error("emitNewMessage error:", err)
  }
}
