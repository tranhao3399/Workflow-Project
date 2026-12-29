import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { RequestDetailPage } from '../src/components/requests/RequestDetailPage'
import { DynamicFormRenderer, type DynamicFormRendererHandle } from '../src/components/dynamic-form'
import { NotificationCenterPage } from '../src/components/notifications/NotificationCenterPage'
import { Workspace } from '../src/components/Workspace'
import { AnimateUIProvider } from '@animate-ui/react/provider'
import { TopBar } from '../src/components/ui/TopBar'
import { resolveNotificationTarget } from '../src/utils/notification-target'
import type { AuthUser } from '../src/types/auth'
import type { NotificationRecord, SystemNotification } from '../src/types/notifications'
import type { ApprovalHistory, FormDefinitionSnapshot, Request as RequestRecord, RequestStatus, WorkflowStep } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const id = '64b64b64b64b64b64b64b641'
const actor = '64b64b64b64b64b64b64b642'
type Scenario = 'draft' | 'revision' | 'compose-save' | 'compose-submit' | 'failed-save'
let scenario: Scenario = 'draft'
let commentAccess = true
let detailOverride: Partial<RequestRecord> = {}
let historyOverride: ApprovalHistory[] | undefined
let composeSnapshotOverride: FormDefinitionSnapshot | undefined
let submissionDateCase: 'local' | 'server' | 'draft-midnight' | 'revision-date' | undefined
let submissionAttempts: Array<Record<string, unknown>> = []
const inactiveRequestActions = {
  canEdit: false, canSubmit: false, canResubmit: false, canApprove: false, canReject: false,
  canRequestRevision: false, canDelete: false, canComment: false, canRecreate: false,
}
const snapshot = { id: 'review-form', code: 'REVIEW', name: 'Review form', version: 1, settings: {}, fields: [{ key: 'reason', label: 'Review reason', type: 'TEXT', required: false, order: 1 }] }
const record = () => ({
  id, requestNo: 'REVIEW-000001', title: 'Review save', status: scenario === 'revision' ? 'REVISION_REQUESTED' : 'DRAFT',
  requesterUserId: actor, requesterEmployeeId: actor,
  requesterSnapshot: { fullName: 'Review employee', employeeCode: 'REVIEW', departmentName: 'Review department' },
  formVersion: 1, workflowVersion: 1, formSnapshot: snapshot, workflowSnapshot: { steps: [] }, formData: { reason: 'Initial' },
  availableActions: { canEdit: true, canDelete: true, canSubmit: true, canComment: scenario === 'revision' && commentAccess }, definitionVersion: { status: 'CURRENT' },
  createdAt: '2026-12-21T03:00:00Z', updatedAt: '2026-12-21T03:00:00Z',
  ...detailOverride,
})
const response = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { data } : data), { status, headers: { 'Content-Type': 'application/json' } })
let finishSave: (() => void) | undefined
let sent: { formData: { reason: string } } | undefined
let navigation: string | undefined
let dirty = false
let reviewComments = false
let sentComment: string | undefined
let denyRequest = false
let taskReadStatus = 403
let decisionTaskEnabled = false
let decisionPayload: Record<string, unknown> | undefined
let finishDecision: (() => void) | undefined
const decisionTask = { id: 'decision-task', requestId: id, stepKey: 'CURRENT', stepName: 'Current', assigneeUserId: actor, status: 'PENDING', assignedAt: '2026-12-21T03:00:00Z', approvalMode: 'ANY', requiredApprovals: 1, stepRunNo: 1, availableActions: { canApprove: true, canReject: true, canRequestRevision: true, canReassign: false } }
let raceNotificationRead = false
let lastReadPayload: { isRead: boolean; commentCount?: number } | undefined
let notificationRows: NotificationRecord[] = []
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
  const url = new URL(String(input), location.origin)
  const path = url.pathname.replace(/^\/api/, '')
  if (path === '/workspace-modules/me') return Response.json([])
  if (path === '/dashboard') return response({ activeView: 'MY_WORK', availableViews: [], metrics: [], recentRequests: [], approvalQueue: [], quickForms: [] })
  if (path === '/notifications/recipients') return response([])
  if (path === '/notifications') {
    const rows = notificationRows.filter((row) => !url.searchParams.has('isRead') || row.isRead === (url.searchParams.get('isRead') === 'true'))
    return Response.json({ data: rows, pagination: { total: rows.length, page: 1, limit: Number(url.searchParams.get('limit') ?? 10), totalPages: rows.length ? 1 : 0 } })
  }
  if (path === '/notifications/read-all') {
    if (raceNotificationRead) notificationRows = notificationRows.map((row) => ({ ...row, data: { ...row.data, commentCount: Number(row.data?.commentCount) + 1 } }))
    else notificationRows = notificationRows.map((row) => ({ ...row, isRead: true }))
    return response({ updatedCount: raceNotificationRead ? 0 : 1 })
  }
  if (/^\/notifications\/[^/]+\/read$/.test(path)) {
    lastReadPayload = JSON.parse(String(options?.body))
    notificationRows = notificationRows.map((row) => raceNotificationRead
      ? { ...row, data: { ...row.data, commentCount: Number(row.data?.commentCount) + 1 }, isRead: false }
      : { ...row, isRead: true })
    return response(notificationRows[0])
  }
  if (denyRequest && (path === `/requests/${id}` || path === `/requests/${id}/history`)) return response({ message: 'Bạn không còn quyền truy cập phiếu.' }, 403)
  if (decisionTaskEnabled && path.startsWith('/approvals/tasks/decision-task')) {
    if (options?.method === 'POST') {
      decisionPayload = JSON.parse(String(options.body))
      return new Promise<Response>(resolve => { finishDecision = () => resolve(response(decisionTask)) })
    }
    return response(decisionTask)
  }
  if (path.startsWith('/approvals/tasks/')) return response({ message: 'Không thể truy cập tác vụ.' }, taskReadStatus)
  if (path === '/requests/compose/review-form') return response({ defaultTitle: 'Review save', formSnapshot: composeSnapshotOverride ?? snapshot, formData: submissionDateCase ? record().formData : { reason: 'Initial' }, requesterSnapshot: record().requesterSnapshot, systemAutoFillValues: {} })
  if (path === `/requests/${id}/history`) return response(historyOverride ?? (reviewComments ? history : []))
  if (path === `/requests/${id}/comments` && options?.method === 'POST') {
    sentComment = JSON.parse(String(options.body)).comment
    return response({ ...history[1], _id: 'comment-new', sequenceNo: 5, comment: sentComment })
  }
  if (submissionDateCase && path === '/requests' && options?.method === 'POST') {
    const payload = JSON.parse(String(options.body))
    submissionAttempts.push(payload)
    if (submissionDateCase === 'server' && !payload.formData.evidence) {
      const issue = { fieldKey: 'evidence', code: 'REQUIRED', message: 'Bằng chứng là bắt buộc.' }
      return response({ message: issue.message, field: issue.fieldKey, errors: [issue],
        details: { submissionDatePreviewAt: '2026-12-28T17:00:00.000Z' } }, 400)
    }
    return response({ ...record(), ...payload })
  }
  if (submissionDateCase && path === `/requests/${id}` && options?.method === 'PATCH') {
    detailOverride = { ...detailOverride, ...JSON.parse(String(options.body)) }
    return response(record())
  }
  if (submissionDateCase && path === `/requests/${id}/submit`) {
    submissionAttempts.push({ formData: record().formData })
    if (!('evidence' in record().formData)) {
      const issue = { fieldKey: 'evidence', code: 'REQUIRED', message: 'Bằng chứng là bắt buộc.' }
      return response({ message: issue.message, field: issue.fieldKey, errors: [issue],
        details: { submissionDatePreviewAt: '2026-12-28T17:00:00.000Z' } }, 400)
    }
    detailOverride = { ...detailOverride, status: 'IN_PROGRESS', availableActions: inactiveRequestActions }
    return response(record())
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
  const dividerSnapshot: FormDefinitionSnapshot = { ...snapshot, description: 'Stored business form description', fields: [
    { key: 'hidden', label: 'Hidden data', type: 'TEXT', required: false, order: 1, visibilityCondition: { fieldKey: 'control', operator: 'EQUALS', value: 'show' } },
    { key: 'first', label: 'First section', type: 'SECTION', required: false, order: 2 },
    { key: 'control', label: 'Visible data', type: 'TEXT', required: false, order: 3 },
    { key: 'next', label: 'Next section', type: 'SECTION', required: false, order: 4 },
    { key: 'empty', label: 'Empty section', type: 'SECTION', required: false, order: 5 },
    { key: 'amount', label: 'Amount', type: 'NUMBER', required: false, order: 6 },
  ] }
  for (const status of ['DRAFT', 'REVISION_REQUESTED', 'IN_PROGRESS', 'APPROVED', 'REJECTED', 'CANCELLED', 'VOIDED'] as RequestStatus[]) {
    const editable = status === 'DRAFT' || status === 'REVISION_REQUESTED'
    scenario = status === 'REVISION_REQUESTED' ? 'revision' : 'draft'
    detailOverride = { status, formSnapshot: dividerSnapshot, formData: { control: 'hide', amount: 10 }, availableActions: { ...inactiveRequestActions, canEdit: editable } }
    await act(async () => root.render(<RequestDetailPage key={`divider-${status}`} requestId={id} currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
    await waitFor(() => Boolean(document.querySelector('[data-dynamic-field="first"]')))
    const first = document.querySelector<HTMLElement>('[data-dynamic-field="first"]')!
    const next = document.querySelector<HTMLElement>('[data-dynamic-field="next"]')!
    const empty = document.querySelector<HTMLElement>('[data-dynamic-field="empty"]')!
    check(getComputedStyle(first).borderTopWidth === '1px', 'First section must always have its divider for ' + status)
    check(getComputedStyle(next).borderTopWidth === '1px' && getComputedStyle(empty).borderTopWidth === '1px', 'Consecutive sections must retain their own dividers for ' + status)
    check(!document.querySelector('[data-dynamic-field="hidden"]'), 'Hidden data must not affect section separators for ' + status)
    check(Boolean(first.parentElement?.querySelector('input')) === editable, 'Divider styling must preserve input versus read-only rendering for ' + status)
    const header = document.querySelector('.request-sheet-header')!
    const contentTitle = header.querySelector('h2')!
    check(contentTitle.textContent === 'Nội dung phiếu' && !header.querySelector('p'), 'Content header must keep only its title for ' + status)
    check(!document.querySelector('.request-detail-form-card')!.textContent?.includes(dividerSnapshot.description!), 'Form description must not be shown inside request content for ' + status)
    check(getComputedStyle(contentTitle).fontSize === '22px' && getComputedStyle(contentTitle).fontWeight === '750' && getComputedStyle(contentTitle).margin === '0px', 'Content header typography must be shared without description spacing for ' + status)
    check(getComputedStyle(header).borderBottomWidth === '0px' && getComputedStyle(header).paddingBottom === '0px', 'Request header must not have a fixed divider for ' + status)
    check(getComputedStyle(first).paddingTop === '12px' && first.style.gridColumn === '1 / -1', 'Keep consistent section padding and full width for ' + status)
    if (!editable) check(first.getBoundingClientRect().top - header.getBoundingClientRect().bottom <= 24, 'No redundant section gap after the header for ' + status)
    results.push({ scenario: 'request-section-dividers', status, editable, passed: true })
  }
  for (const viewContext of ['approver', 'monitoring'] as const) {
    detailOverride = { status: 'IN_PROGRESS', formSnapshot: dividerSnapshot, formData: { control: 'hide' }, availableActions: inactiveRequestActions }
    await act(async () => root.render(<RequestDetailPage key={`divider-${viewContext}`} requestId={id} currentUserId={actor} viewContext={viewContext} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
    await waitFor(() => Boolean(document.querySelector('[data-dynamic-field="first"]')))
    check(getComputedStyle(document.querySelector('.request-sheet-header')!).borderBottomWidth === '0px' && [...document.querySelectorAll('.dynamic-form-section')].every(element => getComputedStyle(element).borderTopWidth === '1px'), 'Approval and monitoring views must use the same divider rule')
    results.push({ scenario: 'uniform-section-dividers', viewContext, passed: true })
  }
  detailOverride = { status: 'APPROVED', availableActions: inactiveRequestActions }
  await act(async () => root.render(<RequestDetailPage key="divider-no-sections" requestId={id} currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('[data-dynamic-field="reason"]')))
  check(!document.querySelector('.form-section-heading') && getComputedStyle(document.querySelector('.request-sheet-header')!).borderBottomWidth === '0px', 'Requests without sections must not have an automatic divider or heading')
  detailOverride = {}
  composeSnapshotOverride = dividerSnapshot
  await act(async () => root.render(<RequestDetailPage key="divider-compose" composeFormId="review-form" currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('[data-dynamic-field="first"]')))
  check(document.querySelector('.request-sheet-header h2')?.textContent === 'Nội dung phiếu' && !document.querySelector('.request-sheet-header p'), 'Create request must share the title-only content header')
  const composeMeta = document.querySelector('.request-summary-meta')!.textContent!
  check(!composeMeta.includes(record().requesterSnapshot.departmentName) && composeMeta.includes(record().requesterSnapshot.fullName) && composeMeta.includes(dividerSnapshot.name), 'Compose header must keep form/requester and omit department')
  check(dividerSnapshot.description === 'Stored business form description', 'Hiding description must not mutate the form snapshot')
  check(getComputedStyle(document.querySelector('[data-dynamic-field="first"]')!).borderTopWidth !== '0px', 'Creating a request must keep the divider after the Title input')
  results.push({ scenario: 'compose-section-divider-after-title', passed: true })
  composeSnapshotOverride = undefined
  decisionTaskEnabled = true
  detailOverride = { status: 'IN_PROGRESS', currentApprovalTaskId: 'decision-task', availableActions: { ...inactiveRequestActions, canApprove: true, canReject: true, canRequestRevision: true } }
  await act(async () => root.render(<RequestDetailPage key="decision-dialogs" requestId={id} currentUserId={actor} viewContext="approver" onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('.request-header-actions .primary-button')))
  for (const action of ['approve', 'reject', 'revision'] as const) {
    const open = async () => {
      const label = action === 'approve' ? 'Phê duyệt' : action === 'reject' ? 'Từ chối' : 'Yêu cầu bổ sung'
      const button = [...document.querySelectorAll<HTMLButtonElement>('.request-header-actions button')].find(button => button.textContent?.trim() === label)!
      await act(async () => button.click())
      await settle()
    }
    decisionPayload = undefined
    finishDecision = undefined
    await open()
    let dialog = document.querySelector<HTMLElement>('.request-decision-dialog')!
    let textarea = dialog.querySelector('textarea')!
    check(!dialog.querySelector('.state-kicker') && !dialog.querySelector('[role="alert"]'), 'Decision dialog must open without redundant kicker or validation errors')
    check(document.activeElement === textarea, 'Textarea gets initial focus without triggering blur validation')
    const buttons = [...dialog.querySelectorAll<HTMLButtonElement>('.modal-actions button')]
    check(buttons[1].classList.contains(action === 'reject' ? 'danger-button' : 'primary-button'), 'Decision confirm button uses its semantic action color')
    check(getComputedStyle(buttons[0]).height === getComputedStyle(buttons[1]).height && getComputedStyle(buttons[0]).fontSize === getComputedStyle(buttons[1]).fontSize, 'Cancel and confirm buttons use consistent dimensions and typography')
    if (action !== 'approve') {
      await act(async () => buttons[1].click())
      check(Boolean(dialog.querySelector('[role="alert"]')) && !decisionPayload, 'Required empty reason shows validation without calling the API')
      await act(async () => buttons[0].click())
      await open()
      dialog = document.querySelector<HTMLElement>('.request-decision-dialog')!
      textarea = dialog.querySelector('textarea')!
      check(textarea.value === '' && !dialog.querySelector('[role="alert"]'), 'Reopening clears the value and validation state')
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '  Business reason  ')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    const confirm = dialog.querySelector<HTMLButtonElement>('.modal-actions button:last-child')!
    await act(async () => confirm.click())
    await waitFor(() => Boolean(finishDecision))
    check(textarea.disabled && [...dialog.querySelectorAll<HTMLButtonElement>('.modal-actions button')].every(button => button.disabled), 'Textarea and both actions are disabled while saving')
    check(action === 'approve' ? Object.keys(decisionPayload!).length === 0 : decisionPayload?.comment === 'Business reason', 'Optional approval note and trimmed required reasons preserve API payload rules')
    await act(async () => finishDecision!())
    await waitFor(() => !document.querySelector('.request-decision-dialog'))
    await open()
    check(document.querySelector<HTMLTextAreaElement>('.request-decision-dialog textarea')!.value === '' && !document.querySelector('.request-decision-dialog [role="alert"]'), 'Successful submission also resets dialog state')
    await act(async () => document.querySelector<HTMLButtonElement>('.request-decision-dialog .modal-actions button')!.click())
  }
  results.push({ scenario: 'decision-dialogs-semantic-buttons-no-initial-error-required-validation-reset-and-pending-state', passed: true })
  decisionTaskEnabled = false
  detailOverride = {}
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

  const conditionalSnapshot: FormDefinitionSnapshot = { ...snapshot, fields: [
    { key: 'reason', label: 'Review reason', type: 'TEXT', required: false, order: 1 },
    { key: 'official', label: 'Ngày gửi', type: 'DATE', required: true, order: 2,
      autoFill: { source: 'REQUEST_SUBMISSION_DATE', readOnly: true } },
    { key: 'old_evidence', label: 'Bằng chứng ngày trước', type: 'TEXT', required: false, order: 3,
      visibilityCondition: { fieldKey: 'official', operator: 'EQUALS', value: '2026-12-28' } },
    { key: 'evidence', label: 'Bằng chứng', type: 'TEXT', required: true, order: 4,
      visibilityCondition: { fieldKey: 'official', operator: 'EQUALS', value: '2026-12-29' } },
  ] }
  const evidence = () => document.querySelector<HTMLInputElement>('[data-dynamic-field="evidence"] input')
  const submitButton = () => [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => button.textContent?.trim() === 'Gửi phiếu')!
  const actualNow = Date.now
  try {
    for (const dateCase of ['local', 'server', 'draft-midnight'] as const) {
      const existingDraft = dateCase === 'draft-midnight'
      scenario = 'draft'
      submissionDateCase = dateCase
      submissionAttempts = []
      navigation = undefined
      composeSnapshotOverride = conditionalSnapshot
      detailOverride = { formSnapshot: conditionalSnapshot, formData: { reason: 'Initial', official: '2026-12-28' } }
      Date.now = () => Date.parse(dateCase === 'local' ? '2026-12-28T17:00:00Z' : '2026-12-28T16:59:59Z')
      await act(async () => root.render(<RequestDetailPage key={dateCase} composeFormId={existingDraft ? undefined : 'review-form'} requestId={existingDraft ? id : undefined} currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={(target) => { navigation = target }} onNotify={noop} />))
      await waitFor(() => Boolean(field()))
      check(!evidence() && Boolean(document.querySelector('[data-dynamic-field="old_evidence"]')), 'Visibility in the untouched draft follows its stored date')
      await edit('Keep existing input')
      await act(async () => submitButton().click())
      await waitFor(() => Boolean(evidence()))
      await settle()
      check(document.activeElement === evidence(), `${dateCase}: focus the revealed field`)
      check(!document.querySelector('[data-dynamic-field="old_evidence"]'), 'Fields for the previous date must be hidden')
      check(document.querySelector('[data-dynamic-field="evidence"] [role="alert"]')?.textContent?.includes('bắt buộc'), 'Show required validation on the revealed field')
      check(field().value === 'Keep existing input' && !navigation, 'Validation preserves edits and keeps the user in the form')
      check(submissionAttempts.length === (dateCase === 'local' ? 0 : 1), 'Only the midnight race reaches the API before the field is filled')
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(evidence(), 'Receipt')
        evidence()!.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => submitButton().click())
      await waitFor(() => existingDraft ? record().status === 'IN_PROGRESS' : navigation === id)
      const saved = submissionAttempts.at(-1)?.formData as Record<string, unknown>
      check(saved.official === '2026-12-28' && saved.evidence === 'Receipt', 'Retry preserves actual draft data and lets the server set the official date')
      results.push({ scenario: `first-submission-date-${dateCase}`, passed: true })
    }
    submissionDateCase = 'revision-date'
    detailOverride = {
      status: 'REVISION_REQUESTED', formSnapshot: conditionalSnapshot, formData: { reason: 'Initial', official: '2026-12-29' },
      availableActions: { ...inactiveRequestActions, canEdit: true, canResubmit: true, canComment: true },
    }
    Date.now = () => Date.parse('2026-12-29T17:00:00Z')
    await act(async () => root.render(<RequestDetailPage key="revision-date" requestId={id} currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
    await waitFor(() => Boolean(evidence()))
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Gửi lại phiếu')!.click())
    await waitFor(() => document.activeElement === evidence())
    check(document.querySelector('[data-dynamic-field="evidence"] [role="alert"]'), 'Resubmission validates against the stored first date even on a later day')
    results.push({ scenario: 'resubmission-keeps-visibility-based-on-first-date', passed: true })
  } finally {
    Date.now = actualNow
    submissionDateCase = undefined
    composeSnapshotOverride = undefined
    detailOverride = {}
  }

  reviewComments = true
  scenario = 'revision'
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

  for (const readonlyScenario of ['draft', 'observer'] as const) {
    scenario = readonlyScenario === 'draft' ? 'draft' : 'revision'
    commentAccess = false
    await act(async () => root.render(<RequestDetailPage key={`readonly-comments-${readonlyScenario}`} requestId={id} initialChatterTab="COMMENT" currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
    await waitFor(() => Boolean(document.querySelector('.request-comment-list')))
    check(!document.querySelector('.request-comment-box'), `${readonlyScenario}: readable comments do not grant permission to post`)
    check(document.querySelectorAll('.request-comment-item').length === 3, 'Read-only viewers retain existing comments and history')
  }
  scenario = 'revision'
  commentAccess = true
  results.push({ scenario: 'draft-and-observer-cannot-post-comments', passed: true })

  const dateRenderer = createRef<DynamicFormRendererHandle>()
  const dateSource = { id: 'date-validation', code: 'DATES', version: 1, name: 'Dates', settings: {}, fields: [{ key: 'date', label: 'Ngày đề xuất', type: 'DATE' as const, required: true, order: 1 }] }
  const dateInput = () => document.querySelector<HTMLInputElement>('.date-picker-text')!
  async function typeDate(value: string) {
    await act(async () => {
      const input = dateInput()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  async function commitDate() { await act(async () => { dateInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) }) }
  async function validateDates(mode?: 'draft') {
    let valid = false
    await act(async () => { valid = dateRenderer.current!.validate({ mode, focus: false }).valid })
    return valid
  }
  await act(async () => root.render(<DynamicFormRenderer key="date-draft-validation" ref={dateRenderer} formSnapshot={dateSource} initialValues={{ date: '2026-12-20' }} mode="edit" />))
  await waitFor(() => Boolean(dateInput()))
  await typeDate('31/02/2026')
  check(!await validateDates() && !await validateDates('draft'), 'An invalid date draft blocks both submit and saving, even before blur')
  await commitDate()
  check(dateInput().value === '31/02/2026' && !await validateDates(), 'Keep the invalid typed text visible and blocked after Enter')
  await typeDate('20/12/2026'); await commitDate()
  check(await validateDates() && dateRenderer.current!.getValues().date === '2026-12-20', 'Correcting back to the same stored date clears input errors without a data change')
  await typeDate('21/12/2026'); await commitDate()
  check(await validateDates() && dateRenderer.current!.getValues().date === '2026-12-21', 'A valid replacement commits the date actually shown')
  await typeDate(''); await commitDate()
  check(!await validateDates() && await validateDates('draft'), 'Required dates remain required on submit while drafts may leave them empty')
  const tableSource = { ...dateSource, id: 'table-date-validation', fields: [{ key: 'rows', label: 'Lịch', type: 'TABLE' as const, required: false, order: 1, tableConfig: { minRows: 0, maxRows: 5, allowAddRows: true, allowRemoveRows: true, columns: [{ key: 'date', label: 'Ngày', type: 'DATE' as const, order: 1, required: false }] } }] }
  await act(async () => root.render(<DynamicFormRenderer key="table-date-validation" ref={dateRenderer} formSnapshot={tableSource} initialValues={{ rows: [{ date: '2026-12-20' }] }} mode="edit" />))
  await waitFor(() => Boolean(dateInput()))
  await typeDate('31/02/2026'); await commitDate()
  check(!await validateDates(), 'Invalid date drafts in table cells block form validation')
  let tableErrorPath = false
  await act(async () => { tableErrorPath = dateRenderer.current!.validate({ focus: false }).errors.some((error) => error.fieldKey === 'rows.0.date') })
  check(tableErrorPath, 'Table input errors retain the exact row/column path')
  await act(async () => document.querySelector<HTMLButtonElement>('.dynamic-table-action button')!.click())
  check(await validateDates(), 'Removing an invalid row removes its input error')
  const optionalDate = { ...dateSource, id: 'optional-date', fields: [{ ...dateSource.fields[0], required: false }] }
  await act(async () => root.render(<DynamicFormRenderer key="date-schema-changes" ref={dateRenderer} formSnapshot={optionalDate} initialValues={{ date: '2026-12-20' }} mode="preview" />))
  await typeDate('31/02/2026'); await commitDate()
  check(!await validateDates(), 'Optional dates must still reject nonempty invalid input in preview')
  const textSource = { ...optionalDate, fields: [{ ...optionalDate.fields[0], type: 'TEXT' as const }] }
  await act(async () => root.render(<DynamicFormRenderer key="date-schema-changes" ref={dateRenderer} formSnapshot={textSource} initialValues={{ date: '2026-12-20' }} mode="preview" />))
  check(await validateDates(), 'Changing a preview field from date to text cannot retain a stale date-input error')
  const conditionalDate = { ...dateSource, id: 'conditional-date', fields: [
    { key: 'show', label: 'Hiển thị ngày', type: 'BOOLEAN' as const, required: false, order: 1 },
    { ...dateSource.fields[0], order: 2, visibilityCondition: { fieldKey: 'show', operator: 'EQUALS' as const, value: true } },
  ] }
  await act(async () => root.render(<DynamicFormRenderer key="date-visibility" ref={dateRenderer} formSnapshot={conditionalDate} initialValues={{ show: true, date: '2026-12-20' }} mode="edit" />))
  await typeDate('31/02/2026'); await commitDate()
  check(!await validateDates(), 'Visible invalid dates block submission')
  await act(async () => document.querySelector<HTMLInputElement>('.dynamic-boolean-control input')!.click())
  check(!dateInput() && await validateDates(), 'Hidden date fields do not leave invisible validation blockers')
  results.push({ scenario: 'date-draft-validation-standard-and-table-cells', passed: true })

  for (const status of [403, 404]) {
    taskReadStatus = status
    detailOverride = { status: 'APPROVED', availableActions: { canEdit: false, canComment: true, canSubmit: false, canResubmit: false, canApprove: false, canReject: false, canRequestRevision: false, canDelete: false, canRecreate: false } }
    await act(async () => root.render(<RequestDetailPage key={`optional-task-${status}`} requestId={id} taskId="64b64b64b64b64b64b64b643" currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
    await waitFor(() => Boolean(document.querySelector('.request-detail-form-card')))
    check(!document.querySelector('.permission-denied-state'), 'An inaccessible optional task cannot override valid request/history reads')
    check(![...document.querySelectorAll('button:not(.breadcrumb-link)')].some((button) => ['Phê duyệt', 'Từ chối'].includes(button.textContent?.trim() ?? '')), 'Task fallback never enables approval decisions')
  }
  detailOverride = {}
  results.push({ scenario: 'optional-task-403-404-retains-read-only-request-access', passed: true })

  const longReason = 'Cần kiểm tra chứng từ trước khi tiếp tục.\n' + 'Nội dung giải thích chi tiết. '.repeat(12) + 'X'.repeat(420)
  const accountingName = 'Kế toán kiểm tra chứng từ'
  const progressNodes: WorkflowStep[] = [
    { stepKey: 'FIRST', name: 'Quản lý phê duyệt', type: 'APPROVAL', onNextStepKey: 'ACCOUNTING', onRejectStepKey: 'FAIL' },
    { stepKey: 'ACCOUNTING', name: 'Kế toán kiểm tra &#10;chứng từ', type: 'APPROVAL', onNextStepKey: 'DIRECTOR', onRejectStepKey: 'FAIL' },
    { stepKey: 'DIRECTOR', name: 'Giám đốc phê duyệt', type: 'APPROVAL', onNextStepKey: 'END' },
    { stepKey: 'END', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' },
    { stepKey: 'FAIL', name: 'Kết thúc', type: 'END', endResult: 'REJECTED' },
  ]
  async function showProgressStatus(status: RequestStatus, legacy = false) {
    detailOverride = {
      status, currentStepKey: status === 'REVISION_REQUESTED' ? 'FIRST' : status === 'IN_PROGRESS' ? 'ACCOUNTING' : undefined,
      completedAt: ['APPROVED', 'REJECTED'].includes(status) ? '2026-12-23T03:00:00Z' : undefined,
      workflowSnapshot: { id: 'workflow', code: 'REVIEW', version: 1, name: 'Quy trình', startStepKey: 'FIRST', steps: progressNodes },
      availableActions: { canEdit: false, canSubmit: false, canResubmit: false, canApprove: false, canReject: false, canRequestRevision: false, canDelete: false, canRecreate: false, canComment: status !== 'DRAFT' },
    }
    const milestone = (stepKey: string, action: ApprovalHistory['action'], sequenceNo: number): ApprovalHistory => ({ ...history[0], _id: `progress-${sequenceNo}`, stepKey, action, sequenceNo, actorSnapshot: { fullName: 'Người xử lý' }, metadata: { stepName: stepKey === 'ACCOUNTING' ? 'Kế toán kiểm tra &#10;chứng từ' : 'Quản lý phê duyệt' }, comment: longReason })
    historyOverride = legacy ? [] : [milestone('FIRST', 'APPROVED', 1), ...(status === 'IN_PROGRESS' || status === 'DRAFT' ? [] : [milestone('ACCOUNTING', status === 'APPROVED' ? 'AUTO_SKIPPED' : status, 2)])]
    await act(async () => root.render(<RequestDetailPage key={`status-${status}-${legacy}`} requestId={id} currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
    await waitFor(() => Boolean(document.querySelector('.request-detail-form-card')))
  }
  const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const resolvedColor = (color: string) => { const probe = document.createElement('span'); probe.style.color = color; document.body.append(probe); const value = getComputedStyle(probe).color; probe.remove(); return value }
  for (const status of ['REVISION_REQUESTED', 'REJECTED', 'APPROVED', 'IN_PROGRESS', 'DRAFT'] as const) {
    await showProgressStatus(status)
    const badge = document.querySelector<HTMLElement>(`.request-summary-strip .status-${status.toLowerCase()}`)
      ?? document.querySelector<HTMLElement>(`.status-${status.toLowerCase()}`)
    check(badge, `Status ${status} must retain the shared status badge`)
    const colorToken = status === 'REVISION_REQUESTED' ? '--erp-warning' : status === 'REJECTED' ? '--erp-danger' : status === 'APPROVED' ? '--erp-success' : status === 'IN_PROGRESS' ? '--erp-primary' : '--erp-muted'
    check(getComputedStyle(badge).color === resolvedColor(token(colorToken)), `${status} uses the shared semantic token`)
    const footer = document.querySelector<HTMLElement>('.request-progress-footer')
    if (status === 'REVISION_REQUESTED' || status === 'REJECTED') {
      const tone = status === 'REVISION_REQUESTED' ? 'warning' : 'danger'
      check(footer?.classList.contains(`is-${tone}`), 'Decision reason uses the matching warning or danger tone')
      check(getComputedStyle(footer).backgroundColor === resolvedColor(token(`--erp-${tone}-tint`)), 'The existing progress footer uses the lighter semantic background')
      check(getComputedStyle(footer).backgroundColor === resolvedColor(tone === 'warning' ? '#FFFBEB' : '#FEF2F2'), 'Use the requested pale alert backgrounds')
      check(getComputedStyle(footer).borderTopColor === resolvedColor(tone === 'warning' ? '#FDE68A' : '#FECACA'), 'Keep the matching subtle alert border')
      const alertColor = resolvedColor(tone === 'warning' ? '#B45309' : '#B91C1C')
      check(getComputedStyle(footer.querySelector('strong')!).color === alertColor && getComputedStyle(footer.querySelector('svg')!).color === alertColor, 'Title and icon use the requested semantic foreground')
      check(getComputedStyle(footer.querySelector('p')!).color === resolvedColor(token('--erp-text')), 'Reason text keeps the normal body color')
      check(footer.querySelector('strong')?.textContent === (tone === 'warning' ? 'Yêu cầu bổ sung' : 'Lý do từ chối'), 'Only rename the rejection alert heading')
      check(Boolean(footer.querySelector('svg')) && footer.querySelector('p')?.textContent === longReason, 'Show a semantic icon and the complete reason')
      check(status === 'REJECTED' ? !footer.querySelector('small') : footer.querySelector('small')?.textContent?.includes('Người xử lý'), 'Only the rejection alert omits the actor/time secondary line')
      check(!footer.textContent?.includes(accountingName), 'Do not repeat the step name in the reason alert')
      check(!document.querySelector('.request-progress-header')?.textContent?.includes('23/12/2026'), 'Do not duplicate the decision timestamp above the progress steps')
      check(footer.scrollWidth <= footer.clientWidth + 1 && getComputedStyle(footer.querySelector('p')!).whiteSpace === 'pre-wrap', 'Long words and line breaks fit inside the footer')
      check(document.querySelector(`.request-progress-step.is-${tone} strong`)?.textContent === accountingName, 'Highlight the actual decision source, not the revision target')
      check(!document.querySelector('.request-progress-steps')?.textContent?.includes('&#10;'), 'Decode BPMN names in the progress tracker')
      check(document.querySelector('.request-timeline')?.textContent?.includes(accountingName), 'Use the same decoded name in history')
    } else check(!footer, 'Active/successful/draft requests do not gain a decision alert')
    if (status === 'REJECTED') {
      check(!document.querySelector('.request-progress-step.is-pending, .request-progress-step.is-current'), 'Rejected requests have no waiting steps')
      const end = document.querySelector<HTMLElement>('.request-progress-step:last-child')!
      check(end.classList.contains('is-ended') && Boolean(end.querySelector('svg.lucide-flag')), 'Lifecycle completion uses a neutral flag rather than another rejection icon')
      check(end.querySelector('strong')?.textContent === 'Đã kết thúc' && !end.querySelector('small'), 'Completion does not repeat the rejected decision label')
      check(getComputedStyle(end.querySelector('strong')!).color === resolvedColor(token('--erp-muted')), 'Lifecycle completion stays neutral')
      check(document.querySelectorAll('.request-progress-step.is-danger').length === 1, 'Only the actual rejection decision is marked in red')
    }
    if (status === 'APPROVED') check(!document.querySelector('.request-progress-step.is-done strong[title="Kế toán kiểm tra chứng từ"]'), 'Skipped/unexecuted approval steps do not get a success check')
    check(document.documentElement.scrollWidth <= innerWidth + 1, `No document overflow at ${innerWidth}px for ${status}`)
  }
  await showProgressStatus('REJECTED', true)
  check(document.querySelector('.request-progress-footer p')?.textContent === 'Không có lý do cụ thể', 'Legacy rejected requests show a compact fallback without inventing an actor')
  detailOverride = {}; historyOverride = undefined
  results.push({ scenario: 'decision-progress-colors-long-reasons-legacy-history-and-xml-names', passed: true })

  const authUser: AuthUser = { id: actor, fullName: 'Trần Minh Hào', email: 'review@example.test', role: 'EMPLOYEE', department: 'Mua hàng', isActive: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' }
  let openedNotificationPath: string | undefined
  const openNotification = (notification: SystemNotification) => { openedNotificationPath = resolveNotificationTarget(notification)?.path }
  const resetNotifications = () => {
    openedNotificationPath = undefined; lastReadPayload = undefined
    notificationRows = [{ _id: '64b64b64b64b64b64b64b643', targetType: 'PERSONAL', type: 'COMMENT', title: '5 bình luận mới trên phiếu.', description: 'Phiếu có bình luận mới.', isRead: false, resource: { type: 'REQUEST', id }, data: { action: 'COMMENTED', requestId: id, commentCount: 5 }, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-12-23T00:00:00Z', lastActivityAt: '2026-12-23T00:00:00Z' }]
  }
  for (const surface of ['bell', 'center'] as const) {
    for (const racing of [false, true]) {
      resetNotifications(); raceNotificationRead = racing
      await act(async () => root.render(surface === 'bell'
        ? <TopBar key={`${surface}-${racing}`} user={authUser} isLoggingOut={false} onLogout={async () => undefined} onOpenMyAccount={noop} onOpenSettings={noop} canViewNotifications onOpenNotifications={noop} onOpenNotification={openNotification} onNotify={noop} searchQuery="" onSearchChange={noop} searchResults={[]} onSearchSelect={noop} isMobileSearchActive={false} onMobileSearchOpen={noop} onMobileSearchClose={noop} />
        : <NotificationCenterPage key={`${surface}-${racing}`} onOpenNotification={openNotification} onNotify={noop} />))
      if (surface === 'bell') {
        await waitFor(() => document.querySelector('.notification-badge')?.textContent === '1')
        await act(async () => document.querySelector<HTMLButtonElement>('.notification-trigger')!.click())
        await waitFor(() => Boolean(document.querySelector('.notification-item')))
        check(document.querySelector('.notification-item time')?.textContent?.includes('Bình luận'), 'Bell classifies comment notifications naturally')
        await act(async () => document.querySelector<HTMLButtonElement>('.notification-item')!.click())
      } else {
        await waitFor(() => Boolean(document.querySelector('.notification-center-main')))
        check(document.querySelector('.notification-kind')?.textContent === 'Bình luận', 'Notification center uses the same comment classification')
        await act(async () => document.querySelector<HTMLElement>('.notification-center-main')!.click())
      }
      await waitFor(() => Boolean(openedNotificationPath))
      await settle()
      check(lastReadPayload?.isRead === true && lastReadPayload.commentCount === 5, `${surface}: acknowledge exactly the displayed comment version`)
      check(openedNotificationPath === `/requests/${id}?tab=comments`, `${surface}: route to the matching request comments tab`)
      if (surface === 'bell') check((document.querySelector('.notification-badge')?.textContent ?? '0') === (racing ? '1' : '0'), 'Bell counts unread groups, and never clears a newer comment after a read race')
      else check(Boolean(document.querySelector('.notification-unread-marker')) === racing, 'Notification center retains the unread state returned by a concurrent read')
      if (racing) {
        if (surface === 'bell') {
          await act(async () => document.querySelector<HTMLButtonElement>('.notification-trigger')!.click())
          await waitFor(() => Boolean(document.querySelector('.notification-popover-header button')))
        }
        const markAll = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.startsWith('Đánh dấu tất cả'))!
        await act(async () => markAll.click())
        await waitFor(() => Number(notificationRows[0].data?.commentCount) === 7 && !markAll.disabled)
        if (surface === 'bell') check(document.querySelector('.notification-badge')?.textContent === '1', 'Mark-all must reload the real unread count when a new comment arrives')
        else check(Boolean(document.querySelector('.notification-unread-marker')), 'Mark-all must not force a concurrently updated comment group to read on the notification page')
      }
    }
  }
  raceNotificationRead = false
  for (const surface of ['bell', 'center'] as const) {
    resetNotifications()
    notificationRows[0] = { ...notificationRows[0], type: 'APPROVAL', title: 'Bước Kế toán kiểm tra &#10;chứng từ', description: 'Đang chờ tại bước Kế toán kiểm tra &#xA;chứng từ.' }
    await act(async () => root.render(surface === 'bell'
      ? <TopBar key={`xml-${surface}`} user={authUser} isLoggingOut={false} onLogout={async () => undefined} onOpenMyAccount={noop} onOpenSettings={noop} canViewNotifications onOpenNotifications={noop} onOpenNotification={openNotification} onNotify={noop} searchQuery="" onSearchChange={noop} searchResults={[]} onSearchSelect={noop} isMobileSearchActive={false} onMobileSearchOpen={noop} onMobileSearchClose={noop} />
      : <NotificationCenterPage key={`xml-${surface}`} onOpenNotification={openNotification} onNotify={noop} />))
    if (surface === 'bell') {
      await waitFor(() => document.querySelector('.notification-badge')?.textContent === '1')
      await act(async () => document.querySelector<HTMLButtonElement>('.notification-trigger')!.click())
    }
    const selector = surface === 'bell' ? '.notification-content' : '.notification-center-copy'
    await waitFor(() => Boolean(document.querySelector(selector)))
    const copy = document.querySelector(selector)!.textContent!
    check(copy.includes(accountingName) && !copy.includes('&#'), `${surface}: automatic notifications use the same decoded step names as progress and history`)
  }
  await act(async () => root.render(<RequestDetailPage key="notification-comments-target" requestId={id} initialChatterTab="COMMENT" currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('.request-comment-list')))
  await act(async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))) })
  check(chatterTab('Bình luận').classList.contains('is-active'), 'Request notification targets open the comments tab without an extra click')
  const commentsTop = document.getElementById('request-comments')!.getBoundingClientRect().top
  check(commentsTop >= -1 && commentsTop < innerHeight, 'Scroll to comments only after request data has loaded')
  denyRequest = true
  await act(async () => root.render(<RequestDetailPage key="denied-comment-notification" requestId={id} initialChatterTab="COMMENT" currentUserId={actor} onBack={noop} onDeleted={noop} onOpenRequest={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('.access-denied-state')))
  check(!document.querySelector('.request-comment-list'), 'A notification never bypasses request permission errors')
  denyRequest = false
  results.push({ scenario: 'comment-notification-bell-center-versioned-read-deep-link-and-permission-denial', passed: true })
  for (const scopeCase of [
    { name: 'custom-role-with-full-scope', role: 'EMPLOYEE' as const, full: true },
    { name: 'director-with-restricted-scope', role: 'DIRECTOR' as const, full: false },
    { name: 'manager-with-restricted-scope', role: 'MANAGER' as const, full: false },
  ]) {
    window.history.replaceState(null, '', '/notifications')
    const user: AuthUser = { ...authUser, role: scopeCase.role, permissionKeys: ['NOTIFICATION.CREATE', ...(scopeCase.full ? ['EMPLOYEE.VIEW_ALL'] : [])] }
    await act(async () => root.render(<AnimateUIProvider reducedMotion="user"><Workspace key={scopeCase.name} user={user} isLoggingOut={false} onLogout={async () => {}} onCurrentUserUpdated={noop} onPasswordChanged={noop} /></AnimateUIProvider>))
    await waitFor(() => Boolean([...document.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Tạo thông báo')))
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Tạo thông báo')!.click())
    await waitFor(() => Boolean(document.querySelector('.notification-scope-card strong')))
    check(document.querySelector('.notification-scope-card strong')!.textContent === (scopeCase.full ? 'Tất cả người dùng' : 'Tất cả nhân sự của tôi'), `${scopeCase.name}: notification scope must follow permissions instead of role names`)
    await act(async () => root.render(<div />))
  }
  results.push({ scenario: 'notification-scope-uses-effective-permissions-in-workspace', passed: true })
  await showProgressStatus(innerWidth <= 600 ? 'REVISION_REQUESTED' : 'REJECTED')
  window.scrollTo(0, 0)
  const target = document.getElementById('result')!
  target.dataset.result = 'passed'
  target.textContent = JSON.stringify(results, null, 2)
}
void run().catch((error: unknown) => {
  const target = document.getElementById('result')!
  target.dataset.result = 'failed'
  target.textContent = error instanceof Error ? error.stack ?? error.message : String(error)
})
