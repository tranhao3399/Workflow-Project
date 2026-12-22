import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { FormGroupForm } from '../src/components/form-builder/FormGroupForm'
import type { FormGroupMember } from '../src/services/form-definitions.service'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const timestamp = '2026-12-14T03:00:00Z'
const groupId = '507f1f77bcf86cd799439011'
const emptyGroupId = '507f1f77bcf86cd799439012'
const records: FormGroupMember[] = Array.from({ length: 12 }, (_, index) => ({
  id: `form-${index}-latest`, code: `FORM_${String(index + 1).padStart(2, '0')}`,
  name: index < 2 ? 'Đề nghị thanh toán' : `Biểu mẫu mua hàng ${index + 1}`,
  version: index === 0 ? 3 : 1, status: index % 2 === 0 ? 'DRAFT' : 'PUBLISHED',
}))
const queries: URL[] = []
const opened: string[] = []
let mode: 'ok' | 'error' | 'deferred' = 'deferred'
let release: (() => void) | undefined
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

window.fetch = async (input) => {
  const url = new URL(String(input), window.location.origin)
  const path = url.pathname.replace(/^\/api/, '')
  queries.push(url)
  if (path.endsWith('/activity')) return response({ data: [], pagination: { total: 0, page: 1, limit: 100, totalPages: 0 } })
  if (path.endsWith('/forms')) {
    if (mode === 'error') return response({ message: 'Không thể tải biểu mẫu.' }, 500)
    const page = Number(url.searchParams.get('page'))
    const limit = Number(url.searchParams.get('limit'))
    const items = path.includes(emptyGroupId) ? [] : records
    const payload = { data: items.slice((page - 1) * limit, page * limit), pagination: { total: items.length, page, limit, totalPages: Math.ceil(items.length / limit) } }
    if (mode === 'deferred') return new Promise<Response>((resolve) => { release = () => resolve(response(payload)) })
    return response(payload)
  }
  if (path === `/form-groups/${groupId}` || path === `/form-groups/${emptyGroupId}`) return response({ data: {
    id: path.split('/').at(-1), code: 'MUA_HANG', name: 'Mua hàng', isActive: true, sortOrder: 0,
    description: 'Biểu mẫu phục vụ hoạt động mua hàng.', formCount: path.includes(emptyGroupId) ? 0 : 12, createdAt: timestamp, updatedAt: timestamp,
  } })
  throw new Error(`Unexpected request: ${url}`)
}

const root = createRoot(document.getElementById('root')!)
const render = (id: string | undefined, key = id ?? 'new') => <FormGroupForm key={key} formGroupId={id} canUpdate onBack={() => {}} onSaved={() => {}} onOpenForm={(id) => opened.push(id)} />
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
async function settle() { await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 80)) }) }
async function waitFor(check: () => boolean, message: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (check()) return
    await settle()
  }
  assert(check(), message)
}
async function click(element: HTMLElement | null | undefined) {
  assert(element, 'Expected clickable element')
  await act(async () => element.click())
  await settle()
}
const button = (text: string, scope: ParentNode = document) => Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent?.trim() === text)
const members = () => document.querySelector<HTMLElement>('.form-group-members')!

