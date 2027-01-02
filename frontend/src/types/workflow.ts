export const definitionStatuses = ['DRAFT', 'PUBLISHED', 'INACTIVE', 'ARCHIVED'] as const
export type DefinitionStatus = (typeof definitionStatuses)[number]

export const formCategories = ['HR', 'ADMIN', 'FINANCE', 'PROCUREMENT', 'IT', 'OTHER'] as const
export type FormCategory = (typeof formCategories)[number]

export const formFieldTypes = [
  'TEXT',
  'TEXTAREA',
  'NUMBER',
  'CURRENCY',
  'EMAIL',
  'PHONE',
  'DATE',
  'DATETIME',
  'SELECT',
  'MULTI_SELECT',
  'RADIO',
  'CHECKBOX',
  'BOOLEAN',
  'FILE',
  'TABLE',
  'SECTION',
] as const
export type FormFieldType = (typeof formFieldTypes)[number]

export const tableColumnTypes = ['TEXT', 'NUMBER', 'CURRENCY', 'DATE', 'SELECT', 'BOOLEAN'] as const
export type TableColumnType = (typeof tableColumnTypes)[number]

export const conditionOperators = [
  'EQUALS',
  'NOT_EQUALS',
  'IN',
  'GREATER_THAN',
  'GREATER_THAN_OR_EQUALS',
  'LESS_THAN',
  'LESS_THAN_OR_EQUALS',
] as const
export type ConditionOperator = (typeof conditionOperators)[number]

export const formAutoFillSources = [
  'REQUEST_CODE',
  'REQUEST_STATUS',
  'REQUESTER_EMPLOYEE_CODE',
  'REQUESTER_FULL_NAME',
  'REQUESTER_EMAIL',
  'REQUESTER_PHONE',
  'REQUESTER_DEPARTMENT_NAME',
  'REQUESTER_WORK_UNIT_NAME',
  'REQUESTER_POSITION_NAME',
  'REQUESTER_ANNUAL_LEAVE_DAYS',
  'REQUESTER_DIRECT_MANAGER_NAME',
  'CURRENT_DATE',
  'REQUEST_SUBMISSION_DATE',
] as const
export type FormAutoFillSource = (typeof formAutoFillSources)[number]

export interface FormFieldAutoFill {
  source: FormAutoFillSource
  readOnly: boolean
}

export interface FormFieldOption {
  value: string
  label: string
  order: number
  isActive?: boolean
}

export interface FormFieldValidation {
  min?: number
  max?: number
  step?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  errorMessage?: string
  minDateFieldKey?: string
  maxDateFieldKey?: string
  minDateStrict?: boolean
  maxDateStrict?: boolean
}

export interface FormFieldVisibilityCondition {
  fieldKey: string
  operator: ConditionOperator
  value: unknown
}

export interface FormFileConfig {
  multiple: boolean
  allowedMimeTypes: string[]
  maxFileSizeBytes: number
  maxFiles: number
}

export interface FormTableColumn {
  key: string
  label: string
  type: TableColumnType
  required: boolean
  order: number
  placeholder?: string
  options?: FormFieldOption[]
  validation?: FormFieldValidation
  formula?: string
}

export interface FormTableConfig {
  columns: FormTableColumn[]
  minRows: number
  maxRows: number
  allowAddRows: boolean
  allowRemoveRows: boolean
}

export interface FormField {
  key: string
  label: string
  type: FormFieldType
  required: boolean
  order: number
  placeholder?: string
  helpText?: string
  defaultValue?: unknown
  options?: FormFieldOption[]
  validation?: FormFieldValidation
  visibilityCondition?: FormFieldVisibilityCondition
  autoFill?: FormFieldAutoFill
  formula?: string
  layout?: Record<string, unknown>
  fileConfig?: FormFileConfig
  tableConfig?: FormTableConfig
}

export interface DynamicFormValidationError {
  fieldKey: string
  code: string
  message: string
}

