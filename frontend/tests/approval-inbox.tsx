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
const queries: URL[] = []
let opened: string[] = []
const time = '2026-12-24T10:30:00Z'
const task = (id: string, status: ApprovalTask['status'], extra: Partial<ApprovalTask> = {}): ApprovalTask => ({
  id, requestId: `request-${id}`, stepKey: 'MANAGER', stepName: 'Quản lý trực tiếp phê duyệt', stepRunNo: 2, revisionRound: 1,
  assigneeUserId: 'viewer', assigneeSnapshot: { fullName: 'Người duyệt' }, approvalMode: 'ANY', requiredApprovals: 1,
  status, assignedAt: time, isOverdue: false,
  request: { requestNo: `DE_NGHI_MUA_SAM-00000${id}`, title: 'Đề nghị mua sắm vật phẩm trang trí cuối năm', requesterSnapshot: { fullName: 'Trần Thanh Hải', employeeCode: 'NV-087', departmentName: 'Vận hành chuỗi cửa hàng và Logistics' } } as ApprovalTask['request'],
  ...extra,
})
const pending = [task('1', 'PENDING', { dueAt: time, isOverdue: true }), task('2', 'PENDING')]
const processed = [task('3', 'CANCELLED', { processingResult: 'REASSIGNED', actedAt: time }), task('4', 'REVISION_REQUESTED', { processingResult: 'REVISION_REQUESTED', actedAt: time }), task('5', 'REJECTED', { processingResult: 'REJECTED', actedAt: time }), task('6', 'APPROVED', { processingResult: 'APPROVED', actedAt: time })]
window.fetch = async input => {
  const url = new URL(String(input), location.origin)
  queries.push(url)
  let rows = url.searchParams.get('scope') === 'processed' ? processed : pending
  if (url.searchParams.has('status')) rows = rows.filter(row => row.status === url.searchParams.get('status'))
  if (url.searchParams.get('search') === 'none') rows = []
  return new Response(JSON.stringify({ data: rows, pagination: { page: 1, limit: 10, total: rows.length, totalPages: 1 } }), { headers: { 'Content-Type': 'application/json' } })
}
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message) }
const settle = (ms = 30) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
async function waitFor(predicate: () => boolean) { for (let i = 0; i < 100; i++) { if (predicate()) return; await settle() }; throw new Error('Timed out waiting for approval inbox') }
const table = () => document.querySelector<HTMLTableElement>('.approval-inbox-table')!
const rows = () => [...document.querySelectorAll<HTMLTableRowElement>('.approval-inbox-table tbody > tr.approval-inbox-row')]
const tabs = () => [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
function firstColumns() { return [...table().querySelectorAll<HTMLElement>('thead th')].slice(0, 5).map(cell => ({ width: cell.getBoundingClientRect().width, left: cell.getBoundingClientRect().left - table().getBoundingClientRect().left })) }
function assertLayout() {
  check(document.documentElement.scrollWidth <= innerWidth, 'Only the table wrapper may scroll horizontally')
  check(getComputedStyle(table().querySelector('.approval-task-time')!).fontVariantNumeric === 'tabular-nums', 'Dates must use tabular numerals')
  const step = rows()[0].cells[4]
  check(!step.querySelector('strong') && Number(getComputedStyle(step).fontWeight) < 600, 'Approval step must use regular weight')
  const wrap = table().parentElement!
  check(wrap.scrollWidth >= wrap.clientWidth, 'Table must preserve readable columns')
  check([...table().querySelectorAll<HTMLElement>('.status-badge')].every(badge => badge.getBoundingClientRect().right <= badge.parentElement!.getBoundingClientRect().right), 'Result badges must stay inside their cells')
}
async function run() {
  history.replaceState(null, '', '/approval-inbox')
  await act(async () => root.render(<ApprovalInboxPage onOpenRequest={(...args) => { opened = args.filter((value): value is string => Boolean(value)) }} />))
  await waitFor(() => rows().length === 2)
  check(table().querySelectorAll('thead th').length === 6, 'Pending tab must not repeat a status column')
  check(!table().querySelector('tbody .status-badge'), 'Pending rows must not repeat task status')
  check(table().querySelectorAll('thead th')[4].textContent?.includes('Bước phê duyệt'), 'Use the approval step label')
  check(queries.at(-1)?.searchParams.get('sortBy') === 'dueAt' && queries.at(-1)?.searchParams.get('sortOrder') === 'asc', 'Pending defaults must request deadlines ascending')
  check(rows()[0].cells[5].textContent?.includes('Quá hạn'), 'Keep deadline and overdue marker')
  const before = firstColumns()
  assertLayout()
  await act(async () => rows()[0].cells[1].click())
  check(opened.length === 0, 'Title must not navigate')
  await act(async () => rows()[0].querySelector<HTMLButtonElement>('.master-code-link')!.click())
  check(opened.join(',') === 'request-1,1', 'Request code must navigate with the matching task ID')
  await act(async () => tabs()[1].click())
  await waitFor(() => rows().length === 4)
  const after = firstColumns()
  check(before.every((cell, i) => Math.abs(cell.width - after[i].width) < 1 && Math.abs(cell.left - after[i].left) < 1), 'First five columns must align across tabs')
  check(queries.at(-1)?.searchParams.get('sortBy') === 'actedAt' && queries.at(-1)?.searchParams.get('sortOrder') === 'desc', 'Processed defaults must request most recent actions first')
  check(table().querySelectorAll('thead th').length === 7, 'Keep all processed columns')
  check([...table().querySelectorAll('.status-badge')].map(badge => badge.textContent).join('|') === 'Đã chuyển giao|Đã yêu cầu bổ sung|Đã từ chối|Đã phê duyệt', 'Show four distinct personal outcomes')
  check(new Set([...table().querySelectorAll('.status-badge')].map(badge => getComputedStyle(badge).backgroundColor)).size === 4, 'Outcomes must retain blue, amber, red and green semantic colors')
  assertLayout()
  await act(async () => document.querySelector<HTMLButtonElement>('.filter-trigger')!.click())
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Lọc kết quả xử lý"]')!.click())
  const transferOption = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(option => option.textContent === 'Đã chuyển giao')!
  check(transferOption, 'Processed filter must include transfers')
  await act(async () => transferOption.click())
  await waitFor(() => rows().length === 1)
  check(queries.at(-1)?.searchParams.get('status') === 'CANCELLED', 'Transfer filter must reach the supported API status query')
  check(document.querySelector('.pagination-summary')?.textContent?.includes('phiếu') || document.querySelector('.table-pagination')?.textContent?.includes('phiếu'), 'Keep unique-request pagination units')
  for (const [scope, count] of [['pending', 6], ['processed', 7]] as const) {
    await act(async () => root.render(null))
    history.replaceState(null, '', `/approval-inbox?scope=${scope}&search=none`)
    await act(async () => root.render(<ApprovalInboxPage onOpenRequest={() => undefined} />))
    await waitFor(() => Boolean(document.querySelector('.table-empty-row')))
    check(document.querySelector<HTMLTableCellElement>('.table-empty-row td')?.colSpan === count, 'Empty state must span the current columns')
  }
  // Leave the full processed table visible for visual inspection.
  await act(async () => root.render(null))
  history.replaceState(null, '', '/approval-inbox?scope=processed')
  await act(async () => root.render(<ApprovalInboxPage onOpenRequest={() => undefined} />))
  await waitFor(() => rows().length === 4)
  result.dataset.result = 'passed'
  result.textContent = JSON.stringify({ width: innerWidth, checks: ['columns-and-alignment', 'semantic-outcomes', 'default-sort', 'transfer-filter', 'code-navigation', 'empty-states', 'responsive-overflow'] })
}
run().catch(error => { result.dataset.result = 'failed'; result.textContent = String(error.stack ?? error) })
