import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMotionTokens, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { AnimatePresence, motion } from 'motion/react'
import { OverviewDashboard } from './Dashboard'
import { EmptyState, ErrorState, LoadingState, PermissionDeniedState } from './DataStates'
import { PermissionPage } from './PermissionPage'
import { RoleDetailPage } from './RoleDetailPage'
import { UserCatalogPage } from './UserCatalogPage'
import { UserDetailPage } from './UserDetailPage'
import { NewUserPage } from './NewUserPage'
import { EmployeeCatalogPage } from './EmployeeCatalogPage'
import { EmployeeDetailPage } from './EmployeeDetailPage'
import { NewEmployeePage } from './NewEmployeePage'
import { DepartmentCatalogPage } from './DepartmentCatalogPage'
import { DepartmentCreatePage } from './DepartmentCreatePage'
import { DepartmentDetailPage } from './DepartmentDetailPage'
import { JobTitleCatalogPage } from './JobTitleCatalogPage'
import { JobTitleForm } from './JobTitleForm'
import { WorkspaceModulesPage } from './WorkspaceModulesPage'
import { MyAccountPage } from './MyAccountPage'
import { SettingsPage } from './SettingsPage'
import { FormBuilderCatalogPage, FormBuilderEditorPage, FormGroupCatalogPage, FormGroupForm } from './form-builder'
import { WorkflowBuilderCatalogPage, WorkflowBuilderEditorPage } from './workflow-builder'
import { RequestCatalogPage, RequestCreateModal, RequestDetailPage, RequestMonitoringPage } from './requests'
import { ApprovalInboxPage } from './approvals'
import { NotificationCenterPage } from './notifications'
import { AuditLogCatalogPage } from './AuditLogCatalogPage'
import { AppShell } from './ui/AppShell'
import { PageHeader } from './ui/PageHeader'
import { TopBar } from './ui/TopBar'
import { SidebarBrand } from './ui/SidebarBrand'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { previewFormPublication, publishDefinitionPackage } from '../services/definition-packages.service'
import type { FormPublicationPreview } from '../types/workflow'
import { getDashboard } from '../services/dashboard.service'
import { getFormDefinition, listAllFormDefinitions } from '../services/form-definitions.service'
import { getMyWorkspaceModules } from '../services/workspace-modules.service'
import { cloneWorkflowDefinition, listWorkflowDefinitions } from '../services/workflow-definitions.service'
import { getCurrentUser } from '../services/auth.service'
import type { AuthUser } from '../types/auth'
import type { DashboardData, NavigationItem, NavigationKey } from '../types/erp'
import type { WorkspaceModule } from '../types/workspace-modules'
import type { SystemNotification } from '../types/notifications'
import { normalizeSearchText } from '../utils/formatters'
import { hasAllPermissions, hasPermission } from '../utils/permissions'
import { resolveNotificationTarget } from '../utils/notification-target'
import { vietnameseToastMessage } from '../utils/api-errors'
import { getDefinitionDraftConflict } from '../utils/definition-draft'
import type { RequestDetailContext, RequestNavigationAccess } from '../utils/request-navigation'

interface WorkspaceProps {
  user: AuthUser
  onLogout: () => Promise<void>
  isLoggingOut: boolean
  onCurrentUserUpdated: (user: AuthUser) => void
  onPasswordChanged: (message: string) => void
}

const navigationKeyByPath: Record<string, NavigationKey> = {
  '/overview': 'overview',
  '/my-requests': 'my-requests',
  '/my-requests/new': 'new-request',
  '/requests/new': 'new-request',
  '/approval-inbox': 'approval-inbox',
  '/request-monitoring': 'request-monitoring',
  '/notifications': 'notifications',
  '/form-builder': 'form-builder',
  '/form-groups': 'form-groups',
  '/form-groups/new': 'new-form-group',
  '/form-builder/new': 'new-form-definition',
  '/workflow-builder': 'workflow-builder',
  '/workflow-builder/new': 'new-workflow-definition',
  '/employees': 'employees',
  '/employees/new': 'new-employee',
  '/organization': 'departments',
  '/departments': 'departments',
  '/departments/new': 'new-department',
  '/job-titles': 'job-titles',
  '/job-titles/new': 'new-job-title',
  '/users': 'users',
  '/users/new': 'new-user',
  '/permissions': 'permissions',
  '/permissions/new': 'new-role',
  '/audit-logs': 'audit-logs',
  '/workspace-modules': 'workspace-modules',
  '/my-account': 'my-account',
  '/profile': 'my-account',
  '/settings': 'settings',
}

function normalizePathname(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname
}

function getRouteKey(pathname: string): NavigationKey {
  const normalized = normalizePathname(pathname)
  const direct = navigationKeyByPath[normalized]
  if (direct) return direct
  if (/^\/employees\/[^/]+$/.test(normalized)) return 'employee-detail'
  if (/^\/departments\/[^/]+$/.test(normalized)) return 'department-detail'
  if (/^\/job-titles\/[^/]+(?:\/edit)?$/.test(normalized)) return 'job-title-detail'
  if (/^\/users\/[^/]+$/.test(normalized)) return 'user-detail'
  if (/^\/permissions\/[^/]+$/.test(normalized)) return 'role-detail'
  if (/^\/form-groups\/[^/]+$/.test(normalized)) return 'form-group-detail'
  if (/^\/form-builder\/[^/]+$/.test(normalized)) return 'form-definition-detail'
  if (/^\/workflow-builder\/[^/]+$/.test(normalized)) return 'workflow-definition-detail'
  if (/^\/requests\/[^/]+$/.test(normalized) || /^\/my-requests\/[^/]+$/.test(normalized)) return 'request-detail'
  return 'overview'
}

function getRouteId(pathname: string, prefix: '/employees/' | '/users/'): string | null {
  return pathname.startsWith(prefix) ? pathname.slice(prefix.length) || null : null
}

function getDepartmentId(pathname: string): string | null {
  return pathname.startsWith('/departments/') ? pathname.slice('/departments/'.length) || null : null
}

function getJobTitleId(pathname: string): string | null {
  const match = /^\/job-titles\/([^/]+)(?:\/edit)?$/.exec(pathname)
  return match?.[1] ?? null
}

function canonicalJobTitlePath(pathname: string): string | null {
  const match = /^\/job-titles\/([^/]+)\/edit$/.exec(pathname)
  return match ? `/job-titles/${match[1]}` : null
}

function canonicalRequestPath(pathname: string): string | null {
  const match = /^\/my-requests\/([^/]+)$/.exec(pathname)
  return match && match[1] !== 'new' ? `/requests/${match[1]}` : null
}

function getRoleId(pathname: string): string | null {
  const match = /^\/permissions\/([^/]+)$/.exec(pathname)
  return match?.[1] ?? null
}

function getFormGroupId(pathname: string): string | null {
  const match = /^\/form-groups\/([^/]+)$/.exec(pathname)
  return match && match[1] !== 'new' ? match[1] : null
}

function getFormDefinitionId(pathname: string): string | null {
  const match = /^\/form-builder\/([^/]+)$/.exec(pathname)
  return match && match[1] !== 'new' ? match[1] : null
}

function getWorkflowDefinitionId(pathname: string): string | null {
  const match = /^\/workflow-builder\/([^/]+)$/.exec(pathname)
  return match && match[1] !== 'new' ? match[1] : null
}

function getRequestId(pathname: string): string | null {
  const match = /^\/(?:requests|my-requests)\/([^/]+)$/.exec(normalizePathname(pathname))
  return match && match[1] !== 'new' ? match[1] : null
}

const pathByNavigationKey: Record<NavigationKey, string> = {
  overview: '/overview',
  'my-requests': '/my-requests',
  'new-request': '/my-requests/new',
  'request-detail': '/my-requests',
  'approval-inbox': '/approval-inbox',
  'request-monitoring': '/request-monitoring',
  notifications: '/notifications',
  'form-builder': '/form-builder',
  'form-groups': '/form-groups',
  'new-form-group': '/form-groups/new',
  'form-group-detail': '/form-groups',
  'new-form-definition': '/form-builder/new',
  'form-definition-detail': '/form-builder',
  'workflow-builder': '/workflow-builder',
  'new-workflow-definition': '/workflow-builder/new',
  'workflow-definition-detail': '/workflow-builder',
  employees: '/employees',
  departments: '/departments',
  'new-department': '/departments/new',
  'department-detail': '/departments',
  'job-titles': '/job-titles',
  'new-job-title': '/job-titles/new',
  'job-title-detail': '/job-titles',
  'new-employee': '/employees/new',
  'employee-detail': '/employees',
  users: '/users',
  'new-user': '/users/new',
  'user-detail': '/users',
  permissions: '/permissions',
  'new-role': '/permissions/new',
  'role-detail': '/permissions',
  'audit-logs': '/audit-logs',
  'workspace-modules': '/workspace-modules',
  'my-account': '/my-account',
  settings: '/settings',
}

const parentNavigationKeyByPage: Partial<Record<NavigationKey, NavigationKey>> = {
  'new-request': 'my-requests',
  'request-detail': 'my-requests',
  'new-employee': 'employees',
  'employee-detail': 'employees',
  'new-department': 'departments',
  'department-detail': 'departments',
  'new-job-title': 'job-titles',
  'job-title-detail': 'job-titles',
  'new-user': 'users',
  'user-detail': 'users',
  'new-role': 'permissions',
  'role-detail': 'permissions',
  'new-form-group': 'form-groups',
  'form-group-detail': 'form-groups',
  'new-form-definition': 'form-builder',
  'form-definition-detail': 'form-builder',
  'new-workflow-definition': 'workflow-builder',
  'workflow-definition-detail': 'workflow-builder',
}

