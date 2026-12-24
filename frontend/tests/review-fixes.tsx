import React, { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { FormBuilderCatalogPage } from '../src/components/form-builder/FormBuilderCatalogPage'
import { WorkflowBuilderCatalogPage } from '../src/components/workflow-builder/WorkflowBuilderCatalogPage'
import { FormGroupCatalogPage } from '../src/components/form-builder/FormGroupCatalogPage'
import { FormGroupForm } from '../src/components/form-builder/FormGroupForm'
import { JobTitleForm } from '../src/components/JobTitleForm'
import { JobTitleCatalogPage } from '../src/components/JobTitleCatalogPage'
import { PermissionPage } from '../src/components/PermissionPage'
import { DepartmentCatalogPage } from '../src/components/DepartmentCatalogPage'
import { WorkspaceModulesPage } from '../src/components/WorkspaceModulesPage'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const timestamp = '2026-12-16T03:00:00Z'
const groups = Array.from({ length: 24 }, (_, index) => ({
  id: `group-${index}`, _id: `group-${index}`, code: `GROUP_${index}`, name: `Group ${index + 1}`,
  isActive: index % 2 === 0, sortOrder: index, formCount: 0, createdAt: timestamp, updatedAt: timestamp,
}))
const record = (status: string) => ({ id: status, code: `${status}_CODE`, name: `${status} example`, status, version: 1, fields: [], settings: {}, createdAt: timestamp, updatedAt: timestamp })
let deferLists = false
let auditMode: 'ok' | 'error' | 'forbidden' = 'ok'
let descriptionHistory: string | undefined
let failBatch = false
const pending = new Map<string, () => void>()
const queries: URL[] = []
let batchCalls = 0
let batchSize = 0
let moduleStore = ['EMPLOYEES', 'DEPARTMENTS'].map((moduleKey, index) => ({ moduleKey, name: moduleKey, path: `/${moduleKey.toLowerCase()}`, icon: 'users', groupKey: 'ADMIN', sortOrder: index, isEnabled: true, isCore: false }))
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const page = (data: unknown[]) => ({ data, pagination: { page: 1, limit: 50, total: data.length, totalPages: data.length ? 1 : 0 } })
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.origin)
  const path = url.pathname.replace(/^\/api/, '')
  queries.push(url)
  if (path === '/form-groups') return response({ data: groups })
  if (path === '/job-titles') return response({ data: groups })
  if (path === '/roles') return response(groups.map((group) => ({ ...group, key: group.code, permissionKeys: [], isSystem: false })))
  if (path === '/departments/catalog') return response({ data: groups.map((group) => ({ ...group, unitType: 'FUNCTIONAL', employeeCount: 0, positions: [] })) })
  if (path.endsWith('/activity')) {
    if (auditMode !== 'ok') return response({ message: 'Cannot load history' }, auditMode === 'forbidden' ? 403 : 500)
    if (path.includes('form-groups') && descriptionHistory !== undefined) return response(page([{
      _id: 'description-event', action: 'FORM_GROUP.UPDATED', occurredAt: timestamp,
      actor: { userId: 'actor', fullName: 'Actor' },
      changes: { before: { description: 'Mô tả cũ' }, after: { description: descriptionHistory } },
    }]))
    return response(page([{ _id: 'event-1', action: path.includes('job-titles') ? 'POSITION.UPDATED' : 'FORM_GROUP.UPDATED', occurredAt: timestamp, actor: { userId: 'actor', fullName: 'Actor' }, changes: { before: { name: 'Before' }, after: { name: 'After' } } }]))
  }
  if (path.endsWith('/forms')) return response(page([]))
  if (path === '/form-groups/group-0' || path === '/job-titles/group-0') return response({ data: groups[0] })
  if (path === '/form-definitions' || path === '/workflow-definitions') {
    const status = url.searchParams.get('status') || 'PUBLISHED'
    if (deferLists) return new Promise<Response>((resolve) => { pending.set(status, () => resolve(response(page([record(status)])))) })
    return response(page([record(status)]))
  }
  if (path === '/workspace-modules' && init?.method === 'PATCH') {
    batchCalls += 1
    const input = JSON.parse(String(init.body)) as { items: Array<{ moduleKey: string; isEnabled: boolean }> }
    batchSize = input.items.length
    if (failBatch) return response({ message: 'Batch failed' }, 500)
    moduleStore = moduleStore.map((module) => ({ ...module, isEnabled: input.items.find((item) => item.moduleKey === module.moduleKey)?.isEnabled ?? module.isEnabled }))
    return response(moduleStore)
  }
  if (path === '/workspace-modules') return response(moduleStore)
  throw new Error(`Unexpected request: ${url}`)
}