export interface DynamicFormValidationResult {
  valid: boolean
  errors: DynamicFormValidationError[]
}

export interface FormLeaveDeductionSettings {
  enabled: boolean
  fieldKey?: string
}

export const formAccessScopes = ['ALL', 'RESTRICTED'] as const
export type FormAccessScope = (typeof formAccessScopes)[number]

export interface FormSettings {
  instructions?: string
  leaveDeduction?: FormLeaveDeductionSettings
  accessScope?: FormAccessScope
  allowedDepartmentIds?: string[]
  allowedPositionCodes?: string[]
}

export interface FormBuilderReferenceData {
  departments: Array<{
    id: string
    code: string
    name: string
    unitType?: string
    parentId?: string
    positionCodes?: string[]
  }>
  positions: Array<{ id: string; code: string; name: string }>
}

export interface FormGroupSummary {
  id: string
  code: string
  name: string
  description?: string
  isActive: boolean
}

export interface FormGroup extends FormGroupSummary {
  description?: string
  sortOrder: number
  formCount: number
  createdAt: string
  updatedAt: string
}

export interface FormDefinition {
  id: string
  code: string
  version: number
  name: string
  group?: FormGroupSummary
  category?: FormCategory
  description?: string
  status: DefinitionStatus
  hasRequests?: boolean
  hasEffectiveWorkflowBinding?: boolean
  fields: FormField[]
  settings: FormSettings
  previousVersionId?: string
  createdBy?: { id: string; name: string }
  updatedBy?: { id: string; name: string }
  createdAt: string
  updatedAt: string
}

export type FormDefinitionSnapshot = Pick<FormDefinition, 'id' | 'code' | 'version' | 'name' | 'description' | 'fields' | 'settings'>

export const workflowStepTypes = ['APPROVAL', 'CONDITION', 'ACTION', 'END'] as const
export type WorkflowStepType = (typeof workflowStepTypes)[number]
export const workflowActionTypes = ['BALANCE_DEDUCT', 'SEND_NOTIFICATION'] as const
export type WorkflowActionType = (typeof workflowActionTypes)[number]
export const workflowEndResults = ['APPROVED', 'REJECTED'] as const
export type WorkflowEndResult = (typeof workflowEndResults)[number]
export const approvalModes = ['ANY', 'ALL', 'MAJORITY'] as const
export type ApprovalMode = (typeof approvalModes)[number]
export const assigneeRuleTypes = [
  'REQUESTER_DIRECT_MANAGER',
  'REQUESTER_WORK_UNIT_MANAGER',
  'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER',
  'REQUESTER_PARENT_WORK_UNIT_MANAGER',
  'REQUESTER_DEPARTMENT_MANAGER',
  'REQUESTER_PARENT_DEPARTMENT_MANAGER',
  'COMPANY_MANAGER',
  'ROLE',
  'ROLE_IN_REQUESTER_DEPARTMENT',
  'POSITION',
  'POSITION_IN_REQUESTER_DEPARTMENT',
  'POSITION_IN_DEPARTMENT',
  'SPECIFIC_USER',
] as const
export type AssigneeRuleType = (typeof assigneeRuleTypes)[number]

// These existing BPMN rule values also encode the three position scopes.
export const positionScopeLabels = {
  POSITION: 'Toàn công ty',
  POSITION_IN_REQUESTER_DEPARTMENT: 'Phòng ban của người gửi',
  POSITION_IN_DEPARTMENT: 'Phòng ban cụ thể',
} as const
export type PositionScope = keyof typeof positionScopeLabels
export function isPositionScope(type: string): type is PositionScope {
  return Object.hasOwn(positionScopeLabels, type)
}

// Legacy/advanced rules remain readable for existing workflow definitions, but are hidden from the streamlined dropdown.
export const legacyAssigneeRuleTypes = [
  'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER',
  'COMPANY_MANAGER',
  'REQUESTER_PARENT_WORK_UNIT_MANAGER',
  'REQUESTER_DEPARTMENT_MANAGER',
  'REQUESTER_PARENT_DEPARTMENT_MANAGER',
] as const

