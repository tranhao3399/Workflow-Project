import type { RequestStatus } from './workflow'
export { requestStatuses } from './workflow'
export type { RequestStatus } from './workflow'

export type DashboardView = 'MY_WORK' | 'HR' | 'SYSTEM'
export type DashboardRequestStatus = 'ALL' | 'REVISION_REQUESTED' | 'IN_PROGRESS' | 'DRAFT' | 'APPROVED'

export interface DashboardRequest {
  id: string
  requestNo: string
  title: string
  requester: string
  department: string
  status: RequestStatus
  displayStatusLabel?: string
  currentStepName?: string
  submittedAt?: string
  updatedAt: string
}

export interface DashboardApprovalTask {
  id: string
  requestId: string
  requestNo: string
  title: string
  requester: string
  department: string
  stepName: string
  assignedAt: string
  dueAt?: string
  isOverdue: boolean
}

export interface DashboardMetric {
  key: string
  label: string
  value: number
  description: string
  tone: 'neutral' | 'warning' | 'success' | 'danger'
  target?: NavigationKey
  filter?: Record<string, string>
}

export interface DashboardWorkflowGovernance {
  scopeLabel?: string
  scopeDescription?: string
  canViewRequests: boolean
  runningRequests: number
  overdueSlaRequests: number
  canViewForms: boolean
  publishedForms: number
  draftForms: number
  canViewWorkflows: boolean
  publishedWorkflows: number
  draftWorkflows: number
}

export interface DashboardHrSummary {
  activeEmployees: number
  activeDepartments: number
  activePositions: number
}

export interface DashboardSystemSummary {
  canViewUsers: boolean
  activeUsers: number
  canViewRoles?: boolean
  activeRoles: number
  canViewAudit: boolean
  failedLogins24h: number
}

export interface DashboardEmployee {
  id: string
  employeeCode: string
  fullName: string
  department: string
  position: string
  employmentType?: string
  isActive?: boolean
  hiredAt?: string
}

export interface DashboardQuickForm {
  id: string
  code: string
  name: string
  description?: string
  category?: string
  groupName?: string
}

export interface DashboardSecurityEvent {
  id: string
  action: string
  description: string
  actor: string
  target?: string
  resourceType?: string
  resourceCode?: string
  resourceName?: string
  outcome: string
  occurredAt: string
  ipAddress?: string
}

export interface DashboardWorkspaceModule {
  key: string
  name: string
  isEnabled: boolean
  group: string
}

export interface DashboardAnalytics {
  key: string
  label: string
  items: Array<{ key: string; label: string; value: number }>
}

export interface DashboardData {
  profile: {
    fullName: string
    position?: string
    department?: string
    employeeCode?: string
    annualLeaveDays?: number
  }
  availableViews: DashboardView[]
  activeView: DashboardView
  hasPersonalSection?: boolean
  canCreateRequest: boolean
  canApprove?: boolean
  scopeLabel: string
  metrics: DashboardMetric[]
  recentRequests: DashboardRequest[]
  approvalQueue: DashboardApprovalTask[]
  quickForms: DashboardQuickForm[]
  directReports: DashboardEmployee[]
  directReportsTotal?: number
  recentEmployees: DashboardEmployee[]
  recentAuditEvents?: DashboardSecurityEvent[]
  workspaceModules: DashboardWorkspaceModule[]
  analytics: DashboardAnalytics[]
  workflowGovernance?: DashboardWorkflowGovernance
  hrSummary?: DashboardHrSummary
  systemSummary?: DashboardSystemSummary
}

export type NavigationKey =
  | 'overview'
  | 'my-requests'
  | 'new-request'
  | 'request-detail'
  | 'approval-inbox'
  | 'request-monitoring'
  | 'notifications'
  | 'form-builder'
  | 'form-groups'
  | 'new-form-group'
  | 'form-group-detail'
  | 'new-form-definition'
  | 'form-definition-detail'
  | 'workflow-builder'
  | 'new-workflow-definition'
  | 'workflow-definition-detail'
  | 'employees'
  | 'departments'
  | 'new-department'
  | 'department-detail'
  | 'job-titles'
  | 'new-job-title'
  | 'job-title-detail'
  | 'new-employee'
  | 'employee-detail'
  | 'users'
  | 'new-user'
  | 'user-detail'
  | 'permissions'
  | 'new-role'
  | 'role-detail'
  | 'audit-logs'
  | 'workspace-modules'
  | 'my-account'
  | 'settings'

export interface NavigationItem {
  key: NavigationKey
  label: string
  section: 'workspace' | 'design' | 'administration'
}
