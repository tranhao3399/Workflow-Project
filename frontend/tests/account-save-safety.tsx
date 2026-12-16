// Regression: a single atomic account PATCH must preserve state on failure and support retry.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { UserDetailPage } from '../src/components/UserDetailPage'
import { NotificationCenterPage } from '../src/components/notifications/NotificationCenterPage'
import '../src/index.css'
import '../src/App.css'
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const noop = () => undefined
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
let account = { id: 'review-user', email: 'original@example.test', fullName: 'Tài khoản kiểm thử', role: 'EMPLOYEE', roles: ['EMPLOYEE'], roleIds: ['role-employee'], isActive: true }
const writes: Array<Record<string, unknown>> = []
let failSave = true
const notificationKeys: string[] = []
window.fetch = async (input, options) => {
  const url = new URL(String(input), location.origin)
  if (url.pathname.endsWith('/notifications/recipients')) return json({ data: [] })
  if (url.pathname.endsWith('/notifications')) {
    if (options?.method === 'POST') {
      notificationKeys.push(JSON.parse(String(options.body)).dedupeKey)
      return notificationKeys.length < 3 ? json({ message: 'Không thể lưu thông báo.' }, 503) : json({ data: { _id: 'notification', isRead: false } })
    }
    return json({ data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } })
  }
  if (url.pathname.endsWith('/users/review-user/employee') && options?.method === 'PATCH') {
    throw new Error('Legacy link endpoint must not be called')
  }
  if (url.pathname.endsWith('/users/employee-options')) return json({ data: [{ id: 'employee-target', employeeCode: 'EMP0099', fullName: 'Nhân viên mới', workEmail: 'new@example.test', department: 'IT', isActive: true }] })
  if (url.pathname.endsWith('/users/review-user')) {
    if (options?.method === 'PATCH') {
      const payload = JSON.parse(String(options.body))
      writes.push(payload)
      if (failSave) return json({ message: 'Nh?n vi?n ?? ???c li?n k?t v?i m?t t?i kho?n.' }, 409)
      account = { ...account, ...payload }
    }
    return json({ data: account })
  }
  if (url.pathname.endsWith('/roles')) return json([{ id: 'role-employee', key: 'EMPLOYEE', name: 'Nhân viên', isActive: true }])
  throw new Error(`Unexpected request: ${url.pathname}`)
}
const root = createRoot(document.getElementById('root')!)
const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) }) }
const check = (value: unknown, message: string) => { if (!value) throw new Error(message) }
async function waitFor(condition: () => boolean) {
  for (let i = 0; i < 40; i += 1) { if (condition()) return; await settle() }
  check(condition(), 'Timed out')
}
async function clickText(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === text)
  check(button, `Missing button: ${text}`)
  await act(async () => button!.click())
}
async function run() {
  await act(async () => root.render(<UserDetailPage userId="review-user" currentUserId="review-admin" canUpdateUser canViewRoles canViewEmployees={false} canViewAuditLogs={false} canResetPassword={false} onBack={noop} onOpenEmployee={noop} />))
  await waitFor(() => Boolean(document.querySelector('.user-profile-header')))
  await clickText('Chỉnh sửa')
  const email = document.querySelector<HTMLInputElement>('input[type="email"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(email, 'changed@example.test')
    email.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Chọn hồ sơ nhân viên"]')!.click())
  await waitFor(() => Boolean(document.querySelector('.org-manager-option')))
  await act(async () => document.querySelector<HTMLButtonElement>('.org-manager-option')!.click())
  await clickText('Lưu')
  await waitFor(() => Boolean(document.querySelector('.toast-error')))
  check(writes.length === 1 && writes[0].employeeId === 'employee-target', 'Expected one atomic PATCH containing account and employee changes')
  check(account.email === 'original@example.test' && !('employeeId' in account), 'Failed save must not persist any changes')
  check(document.querySelector('.user-profile-main p')?.textContent === account.email, 'Header must match persisted state after failure')
  failSave = false
  await clickText('Lưu')
  await waitFor(() => document.querySelector('.user-profile-main p')?.textContent === 'changed@example.test')
  check(writes.length === 2 && account.email === 'changed@example.test', 'Retry should commit the whole save')
  check((account as unknown as { employeeId: string }).employeeId === 'employee-target', 'Retry should link the employee')

  await act(async () => root.render(<NotificationCenterPage canCreate onOpenNotification={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('.notification-center-empty')))
  await clickText('Tạo thông báo')
  await waitFor(() => Boolean(document.querySelector('.notification-create-form')))
  const changeText = async (selector: string, value: string, prototype: object) => {
    const field = document.querySelector(selector)!
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  await changeText('.notification-create-form input[type="text"]', 'Thông báo kiểm thử', HTMLInputElement.prototype)
  await changeText('.notification-create-form textarea', 'Nội dung kiểm thử', HTMLTextAreaElement.prototype)
  await clickText('Gửi thông báo')
  await settle()
  await clickText('Gửi thông báo')
  await settle()
  check(notificationKeys.length === 2 && Boolean(notificationKeys[0]) && notificationKeys[0] === notificationKeys[1], 'Same failed notification retry must keep its idempotency key')
  await changeText('.notification-create-form input[type="text"]', 'Thông báo đã chỉnh sửa', HTMLInputElement.prototype)
  await clickText('Gửi thông báo')
  await waitFor(() => !document.querySelector('.notification-create-form'))
  check(notificationKeys.length === 3 && notificationKeys[2] !== notificationKeys[1], 'Edited notification should start a new send operation')

}
void run().then(() => {
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'
  result.textContent = 'Passed: one atomic account save, failed save preserves state, retry commits and updates the header.'
}).catch((error: unknown) => {
  const result = document.getElementById('result')!
  result.dataset.result = 'failed'
  result.textContent = String(error)
})
