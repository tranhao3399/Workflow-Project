import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { OverviewDashboard } from '../src/components/Dashboard'
import { WorkflowBuilderEditorPage } from '../src/components/workflow-builder/WorkflowBuilderEditorPage'
import { FormBuilderEditorPage } from '../src/components/form-builder/FormBuilderEditorPage'
import { RequestMonitoringPage } from '../src/components/requests/RequestMonitoringPage'
import { defaultWorkflowBpmnXml } from '../src/components/workflow-builder/bpmn-workflow'
import type { DashboardData, NavigationItem } from '../src/types/erp'
import type { FormDefinition, WorkflowDefinition } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const formId = '507f1f77bcf86cd799439011'
const workflowId = '507f1f77bcf86cd799439012'
const timestamp = '2026-12-20T03:00:00Z'
const form: FormDefinition = { id: formId, code: 'REVIEW', name: 'Review form', version: 1, status: 'DRAFT', group: { id: '507f1f77bcf86cd799439013', code: 'REVIEW', name: 'Review group', isActive: true }, fields: [{ key: 'reason', label: 'Reason', type: 'TEXT', required: false, order: 1 }], settings: { accessScope: 'ALL' }, createdAt: timestamp, updatedAt: timestamp }
const workflow: WorkflowDefinition = { id: workflowId, code: 'REVIEW_WORKFLOW', name: 'Initial workflow', version: 1, revision: 0, formDefinitionId: formId, status: 'DRAFT', bpmnXml: defaultWorkflowBpmnXml, startStepKey: 'APPROVAL_1', steps: [], createdBy: 'reviewer', createdAt: timestamp, updatedAt: timestamp }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let failSave = false
const monitoringQueries: URLSearchParams[] = []
let finishSave: (() => void) | undefined
let sentName: string | undefined
let finishFormSave: (() => void) | undefined
let sentFormName: string | undefined
let dirty = false
window.addEventListener('workflow:unsaved-change', (event) => { dirty = (event as CustomEvent<{ isDirty?: boolean } | boolean>).detail === true })
window.fetch = async (input, options) => {
  const path = new URL(String(input), location.origin).pathname.replace(/^\/api/, '')
  if (path === `/workflow-definitions/${workflowId}` && options?.method === 'PATCH') {
    const body = JSON.parse(String(options.body)) as Partial<WorkflowDefinition>
    sentName = body.name
    return new Promise<Response>((resolve) => { finishSave = () => resolve(failSave ? response({ message: 'Không thể lưu quy trình.' }, 500) : response({ data: { ...workflow, ...body, revision: 1 } })) })
  }
  if (path === `/workflow-definitions/${workflowId}`) return response({ data: workflow })
  if (path === `/form-definitions/${formId}` && options?.method === 'PATCH') {
    const body = JSON.parse(String(options.body)) as Partial<FormDefinition>
    sentFormName = body.name
    return new Promise<Response>((resolve) => { finishFormSave = () => resolve(failSave ? response({ message: 'Không thể lưu biểu mẫu.' }, 500) : response({ data: { ...form, ...body } })) })
  }
  if (path === `/form-definitions/${formId}`) return response({ data: form })
  if (path === '/form-definitions/reference-data') return response({ departments: [], positions: [] })
  if (path === '/form-groups') return response({ data: [{ ...form.group, formCount: 1, sortOrder: 0 }] })
  if (path.endsWith('/activity')) return response({ data: [], pagination: { page: 1, limit: 5, total: 0, totalPages: 1 } })
  if (path === '/workflow-definitions/reference-data') return response({ roles: [], positions: [], departments: [], employees: [], users: [] })
  if (path === '/form-definitions') return response({ data: [form], pagination: { page: 1, limit: 100, total: 1, totalPages: 1 } })
  if (path === '/requests/managed/departments') return response({ data: [] })
  if (path === '/requests/managed') {
    const query = new URL(String(input), location.origin).searchParams
    monitoringQueries.push(query)
    return response({ data: [], pagination: { page: Number(query.get('page') ?? 1), limit: 10, total: query.get('overdue') === 'true' ? 1 : 2, totalPages: 1 } })
  }
  throw new Error('Unexpected fetch ' + path)
}
const root = createRoot(document.getElementById('root')!)
const noop = () => undefined
const settle = (ms = 50) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
async function waitFor(checkValue: () => boolean) { for (let i = 0; i < 100; i += 1) { if (checkValue()) return; await settle() }; check(checkValue(), 'Timed out') }
async function setName(value: string) {
  await act(async () => { const input = document.querySelector<HTMLInputElement>('[data-workflow-property="name"]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
}
async function run() {
  const results: unknown[] = []
  const data: DashboardData = {
    profile: { fullName: 'Review' }, activeView: 'SYSTEM', hasPersonalSection: false, canCreateRequest: false, metrics: [],
    recentRequests: [], approvalQueue: [], quickForms: [],
    workflowGovernance: { scopeLabel: 'Review scope', canViewRequests: true, runningRequests: 2, overdueSlaRequests: 1, canViewForms: false, publishedForms: 0, draftForms: 0, canViewWorkflows: false, publishedWorkflows: 0, draftWorkflows: 0 },
  }
  const navigation: NavigationItem[] = [{ key: 'request-monitoring', label: 'Review monitoring', section: 'administration' }]
  let filter: Record<string, string> | undefined
  await act(async () => root.render(<OverviewDashboard data={data} navigationItems={navigation} onNavigate={(_, next) => { filter = next }} onCreateRequest={noop} onOpenRequest={noop} onOpenApproval={noop} />))
  const overdue = [...document.querySelectorAll<HTMLButtonElement>('.dashboard-governance-stat-row')].find((button) => button.textContent?.includes('SLA'))!
  await act(async () => overdue.click())
  check(filter?.status === 'IN_PROGRESS' && filter.overdue === 'true', 'Dashboard must include the overdue filter')
  results.push({ scenario: 'governance-overdue-navigation', filter })

  await act(async () => root.render(<WorkflowBuilderEditorPage workflowDefinitionId={workflowId} canViewForms canCreate canUpdate canDeleteDraft={false} canPublishWorkflow={false} canPublishPackage={false} canClonePackage={false} onBack={noop} onOpen={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('[data-element-id="UserTask_Approval"]')))
  await setName('Saved version A')
  const saveButton = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'L\u01b0u')!
  check(saveButton && !saveButton.disabled, 'Missing enabled save action')
  await act(async () => saveButton.click())
  await waitFor(() => Boolean(finishSave))
  const workflowNameInput = () => document.querySelector<HTMLInputElement>('[data-workflow-property="name"]')!
  const originalDiagram = document.querySelector('.workflow-bpmn-canvas svg')
  check(workflowNameInput().disabled && Boolean(workflowNameInput().closest('[inert]')), 'Workflow metadata must be locked during save')
  check(Boolean(document.querySelector('.workflow-builder-editor-card[inert]')), 'BPMN and properties must be locked during save')
  check(dirty, 'A pending save must retain unsaved-change protection')
  await setName('New unsaved version B')
  check(workflowNameInput().value === 'Saved version A', 'A late input event must not change the pending workflow')
  check(document.querySelector('.workflow-bpmn-canvas svg') === originalDiagram, 'Locking must not recreate the BPMN modeler')
  await act(async () => finishSave!())
  await settle()
  const visibleName = document.querySelector<HTMLInputElement>('[data-workflow-property="name"]')!.value
  check(!workflowNameInput().disabled && visibleName === 'Saved version A' && !dirty && sentName === visibleName, 'Successful workflow save must unlock and reflect the saved snapshot')
  results.push({ scenario: 'workflow-edit-during-save', sentName, visibleName, dirtyAfterResponse: dirty })
  failSave = true
  finishSave = undefined
  await setName('Workflow retained after failure')
  await act(async () => saveButton.click())
  await waitFor(() => Boolean(finishSave))
  const diagramBeforeFailure = document.querySelector('.workflow-bpmn-canvas svg')
  await act(async () => finishSave!())
  await settle()
  check(!workflowNameInput().disabled && workflowNameInput().value === 'Workflow retained after failure' && dirty, 'Failed workflow save must retain draft and unlock editing')
  check(document.querySelector('.workflow-bpmn-canvas svg') === diagramBeforeFailure, 'Failure must retain the existing modeler')
  results.push({ scenario: 'workflow-save-failure-preserves-draft' })
  failSave = false
  await act(async () => root.render(<FormBuilderEditorPage formDefinitionId={formId} canCreate canUpdate canDeleteDraft={false} onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onNotify={noop} />))
  await waitFor(() => Boolean(document.querySelector('[data-form-property="name"]')))
  const formNameInput = () => document.querySelector<HTMLInputElement>('[data-form-property="name"]')!
  const enterFormName = async (name: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(formNameInput(), name); formNameInput().dispatchEvent(new Event('input', { bubbles: true })) })
  await enterFormName('Saved form A')
  const formSave = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'L\u01b0u')!
  await act(async () => formSave.click())
  await waitFor(() => Boolean(finishFormSave))
  check(formNameInput().disabled && Boolean(formNameInput().closest('[inert]')), 'Form metadata must be locked during save')
  check(Boolean(document.querySelector('.form-builder-editor-card[inert]')) && Boolean(document.querySelector('.form-builder-scope-card[inert]')), 'Form canvas, properties and access settings must be locked')
  await enterFormName('New unsaved form B')
  check(formNameInput().value === 'Saved form A' && dirty, 'A late input event must not change the pending form')
  await act(async () => finishFormSave!())
  await settle()
  check(!formNameInput().disabled && formNameInput().value === 'Saved form A' && sentFormName === formNameInput().value && !dirty, 'Successful form save must unlock and reflect the saved snapshot')
  results.push({ scenario: 'form-edit-during-save', sentName: sentFormName, visibleName: formNameInput().value, dirtyAfterResponse: dirty })
  failSave = true
  finishFormSave = undefined
  await enterFormName('Form retained after failure')
  await act(async () => formSave.click())
  await waitFor(() => Boolean(finishFormSave))
  await act(async () => finishFormSave!())
  await settle()
  check(!formNameInput().disabled && formNameInput().value === 'Form retained after failure' && dirty, 'Failed form save must retain draft and unlock editing')
  results.push({ scenario: 'form-save-failure-preserves-draft' })

  history.replaceState(null, '', '/request-monitoring?status=IN_PROGRESS&overdue=true')
  await act(async () => root.render(<RequestMonitoringPage onOpenRequest={noop} />))
  await waitFor(() => monitoringQueries.length > 0)
  check(monitoringQueries.at(-1)?.get('overdue') === 'true', 'Monitoring must send overdue to the API')
  check(document.querySelector('[aria-label="Lọc hạn xử lý"]')?.textContent?.includes('Quá hạn'), 'Monitoring must display the active deadline filter')
  check(location.search.includes('overdue=true'), 'Monitoring must retain the overdue URL parameter')
  const refresh = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Làm mới'))!
  await waitFor(() => !refresh.disabled)
  await act(async () => refresh.click())
  await waitFor(() => monitoringQueries.length > 1)
  check(monitoringQueries.at(-1)?.get('overdue') === 'true', 'Refreshing must retain overdue')
  const reset = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Xóa bộ lọc')!
  await act(async () => reset.click())
  await waitFor(() => monitoringQueries.length > 2)
  check(!monitoringQueries.at(-1)?.has('overdue') && !location.search.includes('overdue'), 'Reset filters must clear overdue in both API and URL')
  results.push({ scenario: 'monitoring-overdue-initial-refresh-reset', requests: monitoringQueries.map((query) => Object.fromEntries(query)) })
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'
  result.textContent = JSON.stringify(results)
}
void run().catch((error: unknown) => { const result = document.getElementById('result')!; result.dataset.result = 'failed'; result.textContent = String(error) })
