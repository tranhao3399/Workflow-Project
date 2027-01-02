import { act, createRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { OverviewDashboard } from '../src/components/Dashboard'
import { WorkflowBuilderEditorPage } from '../src/components/workflow-builder/WorkflowBuilderEditorPage'
import { WorkflowPropertiesPanel } from '../src/components/workflow-builder/WorkflowPropertiesPanel'
import type { BpmnNodeSelection } from '../src/components/workflow-builder/bpmn-workflow'
import { FormBuilderEditorPage } from '../src/components/form-builder/FormBuilderEditorPage'
import { FormBuilderRequestPreview } from '../src/components/form-builder/FormBuilderRequestPreview'
import { FormGroupForm } from '../src/components/form-builder/FormGroupForm'
import { FormFieldProperties } from '../src/components/form-builder/FormFieldProperties'
import { AppShell } from '../src/components/ui/AppShell'
import { createField } from '../src/utils/form-builder'
import { currencyUnit } from '../src/utils/formatters'
import { formFieldTypes } from '../src/types/workflow'
import { DynamicFormRenderer, type DynamicFormRendererHandle } from '../src/components/dynamic-form/DynamicFormRenderer'
import { RequestMonitoringPage } from '../src/components/requests/RequestMonitoringPage'
import { defaultWorkflowBpmnXml } from '../src/components/workflow-builder/bpmn-workflow'
import type { DashboardData, NavigationItem } from '../src/types/erp'
import type { FormDefinition, FormField, WorkflowDefinition, WorkflowGraphValidationError } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const tableFormatOnly = new URLSearchParams(location.search).get('scenario') === 'table-format'
const inspectorScrollOnly = new URLSearchParams(location.search).get('scenario') === 'properties-scroll'
const builderUiOnly = new URLSearchParams(location.search).get('scenario') === 'builder-ui'
const sectionDividersOnly = new URLSearchParams(location.search).get('scenario') === 'section-dividers'
const dragVisualsOnly = new URLSearchParams(location.search).get('scenario') === 'drag-visuals'
const scopeScreenshotMode = new URLSearchParams(location.search).get('scopeStep')
const formId = '507f1f77bcf86cd799439011'
const workflowId = '507f1f77bcf86cd799439012'
const timestamp = '2026-12-20T03:00:00Z'
const form: FormDefinition = { id: formId, code: 'REVIEW', name: 'Review form', version: 1, status: 'DRAFT', group: { id: '507f1f77bcf86cd799439013', code: 'REVIEW', name: 'Review group', isActive: true }, fields: [{ key: 'reason', label: 'Reason', type: 'TEXT', required: false, order: 1 }], settings: { accessScope: 'ALL' }, createdAt: timestamp, updatedAt: timestamp }
const workflow: WorkflowDefinition = { id: workflowId, code: 'REVIEW_WORKFLOW', name: 'Initial workflow', version: 1, revision: 0, formDefinitionId: formId, status: 'DRAFT', bpmnXml: defaultWorkflowBpmnXml, startStepKey: 'APPROVAL_1', steps: [], createdBy: 'reviewer', createdAt: timestamp, updatedAt: timestamp }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let failSave = false
let groupLoadStatus = 404
const monitoringQueries: URLSearchParams[] = []
const apiCalls: { path: string; method: string }[] = []
let finishSave: (() => void) | undefined
let sentName: string | undefined
let finishFormSave: (() => void) | undefined
let sentFormName: string | undefined
let sentFormPayload: Partial<FormDefinition> | undefined
let dirty = false
window.addEventListener('workflow:unsaved-change', (event) => { dirty = (event as CustomEvent<{ isDirty?: boolean } | boolean>).detail === true })
window.fetch = async (input, options) => {
  const path = new URL(String(input), location.origin).pathname.replace(/^\/api/, '')
  apiCalls.push({ path, method: options?.method?.toUpperCase() ?? 'GET' })
  if (path === '/auth/me') return response({ data: { id: 'preview-user', fullName: 'Preview Viewer', email: 'preview@example.invalid', roles: [], permissions: [] } })
  if (path === `/workflow-definitions/${workflowId}` && options?.method === 'PATCH') {
    const body = JSON.parse(String(options.body)) as Partial<WorkflowDefinition>
    sentName = body.name
    return new Promise<Response>((resolve) => { finishSave = () => resolve(failSave ? response({ message: 'Không thể lưu quy trình.' }, 500) : response({ data: { ...workflow, ...body, revision: 1 } })) })
  }
  if (path === `/workflow-definitions/${workflowId}`) return response({ data: workflow })
  if (path === `/form-definitions/${formId}` && options?.method === 'PATCH') {
    const body = JSON.parse(String(options.body)) as Partial<FormDefinition>
    sentFormName = body.name
    sentFormPayload = body
    return new Promise<Response>((resolve) => { finishFormSave = () => resolve(failSave ? response({ message: 'Không thể lưu biểu mẫu.' }, 500) : response({ data: { ...form, ...body } })) })
  }
  if (path === `/form-definitions/${formId}`) return response({ data: form })
  if (path === '/form-definitions/reference-data') return response({ departments: [], positions: [] })
  if (path === '/form-groups') return response({ data: [{ ...form.group, formCount: 1, sortOrder: 0 }] })
  if (path === '/form-groups/507f1f77bcf86cd799439099') return groupLoadStatus === 200
    ? response({ data: { id: '507f1f77bcf86cd799439099', code: 'QA', name: 'QA restored group', isActive: true, sortOrder: 0 } })
    : response({ message: 'QA group load error' }, groupLoadStatus)
  if (path.endsWith('/activity')) return response({ data: [], pagination: { page: 1, limit: 5, total: 0, totalPages: 1 } })
  if (path === '/workflow-definitions/form-options') return response({ forms: [form] })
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

async function checkWorkflowValidationNavigation() {
  const fetchBeforeTest = window.fetch
  const notificationNodeId = 'UserTask_Approval'
  const notificationStepKey = 'NOTIFY_PURCHASING'
  const inlinePositionMessage = 'Chức danh đã chọn không còn thuộc phòng ban này. Vui lòng chọn lại.'
  const departments = [
    { id: '507f1f77bcf86cd799439021', code: 'OPS', name: 'Vận hành', notificationPositionIds: ['507f1f77bcf86cd799439031', '507f1f77bcf86cd799439032'] },
    { id: '507f1f77bcf86cd799439022', code: 'OTHER', name: 'Phòng khác', notificationPositionIds: ['507f1f77bcf86cd799439032'] },
  ]
  const positions = [
    { id: '507f1f77bcf86cd799439031', code: 'STAFF', name: 'Nhân viên' },
    { id: '507f1f77bcf86cd799439032', code: 'LEAD', name: 'Trưởng phòng' },
  ]
  let savedXml = defaultWorkflowBpmnXml
    .replaceAll('bpmn:userTask', 'bpmn:serviceTask')
    .replace(/<wf:approval[^>]+\/>/, '<wf:action stepKey="notify_purchasing" actionType="SEND_NOTIFICATION" assigneeRuleType="POSITION_IN_DEPARTMENT" nextFlow="Flow_End" />')
  let saveIssues: WorkflowGraphValidationError[] = []
  let publishIssues: WorkflowGraphValidationError[] = []
  let attemptedXml = ''
  window.fetch = async (input, options) => {
    const path = new URL(String(input), location.origin).pathname.replace(/^\/api/, '')
    if (path === '/workflow-definitions/reference-data') return response({ roles: [], users: [], employees: [], departments, positions })
    if (path === `/workflow-definitions/${workflowId}/validate`) return response({ data: { valid: false, errors: publishIssues } })
    if (path === `/workflow-definitions/${workflowId}`) {
      if (options?.method === 'PATCH') {
        const payload = JSON.parse(String(options.body)) as { bpmnXml: string; name: string }
        attemptedXml = payload.bpmnXml
        if (saveIssues.length) return response({ message: 'Cấu hình quy trình không hợp lệ.', errors: saveIssues }, 400)
        savedXml = payload.bpmnXml
        return response({ data: { ...workflow, ...payload, revision: 1 } })
      }
      return response({ data: { ...workflow, bpmnXml: savedXml } })
    }
    return fetchBeforeTest(input, options)
  }

  try {
    await act(async () => root.render(<WorkflowBuilderEditorPage key="workflow-validation-navigation" workflowDefinitionId={workflowId} canViewForms canCreate canUpdate canDeleteDraft={false} canPublishWorkflow canPublishPackage onBack={noop} onOpen={noop} onNotify={noop} />))
    const node = (id: string) => document.querySelector<SVGGElement>(`.djs-element[data-element-id="${id}"]`)
    const selectNode = (id: string) => act(async () => {
      node(id)?.querySelector('.djs-hit')?.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, view: window }))
    })
    const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === label)!
    const department = () => document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Phòng ban nhận thông báo"]')!
    const positionsGroup = () => document.querySelector<HTMLFieldSetElement>('.workflow-checkbox-collection')
    const positionChecks = () => [...document.querySelectorAll<HTMLInputElement>('.workflow-checkbox-list input')]
    const chooseDepartment = async (name: string) => {
      await act(async () => department().click())
      const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((item) => item.textContent?.trim() === name)
      check(option, `Department option ${name} is available`)
      await act(async () => option!.click())
    }
    const notificationIssue = (code: string, field: string, message: string, elementId?: string): WorkflowGraphValidationError => ({
      code, path: `steps.${notificationStepKey}.actionConfig.assigneeRule.${field}`, message, stepKey: notificationStepKey, ...(elementId ? { elementId } : {}),
    })
    const save = async (...issues: WorkflowGraphValidationError[]) => {
      attemptedXml = ''
      saveIssues = issues
      check(!button('Lưu').disabled, 'The failed save must preserve the dirty draft')
      await act(async () => button('Lưu').click())
      await waitFor(() => Boolean(attemptedXml && document.querySelector('.workflow-validation-list')))
    }

    await waitFor(() => Boolean(node(notificationNodeId)) && !document.querySelector('.workflow-bpmn-loading'))
    await setName('Bản nháp đang chỉnh')
    await selectNode(notificationNodeId)
    await waitFor(() => Boolean(department()))
    check(!positionChecks().length, 'Positions are unavailable before choosing a department')
    const departmentMessage = 'Vui lòng chọn phòng ban nhận thông báo.'
    await save(notificationIssue('NOTIFICATION_DEPARTMENT_REQUIRED', 'departmentId', departmentMessage, notificationNodeId))
    await waitFor(() => department()?.getAttribute('aria-invalid') === 'true')
    check(department().closest('label')?.querySelector('.field-error')?.textContent === departmentMessage, 'The department message appears under its field')
    check(!attemptedXml.includes('departmentId='), 'The missing department is absent from the saved XML')

    await chooseDepartment('Vận hành')
    await waitFor(() => positionChecks().length === 2)
    const requiredMessage = 'Vui lòng chọn ít nhất một chức danh nhận thông báo.'
    await save(notificationIssue('NOTIFICATION_POSITION_REQUIRED', 'positionIds', requiredMessage))
    await waitFor(() => positionsGroup()?.querySelector('.field-error')?.textContent === requiredMessage)
    check(!attemptedXml.includes('positionIds='), 'The missing positions are absent from the saved XML')
    for (const checkBox of positionChecks()) await act(async () => checkBox.click())
    await chooseDepartment('Phòng khác')
    await waitFor(() => positionChecks().length === 1 && positionChecks()[0].checked)

    // A large horizontal pan forces validation navigation to bring the node back into the canvas.
    await selectNode('EndEvent_Approved')
    const canvas = document.querySelector<HTMLElement>('.workflow-bpmn-canvas')!
    const outsideCanvas = () => node(notificationNodeId)!.getBoundingClientRect().right < canvas.getBoundingClientRect().left
    await act(async () => {
      const svg = canvas.querySelector('.djs-container svg')!
      svg.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, view: window }))
      svg.dispatchEvent(new WheelEvent('wheel', { deltaX: 2200, bubbles: true, cancelable: true }))
    })
    await waitFor(outsideCanvas)
    const invalidPosition = notificationIssue('NOTIFICATION_POSITION_INVALID', 'positionIds', 'Hãy chọn chức danh đang hoạt động và được gán cho phòng ban nhận thông báo.')
    const otherIssue = { code: 'BPMN_NODE_NAME_REQUIRED', path: 'bpmnXml.name', message: 'Node BPMN phải có tên hiển thị.', elementId: 'EndEvent_Approved', stepKey: notificationStepKey }
    const unknownNodeIssue = { code: 'START_STEP_NOT_FOUND', path: 'startStepKey', stepKey: 'REMOVED_STEP', message: 'Bước bắt đầu phải tham chiếu một node đang tồn tại.' }
    const conflictingPosition = notificationIssue('BPMN_ASSIGNEE_ID_INVALID', 'positionIds', 'Danh sách chức danh chứa mã không hợp lệ.')
    await save(invalidPosition, otherIssue, unknownNodeIssue, conflictingPosition)
    await waitFor(() => positionsGroup()?.querySelector('.field-error')?.textContent === inlinePositionMessage)
    check(!outsideCanvas() && node(notificationNodeId)?.classList.contains('selected') && node(notificationNodeId)?.classList.contains('workflow-bpmn-error'), 'The stepKey-only error selects, highlights and pans to the notification node')
    check(positionsGroup()?.getAttribute('aria-invalid') === 'true', 'The position field keeps its validation styling')
    check(attemptedXml.includes(`departmentId="${departments[1].id}"`) && attemptedXml.includes(`positionIds="${positions[1].id}"`) && !attemptedXml.includes(positions[0].id), 'Changing departments keeps only compatible persisted positions')
    check(document.querySelector<HTMLInputElement>('[data-workflow-property="name"]')?.value === 'Bản nháp đang chỉnh' && dirty, 'Failed validation preserves unsaved metadata and diagram edits')
    const issueButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.workflow-validation-list button')]
    check(issueButtons().length === 4, 'Each returned issue has its own entry')
    await act(async () => issueButtons()[1].click())
    await waitFor(() => node('EndEvent_Approved')?.classList.contains('selected') === true)
    check(document.querySelector('.workflow-properties-body .field-error')?.textContent === otherIssue.message, 'Explicit elementId takes precedence and opens the matching field')
    await act(async () => issueButtons()[2].click())
    check(node('EndEvent_Approved')?.classList.contains('selected') && issueButtons()[2].textContent?.includes(unknownNodeIssue.message), 'An unresolved step keeps its detailed message at page level and preserves the selected node')
    await act(async () => issueButtons()[3].click())
    await waitFor(() => positionsGroup()?.querySelector('.field-error')?.textContent === conflictingPosition.message)
    await act(async () => issueButtons()[0].click())
    await waitFor(() => positionChecks().length === 1 && positionChecks()[0].checked)
    check(positionsGroup()?.querySelector('.field-error')?.textContent === inlinePositionMessage, 'Returning to an issue preserves both its message and the draft selection')

    // Publishing first saves and can replace the imported XML before the validate call returns.
    saveIssues = []
    publishIssues = [invalidPosition]
    await act(async () => button('Phát hành').click())
    const confirm = document.querySelector<HTMLButtonElement>('[role="dialog"] .primary-button')!
    await act(async () => confirm.click())
    await waitFor(() => !document.querySelector('[role="dialog"]')
      && !document.querySelector('.workflow-bpmn-loading')
      && node(notificationNodeId)?.classList.contains('selected') === true
      && positionsGroup()?.querySelector('.field-error')?.textContent === inlinePositionMessage)
    check(positionChecks()[0].checked && !dirty, 'Publish validation opens the correct node after the saved diagram is reimported')
  } finally {
    window.fetch = fetchBeforeTest
  }
}

