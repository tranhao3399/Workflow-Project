import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { ProfileChangeHistory } from '../src/components/ProfileChangeHistory'
import { DefinitionChangeHistory } from '../src/components/DefinitionChangeHistory'
import { MyAccountPage } from '../src/components/MyAccountPage'
import { RoleDetailPage } from '../src/components/RoleDetailPage'
import type { AuthUser } from '../src/types/auth'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const root = createRoot(document.getElementById('root')!)
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const noop = () => undefined
let employeeStatus = 200
let accountStatus = 200
let empty = false
let employeeCalls = 0
let accountCalls = 0
let serverPages = 1
let roleStatus = 403
const evidence: string[] = []
const employeeEvent = { _id: 'employee-event', occurredAt: '2026-12-24T02:00:00Z', action: 'EMPLOYEE.UPDATED', summary: 'Quản lý đã cập nhật hồ sơ nhân viên.', resource: { type: 'EMPLOYEE', id: 'employee' }, actor: { fullName: 'Quản lý' }, changes: { before: { annualLeaveDays: 12, managerId: 'old-manager' }, after: { annualLeaveDays: 13, managerId: 'new-manager' }, references: { before: { managerId: { type: 'EMPLOYEE', name: 'Quản lý cũ', code: 'NV-001' } }, after: { managerId: { type: 'EMPLOYEE', name: 'Quản lý mới', code: 'NV-002' } } } } }
const accountEvent = { _id: 'account-event', occurredAt: '2026-12-24T03:00:00Z', action: 'USER.PASSWORD_RESET', summary: 'Quản trị (NV-ADMIN) đã đặt lại mật khẩu.', actor: { userId: 'admin', fullName: 'Quản trị', employeeCode: 'NV-ADMIN', kind: 'USER' }, resource: { type: 'USER', id: 'account' } }
window.fetch = async input => {
  const url = new URL(String(input), location.origin)
  if (/\/employees\/[^/]+\/activity$/.test(url.pathname)) {
    employeeCalls++
    const page = Number(url.searchParams.get('page') ?? '1')
    return json(employeeStatus === 200 ? { data: empty ? [] : [{ ...employeeEvent, _id: `employee-${page}` }], pagination: { totalPages: serverPages } } : { message: 'failure' }, employeeStatus)
  }
  if (/\/users\/[^/]+\/activity$/.test(url.pathname)) {
    accountCalls++
    return json(accountStatus === 200 ? { data: empty ? [] : [accountEvent], pagination: { totalPages: 1 } } : { message: 'failure' }, accountStatus)
  }
  if (/\/form-definitions\/[^/]+\/activity$/.test(url.pathname)) return json({ message: 'denied' }, 403)
  if (url.pathname.endsWith('/roles/permission-registry')) return json([])
  if (url.pathname.endsWith('/roles/role')) return json({ data: { id: 'role', key: 'CUSTOM', name: 'Vai trò', description: '', permissionKeys: [], isActive: true, isSystem: false } })
  if (url.pathname.endsWith('/audit-logs') && url.searchParams.get('resourceType') === 'ROLE') return json(roleStatus === 200 ? { data: [], pagination: { totalPages: 0 } } : { message: 'failed' }, roleStatus)
  if (url.pathname.endsWith('/auth/me')) return json({ data: profile })
  throw new Error(`Unexpected API ${url.pathname}`)
}
const profile = { id: 'account', email: 'self@example.test', fullName: 'Nhân viên', employeeId: 'employee', employeeCode: 'NV-010', role: 'EMPLOYEE', roles: ['EMPLOYEE'], permissionKeys: [], isActive: true } as AuthUser
const render = async (key: string, props = { employeeId: 'employee', userId: 'account' }) => {
  await act(async () => root.render(<main style={{ padding: 24 }}><h1>Hồ sơ nhân viên</h1><ProfileChangeHistory key={key} {...props} currentUserId="account" /></main>))
  await settle()
}
async function settle() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) }) }
async function waitFor(condition: () => boolean, message: string) {
  for (let i = 0; i < 50 && !condition(); i++) await settle()
  check(condition(), message)
}
const history = () => document.querySelector('.profile-change-history')?.textContent ?? ''
async function run() {
  await render('both')
  await waitFor(() => history().includes('Quản lý cũ') && history().includes(accountEvent.summary), 'Both sources must render, including the password-reset actor')
  check(history().includes('NV-001') && history().includes('NV-002'), 'Historical identity snapshots must display')
  check(!history().includes('old-manager') && !history().includes('new-manager'), 'Snapshots should replace raw IDs')
  check(!history().includes('Hệ thống') && !document.querySelector('.profile-change-history article:first-child p'), 'Password reset shows the performer and time without credential changes')
  evidence.push('PASS: both allowed sources, immutable reference labels and password performer/action/time without credential changes.')

  accountStatus = 403
  await render('employee-only')
  await waitFor(() => !document.querySelector('[role="status"]'), 'History requests must settle')
  check(history().includes('Quản lý cũ') && !history().includes(accountEvent.summary), '403 account must not hide employee data')
  check(!document.querySelector('.profile-change-history button'), '403 must not offer retry')
  employeeStatus = 403
  accountStatus = 200
  await render('account-only')
  await waitFor(() => !document.querySelector('[role="status"]'), 'Account request must settle')
  check(history().includes(accountEvent.summary) && !history().includes('Quản lý cũ'), '403 employee must not hide account history')
  accountStatus = 403
  await render('neither')
  await waitFor(() => !document.querySelector('.profile-change-history'), 'Both forbidden must hide entire history')
  check(document.querySelector('h1')?.textContent === 'Hồ sơ nhân viên', '403 must not affect main content')
  evidence.push('PASS: either source can be forbidden independently; no retry on 403; both forbidden hides block.')

  employeeStatus = accountStatus = 200
  empty = true
  await render('empty')
  await waitFor(() => history().includes('Chưa có lịch sử thay đổi'), 'Successful empty results need accurate empty text')
  empty = false
  accountStatus = 500
  await render('partial-error')
  await waitFor(() => history().includes('Không thể tải lịch sử'), 'Recoverable source failure must show error')
  check(history().includes('Quản lý cũ') && !history().includes('Chưa có lịch sử'), 'Partial failure must preserve successful source')
  const count = employeeCalls
  accountStatus = 200
  const retry = [...document.querySelectorAll('button')].find(button => button.textContent === 'Thử lại')
  check(retry, 'Recoverable failure needs retry')
  await act(async () => retry!.click())
  await waitFor(() => history().includes(accountEvent.summary) && !history().includes('Không thể tải'), 'Retry must recover source')
  check(employeeCalls === count, 'Retry must only reload failed source')
  evidence.push('PASS: empty success, partial 500, independent retry without losing successful data.')

  serverPages = 2
  await render('pagination')
  await waitFor(() => document.querySelectorAll('.activity-log-row').length === 3, 'All API history pages must be included')
  serverPages = 1
  await act(async () => root.render(<MyAccountPage user={profile} onBack={noop} onPasswordChanged={noop} />))
  await waitFor(() => history().includes('Quản lý cũ') && history().includes(accountEvent.summary), 'Self account page needs both sources without admin permissions')
  check(employeeCalls > 0 && accountCalls > 0, 'Self endpoints must be requested')
  evidence.push('PASS: API pagination and My Account personal history without HR/audit permissions.')

  await act(async () => root.render(<DefinitionChangeHistory resourceType="FORM_DEFINITION" resourceId="form" resourceName="Form" />))
  await waitFor(() => !document.querySelector('.definition-history-section'), 'Definition 403 must hide history')
  check(!document.querySelector('button'), 'Definition 403 must not offer retry')
  const rolePage = (key: string) => <RoleDetailPage key={key} roleId="role" currentUserId="viewer" onBack={noop} onSaved={noop} canUpdateRole={false} canDeleteRole={false} canViewAuditLogs />
  await act(async () => root.render(rolePage('forbidden-role')))
  await waitFor(() => Boolean(document.querySelector('.role-information-section')) && !document.querySelector('.role-audit-section'), 'Role history 403 must hide block')
  roleStatus = 500
  await act(async () => root.render(rolePage('failed-role')))
  await waitFor(() => Boolean(document.querySelector('.role-audit-section .history-feedback')), 'Role history failure must show retry')
  roleStatus = 200
  await act(async () => document.querySelector<HTMLButtonElement>('.role-audit-section .history-feedback button')!.click())
  await waitFor(() => Boolean(document.querySelector('.role-audit-section .employee-activity-empty')?.textContent?.includes('Chưa có lịch sử thay đổi')), 'Role retry must recover to successful empty state')
  check(!document.querySelector('.history-feedback'), 'Role retry must clear previous error')
  await render('final')
  await waitFor(() => history().includes(accountEvent.summary), 'Final history should display')
  check(document.documentElement.scrollWidth <= window.innerWidth, 'History must not overflow viewport')
  evidence.push('PASS: definition/role 403 hides history; role 500 allows retry; successful empty history; no horizontal overflow.')
}
void run().then(() => {
  document.getElementById('result')!.dataset.result = 'passed'
  document.getElementById('result')!.textContent = evidence.join('\n')
}).catch(cause => {
  document.getElementById('result')!.dataset.result = 'failed'
  document.getElementById('result')!.textContent = evidence.concat(String(cause)).join('\n')
})
