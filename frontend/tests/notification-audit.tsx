import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { NotificationCenterPage } from '../src/components/notifications/NotificationCenterPage'
import { AuditLogCatalogPage } from '../src/components/AuditLogCatalogPage'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const time = '2026-12-16T03:00:00Z'
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const record = (title: string, isRead: boolean) => ({
  _id: title, title, description: title, type: 'SYSTEM', targetType: 'PERSONAL', isRead, createdAt: time, updatedAt: time,
})
const response = (title: string, isRead: boolean, total = 1) => json({
  data: [record(title, isRead)], pagination: { page: 1, limit: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) },
})
const pending: Array<{ read: string | null; resolve: (value: Response) => void; reject: (error: Error) => void }> = []
let defer = false
let finishMutation: (() => void) | undefined
const requestedTabs: Array<string | null> = []
window.fetch = async (input, options) => {
  const url = new URL(String(input), location.origin)
  if (url.pathname.endsWith('/audit-logs')) return json({ data: [{
    _id: 'settings-log', occurredAt: time, requestId: 'settings-request', actor: { fullName: 'Người quản trị' },
    action: 'SYSTEM_SETTING.UPDATED', outcome: 'SUCCESS',
    resource: { type: 'WORKSPACE_MODULE', id: 'SYSTEM_SETTINGS', name: 'Bảo mật' },
    context: { method: 'PATCH', path: '/api/settings/system', ipAddress: '::1' },
    changes: {
      before: { security: { minPasswordLength: 8 }, general: { companyName: 'Công ty cũ' }, email: { events: { slaOverdue: true } } },
      after: { security: { minPasswordLength: 12 }, general: { companyName: 'Công ty mới' }, email: { events: { slaOverdue: false } } },
    },
  }, {
    _id: 'failed-login', occurredAt: time, requestId: 'failed-request', actor: {}, action: 'USER.LOGIN_FAILED', outcome: 'FAILED',
    resource: { type: 'AUTH_SESSION', code: 'employee@example.test' },
    metadata: { attemptedEmail: 'employee@example.test', failureReason: 'Mật khẩu không chính xác.' },
  }, {
    _id: 'old-failed-login', occurredAt: time, requestId: 'old-failed-request', actor: {}, action: 'USER.LOGIN_FAILED', outcome: 'FAILED',
    resource: { type: 'AUTH_SESSION', code: 'employee@example.test' }, metadata: { attemptedEmail: 'employee@example.test' },
  }], pagination: { page: 1, limit: 10, total: 3, totalPages: 1 } })
  if (options?.method === 'PATCH' && url.pathname.endsWith('/read')) {
    return new Promise<Response>((resolve) => { finishMutation = () => resolve(json({ data: record('INITIAL', true) })) })
  }
  if (!url.pathname.endsWith('/notifications')) throw new Error(`Unexpected request: ${url.pathname}`)
  const read = url.searchParams.get('isRead')
  if (url.searchParams.get('limit') === '10') {
    requestedTabs.push(read)
    if (defer) return new Promise<Response>((resolve, reject) => { pending.push({ read, resolve, reject }) })
  }
  return response('INITIAL', false, 3)
}
const root = createRoot(document.getElementById('root')!)
const noop = () => undefined
const check = (value: unknown, message: string) => { if (!value) throw new Error(message) }
const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)) }) }
async function waitFor(condition: () => boolean) {
  for (let i = 0; i < 50; i += 1) { if (condition()) return; await settle() }
  check(condition(), 'Timed out waiting for UI')
}
async function tab(index: number) {
  await act(async () => document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index].click())
}
async function verifyNotifications() {
  await act(async () => root.render(<NotificationCenterPage onOpenNotification={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('.notification-center-item')))
  defer = true
  await tab(1)
  await waitFor(() => pending.length === 1)
  await tab(2)
  await waitFor(() => pending.length === 2)
  await act(async () => pending[1].resolve(response('READ_NEW', true)))
  await settle()
  await act(async () => pending[0].resolve(response('UNREAD_OLD', false, 99)))
  await settle()
  check(document.querySelectorAll('[role="tab"]')[2].getAttribute('aria-selected') === 'true', 'Read tab should remain selected')
  check(document.querySelector('.notification-center-list')?.textContent?.includes('READ_NEW'), 'Late success replaced the current tab')
  check(!document.querySelector('.notification-center-item.is-unread'), 'Read tab contains a stale unread row')
  check(document.querySelector('.notification-tab-count')?.textContent === '3', 'Late success replaced the current unread count')

  await tab(1)
  await waitFor(() => pending.length === 3)
  await tab(2)
  await waitFor(() => pending.length === 4)
  await act(async () => pending[2].reject(new Error('Old request failed')))
  await settle()
  check(!document.querySelector('.error-state'), 'Late failure replaced the current view with an error')
  await act(async () => pending[3].resolve(response('READ_LATEST', true)))
  await settle()
  check(document.querySelector('.notification-center-list')?.textContent?.includes('READ_LATEST'), 'Newest response did not render after an old failure')

  // A mutation started in All must refresh the selected Read tab when it finishes.
  defer = false
  await tab(0)
  await waitFor(() => Boolean(document.querySelector('.notification-read-action')))
  await act(async () => document.querySelector<HTMLButtonElement>('.notification-read-action')!.click())
  await waitFor(() => Boolean(finishMutation))
  await tab(2)
  const before = requestedTabs.length
  await act(async () => finishMutation!())
  await settle()
  check(requestedTabs.length > before && requestedTabs.slice(before).every((value) => value === 'true'), 'Mutation refreshed a previous tab instead of the current tab')
}
async function verifySettingsAudit() {
  await act(async () => root.render(<AuditLogCatalogPage />))
  await waitFor(() => Boolean(document.querySelector('.audit-log-detail-toggle')))
  await act(async () => document.querySelector<HTMLButtonElement>('.audit-log-detail-toggle')!.click())
  await settle()
  const changes = [...document.querySelectorAll('.audit-log-change-item')]
  const policy = changes.find((item) => item.querySelector('strong')?.textContent === 'Độ dài mật khẩu tối thiểu')
  check(policy?.textContent?.includes('8') && policy.textContent.includes('12'), 'Password policy before/after is missing or unreadable')
  check(changes.some((item) => item.textContent?.includes('Tên công ty') && item.textContent.includes('Công ty mới')), 'General setting diff is missing')
  check(changes.some((item) => item.textContent?.includes('Email nhắc quá hạn')), 'Email event setting diff is missing')
  check(!document.querySelector('.audit-log-change-list')?.textContent?.includes('minPasswordLength'), 'Technical setting keys leaked into labels')
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.audit-log-detail-toggle')[1].click())
  await settle()
  check(document.querySelector('.audit-log-detail-panel')?.textContent?.includes('Lý do thất bại'), 'Missing failed login reason label')
  check(document.querySelector('.audit-log-detail-panel')?.textContent?.includes('Mật khẩu không chính xác.'), 'Missing specific failed login reason')
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.audit-log-detail-toggle')[2].click())
  await settle()
  check(document.querySelector('.audit-log-detail-panel')?.textContent?.includes('Bản ghi này không lưu nguyên nhân thất bại.'), 'Old failed logs must explicitly state the missing reason')
}
void verifyNotifications().then(verifySettingsAudit).then(() => {
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'
  result.textContent = 'Passed: late notification success/error, counts, current-tab mutation refresh and readable settings audit differences.'
}).catch((cause: unknown) => {
  const result = document.getElementById('result')!
  result.dataset.result = 'failed'
  result.textContent = String(cause)
})
