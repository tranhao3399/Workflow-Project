import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ApprovalInboxPage } from '../src/components/approvals/ApprovalInboxPage'
import { AuditLogCatalogPage } from '../src/components/AuditLogCatalogPage'
import { DepartmentCatalogPage } from '../src/components/DepartmentCatalogPage'
import { EmployeeCatalogPage } from '../src/components/EmployeeCatalogPage'
import { FormBuilderCatalogPage } from '../src/components/form-builder/FormBuilderCatalogPage'
import { FormGroupCatalogPage } from '../src/components/form-builder/FormGroupCatalogPage'
import { JobTitleCatalogPage } from '../src/components/JobTitleCatalogPage'
import { PermissionPage } from '../src/components/PermissionPage'
import { RequestCatalogPage } from '../src/components/requests/RequestCatalogPage'
import { RequestMonitoringPage } from '../src/components/requests/RequestMonitoringPage'
import { UserCatalogPage } from '../src/components/UserCatalogPage'
import { WorkflowBuilderCatalogPage } from '../src/components/workflow-builder/WorkflowBuilderCatalogPage'
import { WorkspaceModulesPage } from '../src/components/WorkspaceModulesPage'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const width = Number(new URLSearchParams(location.search).get('width'))
// Exercise the same available content width as the desktop shell with its sidebar.
if (width >= 1024) document.getElementById('root')!.style.marginLeft = '245px'
const noop = () => undefined
const root = createRoot(document.getElementById('root')!)
const queries: URL[] = []
const id = '507f1f77bcf86cd799439011'
const unit = { id, _id: id, code: 'QA', name: 'QA unit', unitType: 'COMPANY', isActive: true, sortOrder: 0 }
const position = { id, code: 'QA', name: 'QA position', isActive: true }
const role = { id, key: 'MANAGER', name: 'QA manager', isActive: true, permissionKeys: [] }
const group = { id, code: 'QA', name: 'QA group', isActive: true, formCount: 0, sortOrder: 0 }
const response = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
window.fetch = async (input, options) => {
  if (options?.method && options.method !== 'GET') throw new Error('Filter tests must not write data')
  const url = new URL(String(input), location.origin)
  queries.push(url)
  const path = url.pathname.replace(/^\/api/, '')
  if (path === '/employees/filter-options') return response({ data: { departments: [unit], workUnits: [unit], positions: [position] } })
  if (path === '/departments/catalog') return response({ data: [unit] })
  if (path === '/job-titles') return response([position])
  if (path === '/roles') return response([role])
  if (path === '/form-groups') return response({ data: [group] })
  if (path === '/requests/managed/departments') return response({ data: [{ ...unit, depth: 0 }] })
  if (path === '/approvals/inbox/departments') return response({ data: [{ id, name: unit.name }] })
  if (path === '/workspace-modules') return response([
    { moduleKey: 'EMPLOYEES', name: 'QA employees', path: '/employees', icon: 'users', groupKey: 'ADMIN', sortOrder: 1, isEnabled: true, isCore: false },
    { moduleKey: 'MY_REQUESTS', name: 'QA requests', path: '/my-requests', icon: 'file', groupKey: 'WORKSPACE', sortOrder: 2, isEnabled: true, isCore: false },
  ])
  if (['/employees', '/users', '/audit-logs', '/form-definitions', '/workflow-definitions', '/approvals/inbox', '/requests', '/requests/managed'].includes(path)) {
    return response({ data: [], pagination: { page: Number(url.searchParams.get('page') ?? 1), limit: Number(url.searchParams.get('limit') ?? 10), total: 0, totalPages: 1 }, pendingCount: 0 })
  }
  throw new Error(`Unexpected filter fixture request ${path}`)
}
const scenarios: Array<{ name: string; path: string; render: () => ReactNode }> = [
  { name: 'employees', path: '/employees', render: () => <EmployeeCatalogPage onOpenEmployee={noop} onCreateEmployee={noop} canCreateEmployee={false} /> },
  { name: 'departments', path: '/departments', render: () => <DepartmentCatalogPage onOpenDepartment={noop} onCreateDepartment={noop} canCreateDepartment={false} /> },
  { name: 'users', path: '/users', render: () => <UserCatalogPage onOpenUser={noop} onCreateUser={noop} canCreateUser={false} /> },
  { name: 'audit', path: '/audit-logs', render: () => <AuditLogCatalogPage /> },
  { name: 'roles', path: '/roles', render: () => <PermissionPage onCreateRole={noop} onOpenRole={noop} canCreateRole={false} /> },
  { name: 'positions', path: '/job-titles', render: () => <JobTitleCatalogPage onCreateJobTitle={noop} onOpenJobTitle={noop} canCreateJobTitle={false} /> },
  { name: 'modules', path: '/workspace-modules', render: () => <WorkspaceModulesPage canUpdate /> },
  { name: 'approvals', path: '/approval-inbox', render: () => <ApprovalInboxPage onOpenRequest={noop} /> },
  { name: 'requests', path: '/my-requests', render: () => <RequestCatalogPage canCreate={false} onSelectForm={noop} onOpen={noop} /> },
  { name: 'monitoring', path: '/request-monitoring', render: () => <RequestMonitoringPage onOpenRequest={noop} /> },
  { name: 'forms', path: '/form-builder', render: () => <FormBuilderCatalogPage canCreate={false} onCreate={noop} onOpen={noop} /> },
  { name: 'groups', path: '/form-groups', render: () => <FormGroupCatalogPage canCreate={false} onCreateFormGroup={noop} onOpenFormGroup={noop} /> },
  { name: 'workflows', path: '/workflow-builder', render: () => <WorkflowBuilderCatalogPage canCreate={false} onCreate={noop} onOpen={noop} /> },
]
let currentScenario = ''
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(`${currentScenario}: ${message}`) }
const settle = (ms = 30) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function waitFor(predicate: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt += 1) { if (predicate()) return; await settle() }
  check(predicate(), `Timed out: ${document.getElementById('root')!.textContent?.slice(0, 350)}`)
}
const clearButton = () => document.querySelector<HTMLButtonElement>('.catalog-clear-filters-button')
const badgeCount = () => Number(document.querySelector('.filter-count-badge')?.textContent ?? 0)
const toggle = () => document.querySelector<HTMLButtonElement>('.filter-trigger')!
async function choose(label: string) {
  const control = document.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${label}"]`)!
  check(control, `Missing selector ${label}`)
  await act(async () => control.click())
  const option = document.querySelector<HTMLButtonElement>('[role="option"][aria-selected="false"]')
  check(option, `Missing alternative option ${label}`)
  await act(async () => option!.click())
  await settle()
}
async function enter(input: HTMLInputElement, value: string) {
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function assertDateFilterValidation(dates: HTMLInputElement[]) {
  const from = dates[0]
  const to = dates[1]
  check(from && to, 'Keep both date filters available')
  await settle()
  check(!document.querySelector('.loading-state'), 'Finish loading before editing the date filters')
  const previousRequests = queries.length
  // Focusing another field commits the previous date on blur, even without edits.
  await act(async () => { from.focus(); to.focus(); to.blur() })
  await settle()
  check(!document.querySelector('.loading-state'), 'Unchanged date blur must not leave an empty list loading')
  check(queries.length === previousRequests, 'Do not refetch for an unchanged date')

  const labels = [...document.querySelectorAll<HTMLElement>('.advanced-filter-panel.open .advanced-filter-fields > label')]
  const before = labels.map((label) => label.getBoundingClientRect().top)
  for (const [invalid, message] of [
    ['31/02/2026', 'định dạng'],
    ['31/12/2025', 'ngày bắt đầu'],
  ]) {
    await enter(to, invalid)
    await act(async () => to.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await settle()
    const error = to.closest('.date-picker-field')!.querySelector<HTMLElement>('[role="alert"]')!
    check(error?.textContent?.includes(message), 'Keep the expected date validation message')
    const after = labels.map((label) => label.getBoundingClientRect().top)
    for (let i = 0; i < labels.length; i += 1) {
      for (let j = i + 1; j < labels.length; j += 1) {
        if (Math.abs(before[i] - before[j]) <= 1) {
          check(Math.abs(after[i] - after[j]) <= 1, 'Validation errors must not misalign fields on the same row')
        }
      }
    }
    check(error.getBoundingClientRect().top >= to.getBoundingClientRect().bottom, 'Show date errors beneath their input')
    check(!document.querySelector('.loading-state'), 'An invalid draft must not leave the list loading')
    check(queries.length === previousRequests, 'Do not apply invalid draft dates to the request filters')
  }
  await enter(to, '31/12/2026')
  await act(async () => to.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await settle()
  check(!to.closest('.date-picker-field')!.querySelector('[role="alert"]'), 'Clear the date error when restoring the applied value')
  check(!document.querySelector('.loading-state') && queries.length === previousRequests, 'Restoring the applied date must not start a redundant load')
  await act(async () => to.blur())
}

function assertToolbar() {
  const clear = clearButton()!
  check(clear && clear.previousElementSibling?.classList.contains('catalog-refresh-button'), 'Place clear directly after refresh')
  check(clear.closest('.catalog-search-row'), 'Clear must belong to the toolbar row')
  check(!document.querySelector('.advanced-filter-actions'), 'Remove the obsolete filter action row')
  const refresh = clear.previousElementSibling as HTMLButtonElement
  const style = getComputedStyle(clear)
  const refreshStyle = getComputedStyle(refresh)
  check(clear.classList.contains('secondary-button'), 'Reuse the shared secondary button style')
  check(parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle === 'solid', 'Show the secondary button border')
  for (const property of ['background-color', 'color', 'border-top-width', 'border-top-color', 'border-radius', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'font-size', 'font-weight', 'gap']) {
    check(style.getPropertyValue(property) === refreshStyle.getPropertyValue(property), `Match the refresh button ${property}`)
  }
  check(clear.getBoundingClientRect().height === refresh.getBoundingClientRect().height, 'Match the refresh button height')
  check(clear.firstElementChild?.matches('svg.lucide-funnel-x[aria-hidden="true"]'), 'Show the decorative funnel and X icon before the label')
  const row = clear.closest('.catalog-search-row')!
  const bounds = row.getBoundingClientRect()
  for (const child of row.children) {
    const rect = child.getBoundingClientRect()
    check(rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1, 'Toolbar controls must wrap inside their container')
  }
}

function assertFilterLayout() {
  const panel = document.querySelector<HTMLElement>('.advanced-filter-panel.open')!
  const grid = panel.querySelector<HTMLElement>('.advanced-filter-fields')!
  const labels = [...grid.querySelectorAll<HTMLElement>(':scope > label')]
  const bounds = grid.getBoundingClientRect()
  const fields = labels.map(label => label.getBoundingClientRect())
  const firstRow = fields.filter(field => Math.abs(field.top - fields[0].top) < 1)
  check(getComputedStyle(grid).display === 'grid', 'Use the shared filter grid')
  check(getComputedStyle(grid).gap === '12px', 'Keep uniform 12px field gaps')
  const columnCount = Math.min(4, Math.max(1, Math.floor((bounds.width + 12) / 292)))
  const columnWidth = Math.min(320, (bounds.width - (columnCount - 1) * 12) / columnCount)
  check(Math.abs(firstRow[0].left - bounds.left) < 1, 'Align the first field to the search input')
  check(firstRow.length === Math.min(columnCount, labels.length), 'Use at most four columns and wrap at the available container width')
  check(fields.length <= columnCount || fields[columnCount].top > fields[0].top, 'Wrap fields beyond the last column')
  check(fields.every(field => Math.abs(field.width - columnWidth) < 1), 'Keep fields at their preferred width without stretching sparse filters')
  check(firstRow.at(-1)!.right <= bounds.right + 1, 'Keep all fields inside the filter grid')
  check(fields.every(field => Math.abs(field.width - fields[0].width) < 1), 'Every visible column has the same width')
  for (let i = 1; i < firstRow.length; i += 1) check(Math.abs(firstRow[i].left - firstRow[i - 1].right - 12) < 1, 'Keep 12px horizontal gutters')
  for (const [index, label] of labels.entries()) {
    const control = label.querySelector<HTMLElement>('.filter-select-trigger, .date-picker, select, input')!
    const rect = control.getBoundingClientRect()
    check(Math.abs(rect.width - fields[index].width) < 1, 'Controls must fill their column')
    check(Math.abs(rect.height - 36) < 1, 'Selects, inputs and date pickers share a 36px height')
    check(Math.abs(rect.top - label.querySelector('span')!.getBoundingClientRect().bottom - 6) < 1, 'Align controls with the same gap below each label')
  }
  check(panel.getBoundingClientRect().bottom >= bounds.bottom - 1, 'Expanded panels must contain all responsive rows')
  const toolbar = grid.closest('.list-toolbar')!
  const toolbarBounds = toolbar.getBoundingClientRect()
  const style = getComputedStyle(toolbar)
  check(Math.abs(bounds.left - toolbarBounds.left - parseFloat(style.paddingLeft)) < 1, 'Match the existing list toolbar left inset')
  check(Math.abs(toolbarBounds.right - bounds.right - parseFloat(style.paddingRight)) < 1, 'Match the existing list toolbar right inset')
  check(document.documentElement.scrollWidth <= innerWidth, 'Filter layout must not overflow the page')
  if (bounds.width < 320) check(firstRow.length === 1 && Math.abs(fields[0].width - bounds.width) < 1, 'Narrow containers use a full-width single column')
}

async function run() {
  check(innerWidth === width, `Expected viewport ${width}, got ${innerWidth}`)
  const results: Array<{ screen: string; applied: number }> = []
  for (const scenario of scenarios) {
    currentScenario = scenario.name
    await act(async () => root.render(null))
    history.replaceState(null, '', scenario.path)
    await act(async () => root.render(scenario.render()))
    await waitFor(() => Boolean(document.querySelector('.list-toolbar')))
    check(!clearButton() && badgeCount() === 0, 'No reset action or badge without applied filters')
    await act(async () => toggle().click())
    await settle(220)
    assertFilterLayout()
    const labels = [...document.querySelectorAll('.advanced-filter-panel.open [role="combobox"]')].map((node) => node.getAttribute('aria-label')!)
    check(labels.length, 'Keep existing expanded filter controls')
    let applied = 0
    for (const label of labels) {
      await choose(label)
      applied += 1
      check(badgeCount() === applied, `Count ${applied} applied dropdowns accurately`)
      assertToolbar()
    }
    const dates = [...document.querySelectorAll<HTMLInputElement>('.advanced-filter-panel.open .date-picker-text')]
    for (let index = 0; index < dates.length; index += 1) {
      const input = dates[index]
      await enter(input, index === 0 ? '01/01/2026' : '31/12/2026')
      await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
      await settle()
      applied += 1
      check(badgeCount() === applied, `Count ${applied} dropdown/date conditions accurately, got ${badgeCount()}`)
    }
    if (['approvals', 'requests', 'monitoring'].includes(scenario.name)) {
      await assertDateFilterValidation(dates)
    }
    assertToolbar()
    const panel = document.querySelector<HTMLElement>('.advanced-filter-panel')!
    const content = panel.querySelector('.advanced-filter-content')!.getBoundingClientRect()
    const fields = panel.querySelector('.advanced-filter-fields')!.getBoundingClientRect()
    check(Math.abs(content.bottom - fields.bottom) <= 1, 'Do not reserve a bottom action row or extra spacing')
    await act(async () => toggle().click())
    check(!panel.classList.contains('open') && clearButton(), 'Keep reset accessible with filters collapsed')
    await act(async () => clearButton()!.click())
    await settle()
    check(!clearButton() && badgeCount() === 0 && !panel.classList.contains('open'), 'Clear filters without changing collapsed state')
    const search = document.querySelector<HTMLInputElement>('.catalog-search input')!
    await enter(search, 'QA')
    await settle(350)
    check(!clearButton() && badgeCount() === 0, 'Search retains its own clear action and is not counted as an advanced filter')
    await act(async () => toggle().click())
    await choose(labels[0])
    await act(async () => clearButton()!.click())
    await settle()
    check(search.value === 'QA' && !clearButton(), 'Preserve the existing search query when clearing advanced filters')
    check(panel.classList.contains('open'), 'Clearing must preserve expanded state')
    results.push({ screen: scenario.name, applied })
  }
  currentScenario = 'prefiltered-accounts'
  await act(async () => root.render(null))
  history.replaceState(null, '', '/users?isActive=false&hasEmployee=false')
  await act(async () => root.render(<UserCatalogPage onOpenUser={noop} onCreateUser={noop} canCreateUser={false} />))
  await waitFor(() => Boolean(clearButton()))
  check(badgeCount() === 2, 'Count both visible and URL-supplied account conditions')
  await act(async () => clearButton()!.click())
  await settle()
  check(badgeCount() === 0, 'Reset every applied account condition')
  currentScenario = 'employee-list-tree-counts'
  await act(async () => root.render(null))
  history.replaceState(null, '', '/employees?hasAccount=false')
  await act(async () => root.render(<EmployeeCatalogPage onOpenEmployee={noop} onCreateEmployee={noop} canCreateEmployee={false} />))
  await waitFor(() => Boolean(document.querySelector('.list-toolbar')))
  await act(async () => toggle().click())
  const employeeFilters = [...document.querySelectorAll('.advanced-filter-panel [role="combobox"]')].map((node) => node.getAttribute('aria-label')!)
  for (const label of employeeFilters) await choose(label)
  check(badgeCount() === 5, 'Count four employee dropdowns and the URL-supplied account condition')
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.employee-view-switch button')[1].click())
  await settle()
  check(badgeCount() === 2, 'Only count organizational filters applied in the employee tree')
  assertFilterLayout()
  await act(async () => clearButton()!.click())
  check(badgeCount() === 0, 'Reset the currently applied tree filters')
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.employee-view-switch button')[0].click())
  await settle()
  check(badgeCount() === 3, 'Restore the counts for list-only filters when returning to the list')
  await act(async () => clearButton()!.click())
  check(badgeCount() === 0, 'Clear the remaining list filters normally')
  for (const [query, count] of [['scope=processed&status=APPROVED&dateFrom=2026-01-01&dateTo=2026-12-31', 3], ['overdue=false', 1]] as const) {
    currentScenario = `approval-prefilters-${count}`
    await act(async () => root.render(null))
    history.replaceState(null, '', `/approval-inbox?${query}`)
    await act(async () => root.render(<ApprovalInboxPage onOpenRequest={noop} />))
    await waitFor(() => Boolean(clearButton()))
    check(badgeCount() === count, 'Count only the deadline/status and dates active in the current approval tab')
    await act(async () => clearButton()!.click())
    check(badgeCount() === 0, 'Clear URL-supplied approval filters')
  }
  currentScenario = 'module-unsaved-changes'
  await act(async () => root.render(null))
  history.replaceState(null, '', '/workspace-modules')
  await act(async () => root.render(<WorkspaceModulesPage canUpdate />))
  await waitFor(() => Boolean(document.querySelector('.list-toolbar')))
  await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]:not(:disabled)')!.click())
  await act(async () => toggle().click())
  await choose(document.querySelector('.advanced-filter-panel [role="combobox"]')!.getAttribute('aria-label')!)
  await act(async () => clearButton()!.click())
  check(!document.querySelector<HTMLInputElement>('input[type="checkbox"]:not(:disabled)')!.checked, 'Clearing filters must preserve unsaved module edits')
  currentScenario = 'audit-screenshot'
  await act(async () => root.render(null))
  history.replaceState(null, '', '/audit-logs')
  await act(async () => root.render(<><h1>Nhật ký hệ thống</h1><AuditLogCatalogPage /></>))
  await waitFor(() => Boolean(document.querySelector('.list-toolbar')))
  await act(async () => toggle().click())
  for (const label of [...document.querySelectorAll('.advanced-filter-panel.open [role="combobox"]')].map((node) => node.getAttribute('aria-label')!)) await choose(label)
  assertToolbar()
  currentScenario = 'monitoring-screenshot'
  await act(async () => root.render(null))
  history.replaceState(null, '', '/request-monitoring?status=IN_PROGRESS')
  await act(async () => root.render(<RequestMonitoringPage onOpenRequest={noop} />))
  await waitFor(() => Boolean(document.querySelector('.advanced-filter-panel.open')))
  await settle(250)
  assertFilterLayout()
  const result = document.getElementById('result')!
  result.dataset.result = 'passed'
  result.textContent = JSON.stringify({ width, screens: results, requestCount: queries.length })
  result.hidden = true
}
void run().catch((error: unknown) => {
  const result = document.getElementById('result')!
  result.dataset.result = 'failed'
  result.textContent = error instanceof Error ? error.stack ?? error.message : String(error)
})
