import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { RequestDetailPage } from '../src/components/requests/RequestDetailPage'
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
window.addEventListener('workflow:unsaved-change', (event) => { dirty = (event as CustomEvent).detail === true })
window.fetch = async (input, options) => {
  const path = new URL(String(input), location.origin).pathname.replace(/^\/api/, '')
  if (path === '/requests/compose/review-form') return response({ defaultTitle: 'Review save', formSnapshot: snapshot, formData: { reason: 'Initial' }, requesterSnapshot: record().requesterSnapshot, systemAutoFillValues: {} })
  if (path === `/requests/${id}/history`) return response([])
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
  const target = document.getElementById('result')!
  target.dataset.result = 'passed'
  target.textContent = JSON.stringify(results, null, 2)
}
void run().catch((error: unknown) => {
  const target = document.getElementById('result')!
  target.dataset.result = 'failed'
  target.textContent = error instanceof Error ? error.stack ?? error.message : String(error)
})