export function TablePropertiesHarness({ initialField, onChange }: { initialField: FormField; onChange: (field: FormField) => void }) {
  const [field, setField] = useState(initialField)
  return <FormFieldProperties field={field} fieldIndex={0} allFields={[field]} issues={[]} disabled={false} onChange={(next) => { setField(next); onChange(next) }} />
}
async function checkInspectorLayout() {
  const originalFields = form.fields
  const footer = document.createElement('div')
  footer.style.height = '600px'
  document.body.append(footer)
  const findCanvasField = (label: string) => [...document.querySelectorAll<HTMLElement>('.form-builder-canvas-field')].find((item) => item.textContent?.includes(label))!
  const properties = () => document.querySelector<HTMLElement>('.form-builder-properties-body')!
  const pane = () => document.querySelector<HTMLElement>('.form-builder-properties-pane')!
  const paint = async () => {
    await settle()
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  }
  const rect = (element: Element) => element.getBoundingClientRect()
  const near = (left: number, right: number) => Math.abs(left - right) < 2
  try {
    form.fields = [
      { key: 'simple_scroll', label: 'Trường kiểm tra cuộn', type: 'TEXT', required: false, order: 1 },
      { key: 'table_scroll', label: 'Bảng kiểm tra cuộn', type: 'TABLE', required: true, order: 2, tableConfig: {
        minRows: 1, maxRows: 20, allowAddRows: true, allowRemoveRows: true,
        columns: Array.from({ length: 10 }, (_, index) => ({ key: `scroll_column_${index}`, label: `Cột ${index + 1}`, type: 'NUMBER' as const, required: false, order: index + 1 })),
      } },
      ...Array.from({ length: 32 }, (_, index): FormField => ({ key: `scroll_field_${index}`, label: `Trường nội dung ${index + 1}`, type: 'TEXT', required: false, order: index + 3 })),
    ]
    await act(async () => root.render(<FormBuilderEditorPage key="properties-scroll" formDefinitionId={formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} onNotify={noop} />))
    await waitFor(() => Boolean(findCanvasField('Bảng kiểm tra cuộn')))
    await act(async () => findCanvasField('Bảng kiểm tra cuộn').click())
    const layout = document.querySelector<HTMLElement>('.form-builder-editor-layout')!
    const palette = document.querySelector<HTMLElement>('.form-builder-palette-pane')!
    const paletteBody = document.querySelector<HTMLElement>('.form-builder-palette-body')!
    const canvas = document.querySelector<HTMLElement>('.form-builder-canvas-content')!
    const body = properties()
    const inspector = pane()
    const headings = [...layout.querySelectorAll<HTMLElement>('.form-builder-pane-heading')]
    await act(async () => window.scrollTo({ top: scrollY + rect(innerWidth > 860 ? layout : inspector).top - 12, behavior: 'instant' }))
    await paint()
    const layoutHeight = rect(layout).height
    check(canvas.scrollHeight > canvas.clientHeight && body.scrollHeight > body.clientHeight && paletteBody.scrollHeight > paletteBody.clientHeight, 'Long form, properties and palette must each have an internal scrollbar')
    check(near(rect(inspector).top, rect(inspector.parentElement!).top) && near(rect(inspector).bottom, rect(inspector.parentElement!).bottom), 'Properties must fill their column without a blank strip')
    check(near(rect(palette).top, rect(palette.parentElement!).top) && near(rect(palette).bottom, rect(palette.parentElement!).bottom), 'Palette must fill its column without a blank strip')
    if (innerWidth > 1140) {
      check(layoutHeight <= 840 && near(rect(palette).height, layoutHeight) && near(rect(inspector).height, layoutHeight) && near(rect(canvas.parentElement!).height, layoutHeight), 'All three desktop columns must share a bounded height')
    }
    check(document.documentElement.scrollWidth <= innerWidth + 1, 'The builder must not overflow the viewport horizontally')
    const advanced = body.querySelector<HTMLDetailsElement>('.form-builder-advanced-section')!
    check(advanced === body.lastElementChild && getComputedStyle(advanced).position === 'static', 'Advanced settings must remain the final normal-flow property section')
    const pageTop = scrollY
    const headerTops = headings.map((heading) => rect(heading).top)
    const canvasScroll = canvas.scrollTop
    const paletteScroll = paletteBody.scrollTop
    const advancedTop = rect(advanced).top
    await act(async () => { body.scrollTop = 150 })
    check(body.scrollTop > 0 && near(advancedTop - rect(advanced).top, body.scrollTop), 'Scrolling properties must move its contents normally')
    check(scrollY === pageTop && canvas.scrollTop === canvasScroll && paletteBody.scrollTop === paletteScroll, 'Property scrolling must not move the page or other columns')
    check(headings.every((heading, index) => near(rect(heading).top, headerTops[index])), 'Column headings must stay in place while properties scroll')
    await act(async () => { advanced.open = true; body.scrollTop = body.scrollHeight })
    const keyInput = advanced.querySelector<HTMLInputElement>('input')!
    check(rect(keyInput).top >= rect(body).top - 1 && rect(keyInput).bottom <= rect(body).bottom + 1, 'The last advanced input must be fully reachable')
    const propertyScroll = body.scrollTop
    await act(async () => { canvas.scrollTop = canvas.scrollHeight })
    check(canvas.scrollTop > canvasScroll && rect(findCanvasField('Trường nội dung 32')).bottom <= rect(canvas).bottom + 1, 'Canvas scrolling must reach the last field')
    check(scrollY === pageTop && body.scrollTop === propertyScroll && paletteBody.scrollTop === paletteScroll, 'Canvas scrolling must not move the page or side columns')
    await act(async () => { paletteBody.scrollTop = paletteBody.scrollHeight })
    check(paletteBody.scrollTop > 0 && body.scrollTop === propertyScroll && scrollY === pageTop, 'Palette scrolling must stay inside the palette')
    const topsBeforePageScroll = headings.map((heading) => rect(heading).top)
    const offsets = [paletteBody.scrollTop, canvas.scrollTop, body.scrollTop]
    await act(async () => window.scrollTo({ top: pageTop + 100, behavior: 'instant' }))
    await paint()
    const pageDelta = scrollY - pageTop
    check(pageDelta > 0 && headings.every((heading, index) => near(topsBeforePageScroll[index] - rect(heading).top, pageDelta)), 'Both side columns must move with the builder when the page scrolls; neither may follow the viewport')
    check([paletteBody.scrollTop, canvas.scrollTop, body.scrollTop].every((value, index) => value === offsets[index]), 'Page scrolling must preserve all three internal scroll positions')

    const count = document.querySelectorAll('.form-builder-canvas-field').length
    const addTable = [...document.querySelectorAll<HTMLButtonElement>('.form-builder-palette button')].find((button) => button.textContent?.trim() === 'Bảng dữ liệu')!
    const pageBeforeAdd = scrollY
    const layoutTopBeforeAdd = rect(layout).top
    await act(async () => addTable.click())
    await waitFor(() => document.querySelectorAll('.form-builder-canvas-field').length === count + 1)
    await paint()
    const added = [...document.querySelectorAll<HTMLElement>('.form-builder-canvas-field')].at(-1)!
    check(near(rect(layout).height, layoutHeight) && near(rect(layout).top, layoutTopBeforeAdd), `Adding fields must keep the builder size and visible position, including when the dirty header wraps ${JSON.stringify({ heightBefore: layoutHeight, heightAfter: rect(layout).height, topBefore: layoutTopBeforeAdd, topAfter: rect(layout).top, pageBefore: pageBeforeAdd, pageAfter: scrollY })}`)
    const pageAfterAdd = scrollY
    check(rect(added).top >= rect(canvas).top - 1 && rect(added).bottom <= rect(canvas).bottom + 1, 'The newly added field must be visible inside the canvas')
    check(properties() === body && body.scrollTop === 0, 'A new field must show its properties from the top')
    const newAdvanced = body.querySelector<HTMLDetailsElement>('.form-builder-advanced-section')!
    await act(async () => { newAdvanced.open = true; body.scrollTop = body.scrollHeight })
    const newKeyInput = newAdvanced.querySelector<HTMLInputElement>('input')!
    newKeyInput.focus({ preventScroll: true })
    const previousScroll = body.scrollTop
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(newKeyInput, 'new_table_key')
      newKeyInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    check(document.activeElement === newKeyInput && newKeyInput.value === 'new_table_key' && body.scrollTop === previousScroll, 'Editing the current key must preserve focus and inspector scrolling')
    await act(async () => findCanvasField('Trường kiểm tra cuộn').click())
    check(body.scrollTop === 0 && scrollY === pageAfterAdd, 'Selecting another field must reset its properties without scrolling the page')
    const history = document.querySelector<HTMLElement>('.definition-history-section')!
    await act(async () => history.scrollIntoView({ block: 'end', behavior: 'instant' }))
    await paint()
    check(rect(inspector).bottom <= rect(history).top + 1 && rect(palette).bottom <= rect(history).top + 1, 'Neither side column may cover history when scrolling past the builder')
    return [{ scenario: 'bounded-three-columns-independent-scroll-no-sticky-new-field-visible', viewport: { width: innerWidth, height: innerHeight } }]
  } finally {
    form.fields = originalFields
    footer.remove()
  }
}