const pageMeta: Record<NavigationKey, { title: string; description?: string }> = {
  overview: { title: 'Tổng quan', description: 'Theo dõi công việc, phiếu và trạng thái vận hành cần ưu tiên.' },
  'my-requests': { title: 'Phiếu của tôi', description: 'Theo dõi các phiếu bạn đã tạo và tiến độ xử lý hiện tại.' },
  'new-request': { title: 'Tạo phiếu' },
  'request-detail': { title: 'Chi tiết phiếu' },
  'approval-inbox': { title: 'Phê duyệt', description: 'Ưu tiên các yêu cầu theo hạn xử lý và mức độ cần chú ý.' },
  'request-monitoring': { title: 'Theo dõi phiếu', description: 'Theo dõi tiến độ xử lý các phiếu trong phạm vi quản lý của bạn.' },
  notifications: { title: 'Thông báo', description: 'Theo dõi các cập nhật và công việc liên quan đến bạn.' },
  'form-builder': { title: 'Quản lý biểu mẫu' },
  'form-groups': { title: 'Nhóm biểu mẫu' },
  'new-form-group': { title: 'Tạo nhóm biểu mẫu' },
  'form-group-detail': { title: 'Chi tiết nhóm biểu mẫu' },
  'new-form-definition': { title: 'Tạo biểu mẫu' },
  'form-definition-detail': { title: 'Chi tiết biểu mẫu' },
  'workflow-builder': { title: 'Quản lý quy trình', description: 'Thiết lập luồng xử lý và người phê duyệt.' },
  'new-workflow-definition': { title: 'Tạo quy trình' },
  'workflow-definition-detail': { title: 'Chi tiết quy trình' },
  employees: { title: 'Nhân viên', description: 'Quản lý hồ sơ nhân sự trong tổ chức.' },
  departments: { title: 'Phòng ban', description: 'Quản lý danh mục phòng ban và cơ cấu nhân sự trong tổ chức.' },
  'new-department': { title: 'Tạo phòng ban' },
  'department-detail': { title: 'Chi tiết phòng ban' },
  'job-titles': { title: 'Chức danh', description: 'Quản lý danh mục chức danh dùng chung cho nhân viên và quy trình phê duyệt.' },
  'new-job-title': { title: 'Tạo chức danh' },
  'job-title-detail': { title: 'Chi tiết chức danh' },
  'new-employee': { title: 'Thêm nhân viên' },
  'employee-detail': { title: 'Chi tiết nhân viên' },
  users: { title: 'Người dùng', description: 'Theo dõi tài khoản, vai trò và trạng thái truy cập.' },
  'new-user': { title: 'Thêm người dùng' },
  'user-detail': { title: 'Chi tiết người dùng' },
  permissions: { title: 'Vai trò & phân quyền', description: 'Quản lý vai trò và quyền truy cập của tài khoản trong hệ thống.' },
  'new-role': { title: 'Tạo vai trò' },
  'role-detail': { title: 'Chi tiết vai trò' },
  'audit-logs': { title: 'Nhật ký hệ thống' },
  'workspace-modules': { title: 'Quản lý không gian làm việc' },
  'my-account': { title: 'Tài khoản của tôi' },
  settings: { title: 'Cài đặt' },
}

const selfManagedHeaderPages: NavigationKey[] = ['overview', 'my-requests', 'new-request', 'request-detail', 'approval-inbox', 'request-monitoring', 'notifications', 'employees', 'departments', 'new-department', 'department-detail', 'job-titles', 'new-job-title', 'job-title-detail', 'new-employee', 'employee-detail', 'users', 'new-user', 'permissions', 'new-role', 'role-detail', 'workspace-modules', 'workflow-builder', 'new-workflow-definition', 'workflow-definition-detail', 'user-detail', 'my-account', 'settings', 'form-builder', 'form-groups', 'new-form-group', 'form-group-detail', 'new-form-definition', 'form-definition-detail']
const requiredPermissionsByPage: Partial<Record<NavigationKey, readonly string[]>> = {
  'approval-inbox': ['APPROVALS.HANDLE'],
  'form-builder': ['FORM_BUILDER.VIEW'],
  'form-groups': ['FORM_BUILDER.VIEW'],
  'new-form-group': ['FORM_BUILDER.CREATE'],
  'form-group-detail': ['FORM_BUILDER.VIEW'],
  'new-form-definition': ['FORM_BUILDER.CREATE'],
  'form-definition-detail': ['FORM_BUILDER.VIEW'],
  'workflow-builder': ['WORKFLOW_BUILDER.VIEW'],
  'new-workflow-definition': ['WORKFLOW_BUILDER.CREATE'],
  'workflow-definition-detail': ['WORKFLOW_BUILDER.VIEW'],
  employees: ['EMPLOYEE.VIEW'],
  'new-employee': ['EMPLOYEE.CREATE'],
  'employee-detail': ['EMPLOYEE.VIEW'],
  departments: ['DEPARTMENT.VIEW'],
  'new-department': ['DEPARTMENT.CREATE'],
  'department-detail': ['DEPARTMENT.VIEW'],
  'job-titles': ['JOB_TITLE.VIEW'],
  'new-job-title': ['JOB_TITLE.CREATE'],
  'job-title-detail': ['JOB_TITLE.VIEW'],
  users: ['USER.VIEW'],
  'new-user': ['USER.CREATE'],
  'user-detail': ['USER.VIEW'],
  permissions: ['ROLE.VIEW'],
  'new-role': ['ROLE.CREATE'],
  'role-detail': ['ROLE.VIEW'],
  'audit-logs': ['AUDIT_LOG.VIEW'],
  'workspace-modules': ['WORKSPACE_MODULE.VIEW'],
}

function canAccessPage(page: NavigationKey, permissionKeys: readonly string[], user?: AuthUser, hasMonitoringMenu = false): boolean {
  if (page === 'request-detail') {
    return true
  }
  if (page === 'my-requests' || page === 'new-request' || page === 'approval-inbox') {
    if (!user?.employeeId) return false
  }
  if (page === 'request-monitoring') {
    return Boolean(user?.hasManagedScope || user?.hasFollowedRequests || hasMonitoringMenu || hasPermission(permissionKeys, 'REQUESTS.VIEW_ALL'))
  }
  const required = requiredPermissionsByPage[page]
  if (!required?.length) return true
  return hasAllPermissions(permissionKeys, required)
}
function toNavigationItems(modules: WorkspaceModule[]): NavigationItem[] {
  return modules.flatMap((module): NavigationItem[] => {
    const key = navigationKeyByPath[module.path]
    if (!key) return []
    if (module.moduleKey === 'FORM_BUILDER' || module.path === '/form-builder') {
      return [
        { key: 'form-builder', label: 'Quản lý biểu mẫu', section: 'design' },
        { key: 'form-groups', label: 'Nhóm biểu mẫu', section: 'design' },
      ] satisfies NavigationItem[]
    }
    if (module.moduleKey === 'WORKFLOW_BUILDER' || module.path === '/workflow-builder') {
      return [{ key: 'workflow-builder', label: 'Quản lý quy trình', section: 'design' }] satisfies NavigationItem[]
    }
    const section: NavigationItem['section'] =
      module.groupKey === 'ADMIN'
        ? 'administration'
        : 'workspace'
    if (module.moduleKey === 'ORGANIZATION' || module.path === '/organization') {
      return [
        { key: 'departments', label: 'Phòng ban', section },
        { key: 'job-titles', label: 'Chức danh', section },
      ] satisfies NavigationItem[]
    }
    const label = module.moduleKey === 'USERS'
      ? 'Tài khoản người dùng'
      : module.moduleKey === 'APPROVAL_INBOX'
        ? 'Phê duyệt'
        : module.name
    return [{ key, label, section } satisfies NavigationItem]
  })
}

const navigationIconPaths: Record<NavigationKey, string[]> = {
  overview: ['M3 3h7v7H3z', 'M14 3h7v5h-7z', 'M14 12h7v9h-7z', 'M3 14h7v7H3z'],
  'my-requests': ['M5 2h9l4 4v16H5z', 'M14 2v5h5', 'M8 11h7', 'M8 15h7'],
  'new-request': ['M5 2h9l4 4v16H5z', 'M14 2v5h5', 'M8 11h7', 'M8 15h7'],
  'request-detail': ['M5 2h9l4 4v16H5z', 'M14 2v5h5', 'M8 11h7', 'M8 15h7'],
  'approval-inbox': ['M12 2 4 5v6c0 4.7 3.3 8.6 8 10 4.7-1.4 8-5.3 8-10V5z', 'm8.5 11.5 2.2 2.2 4.8-4.8'],
  'request-monitoring': ['M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2', 'M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2', 'M9 12h6', 'M9 16h4'],
  notifications: ['M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9', 'M10 21h4'],
  'form-builder': ['M4 3h16v18H4z', 'M4 8h16', 'M8 12h8', 'M8 16h5'],
  'form-groups': ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  'new-form-group': ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  'form-group-detail': ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  'new-form-definition': ['M4 3h16v18H4z', 'M4 8h16', 'M8 12h8', 'M8 16h5'],
  'form-definition-detail': ['M4 3h16v18H4z', 'M4 8h16', 'M8 12h8', 'M8 16h5'],
  'workflow-builder': ['M5 5h4v4H5z', 'M15 15h4v4h-4z', 'M9 7h5a2 2 0 0 1 2 2v6'],
  'new-workflow-definition': ['M5 5h4v4H5z', 'M15 15h4v4h-4z', 'M9 7h5a2 2 0 0 1 2 2v6'],
  'workflow-definition-detail': ['M5 5h4v4H5z', 'M15 15h4v4h-4z', 'M9 7h5a2 2 0 0 1 2 2v6'],
  employees: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0', 'M19 8v6', 'M16 11h6'],
  departments: ['M4 4h16v16H4z', 'M4 10h16', 'M10 4v16'],
  'new-department': ['M4 4h16v16H4z', 'M4 10h16', 'M10 4v16'],
  'department-detail': ['M4 4h16v16H4z', 'M4 10h16', 'M10 4v16'],
  'job-titles': ['M5 4h14v16H5z', 'M8 8h8', 'M8 12h8', 'M8 16h5'],
  'new-job-title': ['M5 4h14v16H5z', 'M8 8h8', 'M8 12h8', 'M8 16h5'],
  'job-title-detail': ['M5 4h14v16H5z', 'M8 8h8', 'M8 12h8', 'M8 16h5'],
  'new-employee': ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0', 'M19 8v6', 'M16 11h6'],
  'employee-detail': ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0'],
  users: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0'],
  'new-user': ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0', 'M19 8v6', 'M16 11h6'],
  'user-detail': ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0'],
  permissions: ['M12 2 4 5v6c0 4.7 3.3 8.6 8 10 4.7-1.4 8-5.3 8-10V5z', 'M9 12h6', 'M12 9v6'],
  'new-role': ['M12 2 4 5v6c0 4.7 3.3 8.6 8 10 4.7-1.4 8-5.3 8-10V5z', 'M9 12h6', 'M12 9v6'],
  'role-detail': ['M12 2 4 5v6c0 4.7 3.3 8.6 8 10 4.7-1.4 8-5.3 8-10V5z', 'M9 12h6', 'M12 9v6'],
  'audit-logs': ['M5 3h11l3 3v15H5z', 'M16 3v4h4', 'M8 11h8', 'M8 15h8', 'M8 19h5'],
  'workspace-modules': ['M3 4h18v5H3z', 'M3 13h18v7H3z', 'M7 6.5h.01', 'M7 16.5h.01'],
  'my-account': ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0'],
  settings: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8', 'M12 2v2', 'M12 20v2', 'M4.93 4.93l1.41 1.41', 'M17.66 17.66l1.41 1.41', 'M2 12h2', 'M20 12h2', 'M4.93 19.07l1.41-1.41', 'M17.66 6.34l1.41-1.41'],
}

