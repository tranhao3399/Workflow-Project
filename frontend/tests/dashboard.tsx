import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { OverviewDashboard } from '../src/components/Dashboard'
import { ApprovalInboxPage } from '../src/components/approvals/ApprovalInboxPage'
import { EmployeeCatalogPage } from '../src/components/EmployeeCatalogPage'
import type { DashboardData, NavigationItem } from '../src/types/erp'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const longTitle = 'Đề nghị phê duyệt đơn đặt hàng nguyên vật liệu phục vụ kế hoạch sản xuất và bổ sung tồn kho quý tiếp theo'
const data: DashboardData = {
  profile: { fullName: 'Nguyễn Minh Anh', position: 'Trưởng phòng Mua hàng', department: 'Phòng Mua hàng', employeeCode: 'EMP0024' }, activeView: 'MY_WORK', hasPersonalSection: true, canCreateRequest: true, canApprove: true,
  metrics: [
    { key: 'pending-approvals', label: 'Chờ tôi duyệt', value: 4, description: 'Công việc cần bạn quyết định.', tone: 'warning', target: 'approval-inbox' },
    { key: 'overdue-approvals', label: 'Quá hạn xử lý', value: 3, description: 'Công việc quá hạn.', tone: 'danger', target: 'approval-inbox', filter: { scope: 'pending', overdue: 'true' } },
    { key: 'in-progress-requests', label: 'Phiếu của tôi đang xử lý', value: 1, description: 'Phiếu của bạn đang chạy quy trình.', tone: 'neutral', target: 'my-requests', filter: { status: 'IN_PROGRESS' } },
    { key: 'attention-requests', label: 'Phiếu của tôi cần bổ sung', value: 0, description: 'Phiếu đang chờ bạn bổ sung.', tone: 'danger', target: 'my-requests', filter: { status: 'REVISION_REQUESTED' } },
  ],
  approvalQueue: [
    { id: 'task-4', requestId: 'req-4', requestNo: 'PUR-000004', title: 'Đề nghị mua thiết bị văn phòng', requester: 'Trần Văn Nam', department: 'Phòng Hành chính', stepName: 'Trưởng phòng Mua hàng duyệt', assignedAt: '2026-12-01T02:00:00Z', isOverdue: false },
    { id: 'task-2', requestId: 'req-2', requestNo: 'PUR-000002', title: 'Đề nghị thanh toán đơn hàng nhà cung cấp', requester: 'Lê Thu Hà', department: 'Phòng Mua hàng', stepName: 'Kiểm tra chứng từ mua hàng', assignedAt: '2026-12-08T02:00:00Z', dueAt: '2026-12-13T10:00:00Z', isOverdue: true },
    { id: 'task-1', requestId: 'req-1', requestNo: 'PUR-000001', title: longTitle, requester: 'Phạm Quốc Huy', department: 'Phòng Sản xuất', stepName: 'Trưởng phòng Mua hàng duyệt', assignedAt: '2026-12-01T02:00:00Z', dueAt: '2026-12-02T08:15:00Z', isOverdue: true },
    { id: 'task-3', requestId: 'req-3', requestNo: 'PUR-000003', title: 'Đề nghị điều chỉnh số lượng vật tư đóng gói', requester: 'Nguyễn Hoàng Long', department: 'Kho vận', stepName: 'Xác nhận phương án mua hàng', assignedAt: '2026-12-08T03:00:00Z', dueAt: '2026-12-12T10:00:00Z', isOverdue: true },
  ],
  recentRequests: [{ id: 'own-1', requestNo: 'PUR-000005', title: 'Thanh toán phí vận chuyển đơn hàng', requester: 'Nguyễn Minh Anh', department: 'Phòng Mua hàng', status: 'IN_PROGRESS', currentStepName: 'Kế toán kiểm tra chứng từ', updatedAt: '2026-12-14T03:00:00Z' }],
  quickForms: [
    { id: 'form-1', code: 'PURCHASE', name: 'Đề nghị mua hàng', groupName: 'Mua hàng', description: 'Đề xuất vật tư, hàng hóa và lựa chọn nhà cung cấp.' },
    { id: 'form-2', code: 'PAYMENT', name: 'Đề nghị thanh toán', groupName: 'Tài chính', description: 'Gửi hồ sơ thanh toán cho nhà cung cấp.' },
    { id: 'form-3', code: 'LEAVE', name: 'Đơn xin nghỉ phép', groupName: 'Nhân sự', description: '  đơn xin nghỉ phép  ' },
  ],
  workflowGovernance: { scopeLabel: 'Phòng Mua hàng', scopeDescription: 'Bao gồm đơn vị trực thuộc và nhân viên thuộc tuyến quản lý theo phân quyền.', canViewRequests: true, runningRequests: 9, overdueSlaRequests: 6, canViewForms: false, publishedForms: 0, draftForms: 0, canViewWorkflows: false, publishedWorkflows: 0, draftWorkflows: 0 },
  hrSummary: { activeEmployees: 8, activeDepartments: 1, activePositions: 0 },
}
const employeeData: DashboardData = {
  ...data,
  profile: { fullName: 'Lê Thu Hà', position: 'Chuyên viên mua hàng', department: 'Phòng Mua hàng', employeeCode: 'EMP0031' }, canApprove: false, approvalQueue: [],
  workflowGovernance: undefined, hrSummary: undefined,
  metrics: [
    { key: 'attention-requests', label: 'Cần bổ sung', value: 1, description: 'Mô tả không cần lặp lại.', tone: 'warning', target: 'my-requests', filter: { status: 'REVISION_REQUESTED' } },
    { key: 'in-progress-requests', label: 'Đang xử lý', value: 1, description: '', tone: 'neutral', target: 'my-requests', filter: { status: 'IN_PROGRESS' } },
    { key: 'draft-requests', label: 'Bản nháp', value: 1, description: '', tone: 'neutral', target: 'my-requests', filter: { status: 'DRAFT' } },
    { key: 'approved-requests', label: 'Đã phê duyệt', value: 4, description: '', tone: 'success', target: 'my-requests', filter: { status: 'APPROVED' } },
  ],
  recentRequests: [
    { ...data.recentRequests[0], id: 'revision', requestNo: 'PUR-000011', title: 'Bổ sung báo giá cho đề nghị mua máy in', requester: 'Lê Thu Hà', status: 'REVISION_REQUESTED', currentStepName: undefined },
    { ...data.recentRequests[0], id: 'draft', requestNo: 'PUR-000012', title: 'Xin nghỉ phép ngày 18/12/2026', requester: 'Lê Thu Hà', status: 'DRAFT', currentStepName: undefined },
    { ...data.recentRequests[0], requester: 'Lê Thu Hà' },
    { ...data.recentRequests[0], id: 'rejected', requestNo: 'PUR-000010', title: 'Đề nghị điều chỉnh ngân sách mua hàng', requester: 'Lê Thu Hà', status: 'REJECTED', currentStepName: undefined },
  ],
}
const screenshotView = new URLSearchParams(window.location.search).get('view')
const approvedRequests = Array.from({ length: 4 }, (_, index) => ({ ...employeeData.recentRequests[0], id: `approved-${index}`, requestNo: `PUR-00002${index}`, title: `Thanh toán chi phí giao nhận đợt ${index + 1}`, status: 'APPROVED' as const }))
const adminData: DashboardData = {
  ...data, activeView: 'SYSTEM', hasPersonalSection: false, canApprove: false, canCreateRequest: false,
  profile: { fullName: 'Admin' }, metrics: [], recentRequests: [], approvalQueue: [], quickForms: [],
  workflowGovernance: { ...data.workflowGovernance!, scopeLabel: 'Toàn hệ thống', canViewForms: true, publishedForms: 5, draftForms: 1, canViewWorkflows: true, publishedWorkflows: 5, draftWorkflows: 1 },
  systemSummary: { canViewUsers: true, activeUsers: 12, canViewRoles: true, activeRoles: 9, canViewAudit: true, failedLogins24h: 1 },
  recentAuditEvents: [
    { id: 'audit-1', action: 'ROLE.PERMISSIONS_UPDATED', actor: 'Nguyễn Minh Anh', resourceType: 'ROLE', resourceName: 'Duyệt mua hàng', description: 'Cập nhật quyền phê duyệt đơn mua hàng.', outcome: 'SUCCESS', occurredAt: '2026-12-14T03:00:00Z' },
    { id: 'audit-2', action: 'USER.LOGIN_LOCKED', actor: 'Trần Văn Nam', resourceType: 'USER', resourceCode: 'nam@example.test', description: 'Tạm khóa sau nhiều lần đăng nhập thất bại.', outcome: 'FAILED', occurredAt: '2026-12-14T02:40:00Z' },
    { id: 'audit-3', action: 'DEFINITION_PACKAGE.PUBLISHED', actor: 'Lê Thu Hà', resourceType: 'DEFINITION_PACKAGE', resourceName: 'Đề nghị mua hàng', description: 'Phát hành biểu mẫu và quy trình duyệt mua hàng phiên bản 2.', outcome: 'SUCCESS', occurredAt: '2026-12-14T02:20:00Z' },
    { id: 'audit-4', action: 'USER.LOGIN_FAILED', actor: 'long@example.test', resourceType: 'USER', resourceCode: 'long@example.test', description: 'Đăng nhập thất bại.', outcome: 'FAILED', occurredAt: '2026-12-14T02:00:00Z' },
    { id: 'audit-5', action: 'USER.ROLES_ADDED', actor: 'Nguyễn Minh Anh', resourceType: 'USER', resourceName: 'Phạm Quốc Huy', description: 'Gán vai trò duyệt mua hàng.', outcome: 'SUCCESS', occurredAt: '2026-12-14T01:40:00Z' },
  ],
}
const broadScopeData: DashboardData = {
  ...data,
  workflowGovernance: { ...data.workflowGovernance!, scopeLabel: 'Phòng Mua hàng, Cửa hàng Hồ Chí Minh, Nhân viên thuộc tuyến quản lý' },
}
const expectedWidth = Number(new URLSearchParams(window.location.search).get('width'))
const navigationItems: NavigationItem[] = [
  { key: 'approval-inbox', label: 'Phê duyệt', section: 'workspace' },
  { key: 'my-requests', label: 'Phiếu của tôi', section: 'workspace' },
  { key: 'request-monitoring', label: 'Theo dõi phiếu', section: 'workspace' },
  { key: 'employees', label: 'Nhân viên', section: 'administration' },
  { key: 'departments', label: 'Phòng ban', section: 'administration' },
  { key: 'job-titles', label: 'Chức danh', section: 'administration' },
  { key: 'form-builder', label: 'Biểu mẫu', section: 'workspace' },
  { key: 'workflow-builder', label: 'Quy trình', section: 'workspace' },
  { key: 'users', label: 'Tài khoản', section: 'administration' },
  { key: 'permissions', label: 'Vai trò', section: 'administration' },
  { key: 'audit-logs', label: 'Nhật ký', section: 'administration' },
]
const root = createRoot(document.getElementById('root')!)
type DashboardNavigation = { key: string; filter?: Record<string, string> }
let navigation: DashboardNavigation | undefined
const readNavigation = (): DashboardNavigation | undefined => navigation
let opened: string | undefined
let created: string | undefined
const apiQueries: URL[] = []
let currentDashboard = employeeData
window.fetch = async (input) => {
  apiQueries.push(new URL(String(input), window.location.origin))
  const url = apiQueries.at(-1)!
  if (url.pathname.endsWith('/dashboard')) {
    const status = url.searchParams.get('requestStatus')
    const recentRequests = status === 'APPROVED' ? approvedRequests : currentDashboard.recentRequests.filter((request) => request.status === status)
    return new Response(JSON.stringify({ data: { ...employeeData, recentRequests } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  if (url.pathname.endsWith('/employees/filter-options')) return new Response(JSON.stringify({ data: { departments: [], workUnits: [], positions: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  return new Response(JSON.stringify({ data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}
const dashboard = (value = data, allowedNavigation = navigationItems) => { currentDashboard = value; return <OverviewDashboard data={value} navigationItems={value.canApprove ? allowedNavigation : allowedNavigation.filter((item) => item.key !== 'approval-inbox')} onNavigate={(item, filter) => { navigation = { key: item.key, filter } }} onCreateRequest={(id) => { created = id ?? 'new' }} onOpenRequest={(id) => { opened = id }} onOpenApproval={(id) => { opened = id }} /> }
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }

function assertGovernanceAlignment() {
  const cards = [...document.querySelectorAll<HTMLElement>('.dashboard-governance-grid > .dashboard-governance-card')]
  const centerY = (rect: DOMRect) => rect.top + rect.height / 2
  const headers = cards.map(card => card.querySelector<HTMLElement>('.dashboard-governance-head')!.getBoundingClientRect())
  assert(cards.every(card => Math.abs(card.getBoundingClientRect().width - cards[0].getBoundingClientRect().width) < 1), 'Governance cards must have equal widths')
  assert(headers.every(header => Math.abs(header.height - headers[0].height) < 1), 'Governance headers must share the same height')
  if (window.innerWidth > 1180) assert(headers.every(header => Math.abs(header.top - headers[0].top) < 1), 'Desktop governance cards must start on the same horizontal line')
  for (const card of cards) {
    const icon = card.querySelector('.dashboard-governance-head .dashboard-governance-icon')!.getBoundingClientRect()
    const title = card.querySelector('h3')!.getBoundingClientRect()
    assert(Math.abs(centerY(icon) - centerY(title)) < 1, 'Center each governance icon with its title')
    assert(Math.abs(title.left - icon.right - 12) < 1, 'Use a consistent 12px icon-to-title gap')
    const rows = [...card.querySelectorAll<HTMLElement>('.dashboard-governance-stat-row')]
    const numberRight = rows[0].querySelector('strong')!.getBoundingClientRect().right
    for (const row of rows) {
      const rowRect = row.getBoundingClientRect()
      const number = row.querySelector('strong')!.getBoundingClientRect()
      const arrow = row.querySelector('svg')?.getBoundingClientRect()
      assert(rowRect.height >= 48, 'Keep stat rows comfortably spaced')
      assert(Math.abs(centerY(number) - centerY(rowRect)) < 1, 'Center values across the full row, including draft hints')
      assert(Math.abs(number.right - numberRight) < 1, 'Align numbers even when a row has no navigation arrow')
      if (arrow) assert(Math.abs(centerY(arrow) - centerY(rowRect)) < 1, 'Center navigation arrows with their metric rows')
    }
    assert(Math.abs(card.getBoundingClientRect().bottom - rows.at(-1)!.getBoundingClientRect().bottom) <= 2, 'Do not stretch shorter cards or add blank space below the last row')
  }
  assert(document.documentElement.scrollWidth <= window.innerWidth, 'Governance cards must not overflow the page')
}

async function run() {
  assert(!expectedWidth || (window.innerWidth <= expectedWidth && window.innerWidth >= expectedWidth - 16), 'Browser viewport must fit the screenshot')
  const probe = document.createElement('div')
  probe.style.color = 'var(--erp-danger)'; document.body.append(probe)
  const dangerColor = getComputedStyle(probe).color; probe.remove()
  await act(async () => root.render(dashboard({ ...data, approvalQueue: [], metrics: data.metrics.map(metric => metric.key === 'overdue-approvals' || metric.key === 'pending-approvals' ? { ...metric, value: 0 } : metric) })))
  assert(!document.querySelector('.dashboard-page .state-kicker'), 'Dashboard empty states must not repeat the uppercase no-data kicker')
  const zeroOverdue = document.querySelector('.dashboard-overdue-filter .dashboard-tab-count')!
  assert(zeroOverdue.textContent === '0' && getComputedStyle(zeroOverdue).color !== dangerColor, 'Zero overdue tasks must stay neutral')
  await act(async () => root.render(dashboard()))
  await document.fonts.ready
  assert(!document.querySelector('.dashboard-metric-grid, .dashboard-metric-card'), 'Remove the large personal metric row')
  assert(!document.querySelector('.dashboard-person-row'), 'Remove the direct reports list from the dashboard')
  const approvals = document.querySelector('.dashboard-main-stack > .dashboard-main-card')!
  assert(!approvals.querySelector('.dashboard-section-heading p'), 'The work heading must not repeat what its tabs already explain')
  assert(document.querySelector('[role="tab"]')?.textContent?.startsWith('Chờ tôi duyệt'), 'Label the pending tab as the work assigned to the current user')
  assert(getComputedStyle(document.querySelector('.dashboard-overdue-filter .dashboard-tab-count')!).color === dangerColor, 'Highlight the overdue count only when it is positive')
  const rows = [...approvals.querySelectorAll<HTMLButtonElement>('.dashboard-action-row')]
  assert(rows.map((row) => row.querySelector('.dashboard-request-title')!.getAttribute('title')).join('|') === [longTitle, data.approvalQueue[3].title, data.approvalQueue[1].title, data.approvalQueue[0].title].join('|'), 'Preserve oldest overdue work before undated work')
  assert(document.querySelector('.dashboard-tab-count')?.textContent === '4', 'Move the approval count into the tab')
  const ownTab = document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]
  assert(!ownTab.querySelector('small') && !document.querySelector('.dashboard-request-filters'), 'Keep personal counts out of the tabs and show them only with the personal list')
  const approvalTab = document.querySelector<HTMLButtonElement>('[role="tab"]')!
  const approvalBounds = approvalTab.getBoundingClientRect()
  const personalBounds = ownTab.getBoundingClientRect()
  const overdueBounds = document.querySelector('.dashboard-overdue-filter')!.getBoundingClientRect()
  assert(approvalBounds.top === personalBounds.top && approvalBounds.height === personalBounds.height, 'Both manager tabs must share a single line and height')
  assert(document.querySelectorAll('[role="tablist"] [role="tab"]').length === 2, 'Keep exactly two work tabs')
  assert(overdueBounds.top >= approvals.querySelector('.dashboard-section-heading')!.getBoundingClientRect().bottom, 'Keep filtering in the work toolbar below the heading')
  assert(Math.abs(overdueBounds.top - approvalBounds.top) < 1, 'Keep the two tabs and compact overdue control on one toolbar line')
  assert(document.querySelector('.dashboard-approval-filters .dashboard-overdue-filter') && !document.querySelector('[role="tablist"] .dashboard-overdue-filter'), 'Overdue must be a subordinate approval filter')
  const badgeStyle = getComputedStyle(rows[0].querySelector('.status-badge')!)
  const neutralColor = getComputedStyle(rows[3].querySelector('.dashboard-row-meta')!).color
  for (const row of rows) {
    const badge = row.querySelector<HTMLElement>('.status-badge')!
    const style = getComputedStyle(badge)
    assert(style.fontSize === badgeStyle.fontSize && style.fontWeight === badgeStyle.fontWeight && badge.getBoundingClientRect().height === 22, 'Pending and overdue badges must use shared typography and height')
    assert(getComputedStyle(row.querySelector('.dashboard-row-meta svg')!).color === neutralColor, 'Overdue must not tint the navigation arrow')
    const time = row.querySelector('time')
    if (time) {
      assert(getComputedStyle(time).color === neutralColor, 'Overdue must not tint deadline text')
      assert(Math.abs(time.getBoundingClientRect().top - badge.getBoundingClientRect().bottom - 6) < 1, 'Keep a consistent gap between status and deadline')
    }
  }
  assert(rows[0].querySelector('.status-badge.status-overdue')?.textContent === 'Quá hạn' && rows[3].querySelector('.status-badge.status-in_progress')?.textContent === 'Chờ duyệt', 'Use shared status components for both deadline states')
  const scope = document.querySelector('.dashboard-side-stack > .dashboard-scope-card')!
  assert(scope.querySelector('h3')?.textContent === 'Phạm vi quản lý', 'Use a title that includes descendants and reporting-line scope')
  assert(scope.querySelector('.dashboard-governance-head p')?.textContent === `Phạm vi phiếu: ${data.workflowGovernance?.scopeLabel}`, 'Use the actual request management scope from the API')
  const scopeRows = [...scope.querySelectorAll<HTMLButtonElement>('button.dashboard-governance-stat-row')]
  assert(scopeRows.length === 3, 'Use shared admin stat rows for running requests, overdue requests and active employees')
  assert(scopeRows.map((row) => row.querySelector('strong')?.textContent).join('|') === '9|6|8', 'Keep managed counts separate from the four assigned tasks and three assigned overdue tasks')
  assert(!document.querySelector('.dashboard-main-stack > .dashboard-scope-card'), 'Reserve the left column for personal work')
  assert(scope.nextElementSibling?.classList.contains('dashboard-side-card'), 'Place the scope summary immediately above quick forms')
  assert(![...scope.querySelectorAll('button')].some((button) => button.textContent?.includes('Theo dõi phiếu')), 'Remove the separate tracking button')
  assert(scopeRows[2].querySelector('small')?.textContent === 'Theo phạm vi nhân sự', 'Explain the independent employee visibility scope concisely')
  assert(!document.querySelector('.dashboard-governance-section')?.textContent?.includes('SLA'), 'Do not duplicate the scoped operating counts')
  assert(!document.querySelector('.dashboard-side-card .dashboard-section-heading p'), 'Keep quick forms concise')
  assert(!document.querySelector('.dashboard-quick-forms small, .dashboard-quick-form-tag, .dashboard-quick-form-desc'), 'Use a concise quick-form list without descriptions or category chips')
  assert(document.querySelector('.dashboard-quick-forms button')?.getAttribute('title')?.includes(data.quickForms[0].groupName!), 'Retain form group context in the tooltip')
  assert(/^\d{2}\/\d{2}\/\d{4} \u00b7 \d{2}:\d{2}$/.test(rows[0].querySelector('time')!.textContent!), 'Keep date and time together')
  if (window.innerWidth >= 1100) {
    const createButton = document.querySelector<HTMLElement>('.dashboard-create-button')!
    assert(createButton.getBoundingClientRect().height === 36 && getComputedStyle(createButton).paddingLeft === '12px', 'Preserve the compact create action')
    assert(Math.abs(createButton.getBoundingClientRect().right - document.querySelector('.dashboard-side-card')!.getBoundingClientRect().right) < 1, 'Align the create action with the side column')
    if (window.innerWidth > 1180) {
      const main = document.querySelector('.dashboard-main-stack')!.getBoundingClientRect()
      const side = document.querySelector('.dashboard-side-stack')!.getBoundingClientRect()
      const share = main.width / (main.width + side.width)
      assert(Math.abs(main.top - side.top) < 1 && main.right < side.left && share > 0.64 && share < 0.69, 'Keep personal work left and the scope summary right at roughly 66/34')
    }
    const overdue = rows[0].querySelector('.status-badge.status-overdue')!.getBoundingClientRect()
    const deadline = rows[0].querySelector('time')!.getBoundingClientRect()
    assert(overdue.bottom <= deadline.top && Math.abs(overdue.right - deadline.right) < 1, 'Align status above the deadline')
    const title = rows[0].querySelector<HTMLElement>('.dashboard-request-title')!
    assert(title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis', 'Retain full request titles while truncating the row')
    assert(document.querySelector('.dashboard-side-card')!.getBoundingClientRect().height < document.querySelector('.dashboard-main-stack')!.getBoundingClientRect().height, 'The shorter side column must end with its content')
  }
  for (const [index, expected] of [
    { key: 'request-monitoring', filter: { status: 'IN_PROGRESS' } },
    { key: 'request-monitoring', filter: { status: 'IN_PROGRESS', overdue: 'true' } },
    { key: 'employees', filter: { isActive: 'true' } },
  ].entries()) {
    navigation = undefined
    await act(async () => scopeRows[index].click())
    assert(JSON.stringify(readNavigation()) === JSON.stringify(expected), 'Keep the precise target and filter of each scoped metric')
  }
  assert(document.documentElement.scrollWidth <= window.innerWidth, 'The manager layout must not overflow')
  await act(async () => rows[0].click())
  assert(opened === 'req-1', 'Open the original request from its shortened title')
  navigation = undefined
  await act(async () => document.querySelector<HTMLButtonElement>('.dashboard-overdue-filter')!.click())
  assert(!navigation && approvals.querySelectorAll('.dashboard-action-row').length === 3, 'Filter overdue tasks in place')
  assert(document.querySelector('.dashboard-overdue-filter')?.getAttribute('aria-pressed') === 'true', 'Expose the overdue filter state')
  await act(async () => approvals.querySelector<HTMLButtonElement>('.dashboard-text-action')!.click())
  assert(readNavigation()?.key === 'approval-inbox' && readNavigation()?.filter?.overdue === 'true', 'Carry the overdue filter into the full inbox')
  window.history.replaceState(null, '', '/approval-inbox?scope=pending&overdue=true')
  await act(async () => root.render(<ApprovalInboxPage onOpenRequest={() => undefined} />))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
  assert(apiQueries.some((url) => url.pathname.endsWith('/approvals/inbox') && url.searchParams.get('overdue') === 'true'), 'The inbox must actually query overdue work')
  await act(async () => root.render(dashboard()))
  await act(async () => document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1].click())
  assert(document.querySelector('.dashboard-main-card .dashboard-request-title')?.textContent === data.recentRequests[0].title, 'The manager personal tab must still show own requests')
  const managerFilters = [...document.querySelectorAll<HTMLButtonElement>('.dashboard-request-filters button')]
  assert(managerFilters.length === 3 && managerFilters[1].querySelector('span')?.textContent === '0' && managerFilters[2].querySelector('span')?.textContent === '1', 'Move manager personal counts into the filter row')
  await act(async () => managerFilters[2].click())
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
  assert(document.querySelector('.dashboard-main-card .dashboard-request-title')?.textContent === data.recentRequests[0].title, 'Manager personal filters must query and render own requests')
  assert(!document.querySelector('.dashboard-overdue-filter'), 'Do not show approval-only filtering on personal requests')
  await act(async () => document.querySelector<HTMLButtonElement>('[role="tab"]')!.click())
  assert(document.querySelectorAll('.dashboard-main-card .dashboard-action-row').length === 4 && document.querySelector('.dashboard-overdue-filter')?.getAttribute('aria-pressed') === 'false', 'Returning to approvals must start with the full pending queue')
  await act(async () => document.querySelector<HTMLButtonElement>('.dashboard-overdue-filter')!.click())
  assert(document.querySelectorAll('.dashboard-main-card .dashboard-action-row').length === 3, 'The subordinate overdue filter must still filter the approval list')
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.dashboard-scope-card button.dashboard-governance-stat-row')[2].click())
  assert(readNavigation()?.key === 'employees' && readNavigation()?.filter?.isActive === 'true', 'Open the active employee list in the existing actor scope')
  window.history.replaceState(null, '', '/employees?isActive=true')
  await act(async () => root.render(<EmployeeCatalogPage onOpenEmployee={() => undefined} onCreateEmployee={() => undefined} canCreateEmployee={false} />))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
  assert(apiQueries.some((url) => url.pathname.endsWith('/employees') && url.searchParams.get('isActive') === 'true'), 'The employee list must actually query active employees')
  await act(async () => root.render(dashboard(employeeData)))
  assert(!document.querySelector('[role="tablist"]') && !document.querySelector('.dashboard-scope-card'), 'The employee view must contain only own work and quick forms')
  assert(!document.querySelector('.dashboard-governance-section'), 'Do not add governance below the employee workspace')
  const filterButtons = [...document.querySelectorAll<HTMLButtonElement>('.dashboard-request-filters button')]
  assert(filterButtons.length === 5 && filterButtons[0].getAttribute('aria-pressed') === 'true', 'Start with all requests and four inline status filters')
  for (const [index, metric] of employeeData.metrics.entries()) {
    assert(filterButtons[index + 1].textContent === metric.label + ' ' + metric.value, 'Show the live count beside each status filter')
  }
  const initialRows = [...document.querySelectorAll<HTMLButtonElement>('.dashboard-main-card .dashboard-action-row')]
  assert(initialRows.length === 4 && initialRows[0].querySelector('.dashboard-request-title')?.textContent === employeeData.recentRequests[0].title, 'Preserve the default request priority')
  assert(initialRows[2].querySelector('.dashboard-current-step')?.textContent === employeeData.recentRequests[2].currentStepName, 'Emphasize the current processing step')
  navigation = undefined
  for (const [index, metric] of employeeData.metrics.entries()) {
    await act(async () => filterButtons[index + 1].click())
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
    assert(!navigation && filterButtons[index + 1].getAttribute('aria-pressed') === 'true', 'Filter own requests in place without navigation')
    assert(apiQueries.some((url) => url.pathname.endsWith('/dashboard') && url.searchParams.get('requestStatus') === metric.filter?.status), 'Query the server for the whole selected status')
    const expected = metric.filter?.status === 'APPROVED' ? approvedRequests : employeeData.recentRequests.filter((request) => request.status === metric.filter?.status)
    const filtered = [...document.querySelectorAll('.dashboard-main-card .dashboard-request-title')]
    assert(filtered.map((node) => node.textContent).join('|') === expected.map((request) => request.title).join('|'), 'Render the actual filtered results, including requests absent from the initial queue')
  }
  assert(document.querySelectorAll('.dashboard-main-card .dashboard-action-row').length === 4, 'The approved filter must load all four matching demo results')
  await act(async () => filterButtons[0].click())
  assert(document.querySelector('.dashboard-main-card .dashboard-request-title')?.textContent === employeeData.recentRequests[0].title, 'Restore priority when returning to all requests')
  assert(document.documentElement.scrollWidth <= window.innerWidth, 'The employee filter row must wrap without overflowing')
  await act(async () => document.querySelector<HTMLButtonElement>('.dashboard-create-button')!.click())
  assert(created === 'new', 'Keep the create action working')
  await act(async () => document.querySelector<HTMLButtonElement>('.dashboard-quick-forms button')!.click())
  assert(String(created) === 'form-1', 'Keep quick form selection working')
  await act(async () => root.render(dashboard(adminData)))
  assert(document.querySelectorAll('.dashboard-hero h1').length === 1 && !document.querySelector('.dashboard-hero p'), 'Admin needs one title without a repeated account name')
  assert(!document.querySelector('.dashboard-governance-section-title, .dashboard-governance-scope, .dashboard-work-grid'), 'Remove repeated global scope headings and personal work from the admin overview')
  assert(document.querySelector('.dashboard-hero')!.nextElementSibling?.classList.contains('dashboard-governance-section'), 'Put governance groups directly after the admin header')
  assert(document.querySelectorAll('.dashboard-governance-card').length === 3 && !document.querySelector('.dashboard-governance-head p'), 'Keep all three groups without repeated descriptions')
  assertGovernanceAlignment()
  const attention = [...document.querySelectorAll('.dashboard-main-card')].find((card) => card.querySelector('h2')?.textContent === 'Hoạt động cần chú ý')!
  assert(attention && attention.querySelectorAll('.dashboard-action-row').length === 5, 'Show the five noteworthy events in the admin attention list')
  await act(async () => attention.querySelector<HTMLButtonElement>('.dashboard-text-action')!.click())
  assert(readNavigation()?.key === 'audit-logs' && !readNavigation()?.filter, 'Open the full audit log without the dashboard attention filter')
  assert([...document.querySelectorAll('.dashboard-governance-stat-value strong')].filter((node) => node.textContent === '0').every((node) => node.classList.contains('tone-neutral')), 'Keep zero counts neutral')
  const userRow = [...document.querySelectorAll<HTMLButtonElement>('button.dashboard-governance-stat-row')].find((node) => node.textContent?.includes('T\u00e0i kho\u1ea3n ho\u1ea1t \u0111\u1ed9ng'))!
  await act(async () => userRow.click())
  assert(readNavigation()?.key === 'users' && readNavigation()?.filter?.isActive === 'true', 'Keep admin metric rows clickable with their original filters')
  await act(async () => root.render(dashboard(adminData, navigationItems.filter(item => item.key !== 'users'))))
  assertGovernanceAlignment()
  await act(async () => root.render(dashboard(broadScopeData)))
  assert(document.querySelector('.dashboard-scope-card h3')?.textContent === 'Phạm vi quản lý', 'Do not mislabel a multi-unit reporting scope as one department')
  assert(document.querySelector('.dashboard-scope-card p')?.textContent?.includes(broadScopeData.workflowGovernance!.scopeLabel!), 'Keep the complete backend scope label for multiple units')
  assert(document.documentElement.scrollWidth <= window.innerWidth, 'Long management scope names must wrap inside the right column')
  await act(async () => root.render(dashboard(data, navigationItems.filter((item) => item.key !== 'employees'))))
  assert(document.querySelectorAll('.dashboard-scope-card .dashboard-governance-stat-row').length === 2, 'Preserve employee metric visibility when employee navigation is not permitted')
  await act(async () => root.render(dashboard(data, navigationItems.filter((item) => item.key !== 'request-monitoring'))))
  assert(document.querySelectorAll('.dashboard-scope-card button.dashboard-governance-stat-row').length === 1, 'Do not add request navigation outside the existing allowed menu')
  await act(async () => root.render(dashboard({ ...data, workflowGovernance: undefined, hrSummary: undefined })))
  assert(!document.querySelector('.dashboard-scope-card'), 'Do not invent a management summary without backend scope data')
  await act(async () => root.render(dashboard({ ...data, canCreateRequest: false })))
  assert(!document.querySelector('.dashboard-create-button, .dashboard-quick-forms'), 'TC-DASH-004: disabled creation must hide both entry points even with stale quick forms')
  assert(document.querySelector('.dashboard-scope-card'), 'Disabling creation must preserve the existing management summary')
  await act(async () => root.render(dashboard({ ...employeeData, canCreateRequest: false })))
  assert(!document.querySelector('.dashboard-side-stack') && document.querySelector('.dashboard-work-grid-single'), 'TC-DASH-004: keep the personal list full width when no side widgets are available')
  await act(async () => root.render(<div />))
  await act(async () => root.render(dashboard(screenshotView === 'admin' ? adminData : screenshotView === 'employee' ? employeeData : screenshotView === 'manager-multiple' ? broadScopeData : data)))
  if (screenshotView === 'manager-own') await act(async () => document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1].click())
}

void run().then(() => { const result = document.getElementById('result')!; result.dataset.result = 'passed'; result.textContent = 'Passed: 66/34 layout, scoped management rows and filters, assigned tasks, compact quick forms, multi-unit scopes, and permission visibility'; result.hidden = true }).catch((error: unknown) => { const result = document.getElementById('result')!; result.dataset.result = 'failed'; result.textContent = error instanceof Error ? error.stack ?? error.message : String(error) })