async function checkBuilderUi() {
  const longLabel = 'Tên hạng mục mua sắm dành cho toàn bộ cửa hàng và đơn vị kinh doanh trong doanh nghiệp'
  const originalFields = form.fields
  const table: FormField = { key: 'purchase_items', label: 'Danh sách hạng mục', type: 'TABLE', required: true, order: 1, tableConfig: {
    minRows: 1, maxRows: 20, allowAddRows: true, allowRemoveRows: true, columns: [
      { key: 'item_name', label: longLabel, type: 'TEXT', required: true, order: 10, validation: { minLength: 0, maxLength: 160 } },
      { key: 'quantity', label: 'Số lượng', type: 'NUMBER', required: true, order: 20, validation: { min: 1 } },
      { key: 'price', label: 'Đơn giá', type: 'NUMBER', required: true, order: 30 },
      { key: 'total', label: 'Thành tiền', type: 'CURRENCY', required: false, order: 40, formula: '[quantity]*[price]' },
      { key: 'choice', label: 'Loại hạng mục', type: 'SELECT', required: false, order: 50, options: [{ value: 'A', label: 'Loại A', order: 1 }] },
      { key: 'date', label: 'Ngày nhận', type: 'DATE', required: false, order: 60 },
      { key: 'unnamed', label: '', type: 'TEXT', required: false, order: 70 },
    ],
  } }
  form.fields = [table]
  for (const type of formFieldTypes.filter((type) => type !== 'TABLE')) {
    const field = createField(type, form.fields)
    form.fields.push({ ...field, label: `Kiểm tra ${type}` })
  }
  const chooseField = async (index: number) => act(async () => document.querySelector<HTMLElement>(`.form-builder-canvas-field[data-field-index="${index}"]`)!.click())
  const toggles = () => [...document.querySelectorAll<HTMLButtonElement>('.form-builder-table-column-toggle')]
  const expanded = () => toggles().filter((button) => button.getAttribute('aria-expanded') === 'true')
  const selectColumn = async (index: number) => act(async () => toggles()[index].click())
  const setInput = async (input: HTMLInputElement, value: string) => act(async () => {
    input.focus({ preventScroll: true })
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  let hoverSequence = 0
  const hover = async (element: HTMLElement) => act(async () => {
    document.querySelector('[data-builder-ui-hover]')?.removeAttribute('data-builder-ui-hover')
    element.dataset.builderUiHover = 'true'
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    const done = new Promise<void>((resolve) => window.addEventListener('builder-ui:hovered', () => resolve(), { once: true }))
    document.getElementById('result')!.dataset.phase = `builder-ui-hover-${++hoverSequence}`
    await done
    await new Promise((resolve) => setTimeout(resolve, 170))
  })
  try {
    await act(async () => root.render(<AppShell sidebar={<div style={{ padding: 20 }}>NexaSport Workflow</div>} topBar={<div className="topbar">Form Builder</div>}><FormBuilderEditorPage key="builder-ui" onNotify={noop} formDefinitionId={formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} /></AppShell>))
    await waitFor(() => document.querySelectorAll('.form-builder-canvas-field').length === form.fields.length)
    const infoToggle = document.querySelector<HTMLButtonElement>('[aria-controls="form-builder-general-information"]')!
    const [allScope, restrictedScope] = document.querySelectorAll<HTMLButtonElement>('.form-builder-access-mode-btn')
    await act(async () => infoToggle.click())
    await act(async () => restrictedScope.click())
    const scopeToggle = document.querySelector<HTMLButtonElement>('[aria-controls="form-builder-scope-body"]')!
    check(Boolean(document.getElementById('form-builder-scope-body')), 'Restricted access controls still open')
    await act(async () => scopeToggle.click())
    const headers = [...document.querySelectorAll<HTMLElement>('.form-builder-top-header')]
    const cards = [...document.querySelectorAll<HTMLElement>('.form-builder-top-card')]
    check(headers.length === 3 && headers.every((header) => {
      const style = getComputedStyle(header)
      return Math.abs(header.getBoundingClientRect().height - 60) < 1
        && style.paddingLeft === '20px' && style.paddingRight === '20px' && style.alignItems === 'center'
    }), 'Collapsed headers and view tabs share 60px height, 20px insets and centered alignment')
    check(cards.slice(1).every((card, index) => Math.abs(card.getBoundingClientRect().top - cards[index].getBoundingClientRect().bottom - 16) < 1), 'Builder cards have a 16px vertical gap')
    check(Math.abs(infoToggle.getBoundingClientRect().right - scopeToggle.getBoundingClientRect().right) < 1, 'Disclosure buttons share the same right edge')
    await act(async () => infoToggle.click())
    check(Boolean(document.getElementById('form-builder-general-information')), 'General information controls still open')
    await act(async () => allScope.click())
    await chooseField(0)
    const layout = document.querySelector<HTMLElement>('.form-builder-editor-layout')!
    const sizes = getComputedStyle(layout).gridTemplateColumns.split(' ').map(parseFloat)
    check(sizes.length === 3 && Math.abs(sizes[0] - (innerWidth >= 1600 ? 210 : 180)) < 1 && Math.abs(sizes[2] - (innerWidth >= 1600 ? 350 : 300)) < 1, `Responsive three-column widths: ${sizes}`)
    check(document.documentElement.scrollWidth <= innerWidth + 1, 'No horizontal document overflow with the real app shell')
    check(expanded().length === 1 && toggles()[0].title.includes(longLabel) && toggles()[0].textContent?.includes('Văn bản'), 'Initially open one column and show full label with data type')
    check(toggles()[6].textContent?.includes('Cột 7'), 'An unnamed column uses its current position')
    check(toggles()[3].querySelector('small')?.textContent === 'Số · Tự động tính' && toggles()[3].title.includes('Tự động tính'), 'Formula columns include a plain-language calculation summary')
    check(!toggles()[1].textContent?.includes('Tự động tính'), 'Manual numeric columns do not have a calculation summary')
    const canvasField = (index: number) => document.querySelector<HTMLElement>(`.form-builder-canvas-field[data-field-index="${index}"]`)!
    const visibleTools = () => [...document.querySelectorAll<HTMLElement>('.form-builder-field-floating-actions')].filter((toolbar) => getComputedStyle(toolbar).visibility === 'visible')
    await chooseField(1)
    await hover(canvasField(0))
    check(canvasField(0).matches(':hover') && !canvasField(0).classList.contains('is-selected'), 'The real pointer must hover a different, unselected field')
    check(visibleTools().length === 1 && visibleTools()[0].closest('.form-builder-canvas-field') === canvasField(1), 'Hovering another field must not reveal a second toolbar')
    check(getComputedStyle(canvasField(0)).borderColor !== getComputedStyle(canvasField(1)).borderColor, 'Hovered and selected fields have distinct border colors')
    await chooseField(0)
    check(visibleTools().length === 1 && visibleTools()[0].closest('.form-builder-canvas-field') === canvasField(0), 'Clicking a hovered field transfers the single visible toolbar')
    check(canvasField(0).draggable, 'Fields must retain drag capability')
    await act(async () => {
      canvasField(0).dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: new DataTransfer() }))
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
    check(document.querySelector('.form-builder-canvas-list.is-dragging-active') && visibleTools().length === 0, 'Dragging still starts normally and temporarily hides editing tools')
    await act(async () => canvasField(0).dispatchEvent(new DragEvent('dragend', { bubbles: true })))
    check(visibleTools().length === 1, 'Editing tools return to the selected field after dragging')
    const actions = [...document.querySelectorAll<HTMLButtonElement>('.form-builder-table-column-actions button')]
    check(actions.every((button) => button.title && getComputedStyle(button).borderTopWidth === '0px' && getComputedStyle(button).backgroundColor === 'rgba(0, 0, 0, 0)'), 'Column ghost actions have no normal-state border or background and retain tooltips')
    check(actions[0].disabled && Number(getComputedStyle(actions[0]).opacity) < 1, 'Unavailable move actions remain visibly disabled')
    const rightAction = actions[1]
    await hover(rightAction)
    check(getComputedStyle(rightAction).backgroundColor !== 'rgba(0, 0, 0, 0)', 'Ghost actions gain a light hover background')
    const removeAction = actions[2]
    await hover(removeAction)
    const removeColor = getComputedStyle(removeAction).color
    check(removeColor !== getComputedStyle(rightAction).color && getComputedStyle(removeAction).backgroundColor !== 'rgba(0, 0, 0, 0)', 'Delete retains its danger color and light hover background')
    await act(async () => rightAction.focus({ preventScroll: true }))
    check(getComputedStyle(rightAction).outlineStyle !== 'none', 'Keyboard focus remains visible on ghost actions')
    check(new Set(actions.map((button) => `${button.getBoundingClientRect().width}x${button.getBoundingClientRect().height}`)).size === 1 && actions.every((button) => button.querySelector('svg')?.getAttribute('width') === '14'), 'Column actions share icon and hit-area dimensions')
    await selectColumn(0)
    check(expanded().length === 0, 'All accordion columns can be collapsed')
    await selectColumn(1)
    await selectColumn(2)
    check(expanded().length === 1 && expanded()[0] === toggles()[2], 'Opening a second column closes the previous one')
    const nameInput = document.querySelector<HTMLInputElement>('.form-builder-table-column-body:not([hidden]) input')!
    await setInput(nameInput, 'Đơn giá dự kiến')
    await act(async () => nameInput.blur())
    await selectColumn(2)
    await selectColumn(2)
    check(document.querySelector<HTMLInputElement>('.form-builder-table-column-body:not([hidden]) input')!.value === 'Đơn giá dự kiến', 'Collapsing must preserve edited column values')
    const card = expanded()[0].closest('.form-builder-table-column')!
    await act(async () => card.querySelectorAll<HTMLButtonElement>('.form-builder-table-column-actions button')[0].click())
    check(expanded().length === 1 && expanded()[0] === toggles()[1] && expanded()[0].textContent?.includes('Đơn giá dự kiến'), 'Move columns by stable identity while keeping the moved column open')
    await act(async () => document.querySelector<HTMLButtonElement>('.form-builder-add-column-button')!.click())
    check(expanded().length === 1 && expanded()[0] === toggles().at(-1), 'Adding a column opens only the new column')
    const added = expanded()[0].closest('.form-builder-table-column')!
    await act(async () => added.querySelector<HTMLButtonElement>('.danger-icon-action')!.click())
    check(toggles().length === 7 && expanded().length === 0, 'Deleting the expanded column leaves remaining column state intact')
    await selectColumn(0)
    const type = document.querySelector<HTMLButtonElement>('.form-builder-table-column-body:not([hidden]) [role="combobox"]')!
    const body = document.querySelector<HTMLElement>('.form-builder-properties-body')!
    await act(async () => { body.scrollTop += type.getBoundingClientRect().top - body.getBoundingClientRect().top - 100 })
    await act(async () => type.click())
    await settle()
    const menu = document.querySelector<HTMLElement>('.filter-select-menu')!
    const menuRect = menu.getBoundingClientRect()
    check(menu.parentElement === document.body && menuRect.top >= 0 && menuRect.bottom <= innerHeight + 1 && menuRect.right <= innerWidth + 1, 'Column dropdown escapes the scrolling panel and stays inside the viewport')
    await act(async () => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
    await selectColumn(6)
    const unnamedInput = document.querySelector<HTMLInputElement>('.form-builder-table-column-body:not([hidden]) input')!
    await setInput(unnamedInput, 'Ghi chú')
    await act(async () => unnamedInput.blur())
    const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Lưu')!
    await act(async () => save.click())
    await waitFor(() => Boolean(finishFormSave))
    check(sentFormPayload?.fields?.[0].tableConfig?.columns.map((column) => column.key).join(',') === 'item_name,price,quantity,total,choice,date,unnamed', 'Saving must retain all machine keys and the intended order')
    check(sentFormPayload?.fields?.[0].tableConfig?.columns.find((column) => column.key === 'total')?.formula === '[quantity]*[price]', 'Reordering and disclosure must not rewrite formulas')
    await act(async () => finishFormSave!())
    await settle()
    for (let index = 1; index < form.fields.length; index += 1) {
      await chooseField(index)
      check(document.querySelector<HTMLInputElement>('.form-builder-properties-body input')?.value === form.fields[index].label, `Other field properties still load: ${form.fields[index].type}`)
      const fieldPreview = canvasField(index)
      if (form.fields[index].type === 'CURRENCY') check(fieldPreview.querySelector('.form-builder-mock-suffix')?.textContent === currencyUnit, 'Currency design previews use the shared unit')
      if (form.fields[index].type === 'NUMBER') check(!fieldPreview.textContent?.includes(currencyUnit), 'Number design previews do not acquire currency units')
      check(document.documentElement.scrollWidth <= innerWidth + 1, `No document overflow for ${form.fields[index].type}`)
    }
    await chooseField(0)
    const reset = [...document.querySelectorAll<HTMLButtonElement>('.form-builder-table-config-actions button')].find((button) => button.textContent === 'Đặt lại cột')!
    await act(async () => reset.click())
    check(toggles().length === 1 && expanded().length === 1, 'Reset restores and expands the default column')
    // Leave a representative saved configuration in the screenshot.
    await act(async () => root.render(<div />))
    await act(async () => root.render(<AppShell sidebar={<div style={{ padding: 20 }}>NexaSport Workflow</div>} topBar={<div className="topbar">Form Builder</div>}><FormBuilderEditorPage key="builder-ui-screenshot" onNotify={noop} formDefinitionId={formId} canCreate canUpdate canDeleteDraft={false} onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} /></AppShell>))
    await waitFor(() => document.querySelectorAll('.form-builder-canvas-field').length === form.fields.length)
    await chooseField(0)
    await act(async () => document.querySelector('.form-builder-editor-layout')!.scrollIntoView({ block: 'start' }))
    return [{ scenario: 'responsive-accordion-stable-column-keys-formulas-and-all-field-types', hoverAndSelection: true, columnGhostActions: true, calculationSummary: true, viewport: { width: innerWidth, height: innerHeight }, columns: sizes }]
  } finally { form.fields = originalFields }
}

async function checkRequestPreview() {
  const callsBeforePreview = apiCalls.length
  const previewForm: FormDefinition = { ...form, fields: [
    { key: 'reason', label: 'Nội dung đề nghị', type: 'TEXT', required: true, order: 1 },
    { key: 'items', label: 'Danh sách hạng mục', type: 'TABLE', required: true, order: 2, tableConfig: {
      minRows: 1, maxRows: 3, allowAddRows: true, allowRemoveRows: true, columns: [{ key: 'name', label: 'Tên hạng mục', type: 'TEXT', required: true, order: 1 }],
    } },
    { key: 'attachment', label: 'Tệp kiểm tra', type: 'FILE', required: false, order: 3 },
  ] }
  await act(async () => root.render(<FormBuilderRequestPreview formDefinition={previewForm} createdAt={timestamp} />))
  await settle()
  const chatter = () => document.querySelector<HTMLElement>('.form-preview-sidebar')!
  const historyTab = () => [...chatter().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.textContent?.includes('Lịch sử'))!
  check(historyTab().textContent?.includes('(0)') && !chatter().querySelector('.request-timeline li') && !chatter().textContent?.includes('tạo phiếu nháp'), 'Preview must not claim a request was created or fabricate any history entries')
  check(chatter().textContent?.includes('Chưa có lịch sử thao tác trong chế độ xem trước.'), 'Preview must explain why no request history exists')
  const reason = document.querySelector<HTMLInputElement>('.form-preview-sheet [aria-label="Nội dung đề nghị"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(reason, 'Thử nhập trong bản xem trước')
    reason.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector<HTMLButtonElement>('.dynamic-table-add')!.click()
  })
  check(reason.value === 'Thử nhập trong bản xem trước' && document.querySelectorAll('tbody tr').length === 2, 'Preview must retain local form interactions')
  check(document.querySelector<HTMLInputElement>('.form-preview-sheet input[type="file"]')?.disabled, 'Preview must not upload attachments')
  await act(async () => [...chatter().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.textContent?.includes('Bình luận'))!.click())
  const comment = chatter().querySelector<HTMLTextAreaElement>('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(comment, 'Bình luận thử')
    comment.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const send = chatter().querySelector<HTMLButtonElement>('.request-comment-box-actions button')!
  check(send.disabled, 'Preview must not enable sending comments even when text has been entered')
  await act(async () => send.click())
  await act(async () => historyTab().click())
  check(historyTab().textContent?.includes('(0)') && !chatter().querySelector('.request-timeline li'), 'Form and comment interactions must not add request history in preview')
  check(apiCalls.slice(callsBeforePreview).every((call) => call.method === 'GET'), 'Preview interactions must not create requests, upload files, post comments or write audit logs')
  return [{ scenario: 'request-preview-no-fabricated-history-no-api-writes-comment-send-disabled' }]
}

async function checkSectionDividers() {
  const originalFields = form.fields
  const section = (key: string, order: number): FormField => ({ key, label: key, type: 'SECTION', required: false, order, layout: { columnSpan: 6 } })
  const fields: FormField[] = [section('First section', 1), { ...section('name', 2), type: 'TEXT' }, section('Next section', 3), section('Empty section', 4), { ...section('amount', 5), type: 'NUMBER' }]
  const design = async (key: string) => {
    await act(async () => root.render(<FormBuilderEditorPage key={key} formDefinitionId={formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} onNotify={noop} />))
    await waitFor(() => document.querySelectorAll('.form-builder-canvas-field').length === form.fields.length)
    await settle()
  }
  const hasDivider = (key: string) => {
    const element = document.querySelector<HTMLElement>(`[data-dynamic-field="${key}"]`)!
    check(Boolean(element), 'Expected visible section: ' + key)
    return getComputedStyle(element).borderTopWidth !== '0px'
  }
  const sectionStyle = (element: Element) => {
    const heading = getComputedStyle(element)
    const title = getComputedStyle(element.querySelector('.form-section-title')!)
    return JSON.stringify([heading.borderTopWidth, heading.borderTopColor, heading.paddingTop, heading.paddingBottom, title.fontFamily, title.fontSize, title.fontWeight, title.color, title.lineHeight])
  }
  try {
    form.fields = fields
    await design('section-first')
    let cards = document.querySelectorAll('.form-builder-canvas-field')
    const canvasHeading = cards[0].querySelector('.form-section-heading')!
    const sharedStyle = sectionStyle(canvasHeading)
    check(getComputedStyle(document.querySelector('.form-builder-sheet-title')!).borderBottomWidth === '0px', 'Canvas header must not have a fixed divider')
    for (const index of [0, 2, 3]) {
      const heading = cards[index].querySelector('.form-section-heading')!
      check(getComputedStyle(heading).borderTopWidth === '1px' && sectionStyle(heading) === sharedStyle, 'Every canvas section has the same divider, typography and spacing')
      check((cards[index] as HTMLElement).style.gridColumn.includes('12'), 'Sections must span all twelve canvas columns even with legacy half-width layout')
    }
    form.fields = [fields[1], fields[0], ...fields.slice(2)].map((field, index) => ({ ...field, order: index + 1 }))
    await design('data-first')
    cards = document.querySelectorAll('.form-builder-canvas-field')
    check(getComputedStyle(cards[1].querySelector('.form-section-heading')!).borderTopWidth === '1px', 'Moving data before a section must preserve its divider')

    form.fields = [fields[1]]
    await design('canvas-no-sections')
    check(!document.querySelector('.form-section-heading') && getComputedStyle(document.querySelector('.form-builder-sheet-title')!).borderBottomWidth === '0px', 'A form without sections must not acquire a divider or a section')

    const condition = { fieldKey: 'control', operator: 'EQUALS' as const, value: 'show' }
    const previewForm: FormDefinition = { ...form, description: 'Stored preview form description', fields: [
      { ...section('Hidden section', 1), visibilityCondition: condition },
      { ...section('Hidden data', 2), type: 'TEXT', visibilityCondition: condition },
      section('First visible', 3),
      { ...section('control', 4), type: 'TEXT', defaultValue: 'hide' },
      section('Next visible', 5), section('Empty visible', 6),
      { ...section('amount', 7), type: 'NUMBER' },
    ] }
    await act(async () => root.render(<FormBuilderRequestPreview key="section-preview" formDefinition={previewForm} createdAt={timestamp} />))
    await waitFor(() => Boolean(document.querySelector('[data-dynamic-field="First visible"]')))
    check(hasDivider('First visible') && hasDivider('Next visible') && hasDivider('Empty visible'), 'Every visible section has a divider, including first and consecutive sections')
    const first = document.querySelector<HTMLElement>('[data-dynamic-field="First visible"]')!
    const header = document.querySelector('.form-preview-sheet-header')!
    const contentTitle = header.querySelector('h2')!
    check(contentTitle.textContent === 'Nội dung phiếu' && !header.querySelector('p'), 'Preview must share the title-only request content header')
    check(!document.querySelector('.form-preview-sheet')!.textContent?.includes(previewForm.description!), 'Preview must omit form description only from its content presentation')
    check(previewForm.description === 'Stored preview form description', 'Preview must keep original form metadata intact')
    check(getComputedStyle(contentTitle).fontSize === '22px' && getComputedStyle(contentTitle).fontWeight === '750' && getComputedStyle(contentTitle).margin === '0px', 'Preview and requests must share typography without residual description spacing')
    check(getComputedStyle(header).borderBottomWidth === '0px' && getComputedStyle(header).paddingBottom === '0px' && first.getBoundingClientRect().top - header.getBoundingClientRect().bottom <= 24, 'Preview header has no divider or redundant padding')
    check(sectionStyle(first) === sharedStyle, 'Canvas and preview must use identical section styles')
    check(first.style.gridColumn === '1 / -1', 'Preview section must occupy the full form width')
    const control = document.querySelector<HTMLInputElement>('[data-dynamic-field="control"] input')!
    for (const value of ['show', 'hide']) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(control, value)
        control.dispatchEvent(new Event('input', { bubbles: true }))
      })
      check(hasDivider('First visible'), 'Hiding or showing earlier data must not change a section divider')
      if (value === 'show') check(hasDivider('Hidden section'), 'A newly visible first section must have its own divider')
      else check(!document.querySelector('[data-dynamic-field="Hidden section"]'), 'A hidden section must not leave its heading or divider behind')
    }
    await act(async () => root.render(<FormBuilderRequestPreview key="section-instructions" formDefinition={{ ...form, fields, settings: { ...form.settings, instructions: 'Please complete the fields.' } }} createdAt={timestamp} />))
    check(hasDivider('First section'), 'Visible form instructions before a section must retain its divider')
    await act(async () => root.render(<FormBuilderRequestPreview key="preview-no-sections" formDefinition={{ ...form, fields: [fields[1]] }} createdAt={timestamp} />))
    check(!document.querySelector('.form-section-heading') && getComputedStyle(document.querySelector('.form-preview-sheet-header')!).borderBottomWidth === '0px', 'Preview without sections must have no section or header divider')
    const longLabel = 'Tiêu đề phân đoạn dài cần hiển thị đầy đủ '.repeat(8) + 'x'.repeat(100)
    await act(async () => root.render(<FormBuilderRequestPreview key="long-section-preview" formDefinition={{ ...form, fields: [{ ...fields[0], label: longLabel }, fields[1]] }} createdAt={timestamp} />))
    const longTitle = document.querySelector<HTMLElement>('.form-section-title')!
    check(longTitle.textContent === longLabel && longTitle.scrollWidth <= longTitle.clientWidth + 1, 'Long section titles must wrap without losing text')
    check(document.documentElement.scrollWidth <= innerWidth, 'Section layout must not introduce page overflow')
    form.fields = fields
    await design('section-divider-screenshot')
    return [{ scenario: 'uniform-section-dividers-no-header-line-full-width-visibility-and-typography', viewport: `${innerWidth}x${innerHeight}`, passed: true }]
  } finally {
    form.fields = originalFields
  }
}

