import { act } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../src/App'
import type { AuthUser } from '../src/types/auth'
import type { ApprovalTask, Request as RequestRecord } from '../src/types/workflow'
import type { NotificationRecord } from '../src/types/notifications'
import type { WorkspaceModule } from '../src/types/workspace-modules'
import { clearAuthSession } from '../src/services/auth-session.store'
import { resetSessionExpiryNotice } from '../src/services/api-client'
import { clearRequestReturnPath } from '../src/utils/login-return-path'
import '../src/index.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const id = '64b64b64b64b64b64b64b641', taskId = '64b64b64b64b64b64b64b642', actor = '64b64b64b64b64b64b64b643'
const timestamp = '2026-12-24T03:00:00Z'
const baseUser: AuthUser = { id: actor, fullName: 'Người xem kiểm thử', email: 'viewer@example.invalid', role: 'EMPLOYEE', roles: ['EMPLOYEE'], department: 'Mua hàng', employeeId: actor, isActive: true, hasManagedScope: false, permissionKeys: [], createdAt: timestamp, updatedAt: timestamp }
const baseRequest = { id, requestNo: 'REVIEW-000001', title: 'Nội dung phiếu riêng tư', requesterUserId: 'owner', status: 'IN_PROGRESS', requesterSnapshot: { fullName: 'Người tạo', departmentName: 'Mua hàng' }, formVersion: 1, workflowVersion: 1, revisionRound: 0, historySequence: 1,
  formSnapshot: { id: 'form', name: 'Biểu mẫu kiểm tra', code: 'REVIEW', version: 1, fields: [{ key: 'reason', label: 'Nội dung', type: 'TEXT', required: false, order: 1 }], settings: {} }, formData: { reason: 'Nội dung riêng tư' }, workflowSnapshot: { steps: [] }, definitionVersion: { status: 'CURRENT' }, availableActions: { canEdit: false, canDelete: false, canSubmit: false, canComment: false, canApprove: false, canReject: false, canRequestRevision: false, canReassign: false }, createdAt: timestamp, updatedAt: timestamp,
} as RequestRecord
const actions = { canApprove: true, canReject: true, canRequestRevision: true, canReassign: true }
const baseTask = { id: taskId, requestId: id, stepKey: 'approval', stepName: 'Phê duyệt', assigneeUserId: actor, assigneeSnapshot: { fullName: baseUser.fullName }, status: 'PENDING', assignedAt: timestamp, approvalMode: 'ANY', requiredApprovals: 1, stepRunNo: 1, revisionRound: 0, isOverdue: false, availableActions: actions } as ApprovalTask
const module = (moduleKey: string, path: string, name: string): WorkspaceModule => ({ moduleKey, path, name, isEnabled: true, icon: '', groupKey: 'WORKSPACE', sortOrder: 1, isCore: false })
const defaultModules = [module('DASHBOARD', '/overview', 'Tổng quan'), module('MY_REQUESTS', '/my-requests', 'Phiếu của tôi'), module('APPROVAL_INBOX', '/approval-inbox', 'Phê duyệt'), module('REQUEST_MONITORING', '/request-monitoring', 'Theo dõi phiếu')]
let user = baseUser, record = baseRequest, modules = defaultModules
let task: ApprovalTask | null = null, requestError = 0, scoped = true, authenticated = true
let serverMonitoring = false
let notifications: NotificationRecord[] = []
const calls: string[] = []
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const data = (body: unknown) => json({ data: body })
const page = (rows: unknown[]) => json({ data: rows, pagination: { page: 1, limit: 100, total: rows.length, totalPages: 1 }, pendingCount: 0 })
const loginPayload = () => ({ accessToken: 'navigation-test-access', accessTokenExpiresAt: new Date(Date.now() + 3600000).toISOString(), sessionExpiresAt: new Date(Date.now() + 7200000).toISOString(), user })
window.fetch = async (input) => {
  const url = new URL(String(input), location.origin), path = url.pathname.replace(/^\/api/, '')
  calls.push(path + url.search)
  if (path === '/auth/refresh') return authenticated ? data(loginPayload()) : json({ message: 'Unauthenticated' }, 401)
  if (path === '/auth/login') { authenticated = true; return data(loginPayload()) }
  if (path === '/auth/me') return data(user)
  if (path === '/settings/public') return json({ general: { companyName: 'NexaSport', systemName: 'Workflow', companyTagline: '', supportEmail: '' }, security: { minPasswordLength: 8 } })
  if (path === '/workspace-modules/me') return json(modules.filter(item => item.moduleKey !== 'REQUEST_MONITORING' || serverMonitoring || user.hasManagedScope || user.hasFollowedRequests || user.permissionKeys?.includes('REQUESTS.VIEW_ALL')))
  if (path === '/dashboard') return data({ profile: { fullName: user.fullName }, activeView: 'PERSONAL', hasPersonalSection: false, canCreateRequest: false, metrics: [], recentRequests: [], approvalQueue: [], quickForms: [] })
  if (path === '/notifications') return page(url.searchParams.get('isRead') === 'false' ? notifications.filter(item => !item.isRead) : notifications)
  if (/^\/notifications\/[^/]+\/read$/.test(path)) { notifications = notifications.map(item => ({ ...item, isRead: true })); return data(notifications[0]) }
  if (path === `/requests/${id}` || path === `/requests/${id}/history`) return requestError ? json({ message: 'Không được phép tiết lộ phiếu.' }, requestError) : data(path.endsWith('/history') ? [] : record)
  if (path.startsWith('/approvals/tasks/')) return task && path.endsWith(task.id) ? data(task) : json({ message: 'Task inaccessible' }, 403)
  if (path === '/requests/managed/departments') return data([])
  if (path === '/requests/managed') return page(scoped ? [record] : [])
  if (path === '/requests') return page(record.requesterUserId === user.id ? [record] : [])
  if (path === '/approvals/inbox') return page([])
  if (path === '/approvals/inbox/departments') return json({ data: [] })
  if (path === '/requests/available-forms') return data([])
  throw new Error('Unexpected API call: ' + path)
}
const root = createRoot(document.getElementById('root')!)
const settle = (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message) }
async function waitFor(condition: () => boolean, label: string) { for (let i = 0; i < 100; i++) { if (condition()) return; await settle() }; throw new Error(label + ': ' + document.body.textContent?.slice(-800)) }
let mountId = 0
async function mount(path: string) {
  await act(async () => root.render(<div />))
  clearAuthSession(); clearRequestReturnPath(); resetSessionExpiryNotice()
  calls.length = 0
  history.replaceState(null, '', path)
  await act(async () => root.render(<App key={++mountId} />))
}
function reset() { user = { ...baseUser }; record = structuredClone(baseRequest); modules = structuredClone(defaultModules); task = null; requestError = 0; scoped = true; authenticated = true; notifications = []; serverMonitoring = false }
async function assertDetail(expected: string, hasApproval = false) {
  await waitFor(() => Boolean(document.querySelector('.request-detail-header h1')), 'Request detail must load')
  await settle(80)
  check(document.querySelector('.detail-breadcrumb .breadcrumb-link')?.textContent?.trim() === expected, 'Breadcrumb must resolve to ' + expected)
  check(document.querySelector('.nav-item[aria-current="page"] .nav-label')?.textContent === expected, 'Sidebar must select ' + expected)
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('.request-header-actions button')]
  check(buttons.some(button => button.textContent?.trim() === 'Phê duyệt') === hasApproval, 'Approval controls must match current task authority')
}
async function back(expectedPath: string) {
  await act(async () => document.querySelector<HTMLButtonElement>('.request-header-actions button')!.click())
  await waitFor(() => location.pathname === expectedPath, 'Back destination must be ' + expectedPath)
  await settle(100)
  check(!document.querySelector('.access-denied-state'), 'Back must not land on an inaccessible list')
}
async function run() {
  const evidence: string[] = []
  const approvalLink = `/requests/${id}?from=approval-inbox&taskId=${taskId}`
  reset(); user = { ...baseUser, role: 'ADMIN', roles: ['ADMIN'], employeeId: undefined, permissionKeys: ['REQUESTS.VIEW_ALL'] }
  await mount(approvalLink); await assertDetail('Theo dõi phiếu'); await back('/request-monitoring')
  check(!document.querySelector('.nav-item[title="Phê duyệt"]'), 'Admin must not gain approval module access')
  evidence.push('admin-email-approval-link-uses-monitoring-and-valid-back')

  reset(); user = { ...baseUser, permissionKeys: [], hasManagedScope: false, hasFollowedRequests: true }
  await mount(approvalLink); await assertDetail('Theo dõi phiếu'); await back('/request-monitoring')
  check(document.querySelector('.nav-item[title="Theo dõi phiếu"]'), 'Workflow followers must receive monitoring navigation without organization-wide permissions')
  evidence.push('workflow-follower-without-global-permission-uses-monitoring-read-only')

  reset(); serverMonitoring = true
  await mount(approvalLink); await assertDetail('Theo dõi phiếu'); await back('/request-monitoring')
  evidence.push('new-follower-menu-from-current-backend-overrides-stale-session-capability')

  reset(); user.permissionKeys = ['APPROVALS.HANDLE']; task = baseTask; record = { ...record, currentApprovalTaskId: taskId, availableActions: { ...record.availableActions, ...actions } }
  await mount(approvalLink); await assertDetail('Phê duyệt', true); await back('/approval-inbox')
  evidence.push('assigned-approver-opens-current-task')

  reset(); user.permissionKeys = ['APPROVALS.HANDLE']; task = { ...baseTask, id: 'current-task' }; record = { ...record, currentApprovalTaskId: 'current-task', availableActions: { ...record.availableActions, ...actions } }
  await mount(approvalLink); await assertDetail('Phê duyệt', true)
  check(calls.includes('/approvals/tasks/current-task'), 'An old email must resolve the actual current task before its stale task hint')
  await back('/approval-inbox')
  evidence.push('old-task-link-prefers-current-authorized-task')

  reset(); record.requesterUserId = actor
  await mount(approvalLink); await assertDetail('Phiếu của tôi'); await back('/my-requests')
  evidence.push('owner-approval-email-resolves-to-own-list')

  for (const email of ['sla', 'revision', 'decision'] as const) {
    reset()
    if (email === 'sla') { user.permissionKeys = ['APPROVALS.HANDLE']; task = baseTask; record = { ...record, currentApprovalTaskId: taskId, availableActions: { ...record.availableActions, ...actions } } }
    else { record.requesterUserId = actor; record.status = email === 'revision' ? 'REVISION_REQUESTED' : 'APPROVED'; record.availableActions = { ...record.availableActions, canEdit: email === 'revision', canComment: true } }
    await mount(email === 'sla' ? approvalLink : `/requests/${id}`)
    await assertDetail(email === 'sla' ? 'Phê duyệt' : 'Phiếu của tôi', email === 'sla')
    await back(email === 'sla' ? '/approval-inbox' : '/my-requests')
    evidence.push(email + '-email-link-context')
  }

  reset(); record = { ...record, requesterUserId: actor, status: 'DRAFT', availableActions: { ...record.availableActions, canEdit: true } }; modules = modules.map(item => item.moduleKey === 'MY_REQUESTS' ? { ...item, isEnabled: false } : item)
  await mount(approvalLink); await assertDetail('Tổng quan'); check(!document.querySelector('.request-title-field input'), 'A disabled own-list module must not open its editing flow'); await back('/overview')
  evidence.push('owner-with-disabled-own-module-uses-standalone')

  for (const state of ['completed', 'reassigned', 'revoked', 'disabled-module', 'foreign-task'] as const) {
    reset(); user.permissionKeys = ['APPROVALS.HANDLE']
    task = { ...baseTask }; record = { ...record, currentApprovalTaskId: taskId, availableActions: { ...record.availableActions, ...actions } }
    if (state === 'completed') { task.status = 'APPROVED'; task.availableActions = { canApprove: false, canReject: false, canRequestRevision: false, canReassign: false }; record.status = 'APPROVED' }
    if (state === 'reassigned') task.assigneeUserId = 'other'
    if (state === 'revoked') { user.permissionKeys = []; task.availableActions = { canApprove: false, canReject: false, canRequestRevision: false, canReassign: false }; record.availableActions = { ...record.availableActions, canApprove: false, canReject: false, canRequestRevision: false, canReassign: false } }
    if (state === 'disabled-module') modules = modules.map(item => item.moduleKey === 'APPROVAL_INBOX' ? { ...item, isEnabled: false } : item)
    if (state === 'foreign-task') task.requestId = 'another-request'
    await mount(approvalLink); await assertDetail('Tổng quan'); await back('/overview')
    evidence.push('readable-' + state + '-task-is-standalone-without-actions')
  }

  for (const inScope of [false, true]) {
    reset(); user = { ...baseUser, role: 'MANAGER', roles: ['MANAGER'], hasManagedScope: true, permissionKeys: ['REQUESTS.VIEW_SCOPE'] }; scoped = inScope
    await mount(approvalLink); await assertDetail(inScope ? 'Theo dõi phiếu' : 'Tổng quan')
    check(calls.some(path => path.startsWith('/requests/managed?') && path.includes('search=REVIEW-000001')), 'Limited managers must use the existing authoritative scoped list')
    await back(inScope ? '/request-monitoring' : '/overview')
    evidence.push('limited-manager-per-request-scope-' + inScope)
  }

  for (const code of [403, 404]) {
    reset(); requestError = code
    await mount(approvalLink)
    await waitFor(() => Boolean(document.querySelector('.access-denied-state')), 'Generic request access error')
    const error = document.querySelector('.access-denied-state')!
    check(error.querySelector('h2')?.textContent === 'Không thể truy cập phiếu' && error.querySelector('p')?.textContent === 'Phiếu không tồn tại hoặc tài khoản hiện tại không có quyền xem.', '403 and 404 must share the same non-disclosing message')
    check(!document.querySelector('.state-kicker') && !document.body.textContent?.includes(baseRequest.title) && !document.body.textContent?.includes(baseRequest.requestNo), 'An access error must not disclose request metadata')
    await act(async () => error.querySelector<HTMLButtonElement>('button')!.click())
    await waitFor(() => location.pathname === '/overview', 'Request access error returns to overview')
    evidence.push('non-disclosing-request-error-' + code)
  }

  reset(); user.permissionKeys = ['APPROVALS.HANDLE']; requestError = 404
  await mount(approvalLink); await waitFor(() => Boolean(document.querySelector('.access-denied-state')), 'Future approver without request access')
  check(!calls.some(path => path.startsWith('/approvals/tasks/')) && !document.querySelector('.request-detail-header'), 'A notification or future step must not bypass the primary request authorization')
  evidence.push('unrelated-or-future-approver-remains-denied')

  reset(); await mount('/approval-inbox')
  await waitFor(() => Boolean(document.querySelector('.access-denied-state')), 'Module access error')
  check(document.querySelector('.access-denied-state h2')?.textContent === 'Không có quyền truy cập' && document.querySelector('.access-denied-state p')?.textContent === 'Tài khoản hiện tại không có quyền sử dụng chức năng này.', 'Standard module error copy')
  await act(async () => document.querySelector<HTMLButtonElement>('.access-denied-state button')!.click())
  await waitFor(() => location.pathname === '/overview', 'Module access error returns to overview')
  evidence.push('module-error-standard-copy-and-overview')

  reset(); authenticated = false; record.requesterUserId = actor
  await mount(`/my-requests/${id}?from=approval-inbox&taskId=${taskId}&tab=comments`)
  await waitFor(() => Boolean(document.querySelector('.auth-form')), 'Anonymous links must show login')
  check(location.pathname === '/login', 'Login URL must remain canonical')
  await act(async () => {
    for (const [selector, value] of [['input[type="email"]', 'viewer@example.invalid'], ['input[type="password"]', 'Example123!']]) {
      const input = document.querySelector<HTMLInputElement>('.auth-form ' + selector)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  await act(async () => document.querySelector('.auth-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  await assertDetail('Phiếu của tôi')
  check(location.pathname === `/requests/${id}` && new URLSearchParams(location.search).get('tab') === 'comments' && document.querySelector('.request-chatter-tabs button[aria-selected="true"]')?.textContent?.includes('Bình luận'), 'Login and legacy canonicalization must preserve task/comment query parameters')
  await back('/my-requests')
  evidence.push('anonymous-login-restores-legacy-request-link-and-comments')

  for (const source of ['bell', 'center'] as const) for (const follower of [false, true]) {
    reset(); user = follower ? { ...baseUser, hasFollowedRequests: true, permissionKeys: [] } : { ...baseUser, employeeId: undefined, permissionKeys: ['REQUESTS.VIEW_ALL'] }
    notifications = [{ _id: 'notice', targetType: 'PERSONAL', type: source === 'bell' ? 'APPROVAL' : 'COMMENT', title: 'Open request sample', description: 'Notification body', isRead: false, resource: { type: source === 'bell' ? 'APPROVAL_TASK' : 'REQUEST', id: source === 'bell' ? taskId : id }, data: { requestId: id, ...(source === 'center' ? { commentCount: 1 } : {}) }, createdAt: timestamp, updatedAt: timestamp }]
    await mount(source === 'bell' ? '/overview' : '/notifications')
    if (source === 'bell') { await waitFor(() => Boolean(document.querySelector('.notification-trigger')), 'Bell ready'); await act(async () => document.querySelector<HTMLButtonElement>('.notification-trigger')!.click()) }
    const entrySelector = source === 'bell' ? '.notification-item' : '.notification-center-main'
    await waitFor(() => Boolean(document.querySelector(entrySelector)), 'Notification entry ready')
    await act(async () => document.querySelector<HTMLElement>(entrySelector)!.click())
    await assertDetail('Theo dõi phiếu')
    check(notifications[0].isRead, 'Only the selected notification is marked read')
    if (source === 'center') check(new URLSearchParams(location.search).get('tab') === 'comments', 'Comment notifications still open the comments tab')
    await back('/request-monitoring')
    evidence.push(source + (follower ? '-workflow-follower' : '-global-reader') + '-notification-uses-same-authoritative-navigation')
  }
  reset(); requestError = 404; await mount(approvalLink)
  await waitFor(() => Boolean(document.querySelector('.access-denied-state')), 'Final screenshot error')
  check(document.documentElement.scrollWidth <= innerWidth, 'Access error must fit the viewport')
  const errorHeight = document.querySelector('.access-denied-state')!.getBoundingClientRect().height
  check(errorHeight <= 250, `Access feedback must remain compact: ${errorHeight}px`)
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'; result.hidden = true; result.textContent = JSON.stringify({ scenarios: evidence, viewport: `${innerWidth}x${innerHeight}`, errorHeight, passed: true })
}
void run().catch((error: unknown) => { const result = document.getElementById('result')!; result.dataset.result = 'failed'; result.textContent = error instanceof Error ? error.stack ?? error.message : String(error) })
