import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { ApprovalInboxPage } from '../src/components/approvals/ApprovalInboxPage'
import type { ApprovalTask } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
document.getElementById('root')!.style.cssText = 'margin-left:245px;padding:32px;min-width:0'
const root = createRoot(document.getElementById('root')!)
const result = document.getElementById('result')!
const screenshotScope = new URLSearchParams(location.search).get('view') === 'pending' ? 'pending' : 'processed'
const queries: URL[] = []
let opened: string[] = []
const time = '2026-12-24T10:30:00Z'
const logisticsId = '507f1f77bcf86cd799439011'
const financeId = '507f1f77bcf86cd799439012'
const logisticsName = 'Vận hành chuỗi cửa hàng và Logistics'
const task = (id: string, status: ApprovalTask['status'], extra: Partial<ApprovalTask> = {}): ApprovalTask => ({
  id, requestId: `request-${id}`, stepKey: 'MANAGER', stepName: 'Quản lý trực tiếp phê duyệt', stepRunNo: 2, revisionRound: 1,
  assigneeUserId: 'viewer', assigneeSnapshot: { fullName: 'Người duyệt' }, approvalMode: 'ANY', requiredApprovals: 1,
  status, assignedAt: time, isOverdue: false,
  request: { requestNo: `DE_NGHI_MUA_SAM-00000${id}`, title: 'Đề nghị mua sắm vật phẩm trang trí cuối năm', requesterSnapshot: { fullName: 'Trần Thanh Hải', employeeCode: 'NV-087', departmentId: id === '6' ? financeId : logisticsId, departmentName: id === '6' ? 'Kế toán' : logisticsName } } as ApprovalTask['request'],
  ...extra,
})
const pending = [task('1', 'PENDING', { dueAt: time, isOverdue: true }), task('2', 'PENDING')]
const processed = [task('3', 'CANCELLED', { processingResult: 'REASSIGNED', actedAt: time }), task('4', 'REVISION_REQUESTED', { processingResult: 'REVISION_REQUESTED', actedAt: time }), task('5', 'REJECTED', { processingResult: 'REJECTED', actedAt: time }), task('6', 'APPROVED', { processingResult: 'APPROVED', actedAt: time })]
let delayInboxResponses = false
const deferred: Array<{ scope: string | null; release: () => void }> = []
window.fetch = async input => {
  const url = new URL(String(input), location.origin)
  if (url.pathname.endsWith('/inbox/departments')) {
    return Response.json({ data: [{ id: logisticsId, name: logisticsName }, ...(url.searchParams.get('scope') === 'processed' ? [{ id: financeId, name: 'Kế toán' }] : [])] })
  }
  queries.push(url)
  let rows = url.searchParams.get('scope') === 'processed' ? processed : pending
  if (url.searchParams.has('status')) rows = rows.filter(row => row.status === url.searchParams.get('status'))
  if (url.searchParams.has('departmentId')) rows = rows.filter(row => row.request?.requesterSnapshot.departmentId === url.searchParams.get('departmentId'))
  if (url.searchParams.get('search') === 'none') rows = []
  if (delayInboxResponses) await new Promise<void>(release => deferred.push({ scope: url.searchParams.get('scope'), release }))
  return new Response(JSON.stringify({ data: rows, pagination: { page: 1, limit: 10, total: rows.length, totalPages: 1 } }), { headers: { 'Content-Type': 'application/json' } })
}
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message) }
const settle = (ms = 30) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
async function waitFor(predicate: () => boolean) { for (let i = 0; i < 100; i++) { if (predicate()) return; await settle() }; throw new Error('Timed out waiting for approval inbox') }
const table = () => document.querySelector<HTMLTableElement>('.approval-inbox-table')!
const rows = () => [...document.querySelectorAll<HTMLTableRowElement>('.approval-inbox-table tbody > tr.approval-inbox-row')]
const tabs = () => [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
function assertLayout() {
  check(document.documentElement.scrollWidth <= innerWidth, 'Only the table wrapper may scroll horizontally')
  check(getComputedStyle(table().querySelector('.approval-task-time')!).fontVariantNumeric === 'tabular-nums', 'Dates must use tabular numerals')
  const step = rows()[0].cells[3]
  check(!step.querySelector('strong') && Number(getComputedStyle(step).fontWeight) < 600, 'Approval step must use regular weight')
  const wrap = table().parentElement!
  check(wrap.scrollWidth >= wrap.clientWidth, 'Table must preserve readable columns')
  if (wrap.clientWidth >= parseFloat(table().style.minWidth)) check(wrap.scrollWidth === wrap.clientWidth, 'Approval table should fill a wide wrapper without horizontal scrolling')
  const headers = [...table().querySelectorAll<HTMLTableCellElement>('thead th')]
  const ratios = headers.length === 6 ? [19, 23, 20, 14, 12, 12] : [19, 30, 22, 15, 14]
  const tableWidth = table().getBoundingClientRect().width
  headers.forEach((header, index) => {
    const rect = header.getBoundingClientRect()
    check(Math.abs(rect.width / tableWidth * 100 - ratios[index]) < 0.15, 'Use proportional column widths for the current tab')
    for (const row of rows()) {
      const cell = row.cells[index], body = cell.getBoundingClientRect()
      check(Math.abs(rect.left - body.left) < 1 && Math.abs(rect.width - body.width) < 1, 'Headers and data must stay aligned')
      check(getComputedStyle(header).textAlign === 'left' && getComputedStyle(cell).textAlign === 'left', 'Keep column headings and content left-aligned')
      check(getComputedStyle(cell).verticalAlign === 'middle', 'Center every cell vertically')
      const padding = Number.parseFloat(getComputedStyle(cell).paddingLeft)
      check(padding >= 12 && padding <= 16, 'Keep consistent horizontal cell padding')
    }
  })
  for (const row of rows()) {
    const code = row.cells[0].querySelector<HTMLButtonElement>('.master-code-link')!
    check(code.getBoundingClientRect().right <= row.cells[1].getBoundingClientRect().left - 12, 'Keep request codes away from the title column')
    check(code.title === code.textContent, 'Preserve the complete request code in a tooltip')
    const name = row.cells[2].querySelector('strong')!
    check(getComputedStyle(name).whiteSpace === 'nowrap' && !row.cells[2].querySelector('[title], [tabindex]'), 'Keep sender names on one line without a tooltip')
    const department = row.cells[2].querySelector('small')!
    check(department.textContent === logisticsName || department.textContent === 'Kế toán', 'Show the department instead of employee code')
    check(department.getBoundingClientRect().top >= name.getBoundingClientRect().bottom, 'Show the department below the sender name')
    if (innerWidth >= 1366) check(department.scrollWidth <= department.clientWidth, 'Show the full department when the column is wide enough')
    const overdue = row.querySelector<HTMLElement>('.approval-overdue-badge')
    if (overdue) check(overdue.getBoundingClientRect().top >= row.querySelector('.approval-task-time > span')!.getBoundingClientRect().bottom, 'Keep the compact overdue badge below the deadline')
  }
  check([...table().querySelectorAll<HTMLElement>('.status-badge')].every(badge => badge.getBoundingClientRect().right <= badge.parentElement!.getBoundingClientRect().right), 'Result badges must stay inside their cells')
  for (const badge of table().querySelectorAll<HTMLElement>('.status-badge')) {
    const cell = badge.parentElement!
    check(Math.abs(badge.getBoundingClientRect().left - cell.getBoundingClientRect().left - Number.parseFloat(getComputedStyle(cell).paddingLeft)) < 1, 'Align result badges with their column heading')
  }
  if (wrap.scrollWidth > wrap.clientWidth) {
    wrap.scrollLeft = wrap.scrollWidth
    check(rows()[0].cells[ratios.length - 1].getBoundingClientRect().right <= wrap.getBoundingClientRect().right + 1, 'Horizontal scrolling must reach the last column')
    wrap.scrollLeft = 0
  }
}
async function run() {
  history.replaceState(null, '', '/approval-inbox')
  await act(async () => root.render(<ApprovalInboxPage onOpenRequest={(...args) => { opened = args.filter((value): value is string => Boolean(value)) }} />))
  await waitFor(() => rows().length === 2)
  check(table().querySelectorAll('thead th').length === 5, 'Pending tab has five data columns')
  check(!table().querySelector('tbody .status-badge'), 'Pending rows must not repeat task status')
  check(table().querySelectorAll('thead th')[3].textContent?.includes('Bước phê duyệt'), 'Use the approval step label')
  check(queries.at(-1)?.searchParams.get('sortBy') === 'dueAt' && queries.at(-1)?.searchParams.get('sortOrder') === 'asc', 'Pending defaults must request deadlines ascending')
  check(rows()[0].cells[4].textContent?.includes('Quá hạn'), 'Keep deadline and overdue marker')
  assertLayout()
  await act(async () => rows()[0].cells[1].click())
  check(opened.length === 0, 'Title must not navigate')
  await act(async () => rows()[0].querySelector<HTMLButtonElement>('.master-code-link')!.click())
  check(opened.join(',') === 'request-1,1', 'Request code must navigate with the matching task ID')
  delayInboxResponses = true
  await act(async () => tabs()[1].click())
  check(rows().length === 0 && document.querySelector('.loading-state'), 'Switching to processed must hide pending rows while its API response is delayed')
  await act(async () => tabs()[0].click())
  check(rows().length === 0 && document.querySelector('.loading-state'), 'Switching back must keep the loading state until the new response arrives')
  await act(async () => tabs()[1].click())
  check(deferred.map(request => request.scope).join('|') === 'processed|pending|processed', 'Load the selected scope on each switch')
  await act(async () => deferred[0].release())
  check(rows().length === 0 && document.querySelector('.loading-state'), 'An older processed response must not end the latest processed load')
  await act(async () => deferred[2].release())
  await waitFor(() => rows().length === 4)
  await act(async () => deferred[1].release())
  check(rows().length === 4 && rows().every(row => row.cells[4].textContent !== '—'), 'A late pending response must not replace processed rows and their handled times')
  delayInboxResponses = false
  check(queries.at(-1)?.searchParams.get('sortBy') === 'actedAt' && queries.at(-1)?.searchParams.get('sortOrder') === 'desc', 'Processed defaults must request most recent actions first')
  check(table().querySelectorAll('thead th').length === 6, 'Processed tab has six data columns')
  check([...table().querySelectorAll('.status-badge')].map(badge => badge.textContent).join('|') === 'Đã chuyển người duyệt|Yêu cầu bổ sung|Đã từ chối|Đã phê duyệt', 'Show four distinct personal outcomes')
  check(new Set([...table().querySelectorAll('.status-badge')].map(badge => getComputedStyle(badge).backgroundColor)).size === 4, 'Outcomes must retain blue, amber, red and green semantic colors')
  assertLayout()
  await act(async () => document.querySelector<HTMLButtonElement>('.filter-trigger')!.click())
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Lọc kết quả xử lý"]')!.click())
  const options = [...document.querySelectorAll<HTMLButtonElement>('[role="listbox"][aria-label="Lọc kết quả xử lý"] [role="option"]')]
  check(options.map(option => option.textContent).join('|') === 'Tất cả kết quả|Đã phê duyệt|Đã từ chối|Yêu cầu bổ sung|Đã chuyển người duyệt', 'Show the required result labels in order')
  const transferOption = options.at(-1)!
  check(transferOption, 'Processed filter must include transfers')
  await act(async () => transferOption.click())
  await waitFor(() => rows().length === 1)
  check(queries.at(-1)?.searchParams.get('status') === 'CANCELLED', 'Transfer filter must reach the supported API status query')
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Lọc theo phòng ban"]')!.click())
  const departmentSearch = document.querySelector<HTMLInputElement>('[aria-label="Tìm phòng ban"]')!
  check(departmentSearch, 'The department dropdown has a search field')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(departmentSearch, 'ke toan')
    departmentSearch.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const matchingDepartments = [...document.querySelectorAll<HTMLButtonElement>('[role="listbox"][aria-label="Lọc theo phòng ban"] [role="option"]')]
  check(matchingDepartments.length === 1 && matchingDepartments[0].textContent === 'Kế toán', 'Find Vietnamese department names without accents')
  await act(async () => matchingDepartments[0].click())
  await waitFor(() => Boolean(document.querySelector('.table-empty-row')))
  check(queries.at(-1)?.searchParams.get('departmentId') === financeId && queries.at(-1)?.searchParams.get('status') === 'CANCELLED', 'Send both filters to the server')
  check(document.querySelector('.filter-count-badge')?.textContent === '2', 'Count both active filters')
  await act(async () => document.querySelector<HTMLButtonElement>('.catalog-clear-filters-button')!.click())
  await waitFor(() => rows().length === 4)
  check(!queries.at(-1)?.searchParams.has('departmentId'), 'Clear the department filter')
  check(document.querySelector('.pagination-summary')?.textContent?.includes('phiếu') || document.querySelector('.table-pagination')?.textContent?.includes('phiếu'), 'Keep unique-request pagination units')
  for (const [scope, count] of [['pending', 5], ['processed', 6]] as const) {
    await act(async () => root.render(null))
    history.replaceState(null, '', `/approval-inbox?scope=${scope}&search=none`)
    await act(async () => root.render(<ApprovalInboxPage onOpenRequest={() => undefined} />))
    await waitFor(() => Boolean(document.querySelector('.table-empty-row')))
    check(document.querySelector<HTMLTableCellElement>('.table-empty-row td')?.colSpan === count, 'Empty state must span the current columns')
  }
  // Leave the requested tab visible for screenshots.
  await act(async () => root.render(null))
  history.replaceState(null, '', `/approval-inbox?scope=${screenshotScope}`)
  await act(async () => root.render(<ApprovalInboxPage onOpenRequest={() => undefined} />))
  await waitFor(() => rows().length === (screenshotScope === 'pending' ? 2 : 4))
  assertLayout()
  result.dataset.result = 'passed'
  result.textContent = JSON.stringify({ width: innerWidth, scope: screenshotScope, checks: ['proportional-columns-and-alignment', 'sender-and-code-layout', 'semantic-outcomes', 'default-sort', 'transfer-filter', 'code-navigation', 'empty-states', 'responsive-overflow', 'delayed-and-out-of-order-tab-responses'] })
}
run().catch(error => { result.dataset.result = 'failed'; result.textContent = String(error.stack ?? error) })
