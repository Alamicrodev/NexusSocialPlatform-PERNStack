import type { AppNotification } from '../types'

//generates notification text from the type of notification.
//notification is received on socket or fetched.


export function getNotificationText(n: AppNotification): string {
  const name = n.sender?.username ?? 'Someone'
  const type = n.type.replace('_', ':')

  switch (type) {
    case 'comment':
      return `${name} commented on your post`
    case 'reply':
      return `${name} replied to your comment`
    case 'follow':
      return `${name} started following you`
    case 'tag:post':
      return `${name} tagged you in a post`
    case 'tag:comment':
      return `${name} tagged you in a comment`
    case 'like:post':
      return `${name} liked your post`
    case 'like:comment':
      return `${name} liked your comment`
    case 'delete:post':
      return n.reason ? `Your post was removed: ${n.reason}` : 'Your post was removed'
    case 'delete:comment':
      return n.reason ? `Your comment was removed: ${n.reason}` : 'Your comment was removed'
    case 'archive:blog':
      return n.reason
        ? `Your blog was archived by an admin: ${n.reason}`
        : 'Your blog was archived by an admin'
    case "report:reviewed": 
       return `Your report has a new update`
    case "role:updated": 
       return `Your account role has been updated`
    case "permissions:updated":
       return `Your account permissions have a new update`
    default:
      return `New notification`
  }
}


//calculates the link to navigate to based on the notification type. 
export function getNotificationLink(n: AppNotification): string | null {
  const type = n.type.replace('_', ':')
  if (n.post) return `/post/${n.post.id}` // opens the post page
  if (type === 'follow' && n.sender) return `/u/${n.sender.username}`
  if (type === 'report:reviewed') return `/settings/reports`
  if (type === 'role:updated' || type === 'permissions:updated') return `/settings/apply`
  return null
}