function NavigationIcon({ navigationKey }: { navigationKey: NavigationKey }) {
  return <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{navigationIconPaths[navigationKey].map((path) => <path d={path} key={path} />)}</svg>
}

export function Workspace({ user, onLogout, isLoggingOut, onCurrentUserUpdated, onPasswordChanged }: WorkspaceProps) {
  const shouldReduceMotion = useShouldReduceMotion()
  const { transition } = useMotionTokens()
  const [activePage, setActivePage] = useState<NavigationKey>(() => getRouteKey(window.location.pathname))
  const [requestNotificationNavigation, setRequestNotificationNavigation] = useState(0)
  const [selectedUserId, setSelectedUserId] = useState<string | null>(() => getRouteId(window.location.pathname, '/users/'))
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(() => getRouteId(window.location.pathname, '/employees/'))
  const [employeeCatalogViewMode, setEmployeeCatalogViewMode] = useState<'LIST' | 'TREE'>('LIST')
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string | null>(() => getDepartmentId(window.location.pathname))
  const [departmentCatalogViewMode, setDepartmentCatalogViewMode] = useState<'LIST' | 'TREE'>('LIST')
  const [selectedJobTitleId, setSelectedJobTitleId] = useState<string | null>(() => getJobTitleId(window.location.pathname))
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(() => getRoleId(window.location.pathname))
  const [selectedFormGroupId, setSelectedFormGroupId] = useState<string | null>(() => getFormGroupId(window.location.pathname))
  const [selectedFormDefinitionId, setSelectedFormDefinitionId] = useState<string | null>(() => getFormDefinitionId(window.location.pathname))
  const [workflowToConfigure, setWorkflowToConfigure] = useState<{ id: string; name: string; version: number; status: string; formName: string; formVersion: number } | null>(null)
  const configuringWorkflow = useRef(false)
  const [formPublication, setFormPublication] = useState<(FormPublicationPreview & { workflowDraftId?: string }) | null>(null)
  const [formPublicationError, setFormPublicationError] = useState('')
  const [publishingForm, setPublishingForm] = useState(false)
  const [cloningLinkedWorkflow, setCloningLinkedWorkflow] = useState(false)
  const publicationPending = useRef(false)
  const [formEditorRevision, setFormEditorRevision] = useState(0)
  const [selectedWorkflowDefinitionId, setSelectedWorkflowDefinitionId] = useState<string | null>(() => getWorkflowDefinitionId(window.location.pathname))
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(() => getRequestId(window.location.pathname))
  const [selectedComposeFormId, setSelectedComposeFormId] = useState<string | null>(() => (
    getRouteKey(window.location.pathname) === 'new-request'
      ? new URLSearchParams(window.location.search).get('composeFormId')
      : null
  ))
  const [createModalState, setCreateModalState] = useState<{ open: boolean; formId?: string; search?: string }>(() => {
    if (getRouteKey(window.location.pathname) === 'new-request') {
      const params = new URLSearchParams(window.location.search)
      if (!params.get('composeFormId')) {
        return {
          open: true,
          formId: params.get('formId') ?? undefined,
          search: params.get('formCode') ?? undefined,
        }
      }
    }
    return { open: false }
  })
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [pendingNavigationItem, setPendingNavigationItem] = useState<NavigationItem | null>(null)
  const [pendingNavigationAction, setPendingNavigationAction] = useState<(() => void) | null>(null)
  const [accountEmployeeId, setAccountEmployeeId] = useState<string | null>(() => (
    getRouteKey(window.location.pathname) === 'new-user'
      ? new URLSearchParams(window.location.search).get('employeeId')
      : null
  ))
  const [data, setData] = useState<DashboardData | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  const [menuModules, setMenuModules] = useState<WorkspaceModule[]>([])
  const [isMenuLoading, setIsMenuLoading] = useState(true)
  const [hasMenuError, setHasMenuError] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [isMobileSearchActive, setIsMobileSearchActive] = useState(false)
  const [toast, setToast] = useState('')
  const [toastTone, setToastTone] = useState<'success' | 'warning' | 'error'>('success')
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => window.localStorage.getItem('workflow:sidebar-collapsed') === 'true')
  const [approvalInboxReturnSearch, setApprovalInboxReturnSearch] = useState('')
  const [requestMonitoringReturnSearch, setRequestMonitoringReturnSearch] = useState('')
  const [requestNavigation, setRequestNavigation] = useState<{ source: string; context: RequestDetailContext } | null>(null)
  const requestNavigationSource = useRef('')

  const refreshCurrentUser = useCallback(() => {
    void getCurrentUser().then(onCurrentUserUpdated).catch(() => undefined)
  }, [onCurrentUserUpdated])

  const permissionKeys = useMemo(() => user.permissionKeys ?? [], [user.permissionKeys])
  const navigationItems = useMemo(
    () => toNavigationItems(menuModules.filter(module => module.isEnabled)).filter((item) => canAccessPage(item.key, permissionKeys, user, menuModules.some(module => module.moduleKey === 'REQUEST_MONITORING' && module.isEnabled))),
    [menuModules, permissionKeys, user],
  )
  const globalSearchMatches = useMemo(() => {
    const query = normalizeSearchText(searchQuery.trim())
    return navigationItems.filter((item) => {
      if (!query) return false
      return normalizeSearchText(item.label).includes(query)
    })
  }, [navigationItems, searchQuery])
  const workspaceNavigation = navigationItems.filter((item) => item.section === 'workspace')
  const designNavigation = navigationItems.filter((item) => item.section === 'design')
  const administrationNavigation = navigationItems.filter((item) => item.section === 'administration')
  const meta = pageMeta[activePage]
  const selectedApprovalTaskId = activePage === 'request-detail'
    ? new URLSearchParams(window.location.search).get('taskId') ?? undefined
    : undefined
  const requestNavigationAccess = useMemo<RequestNavigationAccess>(() => ({
    own: navigationItems.some(item => item.key === 'my-requests'),
    approval: hasPermission(permissionKeys, 'APPROVALS.HANDLE') && navigationItems.some(item => item.key === 'approval-inbox'),
    monitoring: navigationItems.some(item => item.key === 'request-monitoring'),
    monitorAll: hasPermission(permissionKeys, 'REQUESTS.VIEW_ALL'),
  }), [navigationItems, permissionKeys])
  const requestNavigationKey = JSON.stringify([user.id, selectedRequestId, selectedApprovalTaskId, requestNotificationNavigation, requestNavigationAccess])
  requestNavigationSource.current = requestNavigationKey
  const detailContext: RequestDetailContext = requestNavigation?.source === requestNavigationKey ? requestNavigation.context : 'standalone'
  const requestOpenedFromInbox = activePage === 'request-detail' && detailContext === 'approver'
  const requestOpenedFromMonitoring = activePage === 'request-detail' && detailContext === 'monitoring'
  const handleRequestNavigation = useCallback((context: RequestDetailContext) => {
    if (requestNavigationSource.current === requestNavigationKey) setRequestNavigation({ source: requestNavigationKey, context })
  }, [requestNavigationKey])
  const newUserEmployeeId = activePage === 'new-user'
    ? new URLSearchParams(window.location.search).get('employeeId') ?? accountEmployeeId ?? undefined
    : undefined
  const employeeDetailInitialTab = activePage === 'employee-detail'
    && new URLSearchParams(window.location.search).get('tab') === 'account'
    ? 'ACCOUNT' as const
    : 'OVERVIEW' as const
  const pageRecordId = activePage === 'employee-detail'
    ? selectedEmployeeId
    : activePage === 'department-detail'
      ? selectedDepartmentId
      : activePage === 'job-title-detail'
        ? selectedJobTitleId
        : activePage === 'user-detail'
          ? selectedUserId
          : activePage === 'role-detail'
            ? selectedRoleId
            : activePage === 'form-group-detail'
              ? selectedFormGroupId
              : activePage === 'form-definition-detail'
              ? selectedFormDefinitionId
              : activePage === 'workflow-definition-detail'
                ? selectedWorkflowDefinitionId
                : activePage === 'request-detail'
                  ? `${selectedRequestId ?? ''}:${selectedApprovalTaskId ?? ''}`
                  : ''
  const pageTransitionKey = `${activePage}:${pageRecordId ?? ''}`
  const employeeReturnTo = activePage === 'employee-detail'
    ? new URLSearchParams(window.location.search).get('returnTo')
    : null
  const activeNavigationKey = requestOpenedFromInbox
    ? 'approval-inbox'
    : requestOpenedFromMonitoring
      ? 'request-monitoring'
      : activePage === 'request-detail'
        ? detailContext === 'requester' ? 'my-requests' : 'overview'
      : employeeReturnTo === 'user-detail'
      ? 'users'
      : employeeReturnTo === 'department-detail'
        ? 'departments'
      : parentNavigationKeyByPage[activePage] ?? activePage

  useEffect(() => {
    window.localStorage.setItem('workflow:sidebar-collapsed', String(isSidebarCollapsed))
  }, [isSidebarCollapsed])

  useEffect(() => {
    const canonicalPath = canonicalJobTitlePath(window.location.pathname)
    if (canonicalPath) {
      window.history.replaceState(null, '', canonicalPath)
      return
    }
    const requestPath = canonicalRequestPath(window.location.pathname)
    if (requestPath) {
      window.history.replaceState(null, '', `${requestPath}${window.location.search}`)
      return
    }
    if (activePage === 'overview' && window.location.pathname !== '/overview') {
      window.history.replaceState(null, '', '/overview')
    }
  }, [activePage])

  useEffect(() => {
    const refreshDashboard = () => {
      setIsLoading(true)
      setReloadVersion((version) => version + 1)
    }
    window.addEventListener('workflow:approval-tasks-refresh', refreshDashboard)
    return () => window.removeEventListener('workflow:approval-tasks-refresh', refreshDashboard)
  }, [])

  useEffect(() => {
    let isCurrent = true
    async function loadMenu() {
      try {
        const modules = await getMyWorkspaceModules()
        if (!isCurrent) return
        setMenuModules(modules)
        setHasMenuError(false)
      } catch {
        if (!isCurrent) return
        setMenuModules([])
        setHasMenuError(true)
      } finally {
        if (isCurrent) setIsMenuLoading(false)
      }
    }
    void loadMenu()
    return () => { isCurrent = false }
  }, [permissionKeys, user.hasManagedScope, user.hasFollowedRequests, user.id, user.role, requestNotificationNavigation])

  useEffect(() => {
    let isCurrent = true
    async function loadDashboard() {
      try {
        const dashboard = await getDashboard()
        if (!isCurrent) return
        setData(dashboard)
        setHasError(false)
      } catch {
        if (!isCurrent) return
        setHasError(true)
      } finally {
        if (isCurrent) setIsLoading(false)
      }
    }
    void loadDashboard()
    return () => { isCurrent = false }
  }, [reloadVersion, user.id])

  useEffect(() => {
    function handlePopState() {
      setRequestNotificationNavigation((version) => version + 1)
      setActivePage(getRouteKey(window.location.pathname))
      setSelectedUserId(getRouteId(window.location.pathname, '/users/'))
      setSelectedEmployeeId(getRouteId(window.location.pathname, '/employees/'))
      setAccountEmployeeId(getRouteKey(window.location.pathname) === 'new-user'
        ? new URLSearchParams(window.location.search).get('employeeId')
        : null)
      setSelectedDepartmentId(getDepartmentId(window.location.pathname))
      setSelectedJobTitleId(getJobTitleId(window.location.pathname))
      setSelectedRoleId(getRoleId(window.location.pathname))
      setSelectedFormGroupId(getFormGroupId(window.location.pathname))
      setSelectedFormDefinitionId(getFormDefinitionId(window.location.pathname))
      setSelectedWorkflowDefinitionId(getWorkflowDefinitionId(window.location.pathname))
      setSelectedRequestId(getRequestId(window.location.pathname))
      const nextRouteKey = getRouteKey(window.location.pathname)
      const nextParams = new URLSearchParams(window.location.search)
      setSelectedComposeFormId(
        nextRouteKey === 'new-request'
          ? nextParams.get('composeFormId')
          : null,
      )
      setCreateModalState(
        nextRouteKey === 'new-request' && !nextParams.get('composeFormId')
          ? {
              open: true,
              formId: nextParams.get('formId') ?? undefined,
              search: nextParams.get('formCode') ?? undefined,
            }
          : { open: false },
      )
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  useEffect(() => {
    const handleNavigationRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ onConfirm?: () => void }>).detail
      if (detail?.onConfirm) setPendingNavigationAction(() => detail.onConfirm)
    }
    window.addEventListener('workflow:navigate-request', handleNavigationRequest)
    return () => window.removeEventListener('workflow:navigate-request', handleNavigationRequest)
  }, [])

  useEffect(() => {
    const handleUnsavedChange = (event: Event) => {
      setHasUnsavedChanges(Boolean((event as CustomEvent<boolean>).detail))
    }
    window.addEventListener('workflow:unsaved-change', handleUnsavedChange)
    return () => window.removeEventListener('workflow:unsaved-change', handleUnsavedChange)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timeoutId = window.setTimeout(() => setToast(''), 4000)
    return () => window.clearTimeout(timeoutId)
  }, [toast])

  useEffect(() => {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      document.activeElement.blur()
    }
  }, [activeNavigationKey, activePage, selectedRequestId])

  useEffect(() => {
    const staysInEmployeeFlow = ['employees', 'new-employee', 'employee-detail'].includes(activePage)
    if (staysInEmployeeFlow) return
    // Leaving the employee flow resets the next catalog visit to its default list view.
    // oxlint-disable-next-line react/set-state-in-effect
    setEmployeeCatalogViewMode('LIST')
  }, [activePage])

  useEffect(() => {
    const staysInDepartmentFlow = ['departments', 'new-department', 'department-detail'].includes(activePage)
    if (staysInDepartmentFlow) return
    // Leaving the department flow resets the next catalog visit to its default list view.
    // oxlint-disable-next-line react/set-state-in-effect
    setDepartmentCatalogViewMode('LIST')
  }, [activePage])

  function updatePath(key: NavigationKey, query?: Record<string, string>) {
    const basePath = pathByNavigationKey[key]
    const searchParams = query
      ? new URLSearchParams(Object.entries(query).filter(([, value]) => value !== ''))
      : null
    const path = searchParams && searchParams.size > 0 ? `${basePath}?${searchParams.toString()}` : basePath
    if (`${window.location.pathname}${window.location.search}` !== path) {
      window.history.pushState(null, '', path)
    }
  }

  function openMyAccount() {
    const go = () => {
      setHasUnsavedChanges(false)
      setActivePage('my-account')
      updatePath('my-account')
    }
    if (hasUnsavedChanges) {
      setPendingNavigationAction(() => go)
      return
    }
    go()
  }

  function openSettings() {
    const go = () => {
      setHasUnsavedChanges(false)
      setActivePage('settings')
      updatePath('settings')
    }
    if (hasUnsavedChanges) {
      setPendingNavigationAction(() => go)
      return
    }
    go()
  }

  function navigateTo(item: NavigationItem, query?: Record<string, string>) {
    if (hasUnsavedChanges) {
      if (query) {
        setPendingNavigationAction(() => () => performNavigation(item, query))
      } else {
        setPendingNavigationItem(item)
      }
      return
    }
    performNavigation(item, query)
  }

  function performNavigation(item: NavigationItem, query?: Record<string, string>) {
    setHasUnsavedChanges(false)
    setCreateModalState({ open: false })
    setPendingNavigationItem(null)
    setPendingNavigationAction(null)
    if (item.key !== 'approval-inbox') setApprovalInboxReturnSearch('')
    if (item.key !== 'request-monitoring') setRequestMonitoringReturnSearch('')
    updatePath(item.key, query)
    setActivePage(item.key)
    setSelectedUserId(null)
    setSelectedEmployeeId(null)
    setSelectedRoleId(null)
    setSelectedFormGroupId(null)
    setSelectedFormDefinitionId(null)
    setSelectedWorkflowDefinitionId(null)
    setSelectedRequestId(null)
    setSelectedComposeFormId(null)
    setSearchQuery('')
    setIsMobileSearchActive(false)
  }

  function openNewUserPage(employeeId?: string) {
    setSelectedUserId(null)
    setAccountEmployeeId(employeeId ?? null)
    setActivePage('new-user')
    if (employeeId) {
      window.history.replaceState(null, '', `/employees/${encodeURIComponent(employeeId)}?tab=account`)
      window.history.pushState(null, '', `/users/new?employeeId=${encodeURIComponent(employeeId)}&returnTo=employee-account`)
      return
    }
    updatePath('new-user')
  }

  function returnToUsers() {
    setAccountEmployeeId(null)
    setSelectedUserId(null)
    setActivePage('users')
    updatePath('users')
  }

  function returnFromNewUser() {
    const query = new URLSearchParams(window.location.search)
    const employeeId = query.get('employeeId') ?? accountEmployeeId
    if (employeeId && query.get('returnTo') === 'employee-account') {
      setAccountEmployeeId(null)
      setSelectedEmployeeId(employeeId)
      setActivePage('employee-detail')
      window.history.replaceState(null, '', `/employees/${encodeURIComponent(employeeId)}?tab=account`)
      return
    }
    returnToUsers()
  }

  function openNewEmployeePage() {
    setSelectedEmployeeId(null)
    setActivePage('new-employee')
    updatePath('new-employee')
  }

  function openNewDepartmentPage() {
    setSelectedDepartmentId(null)
    setActivePage('new-department')
    updatePath('new-department')
  }

  function returnToEmployees() {
    setSelectedEmployeeId(null)
    setActivePage('employees')
    updatePath('employees')
  }

  function returnFromEmployeeDetail() {
    const query = new URLSearchParams(window.location.search)
    const returnTo = query.get('returnTo')
    const sourceId = query.get('sourceId')

    if (returnTo === 'user-detail' && sourceId) {
      setSelectedEmployeeId(null)
      setSelectedUserId(sourceId)
      setActivePage('user-detail')
      window.history.replaceState(null, '', `/users/${encodeURIComponent(sourceId)}`)
      return
    }

    if (returnTo === 'department-detail' && sourceId) {
      setSelectedEmployeeId(null)
      setSelectedDepartmentId(sourceId)
      setActivePage('department-detail')
      window.history.replaceState(null, '', `/departments/${encodeURIComponent(sourceId)}`)
      return
    }

    returnToEmployees()
  }

  function openEmployee(
    employeeId: string,
    source?: { page: 'user-detail' | 'department-detail'; id: string },
  ) {
    setSelectedEmployeeId(employeeId)
    setActivePage('employee-detail')
    const path = source
      ? `/employees/${encodeURIComponent(employeeId)}?returnTo=${source.page}&sourceId=${encodeURIComponent(source.id)}`
      : `/employees/${encodeURIComponent(employeeId)}`
    window.history.pushState(null, '', path)
  }

  function openDepartment(departmentId: string) {
    setSelectedDepartmentId(departmentId)
    setActivePage('department-detail')
    window.history.pushState(null, '', `/departments/${departmentId}`)
  }

  function returnToDepartments() {
    setSelectedDepartmentId(null)
    setActivePage('departments')
    updatePath('departments')
  }

  function openNewJobTitlePage() {
    setSelectedJobTitleId(null)
    setActivePage('new-job-title')
    updatePath('new-job-title')
  }

  function openJobTitleDetail(jobTitleId: string) {
    setSelectedJobTitleId(jobTitleId)
    setActivePage('job-title-detail')
    window.history.pushState(null, '', `/job-titles/${jobTitleId}`)
  }

  function returnToJobTitles() {
    setSelectedJobTitleId(null)
    setActivePage('job-titles')
    updatePath('job-titles')
  }

  function handleDepartmentDeleted() {
    setToast('Xóa phòng ban thành công.')
    returnToDepartments()
  }

  function handleJobTitleDeleted() {
    setToast('Xóa chức danh thành công.')
    returnToJobTitles()
  }

  function openNewRolePage() {
    setSelectedRoleId(null)
    setActivePage('new-role')
    updatePath('new-role')
  }

  function openRole(roleId: string) {
    setSelectedRoleId(roleId)
    setActivePage('role-detail')
    window.history.pushState(null, '', `/permissions/${roleId}`)
  }

  function returnToRoles() {
    setSelectedRoleId(null)
    setActivePage('permissions')
    updatePath('permissions')
  }

  function openNewFormGroupPage() {
    setSelectedFormGroupId(null)
    setActivePage('new-form-group')
    updatePath('new-form-group')
  }

  function openFormGroupDetail(groupId: string) {
    setSelectedFormGroupId(groupId)
    setActivePage('form-group-detail')
    window.history.pushState(null, '', `/form-groups/${encodeURIComponent(groupId)}`)
  }

  function returnToFormGroups() {
    setSelectedFormGroupId(null)
    setActivePage('form-groups')
    updatePath('form-groups')
  }

  function handleFormGroupDeleted() {
    setToast('Đã xóa nhóm biểu mẫu.')
    returnToFormGroups()
  }

  function openNewFormDefinition(groupId?: string) {
    setSelectedFormDefinitionId(null)
    setActivePage('new-form-definition')
    window.history.pushState(null, '', groupId ? `/form-builder/new?groupId=${encodeURIComponent(groupId)}` : '/form-builder/new')
  }

  function openFormDefinition(formDefinitionId: string) {
    const groupId = new URLSearchParams(window.location.search).get('groupId')
    setSelectedFormDefinitionId(formDefinitionId)
    setActivePage('form-definition-detail')
    window.history.pushState(null, '', groupId ? `/form-builder/${formDefinitionId}?groupId=${encodeURIComponent(groupId)}` : `/form-builder/${formDefinitionId}`)
  }

  function returnToFormBuilder() {
    const groupId = new URLSearchParams(window.location.search).get('groupId')
    navigateToFormBuilder(groupId ?? undefined)
  }

  function navigateToFormBuilder(groupId?: string) {
    setSelectedFormDefinitionId(null)
    setActivePage('form-builder')
    window.history.pushState(null, '', groupId ? `/form-builder?groupId=${encodeURIComponent(groupId)}` : '/form-builder')
  }

  async function configureWorkflow(formDefinitionId: string) {
    if (configuringWorkflow.current) return
    if (!hasPermission(permissionKeys, 'WORKFLOW_BUILDER.VIEW')) {
      notify('Bạn không có quyền xem quy trình liên kết.', 'error')
      return
    }
    configuringWorkflow.current = true
    const sourceLocation = window.location.href
    try {
      const currentForm = await getFormDefinition(formDefinitionId)
      const exact = await listWorkflowDefinitions({
        formDefinitionId,
        ...(currentForm.status === 'ARCHIVED' ? {} : { status: currentForm.status }),
        sortBy: 'version', sortOrder: 'desc', limit: 1,
      })
      if (window.location.href !== sourceLocation) return
      if (currentForm.status === 'DRAFT' && hasPermission(permissionKeys, 'FORM_BUILDER.PUBLISH')) {
        const preview = await previewFormPublication(formDefinitionId)
        if (window.location.href !== sourceLocation) return
        if (preview) {
          setFormPublicationError('')
          setFormPublication({ ...preview, workflowDraftId: exact.data[0]?.id })
          return
        }
      }
      if (exact.data[0]) {
        openWorkflowDefinition(exact.data[0].id)
        return
      }

      const sameSeries = await listAllFormDefinitions({ search: currentForm.code })
      const prior = sameSeries.filter((form) => form.code === currentForm.code && form.id !== currentForm.id)
        .sort((a, b) => b.version - a.version)
      const related = (await Promise.all([currentForm, ...prior].map((form) =>
        listWorkflowDefinitions({ formDefinitionId: form.id, excludeArchived: true, limit: 10 })))).flatMap((result) => result.data)
      if (window.location.href !== sourceLocation) return
      const linked = related.find((workflow) => workflow.formDefinitionId === formDefinitionId)
      if (linked) {
        openWorkflowDefinition(linked.id)
        return
      }
      const existing = related.find((workflow) => workflow.status === 'DRAFT') ?? related.find((workflow) => workflow.status === 'PUBLISHED') ?? related[0]
      if (existing) {
        setWorkflowToConfigure({ id: existing.id, name: existing.name, version: existing.version, status: existing.status, formName: currentForm.name, formVersion: currentForm.version })
        return
      }
      if (currentForm.status !== 'DRAFT' && currentForm.status !== 'PUBLISHED') {
        const history = await listWorkflowDefinitions({ formDefinitionId, sortBy: 'version', sortOrder: 'desc', limit: 1 })
        if (window.location.href !== sourceLocation) return
        if (history.data[0]) openWorkflowDefinition(history.data[0].id)
        else notify('Biểu mẫu chưa có quy trình tương thích.', 'error')
        return
      }
      if (!hasPermission(permissionKeys, 'WORKFLOW_BUILDER.CREATE')) {
        notify('Biểu mẫu chưa có quy trình tương thích. Bạn cần quyền tạo quy trình để tiếp tục.', 'error')
        return
      }
      setHasUnsavedChanges(false)
      setSelectedWorkflowDefinitionId(null)
      setActivePage('new-workflow-definition')
      window.history.pushState(null, '', `/workflow-builder/new?formDefinitionId=${encodeURIComponent(formDefinitionId)}`)
    } catch (error) {
      if (window.location.href === sourceLocation) notify(error instanceof Error ? error.message : 'Không thể tải quy trình liên kết.', 'error')
    } finally {
      configuringWorkflow.current = false
    }
  }

  async function publishLinkedForm() {
    const preview = formPublication
    if (!preview || preview.issues.length || publicationPending.current) return
    publicationPending.current = true
    setPublishingForm(true)
    setFormPublicationError('')
    try {
      const result = await publishDefinitionPackage({
        publishMode: 'FORM_ONLY',
        formDefinitionId: preview.form.id,
        workflowDefinitionId: preview.workflow.id,
        expectedFormRevision: preview.form.revision,
        expectedCurrentFormId: preview.currentForm.id,
        expectedWorkflowRevision: preview.workflow.revision,
      })
      setFormPublication(null)
      setFormEditorRevision((revision) => revision + 1)
      notify(`Đã phát hành biểu mẫu phiên bản ${result.formDefinition.version} và tiếp tục sử dụng quy trình phiên bản ${result.workflowDefinition.version}.`)
    } catch (error) {
      setFormPublicationError(error instanceof Error ? error.message : 'Không thể phát hành biểu mẫu. Vui lòng kiểm tra lại.')
    } finally {
      setPublishingForm(false)
      publicationPending.current = false
    }
  }

  async function configureReplacementWorkflow() {
    const preview = formPublication
    if (!preview || publicationPending.current) return
    if (preview.workflowDraftId || !hasPermission(permissionKeys, 'WORKFLOW_BUILDER.CREATE')) {
      setFormPublication(null)
      openWorkflowDefinition(preview.workflowDraftId ?? preview.workflow.id)
      return
    }

    publicationPending.current = true
    setCloningLinkedWorkflow(true)
    setFormPublicationError('')
    try {
      const clone = await cloneWorkflowDefinition(preview.workflow.id)
      setFormPublication(null)
      openWorkflowDefinition(clone.id)
    } catch (error) {
      const existing = getDefinitionDraftConflict(error, 'WORKFLOW_DRAFT_EXISTS')
      if (existing) {
        setFormPublication((current) => current ? { ...current, workflowDraftId: existing.id } : current)
      } else {
        setFormPublicationError(error instanceof Error ? error.message : 'Không thể tạo phiên bản quy trình.')
      }
    } finally {
      setCloningLinkedWorkflow(false)
      publicationPending.current = false
    }
  }

  function openNewWorkflowDefinition() {
    setSelectedWorkflowDefinitionId(null)
    setActivePage('new-workflow-definition')
    updatePath('new-workflow-definition')
  }

  function openWorkflowDefinition(workflowDefinitionId: string, replace = false) {
    setHasUnsavedChanges(false)
    setSelectedWorkflowDefinitionId(workflowDefinitionId)
    setActivePage('workflow-definition-detail')
    const path = `/workflow-builder/${workflowDefinitionId}`
    if (replace) window.history.replaceState(null, '', path)
    else window.history.pushState(null, '', path)
  }

  function returnToWorkflowBuilder() {
    setSelectedWorkflowDefinitionId(null)
    setActivePage('workflow-builder')
    updatePath('workflow-builder')
  }

  function openNewRequest(formId?: string, formCode?: string) {
    if (formId && !formCode) {
      openComposeRequest(formId)
      return
    }
    setCreateModalState({ open: true, formId, search: formCode })
  }

  function openComposeRequest(formId: string) {
    setHasUnsavedChanges(false)
    setCreateModalState({ open: false })
    setSelectedRequestId(null)
    setSelectedComposeFormId(formId)
    setActivePage('new-request')
    window.history.pushState(null, '', `/requests/new?composeFormId=${encodeURIComponent(formId)}`)
  }

  function returnFromComposeRequest() {
    returnToRequests()
  }

  function returnToOverview() {
    navigateTo({ key: 'overview', label: 'Tổng quan', section: 'workspace' })
  }

  function openRequest(requestId: string, replace = false) {
    setHasUnsavedChanges(false)
    setSelectedComposeFormId(null)
    const preservedOrigin = requestOpenedFromInbox ? 'inbox' : requestOpenedFromMonitoring ? 'monitoring' : 'own'
    const query = preservedOrigin === 'inbox'
      ? '?from=approval-inbox'
      : preservedOrigin === 'monitoring'
        ? '?from=request-monitoring'
        : ''
    const path = `/requests/${requestId}${query}`
    if (replace) window.history.replaceState(null, '', path)
    else window.history.pushState(null, '', path)
    setSelectedRequestId(requestId)
    setActivePage('request-detail')
  }

  function openApprovalRequest(requestId: string, taskId?: string) {
    setHasUnsavedChanges(false)
    setSelectedComposeFormId(null)
    setApprovalInboxReturnSearch(window.location.pathname === '/approval-inbox' ? window.location.search : '')
    const query = taskId
      ? `?from=approval-inbox&taskId=${encodeURIComponent(taskId)}`
      : '?from=approval-inbox'
    window.history.pushState(null, '', `/requests/${requestId}${query}`)
    setSelectedRequestId(requestId)
    setActivePage('request-detail')
  }

  function openMonitoringRequest(requestId: string) {
    setHasUnsavedChanges(false)
    setSelectedComposeFormId(null)
    setRequestMonitoringReturnSearch(window.location.pathname === '/request-monitoring' ? window.location.search : '')
    window.history.pushState(null, '', `/requests/${requestId}?from=request-monitoring`)
    setSelectedRequestId(requestId)
    setActivePage('request-detail')
  }

  function returnToRequests() {
    if (!requestNavigationAccess.own) return returnToOverview()
    setHasUnsavedChanges(false)
    setCreateModalState({ open: false })
    setSelectedComposeFormId(null)
    setSelectedRequestId(null)
    setActivePage('my-requests')
    updatePath('my-requests')
  }

  function returnToApprovalInbox() {
    if (!requestNavigationAccess.approval) return returnToOverview()
    setHasUnsavedChanges(false)
    setSelectedComposeFormId(null)
    setSelectedRequestId(null)
    const nextPath = approvalInboxReturnSearch ? `/approval-inbox${approvalInboxReturnSearch}` : '/approval-inbox'
    if (`${window.location.pathname}${window.location.search}` !== nextPath) {
      window.history.pushState(null, '', nextPath)
    }
    setActivePage('approval-inbox')
  }

  function returnToRequestMonitoring() {
    if (!requestNavigationAccess.monitoring) return returnToOverview()
    setHasUnsavedChanges(false)
    setSelectedComposeFormId(null)
    setSelectedRequestId(null)
    const nextPath = requestMonitoringReturnSearch ? `/request-monitoring${requestMonitoringReturnSearch}` : '/request-monitoring'
    if (`${window.location.pathname}${window.location.search}` !== nextPath) {
      window.history.pushState(null, '', nextPath)
    }
    setActivePage('request-monitoring')
  }

  function openNotifications() {
    const navigate = () => {
      setHasUnsavedChanges(false)
      setActivePage('notifications')
      updatePath('notifications')
    }
    if (hasUnsavedChanges) {
      setPendingNavigationAction(() => navigate)
      return
    }
    navigate()
  }

  function openNotificationTarget(notification: SystemNotification) {
    const target = resolveNotificationTarget(notification)
    if (!target) {
      notify('Thông báo này không có tài nguyên đích hợp lệ.', 'error')
      return
    }

    const navigate = () => {
      setHasUnsavedChanges(false)
      if (target.requestId) {
        setRequestNotificationNavigation((version) => version + 1)
        window.history.pushState(null, '', target.path)
        setSelectedRequestId(target.requestId)
        setActivePage('request-detail')
        return
      }

      const pathname = new URL(target.path, window.location.origin).pathname
      const routeKey = navigationKeyByPath[pathname]
    if (!routeKey || !canAccessPage(routeKey, permissionKeys, user, navigationItems.some(item => item.key === 'request-monitoring'))) {
        notify('Tài nguyên không còn tồn tại hoặc bạn không còn quyền truy cập.', 'error')
        return
      }
      setActivePage(routeKey)
      setSelectedUserId(null)
      setSelectedEmployeeId(null)
      setSelectedDepartmentId(null)
      setSelectedJobTitleId(null)
      setSelectedRoleId(null)
      setSelectedFormDefinitionId(null)
      setSelectedWorkflowDefinitionId(null)
      setSelectedRequestId(null)
      window.history.pushState(null, '', target.path)
    }

    if (hasUnsavedChanges) {
      setPendingNavigationAction(() => navigate)
      return
    }
    navigate()
  }

  function notify(message: string, tone: 'success' | 'warning' | 'error' = 'success') {
    setToastTone(tone)
    setToast(
      vietnameseToastMessage(
        message,
        tone === 'success'
          ? 'Thao tác đã hoàn tất.'
          : 'Không thể thực hiện thao tác. Vui lòng thử lại.',
      ),
    )
  }

  function retryDashboard() {
    setIsLoading(true)
    setHasError(false)
    setReloadVersion((version) => version + 1)
  }

  function renderContent() {
    const listKey = activePage === 'new-request' ? 'my-requests' : activePage
    const isRequestList = ['my-requests', 'approval-inbox', 'request-monitoring'].includes(listKey)
    if ((isRequestList || activePage === 'request-detail') && isMenuLoading) return <LoadingState />
    if (!canAccessPage(activePage, permissionKeys, user, navigationItems.some(item => item.key === 'request-monitoring')) || (isRequestList && !navigationItems.some(item => item.key === listKey))) return <PermissionDeniedState onBack={returnToOverview} />
    if (activePage === 'my-account') return <MyAccountPage user={user} onBack={() => navigateTo({ key: 'overview', label: 'Tổng quan', section: 'workspace' })} onPasswordChanged={onPasswordChanged} onCurrentUserUpdated={onCurrentUserUpdated} />
    if (activePage === 'settings') return <SettingsPage user={user} onBack={() => navigateTo({ key: 'overview', label: 'Tổng quan', section: 'workspace' })} onOpenMyAccount={openMyAccount} onNotify={notify} />
    if (activePage === 'my-requests') {
      return (
        <RequestCatalogPage
          canCreate
          isCreateModalOpen={createModalState.open}
          initialFormId={createModalState.formId}
          initialFormSearch={createModalState.search}
          onOpenCreateModal={() => setCreateModalState({ open: true })}
          onCloseCreateModal={() => setCreateModalState({ open: false })}
          onSelectForm={openComposeRequest}
          onOpen={openRequest}
        />
      )
    }
    if (activePage === 'approval-inbox') return <ApprovalInboxPage onOpenRequest={openApprovalRequest} />
    if (activePage === 'request-monitoring') return <RequestMonitoringPage onOpenRequest={openMonitoringRequest} />
    const hasFullNotificationScope = hasPermission(permissionKeys, 'EMPLOYEE.VIEW_ALL')
    if (activePage === 'notifications') return <NotificationCenterPage canCreate={hasPermission(permissionKeys, 'NOTIFICATION.CREATE')} hasFullRecipientScope={hasFullNotificationScope} onOpenNotification={openNotificationTarget} onNotify={notify} />
    if (activePage === 'new-request') {
      const composeFormId = selectedComposeFormId ?? new URLSearchParams(window.location.search).get('composeFormId') ?? undefined
      if (composeFormId) {
        return <RequestDetailPage key={`compose:${composeFormId}`} composeFormId={composeFormId} currentUserId={user.id} onBack={returnFromComposeRequest} onDeleted={returnToRequests} onOpenRequest={openRequest} onNotify={notify} />
      }
      return (
        <RequestCatalogPage
          canCreate
          isCreateModalOpen
          initialFormId={createModalState.formId ?? new URLSearchParams(window.location.search).get('formId') ?? undefined}
          initialFormSearch={createModalState.search ?? new URLSearchParams(window.location.search).get('formCode') ?? undefined}
          onOpenCreateModal={() => setCreateModalState({ open: true })}
          onCloseCreateModal={returnToRequests}
          onSelectForm={openComposeRequest}
          onOpen={openRequest}
        />
      )
    }
    if (activePage === 'request-detail' && selectedRequestId) {
      const requestReturnAction = requestOpenedFromInbox
        ? returnToApprovalInbox
        : requestOpenedFromMonitoring
          ? returnToRequestMonitoring
          : detailContext === 'requester' ? returnToRequests : returnToOverview
      return (
        <RequestDetailPage
          key={`${selectedRequestId}:${selectedApprovalTaskId ?? ''}:${requestNotificationNavigation}`}
          requestId={selectedRequestId}
          initialChatterTab={new URLSearchParams(window.location.search).get('tab') === 'comments' ? 'COMMENT' : 'HISTORY'}
          currentUserId={user.id}
          taskId={selectedApprovalTaskId}
          viewContext={detailContext}
          navigationAccess={requestNavigationAccess}
          onNavigationResolved={handleRequestNavigation}
          onReturnToOverview={returnToOverview}
          onBack={requestReturnAction}
          onDeleted={requestReturnAction}
          onOpenRequest={openRequest}
          onNotify={notify}
        />
      )
    }
    if (activePage === 'form-builder') return <FormBuilderCatalogPage initialGroupId={new URLSearchParams(window.location.search).get('groupId') ?? undefined} canCreate={hasPermission(permissionKeys, 'FORM_BUILDER.CREATE')} onCreate={openNewFormDefinition} onOpen={openFormDefinition} />
    if (activePage === 'form-groups') return <FormGroupCatalogPage canCreate={hasPermission(permissionKeys, 'FORM_BUILDER.CREATE')} onCreateFormGroup={openNewFormGroupPage} onOpenFormGroup={openFormGroupDetail} />
    if (activePage === 'new-form-group') return <FormGroupForm onBack={returnToFormGroups} onSaved={() => { notify('Tạo nhóm biểu mẫu thành công.'); returnToFormGroups() }} />
    if (activePage === 'form-group-detail' && selectedFormGroupId) return <FormGroupForm key={selectedFormGroupId} formGroupId={selectedFormGroupId} onOpenForm={openFormDefinition} currentUserId={user.id} onBack={returnToFormGroups} onSaved={() => { notify('Đã cập nhật nhóm biểu mẫu.') }} onDeleted={handleFormGroupDeleted} canUpdate={hasPermission(permissionKeys, 'FORM_BUILDER.UPDATE')} canDelete={hasPermission(permissionKeys, 'FORM_BUILDER.DELETE_DRAFT')} />
    if (activePage === 'new-form-definition') return <FormBuilderEditorPage key="new-form-definition" initialGroupId={new URLSearchParams(window.location.search).get('groupId') ?? undefined} currentUser={user} canCreate={hasPermission(permissionKeys, 'FORM_BUILDER.CREATE')} canUpdate={hasPermission(permissionKeys, 'FORM_BUILDER.UPDATE')} canDeleteDraft={hasPermission(permissionKeys, 'FORM_BUILDER.DELETE_DRAFT')} onBack={returnToFormBuilder} onNavigateCatalog={navigateToFormBuilder} onOpen={openFormDefinition} onConfigureWorkflow={configureWorkflow} onOpenWorkflow={openWorkflowDefinition} onNotify={notify} />
    if (activePage === 'form-definition-detail' && selectedFormDefinitionId) return <FormBuilderEditorPage key={`${selectedFormDefinitionId}:${formEditorRevision}`} formDefinitionId={selectedFormDefinitionId} initialGroupId={new URLSearchParams(window.location.search).get('groupId') ?? undefined} currentUser={user} canCreate={hasPermission(permissionKeys, 'FORM_BUILDER.CREATE')} canUpdate={hasPermission(permissionKeys, 'FORM_BUILDER.UPDATE')} canDeleteDraft={hasPermission(permissionKeys, 'FORM_BUILDER.DELETE_DRAFT')} onBack={returnToFormBuilder} onNavigateCatalog={navigateToFormBuilder} onOpen={openFormDefinition} onConfigureWorkflow={configureWorkflow} onOpenWorkflow={openWorkflowDefinition} onNotify={notify} />
    if (activePage === 'workflow-builder') return <WorkflowBuilderCatalogPage canCreate={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.CREATE')} onCreate={openNewWorkflowDefinition} onOpen={openWorkflowDefinition} />
    if (activePage === 'new-workflow-definition') return <WorkflowBuilderEditorPage currentUserId={user.id} key="new-workflow-definition" initialFormDefinitionId={new URLSearchParams(window.location.search).get('formDefinitionId') ?? undefined} canViewForms={hasPermission(permissionKeys, 'FORM_BUILDER.VIEW')} canCreate={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.CREATE')} canUpdate={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.UPDATE')} canDeleteDraft={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.DELETE_DRAFT')} canPublishWorkflow={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.PUBLISH')} canPublishPackage={hasAllPermissions(permissionKeys, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.PUBLISH'])} onBack={returnToWorkflowBuilder} onOpen={openWorkflowDefinition} onNotify={notify} />
    if (activePage === 'workflow-definition-detail' && selectedWorkflowDefinitionId) return <WorkflowBuilderEditorPage currentUserId={user.id} key={selectedWorkflowDefinitionId} workflowDefinitionId={selectedWorkflowDefinitionId} canViewForms={hasPermission(permissionKeys, 'FORM_BUILDER.VIEW')} canCreate={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.CREATE')} canUpdate={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.UPDATE')} canDeleteDraft={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.DELETE_DRAFT')} canPublishWorkflow={hasPermission(permissionKeys, 'WORKFLOW_BUILDER.PUBLISH')} canPublishPackage={hasAllPermissions(permissionKeys, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.PUBLISH'])} onBack={returnToWorkflowBuilder} onOpen={openWorkflowDefinition} onNotify={notify} />
    if (activePage === 'employees') return <EmployeeCatalogPage onOpenEmployee={openEmployee} onCreateEmployee={openNewEmployeePage} canCreateEmployee={hasPermission(permissionKeys, 'EMPLOYEE.CREATE')} initialViewMode={employeeCatalogViewMode} onViewModeChange={setEmployeeCatalogViewMode} />
    if (activePage === 'departments') return <DepartmentCatalogPage onOpenDepartment={openDepartment} onCreateDepartment={openNewDepartmentPage} canCreateDepartment={hasPermission(permissionKeys, 'DEPARTMENT.CREATE')} initialViewMode={departmentCatalogViewMode} onViewModeChange={setDepartmentCatalogViewMode} />
    if (activePage === 'new-department') return <DepartmentCreatePage onBack={returnToDepartments} onCreated={returnToDepartments} />
    if (activePage === 'department-detail' && selectedDepartmentId) return <DepartmentDetailPage departmentId={selectedDepartmentId} currentUserId={user.id} canViewEmployees={hasPermission(permissionKeys, 'EMPLOYEE.VIEW')} canUpdateDepartment={hasPermission(permissionKeys, 'DEPARTMENT.UPDATE')} canDeleteDepartment={hasPermission(permissionKeys, 'DEPARTMENT.DELETE')} canViewJobTitles={hasPermission(permissionKeys, 'JOB_TITLE.VIEW')} canViewAuditLogs={hasPermission(permissionKeys, 'AUDIT_LOG.VIEW')} onBack={returnToDepartments} onDeleted={handleDepartmentDeleted} onOpenEmployee={(employeeId) => openEmployee(employeeId, { page: 'department-detail', id: selectedDepartmentId })} />
    if (activePage === 'job-titles') return <JobTitleCatalogPage onCreateJobTitle={openNewJobTitlePage} onOpenJobTitle={openJobTitleDetail} canCreateJobTitle={hasPermission(permissionKeys, 'JOB_TITLE.CREATE')} />
    if (activePage === 'new-job-title') return <JobTitleForm onBack={returnToJobTitles} onSaved={() => { notify('Tạo chức danh thành công.'); returnToJobTitles() }} />
    if (activePage === 'job-title-detail' && selectedJobTitleId) return <JobTitleForm jobTitleId={selectedJobTitleId} currentUserId={user.id} onBack={returnToJobTitles} onSaved={returnToJobTitles} onDeleted={handleJobTitleDeleted} canUpdateJobTitle={hasPermission(permissionKeys, 'JOB_TITLE.UPDATE')} canDeleteJobTitle={hasPermission(permissionKeys, 'JOB_TITLE.DELETE')} />
    if (activePage === 'new-employee') return <NewEmployeePage onBack={returnToEmployees} onCreated={returnToEmployees} />
    if (activePage === 'employee-detail' && selectedEmployeeId) return <EmployeeDetailPage employeeId={selectedEmployeeId} currentUserId={user.id} initialTab={employeeDetailInitialTab} onBack={returnFromEmployeeDetail} onCreateAccount={openNewUserPage} onOpenUser={(userId) => { setSelectedUserId(userId); setActivePage('user-detail'); window.history.pushState(null, '', `/users/${userId}`) }} onCurrentUserUpdated={refreshCurrentUser} canUpdateEmployee={hasPermission(permissionKeys, 'EMPLOYEE.UPDATE')} canViewUsers={hasPermission(permissionKeys, 'USER.VIEW')} canCreateUser={hasPermission(permissionKeys, 'USER.CREATE')} canViewDepartments={hasPermission(permissionKeys, 'DEPARTMENT.VIEW')} canViewReferenceData={hasAllPermissions(permissionKeys, ['DEPARTMENT.VIEW', 'JOB_TITLE.VIEW', 'ROLE.VIEW'])} />
    if (activePage === 'users') return <UserCatalogPage onOpenUser={(userId) => { setSelectedUserId(userId); setActivePage('user-detail'); window.history.pushState(null, '', `/users/${userId}`) }} onCreateUser={() => openNewUserPage()} canCreateUser={hasPermission(permissionKeys, 'USER.CREATE')} />
    if (activePage === 'new-user') return <NewUserPage initialEmployeeId={newUserEmployeeId} onBack={returnFromNewUser} onCreated={() => { notify('Tạo tài khoản thành công.'); returnFromNewUser() }} />
    if (activePage === 'user-detail' && selectedUserId) return <UserDetailPage userId={selectedUserId} currentUserId={user.id} onBack={returnToUsers} onOpenEmployee={(employeeId) => openEmployee(employeeId, { page: 'user-detail', id: selectedUserId })} canResetPassword={hasPermission(permissionKeys, 'USER.RESET_PASSWORD')} canUpdateUser={hasPermission(permissionKeys, 'USER.UPDATE')} canViewRoles={hasPermission(permissionKeys, 'ROLE.VIEW')} canViewEmployees={hasPermission(permissionKeys, 'EMPLOYEE.VIEW')} canViewAuditLogs={hasPermission(permissionKeys, 'AUDIT_LOG.VIEW')} />
    if (activePage === 'permissions') return <PermissionPage onCreateRole={openNewRolePage} onOpenRole={openRole} canCreateRole={hasPermission(permissionKeys, 'ROLE.CREATE')} />
    if (activePage === 'new-role') return <RoleDetailPage currentUserId={user.id} onBack={returnToRoles} onSaved={returnToRoles} canUpdateRole={hasPermission(permissionKeys, 'ROLE.UPDATE')} canDeleteRole={hasPermission(permissionKeys, 'ROLE.DELETE')} canViewAuditLogs={hasPermission(permissionKeys, 'AUDIT_LOG.VIEW')} />
    if (activePage === 'role-detail' && selectedRoleId) return <RoleDetailPage roleId={selectedRoleId} currentUserId={user.id} onBack={returnToRoles} onSaved={() => { notify('Đã xóa vai trò thành công.'); returnToRoles() }} canUpdateRole={hasPermission(permissionKeys, 'ROLE.UPDATE')} canDeleteRole={hasPermission(permissionKeys, 'ROLE.DELETE')} canViewAuditLogs={hasPermission(permissionKeys, 'AUDIT_LOG.VIEW')} />
    if (activePage === 'workspace-modules') return <WorkspaceModulesPage canUpdate={hasPermission(permissionKeys, 'WORKSPACE_MODULE.UPDATE')} />
    if (activePage === 'audit-logs') return <AuditLogCatalogPage />
    if (isLoading) return <LoadingState />
    if (hasError || !data) return <ErrorState onRetry={retryDashboard} />
    if (activePage === 'overview') return <OverviewDashboard data={data} onNavigate={navigateTo} navigationItems={navigationItems} onCreateRequest={openNewRequest} onOpenRequest={openRequest} onOpenApproval={openApprovalRequest} />
    return <EmptyState title={`${meta.title} chưa được kết nối`} description="Màn hình đã sẵn vị trí trong hệ thống; dữ liệu sẽ hiển thị khi NestJS API tương ứng được xây dựng." />
  }

  const sidebar = <>
    <SidebarBrand isCollapsed={isSidebarCollapsed} onToggle={() => setIsSidebarCollapsed((collapsed) => !collapsed)} />
    <nav aria-label="Điều hướng chính">
      {isMenuLoading && <p className="sidebar-menu-note">Đang tải menu...</p>}
      {!isMenuLoading && hasMenuError && <p className="sidebar-menu-note sidebar-menu-warning">Không thể tải cấu hình menu.</p>}
      {workspaceNavigation.length > 0 && <><p className="nav-heading">KHÔNG GIAN LÀM VIỆC</p>{workspaceNavigation.map((item) => <button className={activeNavigationKey === item.key ? 'nav-item active' : 'nav-item'} type="button" key={item.key} title={item.label} aria-current={activeNavigationKey === item.key ? 'page' : undefined} onClick={() => navigateTo(item)}><NavigationIcon navigationKey={item.key} /><span className="nav-label">{item.label}</span></button>)}</>}
      {designNavigation.length > 0 && <><p className="nav-heading design-heading">BIỂU MẪU & QUY TRÌNH</p>{designNavigation.map((item) => <button className={activeNavigationKey === item.key ? 'nav-item active' : 'nav-item'} type="button" key={item.key} title={item.label} aria-current={activeNavigationKey === item.key ? 'page' : undefined} onClick={() => navigateTo(item)}><NavigationIcon navigationKey={item.key} /><span className="nav-label">{item.label}</span></button>)}</>}
      {administrationNavigation.length > 0 && <><p className="nav-heading administration-heading">QUẢN TRỊ</p>{administrationNavigation.map((item) => <button className={activeNavigationKey === item.key ? 'nav-item active' : 'nav-item'} type="button" key={item.key} title={item.label} aria-current={activeNavigationKey === item.key ? 'page' : undefined} onClick={() => navigateTo(item)}><NavigationIcon navigationKey={item.key} /><span className="nav-label">{item.label}</span></button>)}</>}
      {!isMenuLoading && navigationItems.length === 0 && <p className="sidebar-menu-note">Không có module nào được cấu hình cho vai trò này.</p>}
    </nav>
  </>

  return <>
    <AppShell
      sidebar={sidebar}
      isSidebarCollapsed={isSidebarCollapsed}
      hasUnsavedChanges={hasUnsavedChanges}
      topBar={<TopBar user={user} isLoggingOut={isLoggingOut} onLogout={onLogout} onOpenMyAccount={openMyAccount} onOpenSettings={openSettings} canViewNotifications onOpenNotifications={openNotifications} onOpenNotification={openNotificationTarget} onNotify={notify} searchQuery={searchQuery} onSearchChange={setSearchQuery} searchResults={globalSearchMatches} onSearchSelect={navigateTo} isMobileSearchActive={isMobileSearchActive} onMobileSearchOpen={() => setIsMobileSearchActive(true)} onMobileSearchClose={() => setIsMobileSearchActive(false)} />}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          className="workspace-page-transition"
          key={pageTransitionKey}
          initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={shouldReduceMotion ? undefined : { opacity: 0, y: -3 }}
          transition={shouldReduceMotion ? { duration: 0 } : transition.fade}
        >
          {!selfManagedHeaderPages.includes(activePage) && <PageHeader title={meta.title} description={meta.description} />}
          {renderContent()}
        </motion.div>
      </AnimatePresence>
    </AppShell>
    <AnimatePresence initial={false}>
      {toast && <motion.div
        className={`toast-message${toastTone === 'error' ? ' toast-error' : toastTone === 'warning' ? ' toast-warning' : ''}`}
        role={toastTone === 'error' ? 'alert' : 'status'}
        initial={shouldReduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
        transition={shouldReduceMotion ? { duration: 0 } : transition.menu}
      >{toast}</motion.div>}
    </AnimatePresence>
    {formPublication && <ConfirmDialog
      title={formPublication.issues.length ? 'Biểu mẫu chưa tương thích với quy trình' : 'Phát hành biểu mẫu?'}
      description={formPublication.issues.length
        ? 'Vui lòng cập nhật biểu mẫu hoặc tạo phiên bản quy trình mới.'
        : `Biểu mẫu ${formPublication.form.name} (v${formPublication.form.version}) sẽ thay thế phiên bản ${formPublication.currentForm.version} và tiếp tục sử dụng quy trình ${formPublication.workflow.name} (v${formPublication.workflow.version}). Các phiếu đã gửi vẫn được xử lý theo phiên bản trước đó.`}
      cancelLabel={formPublication.issues.length || formPublicationError ? 'Quay lại chỉnh sửa' : 'Hủy'}
      confirmLabel={formPublication.issues.length ? (
        formPublication.workflowDraftId ? 'Mở bản nháp quy trình' : hasPermission(permissionKeys, 'WORKFLOW_BUILDER.CREATE')
          ? 'Tạo phiên bản quy trình mới' : 'Mở quy trình hiện tại'
      ) : 'Phát hành'}
      confirmingLabel={cloningLinkedWorkflow ? 'Đang tạo phiên bản...' : 'Đang phát hành...'}
      isConfirming={publishingForm || cloningLinkedWorkflow}
      confirmDisabled={!formPublication.issues.length && Boolean(formPublicationError)}
      onCancel={() => { if (!publicationPending.current) setFormPublication(null) }}
      onConfirm={() => {
        if (formPublication.issues.length) void configureReplacementWorkflow()
        else void publishLinkedForm()
      }}
    >
      {formPublication.issues.length > 0 && <ul className="form-publication-issues">
        {formPublication.issues.map((issue) => <li key={issue.message}>{issue.message}</li>)}
      </ul>}
      {!formPublication.issues.length && <>
        <p>Có thể sử dụng lại quy trình {formPublication.workflow.name} (v{formPublication.workflow.version}).</p>
        {formPublication.hasDraftRequests && <p>Một số phiếu nháp sử dụng phiên bản cũ sẽ cần được tạo lại theo phiên bản mới trước khi gửi.</p>}
        {(formPublication.workflowDraftId || hasPermission(permissionKeys, 'WORKFLOW_BUILDER.CREATE')) &&
          <button className="secondary-button" type="button" disabled={publishingForm || cloningLinkedWorkflow}
            onClick={() => void configureReplacementWorkflow()}>
            {formPublication.workflowDraftId ? 'Mở bản nháp quy trình' : 'Tạo phiên bản quy trình mới'}
          </button>}
      </>}
      {formPublicationError && <p className="field-error" role="alert">{formPublicationError}</p>}
    </ConfirmDialog>}
    {workflowToConfigure && <ConfirmDialog title="Quy trình của biểu mẫu"
      description={`Biểu mẫu ${workflowToConfigure.formName} (v${workflowToConfigure.formVersion}) cần có quy trình tương thích trước khi phát hành. ${workflowToConfigure.status === 'DRAFT' ? 'Mở bản nháp' : 'Mở quy trình'} “${workflowToConfigure.name}” (v${workflowToConfigure.version}) để ${workflowToConfigure.status === 'DRAFT' ? 'chọn biểu mẫu liên kết' : 'tạo phiên bản quy trình mới và chọn biểu mẫu liên kết'}.`}
      confirmLabel={workflowToConfigure.status === 'DRAFT' ? 'Mở bản nháp' : 'Mở quy trình'}
      onCancel={() => setWorkflowToConfigure(null)} onConfirm={() => { openWorkflowDefinition(workflowToConfigure.id); setWorkflowToConfigure(null) }} />}
    {(pendingNavigationItem || pendingNavigationAction) && <ConfirmDialog title="Chưa lưu thay đổi" description="Bạn đang có thay đổi chưa lưu. Bạn có chắc chắn muốn rời khỏi trang?" confirmLabel="Rời khỏi trang" variant="discard-changes" onCancel={() => { setPendingNavigationItem(null); setPendingNavigationAction(null); window.dispatchEvent(new CustomEvent('workflow:navigate-cancel')) }} onConfirm={() => { if (pendingNavigationItem) performNavigation(pendingNavigationItem); else { const action = pendingNavigationAction; setPendingNavigationAction(null); action?.() } }} />}
    <RequestCreateModal
      isOpen={createModalState.open}
      initialFormId={createModalState.formId}
      initialSearch={createModalState.search}
      onClose={() => {
        if (activePage === 'new-request') returnToRequests()
        else setCreateModalState({ open: false })
      }}
      onSelectForm={openComposeRequest}
    />
  </>
}