export const selectableAssigneeRuleTypes = [
  'REQUESTER_DIRECT_MANAGER',
  'REQUESTER_WORK_UNIT_MANAGER',
  'POSITION',
  'SPECIFIC_USER',
] as const satisfies readonly AssigneeRuleType[]
export const workflowConditionSources = ['FORM_FIELD', 'REQUESTER_ATTRIBUTE', 'APPROVAL_OUTCOME'] as const
export type WorkflowConditionSource = (typeof workflowConditionSources)[number]

export interface WorkflowAssigneeRule {
  type: AssigneeRuleType
  roleIds?: string[]
  positionIds?: string[]
  userIds?: string[]
  departmentId?: string
}

export interface WorkflowCondition {
  source: WorkflowConditionSource
  fieldKey: string
  operator: ConditionOperator
  value: unknown
}

export interface WorkflowActionConfig {
  actionType: WorkflowActionType
  fieldKey?: string
  assigneeRule?: WorkflowAssigneeRule
  notificationTitle?: string
  notificationMessage?: string
}

export interface WorkflowStep {
  stepKey: string
  name: string
  type: WorkflowStepType
  uiPosition?: { x: number; y: number }
  assigneeRule?: WorkflowAssigneeRule
  approvalMode?: ApprovalMode
  allowReassign?: boolean
  allowRevision?: boolean
  dueInHours?: number
  condition?: WorkflowCondition
  actionConfig?: WorkflowActionConfig
  endResult?: WorkflowEndResult
  onApproveStepKey?: string
  onRejectStepKey?: string
  onRevisionStepKey?: string
  onTrueStepKey?: string
  onFalseStepKey?: string
  onNextStepKey?: string
}

export interface WorkflowDefinition {
  id: string
  code: string
  version: number
  revision: number
  previousVersionId?: string
  name: string
  description?: string
  formDefinitionId: string
  formDefinition?: Pick<FormDefinition, 'id' | 'code' | 'name' | 'version' | 'status'>
  effectiveFormDefinition?: WorkflowDefinition['formDefinition']
  status: DefinitionStatus
  hasRequests?: boolean
  bpmnXml?: string
  startStepKey: string
  steps: WorkflowStep[]
  createdBy: string
  updatedBy?: string
  publishedBy?: string
  publishedAt?: string
  createdAt: string
  updatedAt: string
}

export interface WorkflowGraphValidationError {
  code: string
  path: string
  stepKey?: string
  elementId?: string
  message: string
}

export interface WorkflowGraphValidationResult {
  valid: boolean
  errors: WorkflowGraphValidationError[]
}

export interface WorkflowBuilderReferenceData {
  roles: Array<{ id: string; key: string; name: string }>
  approverRoles?: Array<{ id: string; key: string; name: string }>
  positions: Array<{ id: string; code: string; name: string }>
  departments?: Array<{ id: string; code: string; name: string; unitType?: string; notificationPositionIds?: string[] }>
  employees?: Array<{ id: string; employeeCode: string; fullName: string }>
  users: Array<{ id: string; name: string; email: string; employeeCode?: string }>
  approverUsers?: Array<{ id: string; name: string; email: string; employeeCode?: string }>
}

export type WorkflowDefinitionSnapshot = Pick<WorkflowDefinition, 'id' | 'code' | 'version' | 'name' | 'startStepKey' | 'steps'>

export const requestStatuses = [
  'DRAFT',
  'IN_PROGRESS',
  'REVISION_REQUESTED',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'VOIDED',
] as const
export type RequestStatus = (typeof requestStatuses)[number]
export const requestStatus = {
  draft: 'DRAFT',
  inProgress: 'IN_PROGRESS',
  revisionRequested: 'REVISION_REQUESTED',
  approved: 'APPROVED',
  rejected: 'REJECTED',
  cancelled: 'CANCELLED',
  voided: 'VOIDED',
} as const satisfies Record<string, RequestStatus>

