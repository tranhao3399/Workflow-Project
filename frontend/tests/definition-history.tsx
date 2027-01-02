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
let mode: 'ok' | 'error' | 'forbidden' | 'empty' | 'deferred' | 'complex' | 'mixed' | 'layout' = 'ok'
const longDescription = 'Nội dung mô tả dài cần hiển thị đầy đủ. '.repeat(12) + '\n' + 'Chuỗikhôngcókhoảngtrắng'.repeat(30)
const quantity = { key: 'quantity', label: 'Số lượng', type: 'NUMBER', order: 0 }
const tableField = { key: 'items', label: 'Bảng chi tiết', type: 'TABLE', order: 0, tableConfig: { columns: [{ key: 'name', label: 'Nội dung', type: 'TEXT' }] } }
const approvalStep = { stepKey: 'approval', name: 'Trưởng phòng phê duyệt', type: 'APPROVAL', dueInHours: 24, approvalMode: 'ANY' }
const gateway = { stepKey: 'gateway', name: 'Kiểm tra hạn mức', type: 'CONDITION', condition: { fieldKey: 'amount', operator: 'GREATER_THAN', value: 100 }, onTrueStepKey: 'approval' }
const mixedFormChanges = [
  { before: { name: 'Đề nghị mua sắm thiết bị' }, after: { name: 'Đề nghị mua sắm' } },
  { before: { fields: [] }, after: { fields: [quantity] } },
  { before: { fields: [tableField] }, after: { fields: [] } },
  { before: { description: 'Mô tả cũ' }, after: { description: longDescription } },
  { before: { fields: [quantity] }, after: { fields: [{ ...quantity, validation: { min: 1 } }] } },
  { before: { name: 'Cũ', status: 'DRAFT' }, after: { name: 'Mới', status: 'PUBLISHED' } },
]
const mixedWorkflowChanges = [
  { before: { steps: [approvalStep] }, after: { steps: [{ ...approvalStep, dueInHours: 48 }] } },
  { before: { name: 'Duyệt mua sắm thiết bị' }, after: { name: 'Duyệt mua sắm' } },
  { before: { steps: [approvalStep] }, after: { steps: [{ ...approvalStep, dueInHours: 48, approvalMode: 'ALL' }] } },
  { before: { steps: [gateway] }, after: { steps: [{ ...gateway, condition: { ...gateway.condition, value: 200 } }] } },
  { before: { description: 'Mô tả cũ' }, after: { description: longDescription } },
  { before: { steps: [gateway] }, after: { steps: [{ ...gateway, onTrueStepKey: 'other-step' }] } },
]
const positionedStep = { ...approvalStep, uiPosition: { x: 100, y: 200 } }
const movedStep = { ...positionedStep, uiPosition: { x: 150, y: 240 } }
const workflowLayoutChanges = [
  { before: { steps: [positionedStep] }, after: { steps: [movedStep] } },
  { before: { steps: [positionedStep] }, after: { steps: [positionedStep] } },
  { before: { steps: [positionedStep] }, after: { steps: [{ ...movedStep, dueInHours: 48 }] } },
  undefined,
]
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
    const displayedRecords = mode === 'layout' ? records.slice(0, workflowLayoutChanges.length).map((entry, index) => ({
      ...entry, action: 'WORKFLOW.UPDATED', resource: { type: 'WORKFLOW_DEFINITION', name },
      changes: workflowLayoutChanges[index], metadata: { changedGraph: true },
    })) : mode === 'mixed' ? records.map((entry, index) => ({
      ...entry, action: `${isForm ? 'FORM' : 'WORKFLOW'}.UPDATED`, resource: { type: isForm ? 'FORM_DEFINITION' : 'WORKFLOW_DEFINITION', name },
      changes: (isForm ? mixedFormChanges : mixedWorkflowChanges)[index], metadata: {},
    })) : mode === 'complex' ? records.map((entry, index) => index === 0 ? {
      ...entry, action: 'FORM.UPDATED', resource: { type: 'FORM_DEFINITION', name },
      changes: {
        before: { fields: [department, date, priority, items] },
        after: { fields: [{ ...date, order: 10 }, { ...department, order: 20 }, { ...items, order: 30, tableConfig: { columns: columns.map(column => ({ ...column, required: true })) } }] },
      },
    } : entry) : records
    const page = Number(url.searchParams.get('page'))
    const payload = { data: displayedRecords.slice((page - 1) * 5, page * 5), pagination: { page, limit: 5, total: displayedRecords.length, totalPages: Math.ceil(displayedRecords.length / 5) } }
    if (mode === 'deferred' && isForm) return new Promise<Response>((resolve) => { release = () => resolve(response(payload)) })
    return response(payload)
  }
  if (path === '/form-definitions/reference-data') return response({ departments: [], positions: [] })
  if (path === '/workflow-definitions/form-options') return response({ forms: [form] })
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
const formEditor = (isNew = false) => <FormBuilderEditorPage formDefinitionId={isNew ? undefined : formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} onNotify={noop} />
const workflowEditor = (isNew = false) => <WorkflowBuilderEditorPage currentUserId="viewer" workflowDefinitionId={isNew ? undefined : workflowId} canViewForms canCreate canUpdate canDeleteDraft canPublishWorkflow canPublishPackage onBack={noop} onOpen={noop} onNotify={noop} />
const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)) }) }
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }

