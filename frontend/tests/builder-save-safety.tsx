import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { OverviewDashboard } from '../src/components/Dashboard'
import { WorkflowBuilderEditorPage } from '../src/components/workflow-builder/WorkflowBuilderEditorPage'
import { FormBuilderEditorPage } from '../src/components/form-builder/FormBuilderEditorPage'
import { FormGroupForm } from '../src/components/form-builder/FormGroupForm'
import { FormFieldProperties } from '../src/components/form-builder/FormFieldProperties'
import { DynamicFormRenderer, type DynamicFormRendererHandle } from '../src/components/dynamic-form/DynamicFormRenderer'
import { RequestMonitoringPage } from '../src/components/requests/RequestMonitoringPage'
import { defaultWorkflowBpmnXml } from '../src/components/workflow-builder/bpmn-workflow'
import type { DashboardData, NavigationItem } from '../src/types/erp'
import type { FormDefinition, FormField, WorkflowDefinition } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const tableFormatOnly = new URLSearchParams(location.search).get('scenario') === 'table-format'
const formId = '507f1f77bcf86cd799439011'
const workflowId = '507f1f77bcf86cd799439012'
const timestamp = '2026-12-20T03:00:00Z'
const form: FormDefinition = { id: formId, code: 'REVIEW', name: 'Review form', version: 1, status: 'DRAFT', group: { id: '507f1f77bcf86cd799439013', code: 'REVIEW', name: 'Review group', isActive: true }, fields: [{ key: 'reason', label: 'Reason', type: 'TEXT', required: false, order: 1 }], settings: { accessScope: 'ALL' }, createdAt: timestamp, updatedAt: timestamp }
const workflow: WorkflowDefinition = { id: workflowId, code: 'REVIEW_WORKFLOW', name: 'Initial workflow', version: 1, revision: 0, formDefinitionId: formId, status: 'DRAFT', bpmnXml: defaultWorkflowBpmnXml, startStepKey: 'APPROVAL_1', steps: [], createdBy: 'reviewer', createdAt: timestamp, updatedAt: timestamp }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let failSave = false
let groupLoadStatus = 404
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
  if (path === '/form-groups/507f1f77bcf86cd799439099') return groupLoadStatus === 200
    ? response({ data: { id: '507f1f77bcf86cd799439099', code: 'QA', name: 'QA restored group', isActive: true, sortOrder: 0 } })
    : response({ message: 'QA group load error' }, groupLoadStatus)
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
  let returnedToGroups = false
  await act(async () => root.render(<FormGroupForm formGroupId="507f1f77bcf86cd799439099" onBack={() => { returnedToGroups = true }} onSaved={noop} />))
  await waitFor(() => Boolean(document.querySelector('.data-state h2')))
  check(document.querySelector('.data-state h2')?.textContent === 'Không tìm thấy nhóm biểu mẫu', 'TC-GROUP-103: 404 must identify the missing group')
  check(!document.querySelector('.error-state'), 'TC-GROUP-103: a missing group is not a connection failure')
  await act(async () => document.querySelector<HTMLButtonElement>('.data-state button')!.click())
  check(returnedToGroups, 'TC-GROUP-103: allow returning to the group list')
  for (const status of [403, 500]) {
    groupLoadStatus = status
    await act(async () => root.render(<FormGroupForm key={status} formGroupId="507f1f77bcf86cd799439099" onBack={noop} onSaved={noop} />))
    await waitFor(() => Boolean(document.querySelector('.data-state h2')))
    check(document.querySelector(status === 403 ? '.permission-denied-state' : '.error-state'), 'Preserve distinct permission and transport errors')
  }
  groupLoadStatus = 200
  await act(async () => document.querySelector<HTMLButtonElement>('.error-state button')!.click())
  await waitFor(() => document.body.textContent!.includes('QA restored group'))
  check(!document.querySelector('.error-state'), 'A successful retry must clear the previous group load error')
  results.push({ scenario: 'group-404-not-found-403-permission-500-retry' })
  const sectionForm: FormDefinition = { ...form, id: 'qa-section', fields: [
    { key: 'section_title', label: 'Thông tin đề nghị', type: 'SECTION', required: false, order: 1 },
    { key: 'reason', label: 'Nội dung đề nghị', type: 'TEXT', required: true, order: 2 },
  ] }
  for (const mode of ['edit', 'preview', 'readonly'] as const) {
    const renderer = createRef<DynamicFormRendererHandle>()
    await act(async () => root.render(<DynamicFormRenderer key={mode} ref={renderer} mode={mode} formDefinition={sectionForm} initialValues={{ reason: 'QA reason' }} />))
    const section = document.querySelector('[data-dynamic-field="section_title"]')!
    check(section?.querySelector('h3')?.textContent === 'Thông tin đề nghị', 'TC-FORM-013: render the section title in every display mode')
    check(!section.querySelector('input, textarea, select, [required]'), 'TC-FORM-013: section titles must not expose data-entry controls')
    check(!Object.hasOwn(renderer.current!.getValues(), 'section_title'), 'TC-FORM-013: section titles must not be included in submitted values')
    if (mode === 'edit') check(renderer.current!.validate({ focus: false }).valid, 'TC-FORM-013: omitted section values must not prevent submitting valid fields')
  }
  await act(async () => root.render(<FormFieldProperties field={sectionForm.fields[0]} fieldIndex={0} allFields={sectionForm.fields} issues={[]} disabled={false} onChange={noop} />))
  const properties = document.getElementById('root')!.textContent!
  check(properties.includes('Nội dung tiêu đề') && !properties.includes('Loại trường') && !properties.includes('Bắt buộc nhập'), 'TC-FORM-013: keep the title-only inspector without type or required controls')
  results.push({ scenario: 'section-title-only-preview-edit-readonly-properties' })

  let tableField: FormField = {
    key: 'purchase_items', label: 'Danh sách hạng mục', type: 'TABLE', required: true, order: 1,
    tableConfig: {
      minRows: 1, maxRows: 2, allowAddRows: true, allowRemoveRows: true,
      columns: [
        { key: 'quantity', label: 'Số lượng', type: 'NUMBER', required: true, order: 1 },
        { key: 'price', label: 'Đơn giá dự kiến', type: 'NUMBER', required: true, order: 2 },
        { key: 'amount', label: 'Thành tiền', type: 'CURRENCY', required: false, order: 3, formula: '[quantity] * [price]' },
      ],
    },
  }
  await act(async () => root.render(<FormFieldProperties field={tableField} fieldIndex={0} allFields={[tableField]} issues={[]} disabled={false} onChange={(next) => { tableField = next }} />))
  const typeSelect = document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Kiểu dữ liệu cột 3"]')!
  check(typeSelect.textContent?.includes('Chọn kiểu dữ liệu'), 'A legacy CURRENCY column must not be mislabeled as NUMBER or TEXT')
  const tableProperties = document.getElementById('root')!.textContent!
  check(!tableProperties.includes('Cho phép thêm dòng') && !tableProperties.includes('Cho phép xóa dòng'), 'Remove the add/remove row configuration switches')
  await act(async () => typeSelect.click())
  check(![...document.querySelectorAll('[role="option"]')].some((option) => option.textContent?.trim() === 'Tiền tệ'), 'Do not offer CURRENCY for table columns')
  const numberOption = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((option) => option.textContent?.trim() === 'Số')!
  check(numberOption && numberOption.getAttribute('aria-selected') === 'false', 'Make NUMBER a distinct selectable option from CURRENCY')
  await act(async () => numberOption.click())
  check(tableField.tableConfig?.columns[2].type === 'NUMBER', 'Selecting Số must save NUMBER in the schema')
  check(tableField.tableConfig?.columns[2].formula === '[quantity] * [price]', 'Changing numeric format must preserve the row formula')
  const numericTableForm: FormDefinition = { ...form, fields: [tableField] }
  for (const mode of ['preview', 'edit', 'readonly'] as const) {
    await act(async () => root.render(<DynamicFormRenderer key={`numeric-table-${mode}`} mode={mode} formDefinition={numericTableForm} initialValues={{ purchase_items: [{ quantity: 2, price: 1500.25 }] }} />))
    check(!document.getElementById('root')!.textContent!.includes('VNĐ') && !document.querySelector('.dynamic-currency-control'), `${mode}: NUMBER table columns must not acquire a currency suffix`)
    if (mode === 'readonly') check(document.querySelector('tbody td:last-child')?.textContent === '3.000,5', 'Readonly calculated NUMBER must preserve decimals')
    else {
      const amount = document.querySelector<HTMLInputElement>('[aria-label="Thành tiền"]')!
      check(amount.value === '3.000,5' && amount.readOnly, `${mode}: calculated NUMBER stays numeric, precise and read-only`)
      const add = document.querySelector<HTMLButtonElement>('.dynamic-table-add')!
      check(add && !add.disabled, `${mode}: row actions remain available within configured limits`)
      check(document.querySelector<HTMLButtonElement>('.dynamic-table-action button')!.disabled, `${mode}: minimum row count still prevents deletion`)
      await act(async () => add.click())
      check(add.disabled && document.querySelectorAll('tbody tr').length === 2, `${mode}: maximum row count still prevents adding extra rows`)
    }
  }
  results.push({ scenario: 'table-number-currency-schema-preview-edit-readonly-and-row-limits' })
  if (tableFormatOnly) {
    const result = document.getElementById('result')!
    result.dataset.result = 'passed'
    result.textContent = JSON.stringify(results)
    return
  }

  const originalFields = form.fields
  form.fields = [
    { key: 'simple_scroll', label: 'Trường kiểm tra cuộn', type: 'TEXT', required: false, order: 1 },
    { ...tableField, key: 'table_scroll', label: 'Bảng kiểm tra cuộn', order: 2, tableConfig: {
      ...tableField.tableConfig!, columns: Array.from({ length: 10 }, (_, index) => ({
        key: `scroll_column_${index}`, label: `Cột ${index + 1}`, type: 'NUMBER' as const, required: false, order: index + 1,
      })),
    } },
    ...Array.from({ length: 32 }, (_, index): FormField => ({ key: `scroll_field_${index}`, label: `Trường nội dung ${index + 1}`, type: 'TEXT', required: false, order: index + 3 })),
  ]
  await act(async () => root.render(<FormBuilderEditorPage key="properties-scroll" formDefinitionId={formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} />))
  await waitFor(() => Boolean(document.querySelector('.form-builder-properties-pane')))
  const palettePane = document.querySelector<HTMLElement>('.form-builder-palette .form-builder-sticky-pane')!
  const paletteBody = document.querySelector<HTMLElement>('.form-builder-palette-body')!
  check(getComputedStyle(palettePane).position === 'sticky' && getComputedStyle(paletteBody).overflowY === 'auto', 'Keep the left field palette sticky and independently scrollable')
  for (const label of ['Trường kiểm tra cuộn', 'Bảng kiểm tra cuộn']) {
    await act(async () => window.scrollTo({ top: 0, behavior: 'instant' }))
    const canvasField = [...document.querySelectorAll<HTMLElement>('.form-builder-canvas-field')].find((item) => item.textContent?.includes(label))!
    check(canvasField, `Missing scroll test field ${label}`)
    await act(async () => canvasField.click())
    const pane = document.querySelector<HTMLElement>('.form-builder-properties-pane')!
    const body = pane.querySelector<HTMLElement>('.form-builder-properties-body')!
    const advanced = body.querySelector<HTMLDetailsElement>('.form-builder-advanced-section')!
    check(getComputedStyle(pane).position === 'static' && getComputedStyle(pane).maxHeight === 'none', `${label}: inspector must use natural document positioning and height`)
    check([pane, body].every((node) => getComputedStyle(node).overflowY === 'visible' && getComputedStyle(node).overflowX === 'visible'), `${label}: remove nested inspector scroll areas`)
    check(advanced === body.lastElementChild, `${label}: advanced settings must remain the final property section`)
    await act(async () => advanced.querySelector<HTMLElement>('summary')!.click())
    check(advanced.open, `${label}: advanced settings must expand`)
    await act(async () => advanced.querySelector<HTMLElement>('summary')!.click())
    check(!advanced.open, `${label}: advanced settings must collapse`)
    if (label.startsWith('Bảng')) check(body.scrollHeight > innerHeight, 'Exercise a table inspector taller than the viewport')
    const initialTop = pane.getBoundingClientRect().top
    const initialScroll = window.scrollY
    await act(async () => window.scrollTo({ top: initialTop + 200, behavior: 'instant' }))
    await settle()
    const delta = window.scrollY - initialScroll
    check(delta > 0 && Math.abs(pane.getBoundingClientRect().top - (initialTop - delta)) < 2, `${label}: inspector must move with the page instead of sticking`)
    check(pane.scrollTop === 0 && body.scrollTop === 0, `${label}: inspector must not use its own scroll position`)
    const history = document.querySelector<HTMLElement>('.definition-history-section')!
    await act(async () => history.scrollIntoView({ block: 'end', behavior: 'instant' }))
    await settle()
    const historyRect = history.getBoundingClientRect()
    check(historyRect.top >= 0 && historyRect.bottom <= innerHeight + 1, `${label}: page scrolling must reach change history`)
    check(pane.getBoundingClientRect().bottom <= historyRect.top, `${label}: inspector must end above change history without overlapping it`)
    check(getComputedStyle(palettePane).position === 'sticky' && getComputedStyle(paletteBody).overflowY === 'auto', 'Inspector changes must not affect the palette scroll policy')
  }
  form.fields = originalFields
  results.push({ scenario: 'natural-inspector-scroll-simple-and-long-table-advanced-last-history-visible-palette-preserved' })
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'
  result.textContent = JSON.stringify(results)
}
void run().catch((error: unknown) => { const result = document.getElementById('result')!; result.dataset.result = 'failed'; result.textContent = String(error) })