export interface RequesterSnapshot {
  employeeCode: string
  fullName: string
  departmentId: string
  departmentName: string
  workUnitId?: string
  workUnitName?: string
  positionId: string
  positionName: string
  managerEmployeeId?: string
}

export interface AvailableActions {
  canComment?: boolean
  canEdit: boolean
  canSubmit: boolean
  canResubmit: boolean
  canApprove: boolean
  canReject: boolean
  canRequestRevision: boolean
  canReassign?: boolean
  canDelete: boolean
  canRecreate: boolean
}

export type RequestDefinitionVersionStatus = 'CURRENT' | 'OUTDATED' | 'SNAPSHOT_LOCKED'

export interface RequestDefinitionSummary {
  id: string
  code: string
  name: string
  version: number
}

export interface RequestDefinitionVersion {
  status: RequestDefinitionVersionStatus
  currentForm?: RequestDefinitionSummary
  currentWorkflow?: RequestDefinitionSummary
}

export type DraftMigrationReviewReason =
  | 'FILE_REUPLOAD_REQUIRED'
  | 'FIELD_REMOVED'
  | 'TYPE_CHANGED'
  | 'VALUE_INVALID'
  | 'REQUIRED_VALUE_MISSING'

export interface DraftMigrationReviewItem {
  fieldKey: string
  label: string
  reason: DraftMigrationReviewReason
  message: string
}

export interface RecreateDraftResult {
  request: Request
  migration: {
    copiedFieldKeys: string[]
    reviewItems: DraftMigrationReviewItem[]
  }
}

export interface RequestSummary {
  id: string
  requestNo: string
  title: string
  status: RequestStatus
  displayStatusLabel?: string
  approvalProgress?: {
    approvedCount: number
    totalCount: number
  }
  formDefinitionId: string
  formVersion: number
  form?: { id: string; code: string; name: string; version: number; groupName?: string }
  requesterUserId: string
  requesterSnapshot: RequesterSnapshot
  submittedAt?: string
  completedAt?: string
  currentStepKey?: string
  currentStepName?: string
  currentApprovers?: string[]
  createdAt: string
  updatedAt: string
}

export interface Request extends RequestSummary {
  version?: number
  workflowDefinitionId: string
  workflowVersion: number
  formData: Record<string, unknown>
  systemAutoFillValues?: {
    REQUEST_CODE: string
    REQUEST_STATUS: string
  }
  formSnapshot?: FormDefinitionSnapshot
  workflowSnapshot?: WorkflowDefinitionSnapshot
  currentStepKey?: string
  currentStepRunNo?: number
  currentApprovers?: string[]
  revisionRound: number
  historySequence: number
  cancelledAt?: string
  cancelReason?: string
  voidedAt?: string
  voidReason?: string
  leaveDeductionApplied?: {
    fieldKey: string
    days: number
    deductedAt: string
    refundedAt?: string
  }
  currentApprovalTaskId?: string
  markedNotificationsRead?: number
  definitionVersion: RequestDefinitionVersion
  availableActions: AvailableActions
}

export interface AvailableFormDefinition {
  id: string
  code: string
  version: number
  name: string
  group?: FormGroupSummary & { sortOrder: number }
  description?: string
  category?: string
  icon?: string
  fields: FormField[]
  settings: FormSettings
  workflow: Pick<WorkflowDefinition, 'id' | 'code' | 'version'>
}

export interface RequestComposeContext {
  formDefinitionId: string
  workflowDefinitionId: string
  formVersion: number
  workflowVersion: number
  defaultTitle: string
  requesterSnapshot: RequesterSnapshot
  formData: Record<string, unknown>
  systemAutoFillValues: Partial<Record<FormAutoFillSource, unknown>>
  formSnapshot: FormDefinitionSnapshot
}

export interface DefinitionPackageInput {
  formDefinitionId: string
  workflowDefinitionId: string
}