async function checkMixedHistory(type: DefinitionResourceType) {
  mode = 'mixed'
  const isForm = type === 'FORM_DEFINITION'
  await act(async () => root.render(history('mixed-' + type, type)))
  await settle()
  assert(document.querySelector('.employee-activity-heading h2')?.textContent === 'Lịch sử', 'Use the same history heading as Employees')
  const entries = [...document.querySelectorAll<HTMLElement>('.activity-log-row')]
  assert(entries.length === 5, 'Mixed history keeps server pagination')
  const simpleIndexes = isForm ? [0, 1, 2] : [0, 1]
  for (const index of simpleIndexes) assert(!entries[index].querySelector('details') && entries[index].querySelector('.definition-history-summary')?.textContent?.startsWith('Thay đổi:'), 'Simple changes must be readable without opening a table')
  assert(entries[0].querySelector('.definition-history-summary')?.textContent?.includes(isForm ? 'Đề nghị mua sắm thiết bị → Đề nghị mua sắm' : 'SLA: 24 giờ → 48 giờ'), 'Show both values inline, with units for SLA')
  if (isForm) {
    assert(entries[1].querySelector('.definition-history-summary')?.textContent?.includes('Đã thêm trường “Số lượng”'), 'Show an added field by label')
    assert(entries[2].querySelector('.definition-history-summary')?.textContent?.includes('Đã xóa trường “Bảng chi tiết”'), 'Show a removed field by label')
  }
  const disclosures = [...document.querySelectorAll<HTMLDetailsElement>('.definition-history-details')]
  assert(disclosures.length >= 2 && disclosures.every(detail => !detail.open && detail.querySelector('summary')?.textContent?.startsWith('Xem chi tiết')), 'Complex changes start collapsed')
  for (const detail of disclosures.slice(0, 2)) await act(async () => { detail.querySelector('summary')!.click(); await new Promise(resolve => setTimeout(resolve, 30)) })
  assert(disclosures[0].open && disclosures[1].open && disclosures[0].querySelector('summary')?.textContent === 'Thu gọn chi tiết', 'Each record expands independently and updates its label')
  for (const detail of disclosures.slice(0, 2)) {
    const table = detail.querySelector('table')!
    const cells = [...table.querySelectorAll('th')]
    const totalWidth = table.getBoundingClientRect().width
    cells.forEach((cell, index) => assert(Math.abs(cell.getBoundingClientRect().width / totalWidth - (index === 0 ? 0.2 : 0.4)) < 0.025, 'Comparison columns must use 20/40/40 widths'))
    const scroll = detail.querySelector<HTMLElement>('.definition-history-detail-scroll')!
    assert(scroll.scrollWidth <= scroll.clientWidth + 1, 'Comparison text must wrap without horizontal scrolling')
    assert([...table.querySelectorAll('td')].every(cell => getComputedStyle(cell).verticalAlign === 'top'), 'Compare values from the top of each cell')
  }
  const descriptionEntry = entries[isForm ? 3 : 4]
  const descriptionDetail = descriptionEntry.querySelector<HTMLDetailsElement>('details')!
  if (!descriptionDetail.open) await act(async () => { descriptionDetail.querySelector('summary')!.click(); await new Promise(resolve => setTimeout(resolve, 30)) })
  assert(descriptionDetail.querySelector('tbody tr td:last-child')?.textContent === longDescription, 'Long multiline descriptions must retain their full stored content')
  for (const time of document.querySelectorAll<HTMLElement>('.activity-log-row time')) {
    const bounds = time.getBoundingClientRect()
    assert(/\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/.test(time.textContent ?? '') && time.scrollWidth <= time.clientWidth + 1 && bounds.right <= innerWidth, 'Display the full date and time inside the container')
  }
  await act(async () => { disclosures[0].querySelector('summary')!.click(); await new Promise(resolve => setTimeout(resolve, 30)) })
  assert(!disclosures[0].open && disclosures[1].open, 'Collapsing one record must not close another')
  await act(async () => document.querySelector<HTMLButtonElement>('.employee-activity-more button')!.click())
  await settle()
  assert(document.querySelectorAll('.activity-log-row').length === 6 && disclosures[1].open && !document.querySelector('.employee-activity-more'), 'Load more retains existing records and expanded details')
  assert(document.documentElement.scrollWidth <= innerWidth, 'History must not overflow the page')
}