async function checkDragVisuals() {
  const originalFields = form.fields
  const fixture: FormField[] = []
  const add = (type: FormField['type'], label: string, span = 12) => {
    const field = createField(type, fixture)
    fixture.push({ ...field, label, layout: { columnSpan: span as 6 | 12 } })
  }
  add('TEXT', 'Full-width target')
  add('TEXT', 'Left target', 6)
  add('NUMBER', 'Right target', 6)
  for (const type of formFieldTypes) add(type, `Drag ${type}`)
  const cards = () => [...document.querySelectorAll<HTMLElement>('.form-builder-canvas-field')]
  const labels = () => cards().map(card => card.querySelector('.form-builder-mock-label')!.textContent)
  const tools = () => [...document.querySelectorAll<HTMLElement>('.form-builder-field-floating-actions')].filter(element => getComputedStyle(element).visibility === 'visible')
  const neutral = () => {
    for (const card of cards()) {
      const style = getComputedStyle(card)
      check(style.borderTopColor === 'rgba(0, 0, 0, 0)' && style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.boxShadow === 'none' && style.opacity === '1', 'Dragging must hide card highlights without fading any part of the drop line')
    }
    check(tools().length === 0 && !document.querySelector('.form-builder-drop-pill'), 'Only the drop line may remain; no toolbars or blue placement pills')
  }
  const over = async (element: HTMLElement, transfer: DataTransfer, x = 0.5, y = 0.1) => act(async () => {
    const rect = element.getBoundingClientRect()
    element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y }))
  })
  const cancel = async (element: HTMLElement) => act(async () => {
    element.dispatchEvent(new DragEvent('dragend', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 180))
  })
  const dropLineSelector = '.form-builder-drop-indicator'
  const dropLine = (horizontal: boolean, placement: string) => {
    const lines = document.querySelectorAll<HTMLElement>(dropLineSelector)
    check(lines.length === 1, `Expected one drop indicator for ${placement}; found ${lines.length}`)
    const rect = lines[0].getBoundingClientRect()
    check((horizontal ? rect.height : rect.width) === 2, 'The drop indicator must be 2 CSS pixels thick')
    check(getComputedStyle(lines[0]).position === 'absolute', 'The drop indicator must be outside the grid flow')
    return rect
  }
  let hoverSequence = 0
  const hover = async (element: HTMLElement) => act(async () => {
    document.querySelector('[data-builder-ui-hover]')?.removeAttribute('data-builder-ui-hover')
    element.dataset.builderUiHover = 'true'
    element.scrollIntoView({ block: 'center', behavior: 'instant' })
    const done = new Promise<void>(resolve => window.addEventListener('builder-ui:hovered', () => resolve(), { once: true }))
    document.getElementById('result')!.dataset.phase = `builder-ui-hover-drag-${++hoverSequence}`
    await done
    await new Promise(resolve => setTimeout(resolve, 170))
  })
  try {
    form.fields = fixture
    await act(async () => root.render(<AppShell sidebar={<div>Workflow</div>} topBar={<div className="topbar">Form Builder</div>}><FormBuilderEditorPage key="drag-visuals" formDefinitionId={formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} onNotify={noop} /></AppShell>))
    await waitFor(() => cards().length === fixture.length)
    const originalLabels = labels()
    const section = document.querySelector('.form-section-heading')!
    const sectionCard = section.closest<HTMLElement>('.form-builder-canvas-field')!
    const sectionBorder = getComputedStyle(section).borderTop
    const sheet = document.querySelector<HTMLElement>('.form-builder-sheet')!
    for (const index of [1, 2, ...fixture.slice(3).map((_, index) => index + 3)]) {
      const source = cards()[index]
      await act(async () => source.click())
      const transfer = new DataTransfer()
      await act(async () => {
        source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }))
        neutral()
        await new Promise(resolve => setTimeout(resolve, 40))
      })
      check(source.classList.contains('is-selected'), 'Dragging must preserve the selection state while hiding its visual styling')
      await over(cards()[0], transfer)
      neutral()
      check(dropLine(true, 'full width before row').bottom < cards()[0].getBoundingClientRect().top, 'A full-width row has one line above the target')
      await over(cards()[1], transfer)
      neutral()
      const rowLine = dropLine(true, 'two-column row')
      const left = cards()[1].getBoundingClientRect(), right = cards()[2].getBoundingClientRect()
      check(Math.abs(rowLine.left - left.left) < 1 && Math.abs(rowLine.right - (left.top === right.top ? right.right : left.right)) < 1 && rowLine.bottom < left.top, 'A single continuous line covers the width of the rendered target row')
      if (fixture[index].type !== 'TABLE' && fixture[index].type !== 'SECTION') {
        await over(cards()[0], transfer, 0.9, 0.5)
        neutral()
        check(dropLine(false, 'right side').left > cards()[0].getBoundingClientRect().right, 'A right-side drop places its vertical line outside the card')
        await over(cards()[0], transfer, 0.1, 0.5)
        check(dropLine(false, 'left side').right < cards()[0].getBoundingClientRect().left, 'A left-side drop places its vertical line outside the card')
      }
      await over(cards()[0], transfer, 0.5, 0.9)
      check(dropLine(true, 'after row').top > cards()[0].getBoundingClientRect().bottom, 'A drop below the row places its line outside the card')
      check(getComputedStyle(section).borderTop === sectionBorder, 'Section dividers must remain unchanged during dragging')
      await over(source, transfer, 0.5, 0.5)
      check(!document.querySelector(dropLineSelector), 'An invalid self-drop must clear the indicator')
      await cancel(source)
      check(!document.querySelector('[data-dragging], .form-builder-drag-preview') && tools().length === 1 && getComputedStyle(source).borderTopColor !== 'rgba(0, 0, 0, 0)', 'Cancelling restores the selected field and its toolbar')
      check(JSON.stringify(labels()) === JSON.stringify(originalLabels), 'Cancelled drags must not change field order or content')
    }

    const source = cards()[4]
    await act(async () => source.click())
    const transfer = new DataTransfer()
    await act(async () => { source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer })); await new Promise(resolve => setTimeout(resolve, 40)) })
    await hover(cards()[0])
    await over(cards()[0], transfer, 0.9, 0.5)
    neutral()
    check(cards()[0].matches(':hover'), 'Test hover suppression with a real browser pointer')
    await act(async () => cards()[0].dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: cards()[1] })))
    dropLine(false, 'leaving for another card inside the sheet')
    await act(async () => sheet.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: document.body })))
    check(!document.querySelector(dropLineSelector), 'Leaving the canvas removes its drop indicator')
    const sourceLabel = source.querySelector('.form-builder-mock-label')!.textContent
    await over(cards()[0], transfer)
    await act(async () => {
      const target = cards()[0], rect = target.getBoundingClientRect()
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 0.1 }))
      await new Promise(resolve => setTimeout(resolve, 180))
    })
    check(!document.querySelector('[data-dragging], .form-builder-drag-preview, ' + dropLineSelector) && cards()[0].querySelector('.form-builder-mock-label')!.textContent === sourceLabel && cards()[0].classList.contains('is-selected') && tools().length === 1, 'Dropping keeps the existing move logic and restores selection on the moved field')
    await hover(cards()[1])
    check(getComputedStyle(cards()[1]).borderTopColor !== 'rgba(0, 0, 0, 0)' && tools().length === 1, 'Normal hover and single selected toolbar return after dragging')
    const sheetHeight = sheet.getBoundingClientRect().height
    for (const palette of ['.is-standard-fields button', '.is-autofill-fields button']) {
      const button = document.querySelector<HTMLButtonElement>(palette)!
      const transfer = new DataTransfer()
      await act(async () => { button.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer })); await new Promise(resolve => setTimeout(resolve, 40)) })
      await over(cards()[0], transfer)
      neutral()
      await over(sectionCard, transfer, 0.5, 0.1)
      check(dropLine(true, 'before section').bottom < sectionCard.getBoundingClientRect().top, 'A drop above a section stays separate from its fixed divider')
      await over(sectionCard, transfer, 0.5, 0.9)
      check(dropLine(true, 'after section').top > sectionCard.getBoundingClientRect().bottom, 'A drop inside the section starts below the section heading')
      await over(sheet, transfer, 0.5, 0.99)
      neutral()
      const list = sheet.querySelector('.form-builder-canvas-list')!
      check(dropLine(true, 'sheet end').top > list.getBoundingClientRect().bottom && sheet.getBoundingClientRect().height === sheetHeight, 'The sheet-end line does not add height or shift fields')
      await cancel(button)
      check(!document.querySelector('[data-dragging], ' + dropLineSelector) && tools().length === 1 && cards()[0].classList.contains('is-selected'), 'Cancelling a palette drag restores the previous selection')
    }
    const advanced = document.querySelector<HTMLDetailsElement>('.form-builder-advanced-section')!
    await act(async () => { advanced.open = true })
    check(advanced.textContent?.includes('Mã biến') && !advanced.textContent.includes('Field ID'), 'Advanced settings use the shared Vietnamese field-key label')
    await act(async () => { advanced.open = false })
    // The browser runner starts actual mouse drags after this fixture is ready.
    document.querySelector('.form-builder-canvas-content')!.scrollTop = 0
    cards()[1].scrollIntoView({ block: 'center' })
    return [{ scenario: 'drag-visuals-all-types-single-drop-line-cancel-drop-hover-and-section-divider', types: formFieldTypes.length, viewport: `${innerWidth}x${innerHeight}`, passed: true }]
  } finally {
    form.fields = originalFields
  }
}