export const definitionPackagePublishModes = ['FULL_PACKAGE', 'WORKFLOW_ONLY', 'FORM_ONLY'] as const
export type DefinitionPackagePublishMode = (typeof definitionPackagePublishModes)[number]

export interface PublishDefinitionPackageInput extends DefinitionPackageInput {
  publishMode?: DefinitionPackagePublishMode
  expectedWorkflowRevision?: number
  expectedFormRevision?: number
  expectedCurrentFormId?: string
}

interface PublicationVersion {
  id: string
  name: string
  version: number
  revision: number
}

export interface FormPublicationPreview {
  form: PublicationVersion
  currentForm: PublicationVersion
  workflow: PublicationVersion
  hasDraftRequests: boolean
  issues: WorkflowGraphValidationError[]
}

export interface DefinitionPackageItem {
  id: string
  code: string
  version: number
  status: DefinitionStatus
}

export interface DefinitionPackage {
  status: DefinitionStatus
  publishMode?: DefinitionPackagePublishMode
  formDefinition: DefinitionPackageItem
  workflowDefinition: DefinitionPackageItem
}

export const approvalTaskStatuses = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'REVISION_REQUESTED',
  'CANCELLED',
  'SKIPPED',
  'EXPIRED',
] as const
export type ApprovalTaskStatus = (typeof approvalTaskStatuses)[number]
export const approvalTaskStatus = {
  pending: 'PENDING',
  approved: 'APPROVED',
  rejected: 'REJECTED',
  revisionRequested: 'REVISION_REQUESTED',
  cancelled: 'CANCELLED',
  skipped: 'SKIPPED',
  expired: 'EXPIRED',
} as const satisfies Record<string, ApprovalTaskStatus>

export interface ApprovalActorSnapshot {
  fullName?: string
  employeeCode?: string
  departmentName?: string
  positionName?: string
}

export interface ApprovalRequestSummary {
  id: string
  requestNo: string
  title: string
  status: RequestStatus
  requesterSnapshot: RequesterSnapshot
  submittedAt?: string
  form?: { id?: string; code?: string; name?: string; version: number }
  formData?: Record<string, unknown>
  formSnapshot?: FormDefinitionSnapshot
}

export interface ApprovalTaskActions {
  canApprove: boolean
  canReject: boolean
  canRequestRevision: boolean
  canReassign: boolean
}

export interface ApprovalReassignCandidate {
  id?: string
  userId: string
  employeeId?: string
  employeeCode?: string
  fullName: string
  departmentId?: string
  departmentName?: string
  workUnitId?: string
  workUnitName?: string
  positionId?: string
  positionName?: string
  isSameDepartment: boolean
  isSamePosition: boolean
}

export interface ApprovalTask {
  id: string
  requestId: string
  stepKey: string
  stepName: string
  stepRunNo: number
  assigneeUserId: string
  assigneeSnapshot: ApprovalActorSnapshot & { fullName: string }
  approvalMode: ApprovalMode
  requiredApprovals: number
  revisionRound: number
  status: ApprovalTaskStatus
  processingResult?: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED' | 'REASSIGNED'
  assignedAt: string
  dueAt?: string
  actedAt?: string
  decisionComment?: string
  isOverdue: boolean
  request?: ApprovalRequestSummary
  history?: ApprovalHistory[]
  availableActions?: ApprovalTaskActions
}

export const approvalHistoryActions = [
  'CREATED',
  'SUBMITTED',
  'ASSIGNED',
  'CONDITION_EVALUATED',
  'ACTION_EXECUTED',
  'APPROVED',
  'REJECTED',
  'REVISION_REQUESTED',
  'REASSIGNED',
  'RESUBMITTED',
  'CANCELLED',
  'VOIDED',
  'COMMENTED',
  'AUTO_SKIPPED',
  'COMPLETED',
] as const
export type ApprovalHistoryAction = (typeof approvalHistoryActions)[number]

