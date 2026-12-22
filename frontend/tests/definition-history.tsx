import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { DefinitionChangeHistory } from '../src/components/DefinitionChangeHistory'
import { FormBuilderEditorPage } from '../src/components/form-builder/FormBuilderEditorPage'
import { WorkflowBuilderEditorPage } from '../src/components/workflow-builder/WorkflowBuilderEditorPage'
import { defaultWorkflowBpmnXml } from '../src/components/workflow-builder/bpmn-workflow'
import type { DefinitionResourceType } from '../src/services/definition-activity.service'
import type { FormDefinition, WorkflowDefinition } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const screenshotView = new URLSearchParams(window.location.search).get('view')
const formId = '507f1f77bcf86cd799439011'
const workflowId = '507f1f77bcf86cd799439012'
const timestamp = '2026-12-14T03:00:00Z'
const form: FormDefinition = {
  id: formId, code: 'PURCHASE', name: 'Biểu mẫu đề nghị mua hàng', version: 1, status: 'DRAFT',
  group: { id: 'group-1', code: 'PURCHASING', name: 'Mua hàng', isActive: true },
  fields: [{ key: 'reason', label: 'Lý do mua hàng', type: 'TEXTAREA', required: true, order: 0 }],
  settings: { accessScope: 'ALL' }, createdAt: timestamp, updatedAt: timestamp,
}
const workflow: WorkflowDefinition = {
  id: workflowId, code: 'PURCHASE_APPROVAL', name: 'Quy trình duyệt mua hàng', version: 1, revision: 0,
  formDefinitionId: formId, status: 'DRAFT', bpmnXml: defaultWorkflowBpmnXml,
  startStepKey: 'START', steps: [], createdBy: 'viewer', createdAt: timestamp, updatedAt: timestamp,
}
let mode: 'ok' | 'error' | 'forbidden' | 'empty' | 'deferred' | 'complex' = 'ok'
let release: (() => void) | undefined
const queries: URL[] = []
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
window.fetch = async (input) => {
  const url = new URL(String(input), window.location.origin)
  const path = url.pathname.replace(/^\/api/, '')
  queries.push(url)
  if (path.endsWith('/activity')) {
    if (mode === 'error' || mode === 'forbidden') return response({ message: 'Không thể tải lịch sử.' }, mode === 'forbidden' ? 403 : 500)
    const isForm = path.includes('/form-definitions/')
    const name = isForm ? form.name : workflow.name
    const records = Array.from({ length: mode === 'empty' ? 0 : 6 }, (_, index) => ({
      _id: `${isForm ? 'form' : 'workflow'}-event-${index}`, occurredAt: `2026-12-${String(14 - index).padStart(2, '0')}T03:00:00Z`,
      actor: { userId: 'viewer', fullName: 'Nguyễn Minh Anh', employeeCode: 'EMP0024' },
      resource: { type: index === 0 ? 'DEFINITION_PACKAGE' : isForm ? 'FORM_DEFINITION' : 'WORKFLOW_DEFINITION', name },
      action: index === 0 ? 'DEFINITION_PACKAGE.PUBLISHED' : `${isForm ? 'FORM' : 'WORKFLOW'}.UPDATED`, outcome: 'SUCCESS', description: 'Đã cập nhật',
      changes: { before: { name: 'Tên trước khi chỉnh sửa' }, after: { name } },
      metadata: isForm ? { changedDefinition: true } : { changedGraph: true },
    }))
    const columns = Array.from({ length: 30 }, (_, i) => ({ key: `col_${i}`, label: `Cột ${i + 1}`, type: 'TEXT', required: false, order: i * 10 }))
    const department = { key: 'department', label: 'Phòng ban', type: 'TEXT', order: 10 }
    const date = { key: 'date', label: 'Ngày đề xuất', type: 'DATE', order: 20 }
    const priority = { key: 'priority', label: 'Mức độ ưu tiên', type: 'SELECT', order: 30 }
    const items = { key: 'items', label: 'Danh sách hạng mục', type: 'TABLE', order: 40, tableConfig: { columns } }
    const displayedRecords = mode === 'complex' ? records.map((entry, index) => index === 0 ? {
      ...entry, action: 'FORM.UPDATED', resource: { type: 'FORM_DEFINITION', name },
      changes: {
        before: { fields: [department, date, priority, items] },
        after: { fields: [{ ...date, order: 10 }, { ...department, order: 20 }, { ...items, order: 30, tableConfig: { columns: columns.map(column => ({ ...column, required: true })) } }] },
      },
    } : entry) : records
    const page = Number(url.searchParams.get('page'))
    const payload = { data: displayedRecords.slice((page - 1) * 5, page * 5), pagination: { page, limit: 5, total: records.length, totalPages: Math.ceil(records.length / 5) } }
    if (mode === 'deferred' && isForm) return new Promise<Response>((resolve) => { release = () => resolve(response(payload)) })
    return response(payload)
  }
  if (path === '/form-definitions/reference-data') return response({ departments: [], positions: [] })
  if (path === '/workflow-definitions/reference-data') return response({ departments: [], positions: [], roles: [], employees: [], users: [] })
  if (path === '/form-groups') return response({ data: [{ ...form.group, formCount: 1, sortOrder: 0 }] })
  if (path === `/form-definitions/${formId}`) return response({ data: form })
  if (path === `/workflow-definitions/${workflowId}`) return response({ data: workflow })
  if (path === '/form-definitions') return response({ data: [form], pagination: { page: 1, limit: 100, total: 1, totalPages: 1 } })
  if (path === '/workflow-definitions') return response({ data: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0 } })
  throw new Error(`Unexpected API request: ${url.pathname}`)
}
const root = createRoot(document.getElementById('root')!)
const noop = () => undefined
const history = (refreshKey: string, type: DefinitionResourceType = 'FORM_DEFINITION') => <DefinitionChangeHistory resourceType={type} resourceId={type === 'FORM_DEFINITION' ? formId : workflowId} resourceName={type === 'FORM_DEFINITION' ? form.name : workflow.name} currentUserId="viewer" refreshKey={refreshKey} />
const formEditor = (isNew = false) => <FormBuilderEditorPage formDefinitionId={isNew ? undefined : formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onNotify={noop} />
const workflowEditor = (isNew = false) => <WorkflowBuilderEditorPage currentUserId="viewer" workflowDefinitionId={isNew ? undefined : workflowId} canViewForms canCreate canUpdate canDeleteDraft canPublishWorkflow canPublishPackage canClonePackage onBack={noop} onOpen={noop} onNotify={noop} />
const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)) }) }
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }

