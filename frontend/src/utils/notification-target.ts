import { notificationResourceTypes, type NotificationType, type SystemNotification } from '../types/notifications'

export interface NotificationTarget {
  path: string
  requestId?: string
  taskId?: string
}

const TYPE_LABELS: Record<NotificationType, string> = {
  APPROVAL: 'Phê duyệt',
  REVISION: 'Bổ sung',
  DECISION: 'Kết quả',
  SLA: 'Thời hạn',
  WORKFLOW: 'Quy trình',
  SYSTEM: 'Hệ thống',
  COMMENT: 'Bình luận',
}

export function isCommentNotification(item: { type: NotificationType; data?: Record<string, unknown> }): boolean {
  return item.type === 'COMMENT' || (typeof item.data?.action === 'string' && item.data.action.toUpperCase() === 'COMMENTED')
}

export function notificationTypeLabel(type: NotificationType, data?: Record<string, unknown>): string {
  if (isCommentNotification({ type, data })) return TYPE_LABELS.COMMENT
  return TYPE_LABELS[type] ?? type
}

export function commentNotificationCount(item: { type: NotificationType; data?: Record<string, unknown> }): number | undefined {
  const count = item.data?.commentCount
  return item.type === 'COMMENT' && typeof count === 'number' && Number.isSafeInteger(count) && count >= 1 ? count : undefined
}

function dataString(data: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = data?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function safeInternalPath(link: string | undefined): string | undefined {
  if (!link?.startsWith('/') || link.startsWith('//')) return undefined
  try {
    const url = new URL(link, window.location.origin)
    return url.origin === window.location.origin ? `${url.pathname}${url.search}` : undefined
  } catch {
    return undefined
  }
}

export function resolveNotificationTarget(notification: SystemNotification): NotificationTarget | null {
  const commentTarget = (path: string) => {
    if (!isCommentNotification(notification)) return path
    const url = new URL(path, window.location.origin)
    url.searchParams.set('tab', 'comments')
    return `${url.pathname}${url.search}`
  }
  const resource = notification.resource
  if (resource?.type === notificationResourceTypes.request) {
    return { path: commentTarget(`/requests/${resource.id}`), requestId: resource.id }
  }

  if (resource?.type === notificationResourceTypes.approvalTask) {
    const requestId = dataString(notification.data, 'requestId')
    if (requestId) {
      return {
        path: commentTarget(`/requests/${requestId}?from=approval-inbox&taskId=${encodeURIComponent(resource.id)}`),
        requestId,
        taskId: resource.id,
      }
    }
  }

  const path = safeInternalPath(notification.link)
  if (path) {
    const url = new URL(path, window.location.origin)
    const requestMatch = /^\/(?:requests|my-requests)\/([^/]+)\/?$/.exec(url.pathname)
    if (requestMatch && requestMatch[1] !== 'new') {
      return {
        path: commentTarget(path),
        requestId: requestMatch[1],
        taskId: url.searchParams.get('taskId') ?? undefined,
      }
    }
    return { path }
  }

  const fallbackRequestId = dataString(notification.data, 'requestId')
  if (fallbackRequestId) {
    return { path: commentTarget(`/requests/${fallbackRequestId}`), requestId: fallbackRequestId }
  }

  return null
}