export interface ApprovalHistory {
  _id: string
  requestId: string
  taskId?: string
  stepKey?: string
  stepRunNo?: number
  revisionRound?: number
  sequenceNo: number
  actorUserId?: string
  actorSnapshot?: ApprovalActorSnapshot
  action: ApprovalHistoryAction
  fromStatus?: string
  toStatus?: string
  comment?: string
  metadata?: Record<string, unknown>
  occurredAt: string
  createdAt: string
}

export const fileStatuses = ['TEMPORARY', 'ATTACHED', 'DELETED'] as const
export type FileStatus = (typeof fileStatuses)[number]
export const fileScanStatuses = ['PENDING', 'CLEAN', 'INFECTED', 'FAILED', 'SKIPPED'] as const
export type FileScanStatus = (typeof fileScanStatuses)[number]

export interface FileMetadata {
  id: string
  originalName: string
  detectedMimeType: string
  extension: string
  sizeBytes: number
  fieldKey: string
  status: FileStatus
  scanStatus: FileScanStatus
  createdAt: string
}

export interface Pagination {
  page: number
  limit: number
  total: number
  totalPages: number
}

export interface PaginatedResponse<T> {
  data: T[]
  pagination: Pagination
}

export type SortDirection = 'asc' | 'desc'
export interface PaginationFilter { page?: number; limit?: number }

export const formDefinitionSortFields = ['code', 'name', 'status', 'version', 'createdAt', 'updatedAt'] as const
export type FormDefinitionSortField = (typeof formDefinitionSortFields)[number]
export interface FormDefinitionFilter extends PaginationFilter {
  search?: string
  status?: DefinitionStatus
  excludeArchived?: true
  category?: FormCategory
  groupId?: string
  ungrouped?: true
  sortBy?: FormDefinitionSortField
  sortOrder?: SortDirection
}

export const workflowDefinitionSortFields = ['code', 'name', 'status', 'version', 'createdAt', 'updatedAt'] as const
export type WorkflowDefinitionSortField = (typeof workflowDefinitionSortFields)[number]
export interface WorkflowDefinitionFilter extends PaginationFilter {
  search?: string
  status?: DefinitionStatus
  excludeArchived?: true
  formDefinitionId?: string
  sortBy?: WorkflowDefinitionSortField
  sortOrder?: SortDirection
}

export interface ManagedDepartmentOption {
  id: string
  code: string
  name: string
  unitType?: string
  parentId?: string
  depth: number
}

export const requestSortFields = ['requestNo', 'title', 'status', 'createdAt', 'updatedAt', 'submittedAt', 'completedAt'] as const
export type RequestSortField = (typeof requestSortFields)[number]
export interface RequestFilter extends PaginationFilter {
  search?: string
  overdue?: boolean
  status?: RequestStatus
  statusGroup?: 'DRAFT' | 'IN_PROGRESS' | 'REVISION_REQUESTED' | 'COMPLETED' | 'CANCELLED'
  formDefinitionId?: string
  departmentId?: string
  dateFrom?: string
  dateTo?: string
  sortBy?: RequestSortField
  sortOrder?: SortDirection
}

export const approvalInboxScopes = ['pending', 'processed'] as const
export type ApprovalInboxScope = (typeof approvalInboxScopes)[number]
export const approvalTaskSortFields = ['assignedAt', 'dueAt', 'actedAt', 'status', 'stepNameSnapshot', 'updatedAt'] as const
export type ApprovalTaskSortField = (typeof approvalTaskSortFields)[number]
export interface ApprovalTaskFilter extends PaginationFilter {
  scope?: ApprovalInboxScope
  search?: string
  departmentId?: string
  status?: ApprovalTaskStatus
  requestStatus?: RequestStatus
  overdue?: boolean
  dateFrom?: string
  dateTo?: string
  sortBy?: ApprovalTaskSortField
  sortOrder?: SortDirection
}

export interface NotificationFilter extends PaginationFilter { isRead?: boolean }