async function run() {
  mode = 'deferred'
  await act(async () => root.render(history('initial')))
  assert(document.querySelector('[role="status"]')?.textContent?.includes('Đang tải'), 'Show loading instead of an empty history while fetching')
  mode = 'ok'
  await act(async () => release!())
  await settle()
  assert(document.querySelectorAll('.activity-log-row').length === 5, 'Initially show five events')
  assert(document.querySelector('.activity-log-row strong')?.textContent?.includes('Bạn'), 'Use the common actor formatter')
  assert(document.querySelector('.activity-log-row p')?.textContent?.includes('Cấu trúc biểu mẫu: Đã cập nhật'), 'Show actual builder change categories')
  assert(document.querySelector('.activity-log-row time')?.getAttribute('datetime') === timestamp, 'Show the newest event timestamp')
  await act(async () => document.querySelector<HTMLButtonElement>('.employee-activity-more button')!.click())
  await settle()
  assert(document.querySelectorAll('.activity-log-row').length === 6 && !document.querySelector('.employee-activity-more'), 'Load the next server page without losing previous rows')
  await act(async () => root.render(history('saved')))
  await settle()
  assert(document.querySelectorAll('.activity-log-row').length === 5, 'Refresh page one after a saved definition changes')
  mode = 'error'
  await act(async () => root.render(history('failed')))
  await settle()
  assert(document.querySelector('[role="alert"]') && !document.body.textContent?.includes('Chưa có lịch sử'), 'Distinguish a load failure from an empty history')
  mode = 'ok'
  await act(async () => document.querySelector<HTMLButtonElement>('.employee-activity-more button')!.click())
  await settle()
  assert(document.querySelectorAll('.activity-log-row').length === 5, 'Retry failed history loading')
  mode = 'empty'
  await act(async () => root.render(history('empty')))
  await settle()
  assert(document.querySelector('.employee-activity-empty')?.textContent?.includes('Chưa có lịch sử'), 'Show a truthful empty state')
  mode = 'forbidden'
  await act(async () => root.render(history('forbidden')))
  await settle()
  assert(document.querySelector('[role="alert"]')?.textContent?.includes('không có quyền'), 'Show permission errors explicitly')
  mode = 'deferred'
  await act(async () => root.render(history('slow')))
  await act(async () => root.render(history('switched', 'WORKFLOW_DEFINITION')))
  await settle()
  mode = 'ok'
  await act(async () => release!())
  await settle()
  assert([...document.querySelectorAll('.activity-log-row strong')].every((node) => node.textContent?.includes(workflow.name)), 'Ignore a previous definition response after switching resources')
  assert(queries.some((url) => url.pathname.endsWith(`/workflow-definitions/${workflowId}/activity`)), 'Use the scoped workflow history endpoint')

  mode = 'complex'
  await act(async () => root.render(history('complex-changes')))
  await settle()
  const largeEntry = document.querySelector<HTMLElement>('.activity-log-row')!
  const disclosure = largeEntry.querySelector<HTMLDetailsElement>('.definition-history-details')!
  assert(!disclosure.open && largeEntry.getBoundingClientRect().height < 200, 'A large change must remain compact and collapsed by default')
  assert((largeEntry.querySelector('p')?.textContent?.length ?? 0) < 220, 'Show a short change summary rather than all property paths')
  assert(largeEntry.querySelector('p')?.textContent?.includes('Xóa 1 trường'), 'Summarize the actual removed field')
  await act(async () => disclosure.querySelector('summary')!.click())
  const detailScroll = disclosure.querySelector<HTMLElement>('.definition-history-detail-scroll')!
  assert(disclosure.open && detailScroll.clientHeight <= 320 && detailScroll.scrollHeight > detailScroll.clientHeight, 'Expanded detail uses a bounded scroll area')
  const detailRows = [...disclosure.querySelectorAll('tbody tr')]
  assert(detailRows.length === 32, 'Report the reorder, one removed field, and thirty real column edits without shifted-index noise')
  assert(detailRows.some(row => row.textContent?.includes('Trường “Mức độ ưu tiên”') && row.textContent.includes('Đã xóa')), 'Use the field label for the deletion')
  await act(async () => disclosure.querySelector('summary')!.click())
  assert(!disclosure.open && largeEntry.getBoundingClientRect().height < 200, 'Collapse restores the compact history row')
  mode = 'ok'

  await act(async () => root.render(formEditor()))
  await settle()
  assert(document.querySelector('.form-builder-info-card') && document.querySelector('.definition-history-section'), 'The saved form editor must include its history block')
  const infoTitle = document.querySelector('.form-builder-info-title')!
  assert(infoTitle.children.length === 1 && infoTitle.firstElementChild?.tagName === 'H2', 'The information heading must contain only the section title')
  const infoToggle = document.querySelector<HTMLButtonElement>('.form-builder-info-toggle')!
  await act(async () => infoToggle.click())
  assert(infoToggle.getAttribute('aria-expanded') === 'false' && infoTitle.children.length === 1, 'Collapsing must not add a duplicate code or group name')
  await act(async () => infoToggle.click())
  assert(infoToggle.getAttribute('aria-expanded') === 'true' && document.getElementById('form-builder-general-information'), 'Expanding must retain the general information controls')
  await act(async () => root.render(<div />))
  await act(async () => root.render(formEditor(true)))
  await settle()
  assert(!document.querySelector('.definition-history-section'), 'Do not request history before a form has an ID')
  await act(async () => root.render(workflowEditor()))
  await settle()
  assert(document.querySelector('.workflow-builder-info-card') && document.querySelector('.definition-history-section'), 'The saved workflow editor must include its history block')
  await act(async () => root.render(<div />))
  await act(async () => root.render(workflowEditor(true)))
  await settle()
  assert(!document.querySelector('.definition-history-section'), 'Do not request history before a workflow has an ID')
  await act(async () => root.render(<div />))
  if (screenshotView === 'changes') mode = 'complex'
  await act(async () => root.render(screenshotView === 'changes' ? history('screenshot-changes') : screenshotView === 'workflow' ? workflowEditor() : formEditor()))
  await settle()
  await act(async () => { await document.fonts.ready; await new Promise((resolve) => setTimeout(resolve, 80)) })
  assert(document.documentElement.scrollWidth <= window.innerWidth, 'History must fit the editor width')
  assert(document.querySelectorAll('.definition-history-section .activity-log-row').length === 5, 'Final editor screenshot must contain loaded history')
}

void run().then(() => { const result = document.getElementById('result')!; result.dataset.result = 'passed'; result.hidden = true }).catch((error: unknown) => { const result = document.getElementById('result')!; result.dataset.result = 'failed'; result.textContent = error instanceof Error ? error.stack ?? error.message : String(error) })
