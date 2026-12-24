import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { NotificationCenterPage } from '../src/components/notifications/NotificationCenterPage'
import { UserDetailPage } from '../src/components/UserDetailPage'
import { DepartmentDetailPage } from '../src/components/DepartmentDetailPage'
import { SettingsPage } from '../src/components/SettingsPage'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const noop = () => undefined
let notificationCalls = 0
let auditStatus = 403
let auditCalls = 0
let pendingAudit: (() => void) | undefined
let deferAudit = false
let dirty = false
let preferences = {
  emailNotifications: { approvalAssigned: true, revisionRequested: true, decisionCompleted: true, slaOverdue: true },
  workspace: { defaultPageSize: 10, sidebarCollapsedByDefault: false },
}
window.addEventListener('workflow:unsaved-change', ((event: CustomEvent<boolean>) => { dirty = event.detail }) as EventListener)
window.fetch = async (input, options) => {
  const url = new URL(String(input), location.origin)
  if (url.pathname.endsWith('/notifications')) {
    notificationCalls += 1
    return json({ data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } })
  }
  if (url.pathname.endsWith('/users/review-user')) return json({ data: {
    id: 'review-user', email: 'review@example.test', fullName: 'Nhân viên kiểm thử', roleIds: ['employee-role'],
    roles: ['EMPLOYEE'], isActive: true, createdAt: '2026-12-16T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z',
  } })
  if (url.pathname.endsWith('/departments/review-dept/positions')) return json([])
  if (url.pathname.endsWith('/departments/review-dept')) return json({ data: {
    _id: 'review-dept', name: 'Phòng ban kiểm thử', code: 'REVIEW_DEPT', isActive: true, unitType: 'UNCLASSIFIED', sortOrder: 0,
  } })
  if (url.pathname.endsWith('/audit-logs') || /\/users\/[^/]+\/activity$/.test(url.pathname)) {
    auditCalls += 1
    const respond = () => auditStatus === 200 ? json({ data: [] }) : json({ message: auditStatus === 403 ? 'Bạn không có quyền xem lịch sử.' : 'Lỗi máy chủ.' }, auditStatus)
    if (deferAudit) return new Promise<Response>((resolve) => { pendingAudit = () => resolve(respond()) })
    return respond()
  }
  if (url.pathname.endsWith('/settings/me/preferences') && options?.method === 'PATCH') {
    preferences = { ...preferences, ...JSON.parse(String(options.body)) }
    return json(preferences)
  }
  if (url.pathname.endsWith('/settings/me')) return json({
    emailDeliveryEnabled: false,
    canManageSystemSettings: false, canEditSystemSettings: false, canApprove: false, sessions: [], preferences,
  })
  throw new Error(`Unexpected request: ${url.pathname}`)
}
const root = createRoot(document.getElementById('root')!)
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)) }) }
async function waitFor(condition: () => boolean) {
  for (let i = 0; i < 50; i += 1) { if (condition()) return; await settle() }
  check(condition(), 'Timed out')
}
async function verifyNotificationTabs() {
  await act(async () => root.render(<NotificationCenterPage onOpenNotification={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('.notification-center-empty')))
  for (const index of [0, 1, 2]) {
    await act(async () => document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index].click())
    await settle()
    const calls = notificationCalls
    await act(async () => document.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!.click())
    await settle()
    check(!document.querySelector('.loading-state'), 'Reselecting an empty active tab left loading enabled')
    check(document.querySelector('.notification-center-empty'), 'Empty state disappeared after reselecting the active tab')
    check(notificationCalls === calls, 'Reselecting an unchanged tab should not fetch again')
  }
}
async function verifyHistory(kind: 'user' | 'department') {
  auditStatus = 403; deferAudit = true; pendingAudit = undefined
  const page = kind === 'user'
    ? <UserDetailPage userId="review-user" currentUserId="review-admin" onBack={noop} onOpenEmployee={noop}
      canResetPassword={false} canUpdateUser={false} canViewRoles={false} canViewEmployees={false} canViewAuditLogs />
    : <DepartmentDetailPage departmentId="review-dept" currentUserId="review-admin" onBack={noop} onDeleted={noop} onOpenEmployee={noop}
      canViewEmployees={false} canUpdateDepartment={false} canDeleteDepartment={false} canViewJobTitles={false} canViewAuditLogs />
  await act(async () => root.render(page))
  await waitFor(() => Boolean(pendingAudit) && Boolean(document.querySelector('.employee-activity-card [role="status"]')))
  check(!document.querySelector('.employee-activity-card')?.textContent?.includes('Chưa có lịch sử'), 'Pending history must not look empty')
  deferAudit = false
  await act(async () => pendingAudit!())
  await waitFor(() => !document.querySelector('.employee-activity-card'))
  check(!document.querySelector('.history-feedback button'), `${kind}: 403 must not offer retry`)
  auditStatus = 500
  await act(async () => root.render(<React.Fragment key={`${kind}-retry`}>{page}</React.Fragment>))
  await waitFor(() => Boolean(document.querySelector('.history-feedback')))
  check(document.querySelector('.history-feedback')?.textContent?.includes('Không thể tải lịch sử'), `${kind}: missing load failure message`)
  auditStatus = 200
  await act(async () => document.querySelector<HTMLButtonElement>('.history-feedback button')!.click())
  await settle()
  check(!document.querySelector('.history-feedback'), `${kind}: retry did not recover`)
  check(document.querySelector('.employee-activity-card')?.textContent?.includes('Chưa có lịch sử'), `${kind}: successful empty history not shown`)
  const calls = auditCalls
  if (kind === 'user') await act(async () => root.render(<UserDetailPage userId="review-user" currentUserId="review-admin" onBack={noop} onOpenEmployee={noop}
    canResetPassword={false} canUpdateUser={false} canViewRoles={false} canViewEmployees={false} canViewAuditLogs={false} />))
  else await act(async () => root.render(<DepartmentDetailPage departmentId="review-dept" currentUserId="review-admin" onBack={noop} onDeleted={noop} onOpenEmployee={noop}
    canViewEmployees={false} canUpdateDepartment={false} canDeleteDepartment={false} canViewJobTitles={false} canViewAuditLogs={false} />))
  await settle()
  check(auditCalls === calls, `${kind}: history should not fetch without permission`)
  check(!document.querySelector('.employee-activity-card'), `${kind}: hide history without permission`)
}
const unloadPrevented = () => {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}
async function verifySettings() {
  await act(async () => root.render(<SettingsPage user={{ id: 'review-admin', email: 'review@example.test' } as never} onBack={noop} onOpenMyAccount={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('[role="switch"]')))
  check(document.querySelector('.settings-email-warning')?.textContent?.includes('đã tắt gửi email toàn hệ thống'), 'Personal settings must explain when system email is disabled')
  check(!unloadPrevented(), 'Clean settings should not warn before unload')
  await act(async () => document.querySelector<HTMLButtonElement>('[role="switch"]')!.click())
  await settle()
  check(dirty && unloadPrevented(), 'Dirty settings should warn before unload')
  const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Lưu thay đổi')!
  await act(async () => save.click())
  await settle()
  check(!dirty && !unloadPrevented(), 'Successful save should clear the unload warning')
  await act(async () => document.querySelector<HTMLButtonElement>('[role="switch"]')!.click())
  await settle()
  check(unloadPrevented(), 'New edit should restore unload protection')
  await act(async () => root.render(<div>Hoàn tất kiểm thử bảo vệ dữ liệu.</div>))
  check(!dirty && !unloadPrevented(), 'Unmount should remove the warning handler')
}
void verifyNotificationTabs().then(() => verifyHistory('user')).then(() => verifyHistory('department')).then(verifySettings).then(() => {
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'
  result.textContent = 'Passed: active empty notification tabs; user/department history loading, 403, failure, retry, empty and permissions; settings unload/save/unmount protection.'
}).catch((error: unknown) => {
  const result = document.getElementById('result')!
  result.dataset.result = 'failed'
  result.textContent = String(error)
})
