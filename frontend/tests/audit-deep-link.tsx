import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { OverviewDashboard } from '../src/components/Dashboard'
import { AppShell } from '../src/components/ui/AppShell'
import { AuditLogCatalogPage } from '../src/components/AuditLogCatalogPage'
import type { DashboardData, NavigationItem } from '../src/types/erp'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const id = (value: number) => value.toString(16).padStart(24, '0')
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const noop = () => undefined
const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
const columns = Array.from({ length: 30 }, (_, i) => ({ key: `column_${i}`, label: `Cột ${i + 1}`, type: 'TEXT', required: false, order: i * 10 }))
const department = { key: 'department', label: 'Phòng ban', type: 'TEXT', order: 10 }
const date = { key: 'date', label: 'Ngày đề xuất', type: 'DATE', order: 20 }
const priority = { key: 'priority', label: 'Mức độ ưu tiên', type: 'SELECT', order: 30 }
const table = { key: 'items', label: 'Danh sách hạng mục', type: 'TABLE', order: 40, tableConfig: { columns } }
const logs = Array.from({ length: 67 }, (_, index) => {
  const value = 67 - index
  return {
    _id: id(value), occurredAt: '2026-12-18T04:00:00Z', requestId: `audit-navigation-${value}`,
    actor: { fullName: `Người thực hiện ${value}` }, action: 'USER.LOGIN_FAILED',
    resource: { type: 'USER', code: `review-${value}@example.test` }, outcome: value % 2 ? 'FAILED' : 'SUCCESS',
    metadata: { failureReason: 'Mật khẩu không chính xác.' },
    ...(value === 18 ? {
      action: 'EMPLOYEE.UPDATED', actor: { fullName: 'Codex' },
      resource: { type: 'EMPLOYEE', code: `review-${value}@example.test`, name: 'Đỗ Khánh Dũng' },
      metadata: { source: 'authorized-atlas-maintenance', reason: 'Đồng bộ dữ liệu đã xác nhận', failureReason: '' },
    } : {}),
    ...(value === 16 ? {
      action: 'FORM.UPDATED',
      resource: { type: 'FORM_DEFINITION', code: `review-${value}@example.test`, name: 'Đề nghị mua sắm thiết bị' },
      metadata: { changedDefinition: true, failureReason: '' },
      changes: {
        before: { fields: [department, date, priority, table] },
        after: { fields: [{ ...date, order: 10 }, { ...department, order: 20 }, { ...table, order: 30, tableConfig: { columns: columns.map(column => ({ ...column, required: true })) } }] },
      },
    } : {}),
  }
})
const data: DashboardData = {
  profile: { fullName: 'Quản trị kiểm thử' }, activeView: 'SYSTEM',
  hasPersonalSection: false, canCreateRequest: false, metrics: [],
  recentRequests: [], approvalQueue: [], quickForms: [],
  systemSummary: { canViewUsers: false, activeUsers: 0, canViewRoles: false, activeRoles: 0, canViewAudit: true, failedLogins24h: 34 },
  recentAuditEvents: [
    { id: id(17), action: 'USER.LOGIN_FAILED', actor: 'Hoạt động mục tiêu', resourceType: 'USER', resourceCode: 'review-17@example.test', description: 'Đăng nhập thất bại', outcome: 'FAILED', occurredAt: '2026-12-18T04:00:00Z' },
    { id: id(18), action: 'EMPLOYEE.UPDATED', actor: 'Codex', actorDetails: { fullName: 'Codex' }, metadata: { source: 'authorized-atlas-maintenance' }, resourceType: 'EMPLOYEE', resourceName: 'Đỗ Khánh Dũng', description: 'Codex đã bảo trì dữ liệu.', outcome: 'SUCCESS', occurredAt: '2026-12-18T04:00:00Z' },
  ],
}
const navigation: NavigationItem[] = [{ key: 'audit-logs', label: 'Nhật ký hệ thống', section: 'administration' }]
const requests: URLSearchParams[] = []
let deferFocus = false
let finishFocus: (() => void) | undefined
let deferSearch = false
const searchCompletions = new Map<string, (fail?: boolean) => void>()
window.fetch = async (input) => {
  const url = new URL(String(input), location.origin)
  if (!url.pathname.endsWith('/audit-logs')) throw new Error('Unexpected request: ' + url.pathname)
  const params = new URLSearchParams(url.search)
  requests.push(params)
  const search = params.get('search') ?? ''
  const matching = logs.filter((log) => (!params.get('outcome') || log.outcome === params.get('outcome'))
    && (!search || log.resource.code.includes(search)))
  const focusId = params.get('focusId')
  const index = focusId ? matching.findIndex((log) => log._id === focusId) : -1
  const limit = Number(params.get('limit'))
  const page = focusId && index >= 0 ? Math.floor(index / limit) + 1 : Number(params.get('page'))
  const response = () => json({
    data: matching.slice((page - 1) * limit, page * limit),
    pagination: { page, limit, total: matching.length, totalPages: Math.max(1, Math.ceil(matching.length / limit)) },
    ...(focusId ? { focus: { id: focusId, found: index >= 0 } } : {}),
  })
  if (focusId && deferFocus) return new Promise<Response>((resolve) => { finishFocus = () => resolve(response()) })
  if (search && deferSearch) return new Promise<Response>((resolve) => {
    searchCompletions.set(search, (fail = false) => resolve(fail ? new Response('{}', { status: 500 }) : response()))
  })
  return response()
}
const root = createRoot(document.getElementById('root')!)
const settle = (ms = 40) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function waitFor(condition: () => boolean, message = 'Timed out') {
  for (let attempt = 0; attempt < 100; attempt += 1) { if (condition()) return; await settle() }
  check(condition(), message)
}
async function clickText(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === text)
  check(button, 'Missing button ' + text)
  await act(async () => button!.click())
}
const currentPage = () => document.querySelector<HTMLInputElement>('.page-number-input')?.value
const row = (value: number) => document.getElementById(`audit-log-${id(value)}`)
async function focusLink(value: string) {
  await act(async () => {
    history.pushState(null, '', `/audit-logs?auditLogId=${value}`)
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
}
async function enterSearch(value: string) {
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('.catalog-search input')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function assertVisibleAuditText(element: HTMLElement, wrap: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(element)
  const clip = wrap.getBoundingClientRect()
  const lines = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight)
  check(lines.length > 0, 'Expected audit text inside the viewport')
  for (const line of lines) {
    check(line.left >= clip.left - 1 && line.right <= clip.right + 1, 'Audit text was clipped by the table')
    const x = (line.left + line.right) / 2
    const y = Math.min(innerHeight - 1, Math.max(1, (line.top + line.bottom) / 2))
    check(element.contains(document.elementFromPoint(x, y)), 'Audit text was covered by another element')
  }
}

async function checkNarrowAuditTable(collapsed: boolean) {
  const params = new URLSearchParams(location.search)
  params.set('auditLogId', id(16))
  history.replaceState(null, '', `/audit-logs?${params}`)
  await act(async () => root.render(<AppShell sidebar={<div>Điều hướng</div>} topBar={null} isSidebarCollapsed={collapsed}>
    <AuditLogCatalogPage />
  </AppShell>))
  await waitFor(() => Boolean(row(16)?.classList.contains('is-expanded')))
  const target = row(16)!
  const wrap = document.querySelector<HTMLElement>('.audit-log-catalog .data-table-wrap')!
  const sidebar = document.querySelector('.sidebar')!.getBoundingClientRect()
  const main = document.querySelector('.workspace-main')!.getBoundingClientRect()
  check(main.left >= sidebar.right, 'Main content overlaps the sidebar')
  check(document.documentElement.scrollWidth <= document.documentElement.clientWidth, 'Audit page overflows horizontally')
  const toggle = target.querySelector<HTMLButtonElement>('button[aria-expanded]')!
  toggle.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  check(window.scrollX === 0 && wrap.scrollLeft === 0, 'Scrolling to the audit action hid the first columns')
  assertVisibleAuditText(target.querySelector('td:first-child strong')!, wrap)
  assertVisibleAuditText(target.querySelector('.audit-log-entry-sentence')!, wrap)
  const label = document.querySelector<HTMLElement>('.audit-log-change-item strong')!
  label.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  assertVisibleAuditText(label, wrap)
}

async function run() {
  const view = new URLSearchParams(location.search).get('view')
  if (view === 'narrow' || view === 'narrow-collapsed') {
    await checkNarrowAuditTable(view === 'narrow-collapsed')
    return
  }
  if (new URLSearchParams(location.search).get('view') === 'definition') {
    history.replaceState(null, '', '/audit-logs?auditLogId=' + id(16))
    await act(async () => root.render(<AuditLogCatalogPage />))
    await waitFor(() => Boolean(row(16)?.classList.contains('is-expanded')))
    await settle(2800)
    return
  }
  let navigationQuery: Record<string, string> | undefined
  await act(async () => root.render(<OverviewDashboard data={data} navigationItems={navigation} onNavigate={(_, query) => {
    navigationQuery = query
    history.pushState(null, '', '/audit-logs?' + new URLSearchParams(query))
    root.render(<AuditLogCatalogPage />)
  }} onCreateRequest={noop} onOpenRequest={noop} onOpenApproval={noop} />))
  const activity = [...document.querySelectorAll<HTMLButtonElement>('.dashboard-action-row')].find((button) => button.textContent?.includes('review-17@example.test'))
  const maintenanceActivity = [...document.querySelectorAll<HTMLButtonElement>('.dashboard-action-row')].find((button) => button.textContent?.includes('Đỗ Khánh Dũng'))
  check(maintenanceActivity && !/Codex|Hệ thống|Bảo trì dữ liệu/.test(maintenanceActivity.textContent ?? ''), 'Dashboard retained the maintenance actor in its sentence or subtitle')
  check(activity, 'Missing dashboard activity')
  await act(async () => activity!.click())
  await waitFor(() => Boolean(row(17)?.classList.contains('is-highlighted')))
  check(navigationQuery?.auditLogId === id(17), 'Dashboard did not navigate with the audit ID')
  check(currentPage() === '3', 'Target outside the first page did not select page three')
  check(document.querySelectorAll('.audit-log-row').length === 20, 'Deep link reduced the list to one row')
  check(document.querySelector('.pagination-summary')?.textContent?.includes('67'), 'Deep link changed the total count')
  check(row(17)?.querySelector('button')?.getAttribute('aria-expanded') === 'true', 'Target details did not expand')
  check(!document.querySelector('[role="dialog"]'), 'Deep link created an unwanted modal')
  await waitFor(() => { const box = row(17)!.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight })
  document.getElementById('result')!.dataset.phase = 'focused'
  await settle(400)
  check(requests.length === 1, 'Resolving a target caused redundant fetches or reset the page after the search debounce')
  check(!requests[0].get('search') && !requests[0].get('resourceId'), 'Deep link must not filter by the audit ID')
  await settle(2700)
  check(!row(17)?.classList.contains('is-highlighted'), 'Highlight did not expire after 2–3 seconds')
  check(row(17)?.querySelector('button')?.getAttribute('aria-expanded') === 'true', 'Highlight expiry closed the details')

  const maintenanceOriginal = JSON.stringify(logs.find((log) => log._id === id(18)))
  await act(async () => row(18)!.querySelector<HTMLButtonElement>('button')!.click())
  check(row(18)?.querySelector('.audit-log-entry-sentence')?.textContent === 'Đã cập nhật nhân viên "Đỗ Khánh Dũng".', 'Maintenance row retained a performer or extra spaces')
  const details = row(18)!.nextElementSibling!
  const performer = [...details.querySelectorAll('.audit-log-detail-meta > div')].find((item) => item.querySelector('span')?.textContent === 'Người thực hiện')
  check(performer?.querySelector('strong')?.textContent === '—', 'Maintenance details did not show an em dash')
  check(!details.textContent?.includes('Codex'), 'Maintenance details leaked the stored actor name')
  check(JSON.stringify(logs.find((log) => log._id === id(18))) === maintenanceOriginal, 'Presentation changed the stored event')
  const definitionOriginal = JSON.stringify(logs.find(log => log._id === id(16)))
  await act(async () => row(16)!.querySelector<HTMLButtonElement>('button')!.click())
  const definitionDetails = row(16)!.nextElementSibling!
  const definitionScroll = definitionDetails.querySelector<HTMLElement>('.audit-log-change-scroll')!
  check(definitionScroll && definitionScroll.clientHeight <= 360 && definitionScroll.scrollHeight > definitionScroll.clientHeight, 'A large definition audit must use bounded scrolling')
  check(definitionScroll.querySelectorAll('.audit-log-change-item').length === 32, 'Definition audit compared array indexes instead of stable field and column keys')
  check(row(16)?.querySelector('.audit-log-entry-summary')?.textContent?.includes('Xóa 1 trường'), 'Audit row must summarize the actual definition changes')
  check(!definitionScroll.textContent?.includes('Chưa cập nhật'), 'Missing definition properties must use a clear empty value instead of an unsaved-state label')
  check(JSON.stringify(logs.find(log => log._id === id(16))) === definitionOriginal, 'Audit presentation mutated the stored snapshots')
  await act(async () => row(17)!.querySelector<HTMLButtonElement>('button')!.click())

  await clickText('Trước')
  await waitFor(() => currentPage() === '2')
  check(!requests.at(-1)!.get('focusId') && document.querySelectorAll('.audit-log-row').length === 20, 'Manual pagination must return a normal full page')
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Chọn số bản ghi hiển thị"]')!.click())
  await waitFor(() => Boolean(document.querySelector('[role="option"]')))
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((button) => button.textContent?.trim() === '10')!.click())
  await waitFor(() => document.querySelectorAll('.audit-log-row').length === 10 && currentPage() === '1')
  await focusLink(id(5))
  await waitFor(() => currentPage() === '7' && Boolean(row(5)?.classList.contains('is-expanded')))
  check(requests.at(-1)!.get('limit') === '10', 'Following another ID reset the selected page size')

  await clickText('Bộ lọc')
  await waitFor(() => Boolean(document.querySelector('[aria-label="Lọc theo kết quả"]')))
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Lọc theo kết quả"]')!.click())
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((button) => button.textContent?.trim() === 'Thất bại')!.click())
  await waitFor(() => currentPage() === '1' && requests.at(-1)!.get('outcome') === 'FAILED')
  await focusLink(id(5))
  await waitFor(() => currentPage() === '4' && Boolean(row(5)?.classList.contains('is-expanded')))
  check(requests.at(-1)!.get('outcome') === 'FAILED' && document.querySelectorAll('.audit-log-row').length === 4, 'Locating a record discarded filters or neighboring rows')

  await focusLink(id(6))
  await waitFor(() => Boolean(document.querySelector('.toast-error')))
  check(requests.at(-1)!.get('outcome') === 'FAILED' && document.querySelectorAll('.audit-log-row').length === 4, 'An excluded target reset filters or emptied the list')
  await focusLink('invalid-id')
  await waitFor(() => document.querySelector('.toast-error')?.textContent === 'Liên kết nhật ký không hợp lệ.')
  check(!requests.at(-1)!.get('focusId'), 'Invalid URL ID was forwarded to the list API')

  deferFocus = true
  await focusLink(id(65))
  await waitFor(() => Boolean(finishFocus))
  await clickText('Trước')
  await waitFor(() => currentPage() === '3')
  await act(async () => finishFocus!())
  await settle()
  check(currentPage() === '3' && !document.querySelector('.audit-log-row.is-expanded') && !document.querySelector('.audit-log-row.is-highlighted'), 'A late focus response overrode manual navigation')
  check(!document.querySelector('.catalog-refresh-button')?.textContent?.includes('Đang'), 'Cancelled navigation left the list refreshing forever')

  deferFocus = false
  deferSearch = true
  const beforeSearch = requests.length
  await enterSearch('review-17')
  await waitFor(() => searchCompletions.has('review-17'))
  await enterSearch('review-17 ')
  await act(async () => searchCompletions.get('review-17')!())
  await waitFor(() => document.querySelectorAll('.audit-log-row').length === 1 && Boolean(row(17)))
  await settle(350)
  check(requests.length === beforeSearch + 1 && currentPage() === '1', 'Whitespace cancelled the current search or triggered unnecessary API calls')

  await enterSearch('review-19')
  await waitFor(() => searchCompletions.has('review-19'))
  await enterSearch('review-19x')
  await enterSearch('review-19')
  await act(async () => searchCompletions.get('review-19')!())
  await waitFor(() => Boolean(row(19)))
  await settle(350)
  check(requests.at(-1)!.get('search') === 'review-19', 'Typing and reverting before debounce lost the pending result')

  searchCompletions.clear()
  await enterSearch('review-21')
  await waitFor(() => searchCompletions.has('review-21'))
  await enterSearch('review-23')
  await waitFor(() => searchCompletions.has('review-23'))
  await act(async () => searchCompletions.get('review-23')!())
  await waitFor(() => Boolean(row(23)))
  await act(async () => searchCompletions.get('review-21')!(true))
  await settle()
  check(Boolean(row(23)) && document.querySelectorAll('.audit-log-row').length === 1, 'A late failure replaced the latest successful search')

  deferSearch = false
  deferFocus = true
  finishFocus = undefined
  await focusLink(id(23))
  await waitFor(() => Boolean(finishFocus))
  const beforeCancel = requests.length
  await enterSearch(' review-23 ')
  await waitFor(() => requests.length === beforeCancel + 1 && !requests.at(-1)!.get('focusId'))
  await act(async () => finishFocus!())
  await settle(350)
  check(Boolean(row(23)) && !row(23)?.classList.contains('is-expanded') && !row(23)?.classList.contains('is-highlighted'), 'Cancelling a deep link with an unchanged trimmed query did not reload the ordinary list')
}
void run().then(() => {
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'
  result.textContent = 'Passed: dashboard ID navigation, full page three, scroll/expand/2.5s highlight, retained pagination/filters/page size, invalid/missing targets, whitespace/reverted searches and stale list/focus responses.'
}).catch((error: unknown) => {
  const result = document.getElementById('result')!
  result.dataset.result = 'failed'
  result.textContent = String(error)
})