async function checkTableConfigLayout() {
  const originalFields = form.fields
  const longLabel = 'Chức danh cấp quản lý và bộ phận tiếp nhận hồ sơ tại tất cả cửa hàng'
  form.fields = [
    { key: 'layout_table', label: 'Bảng kiểm tra', type: 'TABLE', required: true, order: 1, tableConfig: {
      minRows: 1, maxRows: 20, allowAddRows: true, allowRemoveRows: true,
      columns: [
        { key: 'choice', label: longLabel, type: 'SELECT', required: false, order: 1, options: [{ value: 'A', label: 'Lựa chọn A', order: 1 }] },
        ...Array.from({ length: 28 }, (_, index) => ({ key: `col_${index}`, label: `Cột ${index + 2}`, type: 'TEXT' as const, required: false, order: index + 2 })),
      ],
    } },
    { key: 'layout_select', label: 'Danh sách lựa chọn', type: 'SELECT', required: false, order: 2,
      options: [{ value: 'A', label: 'Lựa chọn A', order: 1 }] },
    { key: 'layout_text', label: 'Ghi chú', type: 'TEXT', required: false, order: 3 },
  ]
  const selectField = (index: number) => act(async () => {
    document.querySelector<HTMLElement>(`.form-builder-canvas-field[data-field-index="${index}"]`)!.click()
  })
  const bounds = (element: Element) => element.getBoundingClientRect()
  const midpoint = (element: Element) => { const { top, height } = bounds(element); return top + height / 2 }
  const near = (left: number, right: number) => Math.abs(left - right) < 2

  try {
    await act(async () => root.render(<AppShell sidebar={<div>NexaSport Workflow</div>} topBar={<div className="topbar">Form Builder</div>}>
      <FormBuilderEditorPage formDefinitionId={formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} onNotify={noop} />
    </AppShell>))
    await waitFor(() => Boolean(document.querySelector('.form-builder-canvas-field[data-field-index="0"]')))
    await selectField(0)
    const body = () => document.querySelector<HTMLElement>('.form-builder-properties-body')!
    const header = document.querySelector<HTMLElement>('.form-builder-table-config > .form-builder-property-title')!
    const title = header.querySelector('strong')!
    const count = header.querySelector('.form-builder-table-config-title > span')!
    const [reset, add] = header.querySelectorAll('button')
    const panelWidth = Math.round(bounds(header).width)
    const noOverflow = () => check(body().scrollWidth <= body().clientWidth + 1, 'Properties panel has no horizontal overflow')
    check(count.textContent === '29/30 cột', 'The two-digit count is visible')
    check(near(midpoint(title), midpoint(count)), 'Table title and count share a row')
    check(near(midpoint(reset), midpoint(add)) && bounds(reset).right < bounds(add).left, 'Both actions share a row without overlap')
    check(getComputedStyle(reset).whiteSpace === 'nowrap' && getComputedStyle(add).whiteSpace === 'nowrap', 'Button labels stay on one line')
    const stacked = bounds(reset).top >= bounds(title).bottom
    check(stacked === (panelWidth < 288), `Table toolbar uses the width of its container (${panelWidth}px)`)
    check(near(bounds(add).right, bounds(header).right), `Add action stays aligned to the right edge (${JSON.stringify({ panelWidth, stacked, left: bounds(reset).left - bounds(header).left, right: bounds(header).right - bounds(add).right, actionsWidth: bounds(add.parentElement!).width })})`)
    if (stacked) check(near(bounds(reset).left, bounds(header).left), 'Reset stays aligned to the left edge on the actions row')
    else check(near(midpoint(title), midpoint(add)), 'Wide layout keeps the title and actions on one row')
    noOverflow()

    await act(async () => add.click())
    check(count.textContent === '30/30 cột' && add.disabled, 'Adding a column preserves the layout, count and limit')
    const firstColumn = document.querySelector<HTMLButtonElement>('.form-builder-table-column-toggle')!
    await act(async () => firstColumn.click())
    const columnHeading = firstColumn.closest('.form-builder-table-column-heading')!
    const columnActions = columnHeading.querySelector('.form-builder-table-column-actions')!
    check(bounds(firstColumn).right <= bounds(columnActions).left, 'Long column names leave room for move and delete buttons')
    noOverflow()
    await act(async () => reset.click())
    check(count.textContent === '1/30 cột' && !add.disabled, 'Reset restores a single column')

    for (const index of [1, 2]) {
      await selectField(index)
      noOverflow()
      check([...body().querySelectorAll('.form-builder-option-title-actions, .form-builder-rule-grid, .form-builder-advanced-section')].every(
        (item) => bounds(item).right <= bounds(body()).right + 1,
      ), 'Option, validation and advanced controls fit within the panel')
    }
    await selectField(0)
    document.querySelector('.form-builder-table-config')?.scrollIntoView({ block: 'center' })
    return { screen: new URLSearchParams(location.search).get('screen'), scale: devicePixelRatio, viewport: [innerWidth, innerHeight], panelWidth, layout: stacked ? 'two-rows' : 'one-row' }
  } finally {
    form.fields = originalFields
  }
}