async function run() {
  mode = 'deferred'
  await act(async () => root.render(history('initial')))
  assert(document.querySelector('[role="status"]')?.textContent?.includes('Đang tải'), 'Show loading instead of an empty history while fetching')
  mode = 'ok'
  await act(async () => release!())
  await settle()
  assert(document.querySelectorAll('.activity-log-row').length === 5, 'Initially show five events')
  assert(document.querySelector('.activity-log-row .definition-history-sentence')?.textContent?.startsWith('Nguyễn Minh Anh (EMP0024)'), 'Use the recorded actor name and employee code')
  assert(document.querySelector('.activity-log-row .definition-history-summary')?.textContent?.includes('Cấu trúc biểu mẫu: Đã cập nhật'), 'Show actual builder change categories')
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
  assert(!document.querySelector('.definition-history-section'), 'Hide forbidden history without retry')
  mode = 'deferred'
  await act(async () => root.render(history('slow')))
  await act(async () => root.render(history('switched', 'WORKFLOW_DEFINITION')))
  await settle()
  mode = 'ok'
  await act(async () => release!())
  await settle()
  assert([...document.querySelectorAll('.activity-log-row .definition-history-sentence')].every((node) => node.textContent?.includes('quy trình') && !node.textContent?.includes(form.name)), 'Ignore a previous definition response after switching resources')
  assert(queries.some((url) => url.pathname.endsWith(`/workflow-definitions/${workflowId}/activity`)), 'Use the scoped workflow history endpoint')

  mode = 'complex'
  await act(async () => root.render(history('complex-changes')))
  await settle()
  const largeEntry = document.querySelector<HTMLElement>('.activity-log-row')!
  const disclosure = largeEntry.querySelector<HTMLDetailsElement>('.definition-history-details')!
  assert(!disclosure.open && largeEntry.getBoundingClientRect().height < 200, 'A large change must remain compact and collapsed by default')
  assert((largeEntry.querySelector('.definition-history-summary')?.textContent?.length ?? 0) < 220, 'Show a short change summary rather than all property paths')
  assert(largeEntry.querySelector('.definition-history-summary')?.textContent?.includes('Xóa 1 trường'), 'Summarize the actual removed field')
  await act(async () => disclosure.querySelector('summary')!.click())
  await settle()
  const detailScroll = disclosure.querySelector<HTMLElement>('.definition-history-detail-scroll')!
  assert(disclosure.open && detailScroll.clientHeight <= 320 && detailScroll.scrollHeight > detailScroll.clientHeight, 'Expanded detail uses a bounded scroll area')
  const detailRows = [...disclosure.querySelectorAll('tbody tr')]
  assert(detailRows.length === 32, 'Report the reorder, one removed field, and thirty real column edits without shifted-index noise')
  assert(detailRows.some(row => row.textContent?.includes('Trường “Mức độ ưu tiên”') && row.textContent.includes('Đã xóa')), 'Use the field label for the deletion')
  await act(async () => disclosure.querySelector('summary')!.click())
  assert(!disclosure.open && largeEntry.getBoundingClientRect().height < 200, 'Collapse restores the compact history row')
  await checkMixedHistory('FORM_DEFINITION')
  await checkMixedHistory('WORKFLOW_DEFINITION')
  mode = 'layout'
  await act(async () => root.render(history('workflow-layout', 'WORKFLOW_DEFINITION')))
  await settle()
  const [moved, redrawn, mixed, legacy] = document.querySelectorAll('.activity-log-row')
  for (const row of [moved, redrawn]) {
    assert(row?.querySelector('.definition-history-sentence')?.textContent === 'Nguyễn Minh Anh (EMP0024) · Đã điều chỉnh bố cục sơ đồ quy trình', 'Summarize layout edits on one line with the recorded performer')
    assert(row.querySelector('time') && !row.querySelector('.definition-history-summary, details'), 'Preserve the timestamp without a redundant summary or disclosure')
  }
  const mixedDetails = mixed?.querySelector<HTMLDetailsElement>('details')
  assert(mixedDetails?.querySelector('.definition-history-detail-heading')?.textContent === 'Nội dung thay đổi · 1 thay đổi', 'Count only the business change in a mixed layout update')
  await act(async () => mixedDetails!.querySelector('summary')!.click())
  const mixedCells = [...mixedDetails!.querySelectorAll('tbody td')].map(cell => cell.textContent)
  assert(mixedCells.length === 3 && mixedCells[1] === '24' && mixedCells[2] === '48', 'Preserve before and after SLA values without layout rows')
  assert(legacy?.querySelector('details') && !legacy.textContent?.includes('Đã điều chỉnh bố cục'), 'Keep old graph edits with missing snapshots distinguishable')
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
  if (screenshotView?.startsWith('history-')) mode = 'mixed'
  await act(async () => root.render(screenshotView?.startsWith('history-') ? history('screenshot-mixed', screenshotView === 'history-workflow' ? 'WORKFLOW_DEFINITION' : 'FORM_DEFINITION') : screenshotView === 'changes' ? history('screenshot-changes') : screenshotView === 'workflow' ? workflowEditor() : formEditor()))
  await settle()
  if (screenshotView?.startsWith('history-')) {
    const detail = document.querySelector<HTMLDetailsElement>('.definition-history-details')!
    await act(async () => { detail.querySelector('summary')!.click(); await new Promise(resolve => setTimeout(resolve, 30)) })
  }
  await act(async () => { await document.fonts.ready; await new Promise((resolve) => setTimeout(resolve, 80)) })
  assert(document.documentElement.scrollWidth <= window.innerWidth, 'History must fit the editor width')
  assert(document.querySelectorAll('.definition-history-section .activity-log-row').length === 5, 'Final editor screenshot must contain loaded history')
}

void run().then(() => { const result = document.getElementById('result')!; result.dataset.result = 'passed'; result.hidden = true }).catch((error: unknown) => { const result = document.getElementById('result')!; result.dataset.result = 'failed'; result.textContent = error instanceof Error ? error.stack ?? error.message : String(error) })
