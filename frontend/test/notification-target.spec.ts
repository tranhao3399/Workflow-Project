import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemNotification } from '../src/types/notifications'
import { commentNotificationCount, notificationTypeLabel, resolveNotificationTarget } from '../src/utils/notification-target'
import { toSystemNotification } from '../src/services/notifications.service'

const requestId = '64b64b64b64b64b64b64b641'
const notification: SystemNotification = { id: '64b64b64b64b64b64b64b642', type: 'COMMENT', title: 'Có bình luận mới trên phiếu.', description: 'Nội dung', relativeTime: 'Vừa xong', isRead: false, resource: { type: 'REQUEST', id: requestId }, data: { action: 'COMMENTED', commentCount: 2 }, createdAt: '2026-01-01T00:00:00Z' }

describe('comment notification targets and compatibility', () => {
  beforeEach(() => vi.stubGlobal('window', { location: { origin: 'https://workflow.example.test' } }))
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('opens the comments tab by request ID without inventing an approval task', () => {
    expect(resolveNotificationTarget(notification)).toEqual({ path: `/requests/${requestId}?tab=comments`, requestId })
  })
  it('routes legacy SYSTEM/COMMENTED events to the same comments tab', () => {
    expect(resolveNotificationTarget({ ...notification, type: 'SYSTEM' })?.path).toBe(`/requests/${requestId}?tab=comments`)
    expect(notificationTypeLabel('SYSTEM', { action: 'COMMENTED' })).toBe('Bình luận')
  })
  it('supports legacy request links and data.requestId when resource metadata is missing', () => {
    expect(resolveNotificationTarget({ ...notification, resource: undefined, link: `/requests/${requestId}?from=request-monitoring` })?.path).toBe(`/requests/${requestId}?from=request-monitoring&tab=comments`)
    expect(resolveNotificationTarget({ ...notification, resource: undefined, data: { requestId } })?.path).toBe(`/requests/${requestId}?tab=comments`)
    expect(resolveNotificationTarget({ ...notification, resource: undefined, link: `/my-requests/${requestId}?from=approval-inbox` })?.requestId).toBe(requestId)
    expect(resolveNotificationTarget({ ...notification, resource: { type: 'APPROVAL_TASK', id: 'task-id' }, data: { requestId } })?.path).toContain('tab=comments')
  })
  it('does not change normal request or approval-task navigation', () => {
    expect(resolveNotificationTarget({ ...notification, type: 'DECISION', data: {} })?.path).toBe(`/requests/${requestId}`)
    expect(resolveNotificationTarget({ ...notification, type: 'APPROVAL', resource: { type: 'APPROVAL_TASK', id: 'task-id' }, data: { requestId } })?.path).toBe(`/requests/${requestId}?from=approval-inbox&taskId=task-id`)
  })
  it('rejects an external link instead of navigating away', () => {
    expect(resolveNotificationTarget({ ...notification, resource: undefined, data: {}, link: 'https://outside.example.test' })).toBeNull()
  })
  it('only sends valid grouped comment versions for compare-and-set read updates', () => {
    expect(commentNotificationCount(notification)).toBe(2)
    expect(commentNotificationCount({ ...notification, type: 'SYSTEM' })).toBeUndefined()
    expect(commentNotificationCount({ ...notification, data: { commentCount: -1 } })).toBeUndefined()
    expect(notificationTypeLabel('COMMENT')).toBe('Bình luận')
    expect(notificationTypeLabel('SYSTEM')).toBe('Hệ thống')
  })
  it('uses the latest comment activity for relative time while preserving original creation time', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-23T10:00:00Z'))
    const current = toSystemNotification({ ...notification, _id: notification.id, targetType: 'PERSONAL', updatedAt: '2026-12-23T09:59:30Z', lastActivityAt: '2026-12-23T09:59:30Z' })
    expect(current.relativeTime).toBe('Vừa xong')
    expect(current.createdAt).toBe(notification.createdAt)
  })
})
