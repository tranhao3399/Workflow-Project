import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { RequestDetailPage } from '../src/components/requests/RequestDetailPage'
import type { ApprovalHistory } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const id = '64b64b64b64b64b64b64b641'
const actor = '64b64b64b64b64b64b64b642'
type Scenario = 'draft' | 'revision' | 'compose-save' | 'compose-submit' | 'failed-save'
let scenario: Scenario = 'draft'
const snapshot = { id: 'review-form', code: 'REVIEW', name: 'Review form', version: 1, settings: {}, fields: [{ key: 'reason', label: 'Review reason', type: 'TEXT', required: false, order: 1 }] }
const record = () => ({
  id, requestNo: 'REVIEW-000001', title: 'Review save', status: scenario === 'revision' ? 'REVISION_REQUESTED' : 'DRAFT',
  requesterUserId: actor, requesterEmployeeId: actor,
  requesterSnapshot: { fullName: 'Review employee', employeeCode: 'REVIEW', departmentName: 'Review department' },
  formVersion: 1, workflowVersion: 1, formSnapshot: snapshot, workflowSnapshot: { steps: [] }, formData: { reason: 'Initial' },
  availableActions: { canEdit: true, canDelete: true, canSubmit: true }, definitionVersion: { status: 'CURRENT' },
  createdAt: '2026-12-21T03:00:00Z', updatedAt: '2026-12-21T03:00:00Z',
})
const response = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { data } : data), { status, headers: { 'Content-Type': 'application/json' } })
let finishSave: (() => void) | undefined
let sent: { formData: { reason: string } } | undefined
let navigation: string | undefined
let dirty = false
let reviewComments = false
let sentComment: string | undefined
const history: ApprovalHistory[] = [
  { _id: 'created', requestId: id, sequenceNo: 1, action: 'CREATED', actorUserId: actor, actorSnapshot: { fullName: 'Trần Minh Hào' }, occurredAt: '2026-12-23T00:00:00Z', createdAt: '2026-12-23T00:00:00Z' },
  ...[
    { name: 'Trần Minh Hào', code: 'NV-109', department: 'Mua hàng', text: 'Đã kiểm tra hạng mục đề xuất.\nVui lòng bổ sung thông tin giao hàng.' },
    { name: 'Nguyễn Thị Minh Châu '.repeat(3), code: 'NV-110', department: 'Phòng vận hành và quản lý chuỗi cửa hàng '.repeat(3), text: 'NộiDungKhôngCóKhoảngTrắng'.repeat(15) },
    { name: 'Lê Thu Hà', code: undefined, department: undefined, text: 'Đã nhận thông tin.' },
  ].map((item, index): ApprovalHistory => ({ _id: `comment-${index}`, requestId: id, sequenceNo: index + 2, action: 'COMMENTED', actorUserId: actor, actorSnapshot: { fullName: item.name, employeeCode: item.code, departmentName: item.department }, comment: item.text, occurredAt: `2026-12-23T00:0${index + 1}:00Z`, createdAt: `2026-12-23T00:0${index + 1}:00Z` })),
]
window.addEventListener('workflow:unsaved-change', (event) => { dirty = (event as CustomEvent).detail === true })
window.fetch = async (input, options) => {
  const path = new URL(String(input), location.origin).pathname.replace(/^\/api/, '')
  if (path === '/requests/compose/review-form') return response({ defaultTitle: 'Review save', formSnapshot: snapshot, formData: { reason: 'Initial' }, requesterSnapshot: record().requesterSnapshot, systemAutoFillValues: {} })
  if (path === `/requests/${id}/history`) return response(reviewComments ? history : [])
  if (path === `/requests/${id}/comments` && options?.method === 'POST') {
    sentComment = JSON.parse(String(options.body)).comment
    return response({ ...history[1], _id: 'comment-new', sequenceNo: 5, comment: sentComment })
  }
  if ((path === `/requests/${id}` && options?.method === 'PATCH') || (path === '/requests' && options?.method === 'POST')) {
    sent = JSON.parse(String(options?.body))
    const payload = sent
    return new Promise<Response>((resolve) => {
      finishSave = () => resolve(scenario === 'failed-save'
        ? response({ message: 'Không thể lưu phiếu kiểm thử.' }, 500)
        : response({ ...record(), ...payload }))
    })
  }
  if (path === `/requests/${id}`) return response(record())
  throw new Error('Unexpected request ' + path)
}
const root = createRoot(document.getElementById('root')!)
const noop = () => undefined
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
const field = () => document.querySelector<HTMLInputElement>('[data-dynamic-field="reason"] input')!
function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
async function waitFor(condition: () => boolean) {
  for (let i = 0; i < 100; i++) { if (condition()) return; await settle() }
  throw new Error('Timed out: ' + document.body.textContent)
}
async function edit(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function run() {
  const results: unknown[] = []
  for (const next of ['draft', 'revision', 'compose-save', 'compose-submit', 'failed-save'] as Scenario[]) {
    scenario = next
    finishSave = undefined
    navigation = undefined
    sent = undefined
    const compose = scenario.startsWith('compose')
    await act(async () => root.render(<RequestDetailPage key={scenario} requestId={compose ? undefined : id} composeFormId={compose ? 'review-form' : undefined} currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={(target) => { navigation = target }} onNotify={noop} />))
    await waitFor(() => Boolean(field()))
    await edit('Saved version A')
    const label = scenario === 'compose-submit' ? 'Gửi phiếu' : scenario === 'revision' ? 'Lưu thay đổi' : 'Lưu nháp'
    const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === label)
    check(save && !save.disabled, 'Save action must be enabled for ' + scenario)
    await act(async () => save.click())
    await waitFor(() => Boolean(finishSave))
    const card = field().closest<HTMLElement>('.request-detail-form-card')!
    check(card.inert && card.getAttribute('aria-busy') === 'true', 'The whole form must be locked while saving ' + scenario)
    field().focus()
    check(document.activeElement !== field(), 'Inert form must reject keyboard focus for ' + scenario)
    check(sent?.formData.reason === 'Saved version A', 'The captured payload must match the locked input')
    await act(async () => finishSave!())
    await settle()
    check(!card.inert, 'Form must unlock after the operation finishes')
    check(field().value === 'Saved version A', 'Completing the operation must preserve the submitted values')
    if (scenario === 'failed-save') {
      await edit('Retry version B')
      check(dirty && field().value === 'Retry version B', 'A failed save must preserve edits and allow retry')
    } else if (compose) check(navigation === id, 'A composed request must navigate to its saved record')
    else check(!dirty, 'A successful save must clear the dirty flag for the saved values')
    results.push({ scenario, lockedDuringSave: true, submittedValue: sent?.formData.reason, dirtyAfterCompletion: dirty })
  }
  reviewComments = true
  await act(async () => root.render(<RequestDetailPage key="comments-review" requestId={id} currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('.request-timeline')))
  const chatterTab = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.request-chatter-tabs button')].find((button) => button.textContent?.startsWith(text))!
  await act(async () => chatterTab('Bình luận').click())
  check(document.querySelectorAll('.request-comment-item').length === 3, 'The comment tab must retain its complete list')
  for (const item of document.querySelectorAll<HTMLElement>('.request-comment-item')) {
    const name = item.querySelector<HTMLElement>('.request-comment-author strong')!
    const submeta = item.querySelector<HTMLElement>('.request-comment-submeta')
    const body = item.querySelector<HTMLElement>('.request-comment-body')!
    const time = item.querySelector<HTMLElement>('.request-comment-time')!
    const content = item.querySelector<HTMLElement>('.request-comment-content')!
    check(getComputedStyle(name).fontWeight === '600' && getComputedStyle(name).fontSize === '13px', 'Comment names must be semibold without changing font size')
    if (submeta) check(submeta.getBoundingClientRect().top >= name.getBoundingClientRect().bottom && getComputedStyle(submeta).color !== getComputedStyle(name).color, 'Employee code and department belong on a separate neutral line')
    check(!time.querySelector('svg') && time.getAttribute('datetime'), 'Time remains semantic text without a decorative clock')
    check(Math.abs(time.getBoundingClientRect().right - content.getBoundingClientRect().right) < 2, 'Time must stay aligned to the right of the comment content')
    check(Math.abs(time.getBoundingClientRect().top - name.getBoundingClientRect().top) < 2, 'Time stays on the first line of the name, including wrapped names')
    check(getComputedStyle(body).borderTopWidth === '0px' && getComputedStyle(body).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(body).paddingTop === '0px', 'Comments must read naturally without a separate bubble')
    check(body.scrollWidth <= body.clientWidth + 1 && content.scrollWidth <= content.clientWidth + 1, 'Long names, departments and comment text must wrap inside their content area')
  }
  const checkSeparators = () => {
    const comments = [...document.querySelectorAll<HTMLElement>('.request-comment-item')]
    check(comments.every((item, index) => getComputedStyle(item).borderBottomWidth === (index === comments.length - 1 ? '0px' : '1px')), 'Each comment has a thin separator except the last one')
  }
  checkSeparators()
  check(document.documentElement.scrollWidth <= innerWidth + 1, 'Comment layout must not cause document overflow')
  const input = document.querySelector<HTMLTextAreaElement>('.request-comment-box textarea')!
  const send = document.querySelector<HTMLButtonElement>('.request-comment-box-actions button')!
  check(send.disabled, 'Empty comments still cannot be sent')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '  Đã xác nhận thông tin.  ')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  check(!send.disabled, 'Typing a comment enables the existing send action')
  await act(async () => send.click())
  await waitFor(() => document.querySelectorAll('.request-comment-item').length === 4)
  check(sentComment === 'Đã xác nhận thông tin.' && input.value === '' && send.disabled, 'Sending retains the existing payload, clears the input and updates the comment list')
  checkSeparators()
  await act(async () => chatterTab('Lịch sử').click())
  check(document.querySelectorAll('.request-timeline > li').length === 1 && !document.querySelector('.request-comment-list'), 'History remains separate and unchanged')
  await act(async () => chatterTab('Bình luận').click())
  check(document.querySelectorAll('.request-comment-item').length === 4, 'Switching tabs preserves the submitted comment')
  results.push({ scenario: 'comments-layout-send-and-history-tabs', viewport: { width: innerWidth, height: innerHeight }, passed: true })
  const target = document.getElementById('result')!
  target.dataset.result = 'passed'
  target.textContent = JSON.stringify(results, null, 2)
}
void run().catch((error: unknown) => {
  const target = document.getElementById('result')!
  target.dataset.result = 'failed'
  target.textContent = error instanceof Error ? error.stack ?? error.message : String(error)
})
