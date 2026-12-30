import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ReassignTaskDialog } from '../src/components/requests/ReassignTaskDialog'
import type { ApprovalReassignCandidate } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const root = createRoot(document.getElementById('root')!)
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const people: ApprovalReassignCandidate[] = Array.from({ length: 18 }, (_, i) => ({ id: `user-${i}`, userId: `user-${i}`, employeeId: `employee-${i}`, fullName: i === 0 ? 'Người nhận với họ tên dài '.repeat(4) : `Người nhận ${String(i).padStart(2, '0')}`, employeeCode: `NV-${String(i).padStart(3, '0')}`, positionName: i === 0 ? 'ChứcDanhDàiKhôngCóKhoảngTrắng'.repeat(8) : 'Chuyên viên', departmentName: 'Mua hàng và vận hành chuỗi cửa hàng', isSamePosition: false, isSameDepartment: i === 0 }))
let data = people
let status = 200
let finish: (() => void) | undefined
let selected: { userId: string; reason: string } | undefined
const forbiddenMessage = 'Tài khoản hoặc hồ sơ nhân viên không còn đủ điều kiện xử lý tác vụ này.'
let completeStaleFetch: (() => void) | undefined
window.fetch = async (input) => {
  const response = () => new Response(JSON.stringify(status === 200 ? { data } : status === 403
    ? { code: 'APPROVER_UNAVAILABLE', message: forbiddenMessage }
    : { message: 'Không tải được danh sách' }), { status, headers: { 'Content-Type': 'application/json' } })
  if (String(input).includes('/slow-task/')) {
    const success = response()
    return new Promise<Response>((resolve) => { completeStaleFetch = () => resolve(success) })
  }
  return response()
}
export function Harness({ taskId = 'task' }: { taskId?: string }) {
  const [open, setOpen] = useState(true)
  const [busy, setBusy] = useState(false)
  return <main>{open ? <ReassignTaskDialog taskId={taskId} stepName="Quản lý phê duyệt" isSubmitting={busy} onCancel={() => setOpen(false)} onConfirm={(userId, reason) => { selected = { userId, reason }; setBusy(true); finish = () => { setBusy(false); setOpen(false) } }} /> : <button type="button" onClick={() => setOpen(true)}>Mở lại</button>}</main>
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 35)) })
async function waitFor(condition: () => boolean, message: string) {
  for (let i = 0; i < 70 && !condition(); i++) await settle()
  check(condition(), message)
}
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const group = () => document.querySelector<HTMLElement>('[role="radiogroup"]')!
const rows = () => [...document.querySelectorAll<HTMLLabelElement>('.reassign-candidate-item')]
const confirm = () => document.querySelector<HTMLButtonElement>('.modal-actions .primary-button')!
const evidence: string[] = []
async function run() {
  await act(async () => root.render(<Harness key="many" />))
  await waitFor(() => rows().length === 18, 'Eligible people must load')
  check(document.querySelector('h2')?.textContent === 'Chuyển giao phê duyệt', 'Keep the dialog title')
  check(document.querySelector('.reassign-dialog-subtitle')?.textContent?.trim() === 'Bước hiện tại: Quản lý phê duyệt', 'Subtitle must show only the current step')
  check(document.querySelector('label[for="reassign-recipient-search"]')?.textContent?.includes('Người nhận chuyển giao'), 'Search must have the recipient label')
  check(!document.querySelector('[role="alert"]') && confirm().disabled, 'No initial validation and no confirmation before required values')
  check(group().scrollHeight > group().clientHeight && getComputedStyle(group()).overflowY === 'auto', 'Long recipient list scrolls independently')
  const name = rows()[0].querySelector('strong')!
  const meta = rows()[0].querySelector<HTMLElement>('.reassign-candidate-meta')!
  check(name.textContent === people[0].fullName && meta.textContent?.includes(people[0].positionName!), 'Long identity text must remain intact')
  check(meta.scrollWidth <= meta.clientWidth + 1 && name.scrollWidth <= name.clientWidth + 1, 'Long names and positions must wrap inside the row')
  const code = rows()[0].querySelector<HTMLElement>('.reassign-candidate-code')!
  check(getComputedStyle(code).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(code).padding === '0px', 'Employee code must be secondary text without badge background')
  const before = getComputedStyle(rows()[1]).backgroundColor
  await act(async () => rows()[1].click())
  await waitFor(() => document.querySelectorAll('input[type="radio"]:checked').length === 1 && getComputedStyle(rows()[1]).backgroundColor !== before, 'Clicking a full row selects its single native radio and highlights it')
  await act(async () => rows()[2].click())
  check(document.querySelectorAll('input[type="radio"]:checked').length === 1 && rows()[2].classList.contains('is-selected'), 'Selecting a second person clears the first selection')
  const reason = document.querySelector<HTMLTextAreaElement>('textarea')!
  await type(reason, '   ')
  check(confirm().disabled, 'Whitespace-only reason must keep confirmation disabled')
  await type(reason, '  Đi công tác  ')
  check(!confirm().disabled, 'A selected recipient and valid reason enable confirmation')
  evidence.push('PASS: title/step/label; no initial error; native single selection, long text, code styling and required reason.')
  const search = document.getElementById('reassign-recipient-search') as HTMLInputElement
  await type(search, 'NV-009')
  check(rows().length === 1 && rows()[0].textContent?.includes('NV-009'), 'Search must preserve employee-code filtering')
  await type(search, 'NoMatchingRecipient')
  check(rows().length === 0 && group().textContent?.includes('Không tìm thấy nhân viên phù hợp'), 'Search empty state must be visible')
  await act(async () => document.querySelector<HTMLButtonElement>('.reassign-search-clear')!.click())
  check(rows().length === 18, 'Clearing search must restore all eligible people')
  await act(async () => { rows().at(-1)!.scrollIntoView({ block: 'nearest' }) })
  check(group().scrollTop > 0, 'Last recipient must remain reachable by list scrolling')
  await act(async () => confirm().click())
  check(selected?.userId === 'user-2' && selected.reason === 'Đi công tác', 'Submission must use the chosen user and trimmed existing callback contract')
  check(confirm().disabled && confirm().textContent?.includes('Đang chuyển giao'), 'Submitting state must show loading')
  check(reason.disabled && [...document.querySelectorAll<HTMLInputElement>('input')].every(input => input.disabled) && document.querySelector<HTMLButtonElement>('.modal-actions .secondary-button')!.disabled, 'Inputs, radios and cancel disable while submitting')
  await act(async () => finish!())
  await act(async () => document.querySelector<HTMLButtonElement>('main > button')!.click())
  await waitFor(() => rows().length === 18, 'Reopening must reload the same eligible source')
  check(!document.querySelector('input[type="radio"]:checked') && document.querySelector<HTMLTextAreaElement>('textarea')!.value === '' && !document.querySelector('[role="alert"]'), 'Reopening must reset selection, reason and validation')
  evidence.push('PASS: search/clear, no results, last recipient reachable, loading lock and reset on reopen.')
  data = []
  await act(async () => root.render(<Harness key="empty" />))
  await waitFor(() => Boolean(group().textContent?.includes('Không có người nhận chuyển giao phù hợp')), 'Empty eligibility state must display')
  check(confirm().disabled, 'Empty eligibility must not enable confirmation')
  status = 500
  await act(async () => root.render(<Harness key="error" />))
  await waitFor(() => Boolean(document.querySelector('.reassign-empty-state.is-error')), 'Retryable error must remain visible')
  status = 200
  data = people.slice(0, 4)
  await act(async () => document.querySelector<HTMLButtonElement>('.reassign-empty-state button')!.click())
  await waitFor(() => rows().length === 4, 'Retry must load server-provided eligible people')
  check(document.documentElement.scrollWidth <= innerWidth, 'Dialog must not overflow viewport width')
  evidence.push('PASS: empty candidates, recoverable load error/retry and responsive width.')
  await act(async () => rows()[0].click())
  await type(document.querySelector<HTMLTextAreaElement>('textarea')!, 'Lý do hợp lệ')
  check(!confirm().disabled, 'Previous selection must have been actionable')
  await act(async () => root.render(<Harness key="error" taskId="slow-task" />))
  await waitFor(() => Boolean(completeStaleFetch), 'Start a pending request for the previous task')
  status = 403
  await act(async () => root.render(<Harness key="error" taskId="denied-task" />))
  await waitFor(() => group().querySelector('[role="alert"]')?.textContent === forbiddenMessage, 'Show backend permission denial')
  await act(async () => completeStaleFetch!())
  check(rows().length === 0 && !document.querySelector('.reassign-scope-pills'), 'A stale successful response must not expose recipients or counts after the 403')
  check(confirm().disabled && !group().querySelector('button'), 'A 403 clears the selection and removes the retry action')
  evidence.push('PASS: 403 APPROVER_UNAVAILABLE hides stale recipients, disables confirmation and ignores late success.')
}
void run().then(() => { document.getElementById('result')!.dataset.result = 'passed'; document.getElementById('result')!.textContent = evidence.join('\n') }).catch(cause => { document.getElementById('result')!.dataset.result = 'failed'; document.getElementById('result')!.textContent = evidence.concat(String(cause)).join('\n') })