async function checkBuilderLayout(scenario: string, before: boolean) {
  const rect = (element: Element) => element.getBoundingClientRect()
  const near = (a: number, b: number) => Math.abs(a - b) < 1
  const withShell = (content: React.ReactNode) => (
    <AppShell sidebar={<div style={{ padding: 20 }}>NexaSport Workflow</div>} topBar={<div className="topbar" />}>
      {content}
    </AppShell>
  )

  if (scenario === 'attachment-layout') {
    form.name = 'Đề nghị mua sắm'
    form.fields = [
      { ...createField('FILE', []), label: 'Hồ sơ đính kèm', key: 'attachment', order: 10 },
      { ...createField('TEXT', []), label: 'Ghi chú', key: 'note', order: 20 },
      { ...createField('NUMBER', []), label: 'Số lượng', key: 'quantity', order: 30 },
      { ...createField('TABLE', []), label: 'Danh sách hạng mục', key: 'items', order: 40 },
    ]
    await act(async () => root.render(withShell(<FormBuilderEditorPage formDefinitionId={formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} onNotify={noop} />)))
    await waitFor(() => Boolean(document.querySelector('.form-builder-canvas-field[data-field-index="0"]')))
    const selectField = (index: number) => act(async () => {
      document.querySelector<HTMLElement>(`.form-builder-canvas-field[data-field-index="${index}"]`)!.click()
    })
    await selectField(0)
    const panel = document.querySelector<HTMLElement>('.form-builder-properties')!
    const grid = panel.querySelector<HTMLElement>('.form-builder-rule-grid')!
    const size = grid.querySelector('.filter-select-trigger')!
    const count = grid.querySelector('input')!
    const label = size.closest('label')!.querySelector('span')!
    const alignment = () => ({ width: rect(grid).width, offset: rect(size).top - rect(count).top, height: rect(size).height })
    const normal = alignment()
    panel.style.width = '260px'
    const compact = alignment()
    if (!before) {
      check(label.textContent === 'Dung lượng tối đa' && size.textContent?.includes('MB'), 'The attachment unit appears in the control only')
      check(near(normal.offset, 0) && near(compact.offset, 0), 'Both controls start on the same row at normal and compact widths')
      check(near(rect(size).height, rect(count).height) && near(rect(size).height, 36), 'Both controls use the standard height')
      const savedText = label.textContent!
      label.textContent = 'Dung lượng tối đa cho mỗi tệp đính kèm'
      check(near(alignment().offset, 0), 'A wrapped label keeps both controls on the same row')
      label.textContent = savedText
      panel.style.width = '220px'
      check(rect(count).top > rect(size).bottom && near(rect(count).left, rect(size).left), 'A narrow panel stacks both controls')
      check(grid.scrollWidth <= grid.clientWidth + 1, 'The narrow attachment group does not overflow')
      panel.style.width = '260px'
      for (const index of [1, 2, 3]) {
        await selectField(index)
        if (index === 3) {
          const column = panel.querySelector<HTMLButtonElement>('.form-builder-table-column-toggle')!
          if (column.getAttribute('aria-expanded') === 'false') await act(async () => column.click())
        }
        const ruleGrids = [...panel.querySelectorAll('.form-builder-rule-grid')].filter((rule) => !rule.closest('[hidden]'))
        check(ruleGrids.length === (index === 3 ? 2 : 1), 'Text, number, table rows and table columns render the shared property grid')
        function checkRules() {
          for (const rule of ruleGrids) {
            const [first, second] = rule.querySelectorAll('input')
            check(near(rect(first).height, rect(second).height), 'Paired property inputs have the same height')
            if (rect(rule).width < 210) {
              check(rect(second).top > rect(first).bottom && near(rect(second).left, rect(first).left), `Paired inputs stack in narrow groups, including nested table columns (${rect(rule).width}px)`)
            } else {
              check(near(rect(first).top, rect(second).top) && rect(first).right < rect(second).left, 'Paired inputs are aligned without overlap')
            }
          }
        }
        checkRules()
        panel.style.width = '220px'
        checkRules()
        panel.style.width = '260px'
      }
      await selectField(0)
      check(panel.scrollWidth <= panel.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1, 'The builder stays inside the viewport')
    }
    panel.querySelector('.form-builder-rule-grid')!.scrollIntoView({ block: 'center', behavior: 'instant' })
    return { scenario, normal, compact }
  }

  const mode = new URLSearchParams(location.search).get('mode')
  workflow.name = 'Quy trình đề nghị mua sắm'
  workflow.status = mode === 'published' ? 'PUBLISHED' : 'DRAFT'
  await act(async () => root.render(withShell(<WorkflowBuilderEditorPage workflowDefinitionId={mode === 'create' ? undefined : workflowId} canViewForms canCreate canUpdate canDeleteDraft canPublishWorkflow canPublishPackage onBack={noop} onOpen={noop} onNotify={noop} />)))
  await waitFor(() => Boolean(document.querySelector('[data-element-id="UserTask_Approval"]')))
  const summary = document.querySelector('.form-builder-detail-summary')!
  const info = document.querySelector('.workflow-builder-info-card')!
  const editor = document.querySelector('.workflow-builder-editor-card')!
  const canvas = editor.querySelector('.workflow-bpmn-shell')!
  const toggle = info.querySelector<HTMLButtonElement>('.form-builder-info-toggle')!
  const measure = () => ({ firstGap: rect(info).top - rect(summary).bottom, secondGap: rect(editor).top - rect(info).bottom, canvasHeight: rect(canvas).height })
  const expanded = measure()
  await act(async () => toggle.click())
  const collapsed = measure()
  await act(async () => toggle.click())
  if (!before) {
    for (const { firstGap, secondGap } of [expanded, collapsed]) {
      check(firstGap >= 16 && firstGap <= 18 && near(secondGap, 16), 'Summary, information and diagram have consistent card spacing')
    }
    check(near(expanded.canvasHeight, collapsed.canvasHeight), 'Toggling information keeps the BPMN canvas height')
    check(document.documentElement.scrollWidth <= innerWidth + 1, 'Workflow layout stays inside the viewport')
  }
  return { scenario, mode, expanded, collapsed }
}

