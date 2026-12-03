import { notificationResourceTypes, type NotificationType, type SystemNotification } from '../types/notifications'

export interface NotificationTarget {
  path: string
  requestId?: string
  taskId?: string
}

export type NotificationSemanticTone = 'info' | 'warning' | 'success' | 'danger' | 'workflow' | 'neutral'

const TYPE_LABELS: Record<NotificationType, string> = {
  APPROVAL: 'Phê duyệt',
  REVISION: 'Bổ sung',
  DECISION: 'Kết quả',
  SLA: 'Thời hạn',
  WORKFLOW: 'Quy trình',
  SYSTEM: 'Hệ thống',
}

export function notificationTypeLabel(type: NotificationType): string {
  return TYPE_LABELS[type] ?? type
}

function dataString(data: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = data?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function notificationSemanticTone(
  notification: Pick<SystemNotification, 'type' | 'data'>,
): NotificationSemanticTone {
  if (notification.type === 'APPROVAL') {
    return 'info'
  }
  if (notification.type === 'WORKFLOW') {
    return 'workflow'
  }
  if (notification.type === 'REVISION' || notification.type === 'SLA') {
    return 'warning'
  }
  if (notification.type === 'DECISION') {
    const result = dataString(notification.data, 'result')?.toUpperCase()
    if (result === 'REJECTED') {
      return 'danger'
    }
    if (result === 'REVISION_REQUESTED') {
      return 'warning'
    }
    return 'success'
  }
  if (notification.type === 'SYSTEM') {
    const action = dataString(notification.data, 'action')?.toUpperCase()
    if (action === 'CANCELLED' || action === 'VOIDED') {
      return 'danger'
    }
  }
  return 'neutral'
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
  const resource = notification.resource
  if (resource?.type === notificationResourceTypes.request) {
    return { path: `/requests/${resource.id}`, requestId: resource.id }
  }

  if (resource?.type === notificationResourceTypes.approvalTask) {
    const requestId = dataString(notification.data, 'requestId')
    if (requestId) {
      return {
        path: `/requests/${requestId}?from=approval-inbox&taskId=${encodeURIComponent(resource.id)}`,
        requestId,
        taskId: resource.id,
      }
    }
  }

  const path = safeInternalPath(notification.link)
  if (path) {
    const url = new URL(path, window.location.origin)
    const requestMatch = /^\/requests\/([^/]+)$/.exec(url.pathname)
    if (requestMatch) {
      return {
        path,
        requestId: requestMatch[1],
        taskId: url.searchParams.get('taskId') ?? undefined,
      }
    }
    return { path }
  }

  const fallbackRequestId = dataString(notification.data, 'requestId')
  if (fallbackRequestId) {
    return { path: `/requests/${fallbackRequestId}`, requestId: fallbackRequestId }
  }

  return null
}