const root = createRoot(document.getElementById('root')!)
const noop = () => {}
const unsavedEvents: boolean[] = []
window.addEventListener('workflow:unsaved-change', (event) => unsavedEvents.push(Boolean((event as CustomEvent<boolean>).detail)))
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
async function settle(ms = 100) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
async function waitFor(check: () => boolean, message: string) {
  for (let attempt = 0; attempt < 40; attempt += 1) { if (check()) return; await settle() }
  assert(check(), message)
}
async function click(element: HTMLElement | null | undefined) { assert(element, 'Expected a control'); await act(async () => element.click()); await settle() }
function button(text: string) { return Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent?.trim() === text) }
async function mount(element: ReactNode) { await act(async () => root.render(element)); await settle() }
function fields() { return document.querySelectorAll<HTMLButtonElement>('.advanced-filter-fields [role="combobox"]') }
async function choose(index: number, option: number) { await click(fields()[index]); await click(document.querySelectorAll<HTMLElement>('[role="option"]')[option]) }

async function verifyLatestResponse() {
  for (const view of ['form', 'workflow']) {
    deferLists = false
    pending.clear()
    await mount(view === 'form'
      ? <FormBuilderCatalogPage key={view} canCreate onCreate={noop} onOpen={noop} />
      : <WorkflowBuilderCatalogPage key={view} canCreate onCreate={noop} onOpen={noop} />)
    await waitFor(() => Boolean(document.querySelector('tbody .master-code-link')), 'Initial list loaded')
    await click(document.querySelector('.filter-trigger'))
    deferLists = true
    await choose(fields().length - 1, 1)
    await waitFor(() => pending.has('PUBLISHED'), 'First list query sent')
    await choose(fields().length - 1, 2)
    await waitFor(() => pending.has('DRAFT'), 'Second list query sent')
    await act(async () => pending.get('DRAFT')!())
    await waitFor(() => document.querySelector('tbody .master-code-link')?.textContent === 'DRAFT_CODE', 'Newest response displayed')
    await act(async () => pending.get('PUBLISHED')!())
    await settle()
    assert(document.querySelector('tbody .master-code-link')?.textContent === 'DRAFT_CODE', 'Late response must not overwrite the newest filter result')
  }
  deferLists = false
}

async function verifyHistoryRecovery() {
  for (const type of ['group', 'job']) {
    auditMode = type === 'group' ? 'error' : 'forbidden'
    await mount(type === 'group'
      ? <FormGroupForm key="group-history" formGroupId="group-0" onBack={noop} onSaved={noop} />
      : <JobTitleForm key="job-history" jobTitleId="group-0" onBack={noop} onSaved={noop} />)
    if (type === 'job') {
      await waitFor(() => !document.querySelector('.job-title-audit-section'), 'Forbidden history is hidden')
      assert(!document.querySelector('.history-feedback button'), '403 must not offer retry')
      continue
    }
    await waitFor(() => Boolean(document.querySelector('.history-feedback[role="alert"]')), 'History load failure is visible')
    assert(!document.querySelector('.employee-activity-empty'), 'History errors must not look like an empty history')
    auditMode = 'ok'
    await click(document.querySelector('.history-feedback button'))
    await waitFor(() => document.querySelectorAll('.activity-log-row').length === 1, 'Retry loads scoped history')
  }
  auditMode = 'ok'
  assert(!queries.some((url) => url.pathname.endsWith('/audit-logs')), 'Resource histories do not require the global audit API')
}

async function verifyDescriptionHistory() {
  for (const description of ['Mô tả mới', '']) {
    descriptionHistory = description
    await mount(<FormGroupForm key={`description-${description}`} formGroupId="group-0" onBack={noop} onSaved={noop} />)
    await waitFor(() => Boolean(document.querySelector('.activity-log-row')), 'Group description history loaded')
    assert(document.querySelector('.activity-log-row')?.textContent?.includes(`Mô tả: Mô tả cũ → ${description || 'Trống'}`),
      'Show previous and new description values, including a cleared description')
  }
  descriptionHistory = undefined
}