async function run() {
  const params = new URLSearchParams(location.search)
  const layoutScenario = params.get('scenario')
  if (layoutScenario === 'attachment-layout' || layoutScenario === 'workflow-card-layout') {
    const result = document.getElementById('result')!
    result.textContent = JSON.stringify(await checkBuilderLayout(layoutScenario, params.has('before')))
    result.dataset.result = 'passed'
    return
  }
  if (new URLSearchParams(location.search).get('scenario') === 'table-config-layout') {
    const result = document.getElementById('result')!
    result.textContent = JSON.stringify(await checkTableConfigLayout())
    result.dataset.result = 'passed'
    return
  }
  if (new URLSearchParams(location.search).get('scenario') === 'workflow-info') {
    const readHeader = (headingText: string, expanded: boolean) => {
      const title = [...document.querySelectorAll<HTMLElement>('.form-builder-info-heading h2')].find((item) => item.textContent === headingText)!
      const header = title.closest<HTMLElement>('.form-builder-info-heading')!
      const toggle = header.querySelector<HTMLButtonElement>('.form-builder-info-toggle')!
      const content = document.getElementById(toggle.getAttribute('aria-controls')!)
      const bounds = header.getBoundingClientRect()
      const titleBounds = title.getBoundingClientRect()
      const toggleBounds = toggle.getBoundingClientRect()
      const css = getComputedStyle(header)
      check(Math.abs((titleBounds.top + titleBounds.height / 2) - (toggleBounds.top + toggleBounds.height / 2)) < 1, `${headingText} vertically aligns the toggle`)
      check(titleBounds.right <= toggleBounds.left && Math.abs(bounds.right - toggleBounds.right - 20) < 1, `${headingText} keeps the toggle in the same row at the right padding`)
      check(getComputedStyle(toggle).flexShrink === '0' && Boolean(content) === expanded, `${headingText} preserves collapse and expansion behavior`)
      if (content) {
        check(Math.abs(content.getBoundingClientRect().top - bounds.bottom) < 1 && getComputedStyle(content).paddingTop === '14px', `${headingText} has no gap beyond the shared content padding`)
      } else check(Math.abs(bounds.height - 60) < 1, `${headingText} is 60px high when collapsed`)
      return { toggle, dimensions: [bounds.height, css.padding, css.columnGap, getComputedStyle(title).fontSize, getComputedStyle(toggle).fontSize] }
    }
    const measure = async (headingText: string) => {
      await waitFor(() => [...document.querySelectorAll('.form-builder-info-heading h2')].some((item) => item.textContent === headingText))
      const first = readHeader(headingText, true)
      await act(async () => first.toggle.click())
      const collapsed = readHeader(headingText, false)
      await act(async () => collapsed.toggle.click())
      readHeader(headingText, true)
      return [first.dimensions, collapsed.dimensions]
    }
    const withShell = (content: React.ReactNode) => <AppShell sidebar={<div>NexaSport Workflow</div>} topBar={<div className="topbar">Workflow</div>}>{content}</AppShell>
    await act(async () => root.render(withShell(<FormBuilderEditorPage formDefinitionId={formId} canCreate canUpdate canDeleteDraft onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} onNotify={noop} />)))
    const formHeader = await measure('Thông tin biểu mẫu')
    await act(async () => root.render(withShell(<WorkflowBuilderEditorPage workflowDefinitionId={workflowId} canViewForms canCreate canUpdate canDeleteDraft canPublishWorkflow canPublishPackage onBack={noop} onOpen={noop} onNotify={noop} />)))
    const workflowHeader = await measure('Thông tin quy trình')
    check(JSON.stringify(formHeader) === JSON.stringify(workflowHeader), 'Both builders use the same header height, typography and spacing')
    const result = document.getElementById('result')!
    result.textContent = JSON.stringify({ screen: new URLSearchParams(location.search).get('screen'), viewport: [innerWidth, innerHeight], scale: devicePixelRatio, workflowHeader })
    result.dataset.result = 'passed'
    return
  }
  if (dragVisualsOnly) {
    const result = document.getElementById('result')!
    result.textContent = JSON.stringify(await checkDragVisuals())
    result.dataset.result = 'passed'
    return
  }
  if (sectionDividersOnly) {
    const result = document.getElementById('result')!
    result.textContent = JSON.stringify(await checkSectionDividers())
    result.dataset.result = 'passed'
    return
  }
  if (builderUiOnly) {
    const result = document.getElementById('result')!
    result.textContent = JSON.stringify(await checkBuilderUi())
    result.dataset.result = 'passed'
    return
  }
  if (inspectorScrollOnly) {
    const result = document.getElementById('result')!
    result.textContent = JSON.stringify(await checkInspectorLayout())
    result.dataset.result = 'passed'
    return
  }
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

  await act(async () => root.render(<WorkflowBuilderEditorPage workflowDefinitionId={workflowId} canViewForms canCreate canUpdate canDeleteDraft={false} canPublishWorkflow={false} canPublishPackage={false} onBack={noop} onOpen={noop} onNotify={noop} />))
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
  await act(async () => root.render(<FormBuilderEditorPage formDefinitionId={formId} canCreate canUpdate canDeleteDraft={false} onBack={noop} onNavigateCatalog={noop} onOpen={noop} onConfigureWorkflow={noop} onOpenWorkflow={noop} onNotify={noop} />))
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
    check(document.querySelector(status === 403 ? '.access-denied-state' : '.error-state'), 'Preserve distinct permission and transport errors')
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
  let readonlyChanges = 0
  await act(async () => root.render(<FormFieldProperties field={tableField} fieldIndex={0} allFields={[tableField]} issues={[]} disabled onChange={() => { readonlyChanges += 1 }} />))
  check(readonlyChanges === 0 && tableField.tableConfig?.columns[2].type === 'CURRENCY', 'Viewing a read-only legacy definition must not change saved configuration')
  await act(async () => root.render(<TablePropertiesHarness initialField={tableField} onChange={(next) => { tableField = next }} />))
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.form-builder-table-column-toggle')[2].click())
  const typeSelect = () => document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Kiểu dữ liệu cột 3"]')!
  const formulaSwitch = () => [...document.querySelectorAll<HTMLButtonElement>('.form-builder-table-column-body:not([hidden]) [role="switch"]')].find((button) => button.textContent === 'Tự động tính theo dòng')!
  check(typeSelect().disabled && typeSelect().textContent?.includes('Số'), 'A legacy calculated currency column must become NUMBER with its data type locked')
  check(tableField.tableConfig?.columns[2].type === 'NUMBER' && tableField.tableConfig.columns[2].formula === '[quantity] * [price]', 'Normalize the editable draft without losing formulas or machine keys')
  const tableProperties = document.getElementById('root')!.textContent!
  check(!tableProperties.includes('Cho phép thêm dòng') && !tableProperties.includes('Cho phép xóa dòng'), 'Remove the add/remove row configuration switches')
  await act(async () => formulaSwitch().click())
  check(!typeSelect().disabled && tableField.tableConfig?.columns[2].type === 'NUMBER' && tableField.tableConfig.columns[2].formula === undefined, 'Disabling calculation unlocks data type and retains NUMBER')
  await act(async () => typeSelect().click())
  check(![...document.querySelectorAll('[role="option"]')].some((option) => option.textContent?.trim() === 'Tiền tệ'), 'Do not offer CURRENCY for table columns')
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((option) => option.textContent?.trim() === 'Văn bản')!.click())
  check(tableField.tableConfig?.columns[2].type === 'TEXT', 'Users can select another data type after disabling calculation')
  await act(async () => typeSelect().click())
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((option) => option.textContent?.trim() === 'Số')!.click())
  await act(async () => formulaSwitch().click())
  check(typeSelect().disabled && tableField.tableConfig?.columns[2].type === 'NUMBER' && tableField.tableConfig.columns[2].formula === '', 'Enabling calculation forces NUMBER and locks the selector before a formula is entered')
  const variableButtons = [...document.querySelectorAll<HTMLButtonElement>('.form-builder-formula-var-chip')]
  await act(async () => variableButtons.find((button) => button.title.includes('[quantity]'))!.click())
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.form-builder-formula-op-chip')].find((button) => button.textContent === '*')!.click())
  await act(async () => variableButtons.find((button) => button.title.includes('[price]'))!.click())
  check(tableField.tableConfig?.columns[2].formula?.replace(/\s/g, '') === '[quantity]*[price]', 'Locked NUMBER columns retain formula editing and reference insertion')
  const numericTableForm: FormDefinition = { ...form, fields: [tableField] }
  for (const mode of ['preview', 'edit', 'readonly'] as const) {
    await act(async () => root.render(<DynamicFormRenderer key={`numeric-table-${mode}`} mode={mode} formDefinition={numericTableForm} initialValues={{ purchase_items: [{ quantity: 2, price: 1500.25 }] }} />))
    check(!document.getElementById('root')!.textContent!.includes(currencyUnit) && !document.querySelector('.dynamic-currency-control'), `${mode}: NUMBER table columns must not acquire a currency suffix`)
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

  const selection: BpmnNodeSelection = {
    elementId: 'review', stepKey: 'REVIEW', kind: 'APPROVAL', name: 'Duyệt', outgoingFlows: [],
    approvalMode: 'ANY', allowReassign: true, allowRevision: true,
    assigneeRule: { type: 'ROLE', roleIds: ['old'], includeInactive: false },
    approveFlow: '', rejectFlow: '', revisionFlow: '', conditionSource: 'FORM_FIELD',
    conditionFieldKey: '', conditionOperator: 'EQUALS', conditionValue: '', trueFlow: '', falseFlow: '',
    actionType: 'SEND_NOTIFICATION', actionFieldKey: '', actionNotificationTitle: '', actionNotificationMessage: '',
    actionAssigneeRule: { type: 'POSITION_IN_DEPARTMENT', departmentId: 'ops', positionIds: ['staff', 'lead'], includeInactive: false },
    nextFlow: '', endResult: 'APPROVED',
  }
  function RecipientInspector({ initial }: { initial: BpmnNodeSelection }) {
    const [value, setValue] = useState(initial)
    return <WorkflowPropertiesPanel workflow={{ ...workflow, description: '' }} definition={workflow} forms={[form]}
      selection={value} issues={[]} disabled={false} onWorkflowChange={noop}
      onNodeChange={(patch) => setValue((current) => ({ ...current, ...patch }))}
      referenceData={{
        roles: [{ id: 'old', key: 'MANAGER', name: 'Quản lý' }], users: [],
        departments: [
          { id: 'ops', code: 'OPS', name: 'Vận hành', notificationPositionIds: ['staff', 'lead'] },
          { id: 'other', code: 'OTHER', name: 'Phòng khác', notificationPositionIds: ['lead'] },
        ],
        positions: [{ id: 'staff', code: 'STAFF', name: 'Nhân viên' }, { id: 'lead', code: 'LEAD', name: 'Trưởng phòng' }],
      }} />
  }
  if (scopeScreenshotMode === 'user' || scopeScreenshotMode === 'service') {
    const userTask = scopeScreenshotMode === 'user'
    const fetchBase = window.fetch
    const positionRule = 'assigneeRuleType="POSITION_IN_DEPARTMENT" departmentId="ops" positionIds="staff,lead"'
    const xml = userTask
      ? defaultWorkflowBpmnXml.replace('assigneeRuleType="REQUESTER_DIRECT_MANAGER"', positionRule)
      : defaultWorkflowBpmnXml.replaceAll('bpmn:userTask', 'bpmn:serviceTask')
        .replace(/<wf:approval[^>]+\/>/, `<wf:action stepKey="APPROVAL_1" actionType="SEND_NOTIFICATION" ${positionRule} nextFlow="Flow_End" />`)
    window.fetch = async (input, options) => {
      const path = new URL(String(input), location.origin).pathname.replace(/^\/api/, '')
      if (path === `/workflow-definitions/${workflowId}`) return response({ data: { ...workflow, name: 'Quy trình đề nghị mua sắm', bpmnXml: xml } })
      if (path === '/workflow-definitions/reference-data') return response({
        roles: [], users: [], employees: [],
        departments: [{ id: 'ops', code: 'OPS', name: 'Vận hành', notificationPositionIds: ['staff', 'lead'] }],
        positions: [{ id: 'staff', code: 'STAFF', name: 'Nhân viên' }, { id: 'lead', code: 'LEAD', name: 'Trưởng phòng' }],
      })
      return fetchBase(input, options)
    }
    await act(async () => root.render(<AppShell sidebar={<div style={{ padding: 20 }}>NexaSport Workflow</div>} topBar={<div className="topbar" />}>
      <WorkflowBuilderEditorPage workflowDefinitionId={workflowId} canViewForms canCreate canUpdate canDeleteDraft canPublishWorkflow canPublishPackage onBack={noop} onOpen={noop} onNotify={noop} />
    </AppShell>))
    const nodeSelector = '.djs-element[data-element-id="UserTask_Approval"] .djs-hit'
    await waitFor(() => Boolean(document.querySelector(nodeSelector)))
    await act(async () => document.querySelector(nodeSelector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, view: window })))
    const panel = document.querySelector('.workflow-properties-body')!
    check(panel.querySelector('[aria-label="Phạm vi phòng ban"]')?.textContent?.includes('Phòng ban cụ thể'), 'Read saved fixed scope for either BPMN step kind')
    check(panel.querySelectorAll('.workflow-checkbox-list input:checked').length === 2, 'Display both saved positions')
    check(panel.scrollWidth <= panel.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1, 'Scope fields fit inside the inspector')
    await act(async () => {
      document.querySelector('.workflow-builder-editor-card')!.scrollIntoView({ block: 'start', behavior: 'instant' })
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    })
    const scope = panel.querySelector<HTMLButtonElement>('[aria-label="Phạm vi phòng ban"]')!
    await act(async () => scope.click())
    check([...document.querySelectorAll('[role="option"]')].map((item) => item.textContent?.trim()).join('|')
      === 'Toàn công ty|Phòng ban cụ thể', 'The editor exposes exactly two position scopes')
    // Capture the portal while Chrome scrolls the full-page screenshot.
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
    const result = document.getElementById('result')!
    result.dataset.result = 'passed'
    result.textContent = JSON.stringify({ step: scopeScreenshotMode, viewport: innerWidth, scope: 'Phòng ban cụ thể' })
    return
  }
  const option = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((item) => item.textContent?.trim() === label)
  await act(async () => root.render(<RecipientInspector key="approval" initial={selection} />))
  const method = document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Quy tắc người phê duyệt"]')!
  check(method?.textContent?.includes('cấu hình cũ'), 'Legacy role approval remains readable')
  await act(async () => method.click())
  check(!option('Theo vai trò'), 'Role approval is no longer selectable')
  await act(async () => option('Theo chức danh')!.click())
  const scopeControl = () => document.querySelector<HTMLButtonElement>('[aria-label="Phạm vi phòng ban"]')!
  check(scopeControl().textContent?.includes('Toàn công ty'), 'New position approval defaults to the company scope')
  const positionChecks = () => [...document.querySelectorAll<HTMLInputElement>('.workflow-checkbox-list input')]
  const chooseScope = async (label: string) => {
    await act(async () => scopeControl().click())
    check([...document.querySelectorAll('[role="option"]')].map((item) => item.textContent?.trim()).join('|') ===
      'Toàn công ty|Phòng ban cụ thể', 'Both step kinds offer only the two supported scopes')
    await act(async () => option(label)!.click())
  }
  await act(async () => positionChecks()[0].click())
  await act(async () => positionChecks()[1].click())
  check(positionChecks().every((item) => item.checked), 'Company scope supports selecting multiple active positions')
  await chooseScope('Phòng ban cụ thể')
  check(positionChecks().length === 0 && document.body.textContent?.includes('Chọn phòng ban để xem chức danh.'), 'Specific scope locks the position list until a department is chosen')
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Phòng ban phê duyệt"]')!.click())
  await act(async () => option('Vận hành')!.click())
  await act(async () => positionChecks()[0].click())
  await chooseScope('Toàn công ty')
  check(!document.querySelector('[aria-label="Phòng ban phê duyệt"]') && positionChecks()[0].checked, 'Company scope removes the fixed department and retains active positions')
  await act(async () => root.render(<RecipientInspector key="notification" initial={{ ...selection, kind: 'ACTION' }} />))
  const notificationDepartment = document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Phòng ban nhận thông báo"]')!
  await act(async () => notificationDepartment.click())
  await act(async () => option('Phòng khác')!.click())
  check(positionChecks().length === 1 && positionChecks()[0].checked, 'Changing department only retains compatible notification positions')
  await chooseScope('Toàn công ty')
  check(!document.querySelector('[aria-label="Phòng ban nhận thông báo"]') && positionChecks().length === 2 && !positionChecks()[0].checked && positionChecks()[1].checked, 'Company scope keeps the compatible position without restoring filtered selections')
  for (const kind of ['APPROVAL', 'ACTION'] as const) {
    const legacyRule = { type: 'POSITION_IN_REQUESTER_DEPARTMENT', positionIds: ['staff', 'lead'], includeInactive: false } as const
    const rule = { ...legacyRule, positionIds: [...legacyRule.positionIds] }
    await act(async () => root.render(<RecipientInspector key={`legacy-${kind}`} initial={{
      ...selection, kind, assigneeRule: rule, actionAssigneeRule: rule,
    }} />))
    check(scopeControl().textContent?.includes('Phòng ban của người gửi (cấu hình cũ)'), 'Show a legacy scope without selecting a replacement')
    check(positionChecks().every((item) => item.disabled && item.checked), 'Existing selections are readable until an admin chooses a new scope')
    check(document.body.textContent?.includes('trước khi phát hành'), 'Explain how to replace the legacy scope')
    await chooseScope('Toàn công ty')
    check(positionChecks().every((item) => !item.disabled && item.checked), 'An explicit scope change retains active positions')
  }
  await act(async () => root.render(<RecipientInspector key="balance" initial={{ ...selection, kind: 'ACTION', actionType: 'BALANCE_DEDUCT' }} />))
  const hint = document.querySelector<HTMLElement>('.workflow-field-hint')!
  check(document.querySelector<HTMLButtonElement>('[aria-label="Trường số ngày phép trên biểu mẫu"]')?.disabled, 'The missing-number selector stays disabled')
  check(hint?.textContent?.includes('Vui lòng thêm trường kiểu Số') && getComputedStyle(hint).fontSize === '12px'
    && getComputedStyle(hint).backgroundColor === 'rgba(0, 0, 0, 0)', 'Missing data uses the neutral inline hint')
  results.push({ scenario: 'workflow-position-rules-and-inline-field-hint' })

  await checkWorkflowValidationNavigation()
  results.push({ scenario: 'workflow-validation-node-resolution-inline-errors-multi-issue-navigation-and-draft-preservation' })

  results.push(...await checkRequestPreview())
  results.push(...await checkInspectorLayout())
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'
  result.textContent = JSON.stringify(results)
}
void run().catch((error: unknown) => { const result = document.getElementById('result')!; result.dataset.result = 'failed'; result.textContent = error instanceof Error ? error.stack ?? error.message : String(error) })