async function run() {
  await act(async () => root.render(render(groupId)))
  await settle()
  assert(members()?.textContent?.includes('Đang tải danh sách biểu mẫu'), 'Show loading while forms are pending')
  assert(!members().textContent?.includes('Nhóm này chưa có biểu mẫu.'), 'Do not show an empty state while loading')
  mode = 'ok'
  await act(async () => release!())
  await settle()
  assert(document.querySelectorAll('h2')[0]?.textContent === 'Thông tin nhóm biểu mẫu', 'Keep group information first')
  assert(document.querySelectorAll('h2')[1]?.textContent === 'Biểu mẫu thuộc nhóm', 'Show the member heading between information and history')
  assert(members().querySelector('.department-employee-heading span')?.textContent === '12 biểu mẫu', 'Show the distinct count beside the title inside the card')
  assert(document.querySelectorAll('h2')[2]?.textContent === 'Lịch sử', 'Keep member forms before history')
  const info = document.getElementById('form-group-info-content')!
  const infoToggle = document.querySelector<HTMLButtonElement>('[aria-controls="form-group-info-content"]')!
  assert(!info.hidden && infoToggle.getAttribute('aria-expanded') === 'true', 'Expand group information by default')
  const beforeInfoToggle = queries.length
  await click(infoToggle)
  assert(info.hidden && infoToggle.textContent?.includes('Mở rộng') && infoToggle.getAttribute('aria-expanded') === 'false', 'Collapse group information with the shared card toggle')
  assert(!document.getElementById('form-group-members-list')?.hidden, 'Group information collapse must not collapse member forms')
  await click(infoToggle)
  assert(!info.hidden && queries.length === beforeInfoToggle, 'Expand the retained group information without fetching again')
  assert(members().querySelectorAll('tbody tr').length === 10, 'Show the first ten forms')
  assert(members().querySelector('thead')?.textContent === 'Mã biểu mẫuTên biểu mẫuTrạng thái', 'Show the three requested columns')
  assert(members().querySelectorAll('.status-badge').length === 10, 'Use shared status badges')
  assert(members().textContent?.includes('1 – 10 trên 12 biểu mẫu'), 'Show total forms in pagination')
  const requestsBeforeCollapse = queries.length
  await click(button('Thu gọn', members()))
  assert(document.getElementById('form-group-members-list')?.hidden, 'Collapse the table using the common card toggle')
  assert(members().querySelector('.department-card-toggle')?.getAttribute('aria-expanded') === 'false', 'Announce collapsed state to assistive technology')
  assert(members().querySelector('.department-employee-heading span')?.textContent === '12 biểu mẫu', 'Keep the count visible while collapsed')
  await click(button('Mở rộng', members()))
  assert(!document.getElementById('form-group-members-list')?.hidden && queries.length === requestsBeforeCollapse, 'Expand existing content without fetching it again')
  await click(members().querySelector('.master-code-link'))
  assert(opened.at(-1) === 'form-0-latest' && opened.length === 1, 'Open exactly the representative version from the code link')
  await click(members().querySelector('tbody tr:nth-child(2) td:nth-child(2)'))
  assert(opened.at(-1) === 'form-1-latest' && opened.length === 2, 'Open a form by selecting its row')

  mode = 'error'
  await click(button('Sau', members()))
  assert(members().querySelector('[role="alert"]'), 'Show an error when the forms request fails')
  assert(!members().textContent?.includes('Nhóm này chưa có biểu mẫu.'), 'Do not misrepresent a request failure as an empty group')
  mode = 'ok'
  await click(button('Thử lại', members()))
  assert(members().querySelectorAll('tbody tr').length === 2 && members().textContent?.includes('FORM_11'), 'Retry the failed second page')
  assert(queries.some((url) => url.pathname.endsWith('/forms') && url.searchParams.get('page') === '2'), 'Request server pagination')
  await click(button('Trước', members()))

  await click(infoToggle)
  await click(button('Chỉnh sửa'))
  assert(!info.hidden, 'Entering edit mode must expand the information fields')
  const nameInput = document.querySelector<HTMLInputElement>('input[maxlength="160"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nameInput, 'Mua hàng mới')
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
  await click(infoToggle)
  await click(infoToggle)
  assert(nameInput.value === 'Mua hàng mới', 'Collapse and expand must preserve unsaved input')
  await click(members().querySelector('.master-code-link'))
  assert(document.body.textContent?.includes('Chưa lưu thay đổi'), 'Warn before opening a form with unsaved group changes')
  assert(opened.length === 2, 'Wait for the leave decision before navigating')
  await click(button('Rời khỏi trang'))
  assert(opened.at(-1) === 'form-0-latest' && Number(opened.length) === 3, 'Open the selected form after discarding changes')

  await act(async () => root.render(render(emptyGroupId)))
  await waitFor(() => members()?.querySelector('.department-employee-heading span')?.textContent === '0 biểu mẫu', 'Wait for empty group forms to load')
  assert(members().querySelector('.department-employee-heading span')?.textContent === '0 biểu mẫu', 'Show zero for an empty group')
  assert(members().textContent?.includes('Nhóm này chưa có biểu mẫu.'), 'Show the requested empty message')
  assert(!members().querySelector('.pagination-bar'), 'Hide pagination for an empty group')
  const queryCount = queries.length
  await act(async () => root.render(render(undefined)))
  await settle()
  assert(!document.querySelector('.form-group-members') && queries.length === queryCount, 'Do not request member forms before the group exists')
  await act(async () => root.render(render(groupId, 'screenshot')))
  await waitFor(() => members()?.querySelectorAll('tbody tr').length === 10, 'Wait for final group forms to load')
}

void run().then(() => { const result = document.getElementById('result')!; result.dataset.result = 'passed'; result.hidden = true }).catch((error: unknown) => {
  const result = document.getElementById('result')!
  result.dataset.result = 'failed'
  result.textContent = error instanceof Error ? error.stack ?? error.message : String(error)
})