async function verifyAtomicSaveAndUnsavedChanges() {
  await mount(<WorkspaceModulesPage key="modules" canUpdate />)
  await waitFor(() => document.querySelectorAll('input[type="checkbox"]').length === 2, 'Module settings loaded')
  await click(document.querySelectorAll<HTMLElement>('input[type="checkbox"]')[0])
  await click(document.querySelectorAll<HTMLElement>('input[type="checkbox"]')[1])
  assert(unsavedEvents.at(-1) === true, 'Register dirty configuration with the shared navigation guard')
  const unload = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(unload)
  assert(unload.defaultPrevented, 'Warn before closing a page with unsaved changes')
  await click(document.querySelector('.catalog-refresh-button'))
  assert(document.querySelector('[role="dialog"], [role="alertdialog"]'), 'Confirm before discarding unsaved configuration on refresh')
  await click(button('Ở lại trang'))
  assert(!document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked, 'Cancel refresh preserves draft configuration')
  failBatch = true
  await click(document.querySelector('.page-header-actions .primary-button'))
  await waitFor(() => Boolean(document.querySelector('.toast-message')), 'Failed save feedback shown')
  assert(batchCalls === 1 && batchSize === 2, 'Save changes through one batch request')
  assert(moduleStore.every((module) => module.isEnabled), 'Failed batch does not partly change persisted configuration')
  failBatch = false
  await click(document.querySelector('.page-header-actions .primary-button'))
  await waitFor(() => unsavedEvents.at(-1) === false, 'Successful save clears dirty state')
  assert(moduleStore.every((module) => !module.isEnabled), 'Successful batch updates every selected module')
  await click(document.querySelector<HTMLElement>('input[type="checkbox"]'))
  await click(document.querySelector('.catalog-refresh-button'))
  await click(button('Bỏ thay đổi và làm mới'))
  await waitFor(() => !document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked && unsavedEvents.at(-1) === false, 'Confirmed refresh discards draft settings')
}

async function verifyRefreshPreservesFilters() {
  const catalogs = [
    <FormGroupCatalogPage key="refresh-groups" canCreate onCreateFormGroup={noop} onOpenFormGroup={noop} />,
    <JobTitleCatalogPage key="refresh-jobs" canCreateJobTitle onCreateJobTitle={noop} onOpenJobTitle={noop} />,
    <PermissionPage key="refresh-roles" canCreateRole onCreateRole={noop} onOpenRole={noop} />,
    <DepartmentCatalogPage key="refresh-departments" canCreateDepartment onCreateDepartment={noop} onOpenDepartment={noop} initialViewMode="LIST" />,
  ]
  for (const catalog of catalogs) {
    await mount(catalog)
    await waitFor(() => Boolean(document.querySelector('.catalog-search input')), 'Catalog loaded')
    const search = document.querySelector<HTMLInputElement>('.catalog-search input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Group')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle(350)
    await click(document.querySelector('.filter-trigger'))
    await choose(0, 1)
    const selected = fields()[0].textContent
    const next = document.querySelector<HTMLButtonElement>('.pagination-controls button:last-child')
    if (next && !next.disabled) await click(next)
    const currentPage = document.querySelector<HTMLInputElement>('.page-number-input')!.value
    await click(document.querySelector('.catalog-refresh-button'))
    await waitFor(() => !document.querySelector<HTMLButtonElement>('.catalog-refresh-button')!.disabled, 'Refresh completed')
    assert(search.value === 'Group' && fields()[0].textContent === selected, 'Refresh preserves the search and filter selection')
    assert(document.querySelector<HTMLInputElement>('.page-number-input')!.value === currentPage, 'Refresh preserves the selected page')
    assert(document.querySelector('.advanced-filter-panel.open'), 'Refresh preserves the expanded filter panel')
  }
}

async function run() {
  await verifyLatestResponse()
  await verifyHistoryRecovery()
  await verifyDescriptionHistory()
  await verifyAtomicSaveAndUnsavedChanges()
  await verifyRefreshPreservesFilters()
}
void run().then(() => { const result = document.getElementById('result')!; result.dataset.result = 'passed'; result.hidden = true }).catch((cause: unknown) => {
  const result = document.getElementById('result')!
  result.dataset.result = 'failed'
  result.textContent = cause instanceof Error ? cause.stack ?? cause.message : String(cause)
})
