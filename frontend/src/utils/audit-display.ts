import { definitionAuditPhrase } from './definition-audit'
import { formatDate } from './formatters'

export interface AuditActorDisplay {
  kind?: 'USER' | 'SYSTEM' | 'UNKNOWN'
  userId?: string
  fullName?: string
  employeeCode?: string
  email?: string
  rolesAtTime?: string[]
}

export interface AuditChangesDisplay {
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  references?: {
    before?: Record<string, AuditIdentityDisplay | AuditIdentityDisplay[] | null>
    after?: Record<string, AuditIdentityDisplay | AuditIdentityDisplay[] | null>
  }
}

export interface AuditIdentityDisplay { id: string; type: string; code?: string; name?: string }

const auditReferenceKeys = new Set([
  'departmentId', 'workUnitId', 'parentId', 'positionId', 'positionIds', 'positions',
  'managerId', 'managerEmployeeId', 'employeeId', 'userId', 'userIds', 'assigneeId', 'approverId',
  'roles', 'roleIds', 'visibleToRoles', 'allowedDepartmentIds', 'allowedPositionCodes', 'groupId',
  'formId', 'formDefinitionId', 'workflowId', 'workflowDefinitionId',
])

export const auditBusinessLabels: Record<string, string> = {
  code: 'Mã', key: 'Mã', name: 'Tên', fullName: 'Họ và tên', email: 'Email',
  employeeId: 'Nhân viên liên kết', employeeCode: 'Mã nhân viên',
  workEmail: 'Email công việc', departmentId: 'Phòng ban', workUnitId: 'Đơn vị làm việc',
  parentId: 'Đơn vị cấp trên', positionId: 'Chức danh', positionIds: 'Chức danh', positions: 'Chức danh',
  managerId: 'Quản lý trực tiếp', managerEmployeeId: 'Người quản lý', userId: 'Tài khoản', userIds: 'Tài khoản',
  assigneeId: 'Người xử lý', approverId: 'Người phê duyệt', roles: 'Vai trò', roleIds: 'Vai trò',
  visibleToRoles: 'Vai trò được hiển thị', groupId: 'Nhóm biểu mẫu', group: 'Nhóm biểu mẫu',
  formId: 'Biểu mẫu', formDefinitionId: 'Biểu mẫu liên kết', workflowId: 'Quy trình',
  workflowDefinitionId: 'Quy trình liên kết', description: 'Mô tả', unitType: 'Loại đơn vị',
  sortOrder: 'Thứ tự', fields: 'Cấu trúc biểu mẫu', settings: 'Thiết lập biểu mẫu',
  steps: 'Các bước quy trình', startStepKey: 'Bước bắt đầu', category: 'Phân loại',
  phone: 'Điện thoại', address: 'Địa chỉ', gender: 'Giới tính', dateOfBirth: 'Ngày sinh',
  citizenId: 'Số CCCD', hiredAt: 'Ngày vào làm', annualLeaveDays: 'Số ngày nghỉ phép năm',
  employmentType: 'Loại hợp đồng', isActive: 'Trạng thái', isEnabled: 'Trạng thái bật/tắt',
  permissionKeys: 'Quyền', permissions: 'Quyền', version: 'Phiên bản', status: 'Trạng thái',
  title: 'Tiêu đề', label: 'Nhãn hiển thị', type: 'Loại', required: 'Bắt buộc nhập', order: 'Thứ tự',
  placeholder: 'Gợi ý nhập liệu', helpText: 'Hướng dẫn', defaultValue: 'Giá trị mặc định',
  options: 'Lựa chọn', value: 'Giá trị', validation: 'Điều kiện kiểm tra', min: 'Tối thiểu', max: 'Tối đa',
  minLength: 'Độ dài tối thiểu', maxLength: 'Độ dài tối đa', layout: 'Bố cục', columnSpan: 'Độ rộng',
  stepKey: 'Mã bước', assigneeRule: 'Người xử lý', approvalMode: 'Chế độ phê duyệt',
  dueInHours: 'Hạn xử lý (giờ)', allowSelfApproval: 'Cho phép tự duyệt', allowReassign: 'Cho phép chuyển giao',
  allowRevision: 'Cho phép yêu cầu bổ sung', condition: 'Điều kiện', operator: 'Toán tử',
  source: 'Nguồn', fieldKey: 'Trường dữ liệu', actionConfig: 'Cấu hình hành động',
  emailNotifications: 'Thông báo qua email', workspace: 'Không gian làm việc',
  decisionCompleted: 'Kết quả phê duyệt', revisionRequested: 'Yêu cầu bổ sung',
  defaultPageSize: 'Số dòng mỗi trang', defaultDashboardView: 'Góc nhìn mặc định',
  sidebarCollapsedByDefault: 'Thu gọn thanh điều hướng mặc định',
  allowedDepartmentIds: 'Phòng ban được sử dụng', allowedPositionCodes: 'Mã chức danh được sử dụng',
  accessScope: 'Phạm vi sử dụng', allowSaveDraft: 'Cho phép lưu nháp',
  allowCancelAfterSubmit: 'Cho phép hủy sau khi gửi', instructions: 'Hướng dẫn', titleTemplate: 'Mẫu tiêu đề',
  leaveDeduction: 'Trừ phép năm', enabled: 'Bật', allowNegative: 'Cho phép âm',
  isSystem: 'Vai trò hệ thống', lastLoginAt: 'Đăng nhập gần nhất',
  autoFill: 'Tự động điền', readOnly: 'Chỉ đọc', formula: 'Công thức',
  visibilityCondition: 'Điều kiện hiển thị', fileConfig: 'Thiết lập tệp đính kèm',
  multiple: 'Cho phép chọn nhiều', maxFiles: 'Số tệp tối đa', allowedMimeTypes: 'Loại tệp cho phép',
  maxFileSizeBytes: 'Dung lượng tối đa (byte)', tableConfig: 'Thiết lập bảng', columns: 'Cột',
  minRows: 'Số dòng tối thiểu', maxRows: 'Số dòng tối đa', allowAddRows: 'Cho phép thêm dòng',
  allowRemoveRows: 'Cho phép xóa dòng', actionType: 'Loại hành động', includeInactive: 'Bao gồm ngưng hoạt động',
  notificationTitle: 'Tiêu đề thông báo', notificationMessage: 'Nội dung thông báo', endResult: 'Kết quả kết thúc',
  onApproveStepKey: 'Bước khi phê duyệt', onRejectStepKey: 'Bước khi từ chối',
  onRevisionStepKey: 'Bước khi yêu cầu bổ sung', onTrueStepKey: 'Bước khi đúng',
  onFalseStepKey: 'Bước khi sai', onNextStepKey: 'Bước tiếp theo', uiPosition: 'Vị trí trên sơ đồ',
}

export function auditFieldLabel(path: string): string {
  return path.split('.').map((key) => /^\d+$/.test(key) ? String(Number(key) + 1) : auditBusinessLabels[key] ?? key).join(' / ')
}

export function flattenAuditSnapshot(snapshot: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  return Object.fromEntries(Object.entries(snapshot).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    if (auditReferenceKeys.has(key)) return [[path, value]]
    const structured = value && typeof value === 'object' && (!Array.isArray(value)
      || value.some((item) => item && typeof item === 'object'))
    if (structured && Object.keys(value).length) return Object.entries(flattenAuditSnapshot(value as Record<string, unknown>, path))
    return [[path, value]]
  }))
}

export function auditFieldValue(changes: AuditChangesDisplay | undefined, path: string, side: 'before' | 'after', value: unknown, format = auditValue): string {
  if (path === 'roleIds' && Array.isArray(value) && value.length > 0) {
    const references = changes?.references?.[side]?.[path]
    const complete = Array.isArray(references) && references.length === value.length && references.every(item => item.name || item.code)
    const roles = changes?.[side]?.roles
    if (!complete && Array.isArray(roles) && roles.length === value.length && roles.every(role => typeof role === 'string' && role.trim() && !/^[a-f\d]{24}$/i.test(role))) return roles.join(', ')
  }
  const reference = changes?.references?.[side]?.[path]
  if (reference != null) {
    const label = (item: AuditIdentityDisplay) => item.name && item.code && item.name !== item.code
      ? `${item.name} (${item.code})` : item.name || item.code || 'Chưa có snapshot định danh'
    return Array.isArray(reference) ? reference.map(label).join(', ') || 'Không có' : label(reference)
  }
  if (auditReferenceKeys.has(path.split('.').at(-1) ?? '')) {
    const label = (item: unknown): string => {
      if (item && typeof item === 'object' && 'name' in item && typeof item.name === 'string') return item.name
      if (typeof item === 'string' && !/^[a-f\d]{24}$/i.test(item)) return item
      return 'Chưa có snapshot định danh'
    }
    if (value == null || value === '') return 'Không có'
    return Array.isArray(value) ? value.map(label).join(', ') || 'Không có' : label(value)
  }
  if (path.split('.').at(-1) === 'citizenId' && typeof value === 'string' && value) return `••••••••${value.slice(-4)}`
  const key = path.split('.').at(-1) ?? path
  if ((key === 'isActive' || key === 'isEnabled') && typeof value === 'boolean') return value ? 'Hoạt động' : 'Ngưng hoạt động'
  if ((key === 'dateOfBirth' || key === 'hiredAt') && typeof value === 'string' && Number.isFinite(Date.parse(value))) return formatDate(value)
  const labels: Record<string, Record<string, string>> = {
    gender: { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác' },
    employmentType: { OFFICIAL: 'Chính thức', FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACT: 'Thử việc', INTERN: 'Thực tập' },
    unitType: { COMPANY: 'Công ty', HEADQUARTERS: 'Trụ sở', REGION: 'Khu vực', STORE: 'Cửa hàng', DEPARTMENT: 'Phòng ban', UNCLASSIFIED: 'Chưa phân loại' },
  }
  if (typeof value === 'string' && labels[key]?.[value]) return labels[key][value]
  if ((key === 'permissions' || key === 'permissionKeys') && Array.isArray(value)) return value.map((item) => auditPermissionLabel(String(item))).join(', ') || 'Không có'
  if (Array.isArray(value)) return value.map((item) => format(item)).join(', ') || 'Không có'
  if (value && typeof value === 'object') return Object.keys(value).length ? JSON.stringify(value) : 'Không có'
  return format(value)
}

export interface AuditFieldDisplay {
  key: string
  label: string
  format?: (value: unknown) => string
}

export interface AuditSentenceInput {
  action: string
  resourceType: string
  resourceName: string
  resourceCode?: string
  metadata?: Record<string, unknown>
  changes?: AuditChangesDisplay
  outcome?: string
  actor?: AuditActorDisplay
  actorLabel?: string
  currentUserId?: string
}

const auditActionPhrases: Record<string, string> = {
  'AUTH.PASSWORD_RESET_SUCCEEDED': 'đã đặt lại mật khẩu của',
  'AUTH.REGISTER': 'đã đăng ký tài khoản',
  'DEPARTMENT.POSITIONS_ADDED': 'đã gán chức danh cho',
  'DEPARTMENT.POSITION_ASSIGNED': 'đã gán chức danh cho',
  'DEPARTMENT.POSITIONS_ASSIGNED': 'đã gán chức danh cho',
  'DEPARTMENT.POSITIONS_APPLIED': 'đã gán chức danh cho',
  'DEPARTMENT.POSITIONS_DELETED': 'đã gỡ chức danh khỏi',
  'DEPARTMENT.POSITION_DELETED': 'đã gỡ chức danh khỏi',
  'DEPARTMENT.POSITION_REMOVED': 'đã gỡ chức danh khỏi',
  'EMPLOYEE.AVATAR_UPDATED': 'đã cập nhật ảnh đại diện của',
  'EMPLOYEE.AVATAR_REMOVED': 'đã xóa ảnh đại diện của',
  'EMPLOYEE.USER_LINKED': 'đã liên kết tài khoản cho',
  'EMPLOYEE.USER_UNLINKED': 'đã gỡ liên kết tài khoản khỏi',
  'ROLE.PERMISSIONS_UPDATED': 'đã cập nhật phân quyền của',
  'ROLE.STATUS_CHANGED': 'đã thay đổi trạng thái',
  'USER.PASSWORD_CHANGED': 'đã thay đổi mật khẩu của',
  'USER.PASSWORD_RESET': 'đã đặt lại mật khẩu của',
  'USER.STATUS_CHANGED': 'đã thay đổi trạng thái',
  'USER.EMPLOYEE_LINKED': 'đã liên kết hồ sơ nhân viên với',
  'USER.EMPLOYEE_UNLINKED': 'đã gỡ liên kết hồ sơ nhân viên khỏi',
  'USER.ROLES_ADDED': 'đã thêm vai trò cho',
  'USER.ROLES_REMOVED': 'đã gỡ vai trò khỏi',
  CREATED: 'đã tạo',
  DRAFT_CREATED: 'đã tạo nháp',
  UPDATED: 'đã cập nhật',
  DELETED: 'đã xóa',
  ACTIVATED: 'đã kích hoạt',
  REACTIVATED: 'đã kích hoạt lại',
  DEACTIVATED: 'đã ngưng hoạt động',
  PUBLISHED: 'đã công bố',
  ARCHIVED: 'đã lưu trữ',
  REVERTED_TO_DRAFT: 'đã thu hồi về nháp',
  UPLOADED: 'đã tải lên',
  SUBMITTED: 'đã gửi',
  ASSIGNED: 'đã giao phê duyệt cho',
  CONDITION_EVALUATED: 'đã đánh giá điều kiện của',
  ACTION_EXECUTED: 'đã thực thi bước tự động trên',
  APPROVED: 'đã phê duyệt',
  REJECTED: 'đã từ chối',
  REVISION_REQUESTED: 'đã yêu cầu bổ sung',
  REASSIGNED: 'đã chuyển giao',
  RESUBMITTED: 'đã gửi lại',
  CANCELLED: 'đã hủy',
  VOIDED: 'đã vô hiệu hóa',
  COMMENTED: 'đã bình luận trên',
  'REQUEST.COMMENTED': 'đã bình luận trên',
  AUTO_SKIPPED: 'đã tự động bỏ qua bước của',
  COMPLETED: 'đã hoàn tất quy trình của',
  CLONED: 'đã tạo phiên bản mới từ',
  DUPLICATED: 'đã tạo bản sao của',
  GROUP_CHANGED: 'đã chuyển nhóm cho',
  STATUS_CHANGED: 'đã thay đổi trạng thái',
  PASSWORD_CHANGED: 'đã thay đổi mật khẩu của',
  PASSWORD_RESET_SUCCEEDED: 'đã đặt lại mật khẩu của',
  EMPLOYEE_LINKED: 'đã liên kết hồ sơ nhân viên với',
  EMPLOYEE_UNLINKED: 'đã gỡ liên kết hồ sơ nhân viên khỏi',
  USER_LINKED: 'đã liên kết tài khoản cho',
  USER_UNLINKED: 'đã gỡ liên kết tài khoản khỏi',
  ROLES_ADDED: 'đã thêm vai trò cho',
  ROLES_REMOVED: 'đã gỡ vai trò khỏi',
  AVATAR_UPDATED: 'đã cập nhật ảnh đại diện của',
  AVATAR_REMOVED: 'đã xóa ảnh đại diện của',
}

const auditResourceLabels: Record<string, string> = {
  APPROVAL_TASK: 'nhiệm vụ phê duyệt',
  AUTH_SESSION: 'phiên đăng nhập',
  DEFINITION_PACKAGE: 'gói biểu mẫu và quy trình',
  DEPARTMENT: 'phòng ban',
  EMPLOYEE: 'nhân viên',
  FILE: 'tệp',
  FORM_DEFINITION: 'biểu mẫu',
  FORM_GROUP: 'nhóm biểu mẫu',
  NOTIFICATION: 'thông báo',
  POSITION: 'chức danh',
  REQUEST: 'phiếu',
  ROLE: 'vai trò',
  USER: 'tài khoản',
  USER_SESSION: 'phiên đăng nhập',
  WORKFLOW_DEFINITION: 'quy trình',
  WORKSPACE_MODULE: 'phân hệ',
}

const auditModuleLabels: Record<string, string> = {
  APPROVAL_TASK: 'Quy trình & Biểu mẫu',
  AUTH_SESSION: 'Phân quyền & Tài khoản',
  DEFINITION_PACKAGE: 'Quy trình & Biểu mẫu',
  DEPARTMENT: 'Cơ cấu tổ chức',
  EMPLOYEE: 'Nhân viên',
  FILE: 'Quy trình & Biểu mẫu',
  FORM_DEFINITION: 'Quy trình & Biểu mẫu',
  FORM_GROUP: 'Quy trình & Biểu mẫu',
  NOTIFICATION: 'Thông báo',
  POSITION: 'Chức danh',
  REQUEST: 'Quy trình & Biểu mẫu',
  ROLE: 'Phân quyền & Tài khoản',
  USER: 'Phân quyền & Tài khoản',
  USER_SESSION: 'Phân quyền & Tài khoản',
  WORKFLOW_DEFINITION: 'Quy trình & Biểu mẫu',
  WORKSPACE_MODULE: 'Không gian làm việc',
}

const workspaceModuleLabels: Record<string, string> = {
  APPROVAL_INBOX: 'Hộp thư phê duyệt',
  AUDIT_LOGS: 'Nhật ký hệ thống',
  DASHBOARD: 'Tổng quan',
  DEPARTMENTS: 'Cơ cấu tổ chức',
  EMPLOYEES: 'Nhân viên',
  FORM_BUILDER: 'Trình tạo biểu mẫu',
  JOB_TITLES: 'Chức danh',
  NOTIFICATIONS: 'Thông báo',
  REQUESTS: 'Phiếu yêu cầu',
  ROLES: 'Vai trò & phân quyền',
  USERS: 'Tài khoản người dùng',
  WORKFLOW_BUILDER: 'Thiết lập quy trình',
  WORKSPACE_MODULES: 'Không gian làm việc',
  SYSTEM_SETTINGS: 'Cài đặt hệ thống',
}

export function auditObjectName(resourceType: string, value: string): string {
  if (resourceType.trim().toUpperCase() !== 'WORKSPACE_MODULE') return value
  return value.replace(/[A-Z][A-Z0-9_]*/g, (code) => workspaceModuleLabels[code] ?? code)
}

function auditResourceLabel(resourceType: string): string {
  const normalized = resourceType.trim().toUpperCase()
  return auditResourceLabels[normalized]
    ?? (normalized.toLocaleLowerCase('vi-VN') || 'đối tượng')
}

export function auditModuleLabel(action: string, resourceType: string): string {
  const normalizedAction = action.trim().toUpperCase()
  if (/^(AUTH\.|USER\.(LOGIN|LOGOUT|SESSION|PASSWORD))/.test(normalizedAction)) return 'Phân quyền & Tài khoản'
  return auditModuleLabels[resourceType.trim().toUpperCase()] ?? 'Hệ thống'
}

const permissionActionLabels: Record<string, string> = {
  'NOTIFICATION.CREATE': 'Gửi thông báo',
  'USER.VIEW': 'Xem tài khoản người dùng',
  'USER.CREATE': 'Tạo tài khoản người dùng',
  'USER.UPDATE': 'Chỉnh sửa tài khoản người dùng',
  'USER.RESET_PASSWORD': 'Đặt lại mật khẩu người dùng',
  'EMPLOYEE.VIEW': 'Xem nhân viên',
  'EMPLOYEE.CREATE': 'Tạo nhân viên',
  'EMPLOYEE.UPDATE': 'Chỉnh sửa nhân viên',
  'DEPARTMENT.VIEW': 'Xem phòng ban',
  'DEPARTMENT.CREATE': 'Tạo phòng ban',
  'DEPARTMENT.UPDATE': 'Chỉnh sửa phòng ban',
  'DEPARTMENT.DELETE': 'Xóa phòng ban',
  'JOB_TITLE.VIEW': 'Xem chức danh',
  'JOB_TITLE.CREATE': 'Tạo chức danh',
  'JOB_TITLE.UPDATE': 'Chỉnh sửa chức danh',
  'JOB_TITLE.DELETE': 'Xóa chức danh',
  'POSITION.VIEW': 'Xem chức danh',
  'POSITION.CREATE': 'Tạo chức danh',
  'POSITION.UPDATE': 'Chỉnh sửa chức danh',
  'POSITION.DELETE': 'Xóa chức danh',
  'APPROVALS.HANDLE': 'Phê duyệt phiếu',
  'APPROVALS.APPROVE_ASSIGNED': 'Phê duyệt phiếu',
  'REQUESTS.VIEW_ALL': 'Xem tất cả phiếu',
  'FORM_BUILDER.VIEW': 'Xem biểu mẫu',
  'FORM_BUILDER.CREATE': 'Tạo biểu mẫu',
  'FORM_BUILDER.UPDATE': 'Chỉnh sửa biểu mẫu',
  'FORM_BUILDER.DELETE_DRAFT': 'Xóa biểu mẫu nháp',
  'FORM_BUILDER.PUBLISH': 'Xuất bản & bật/tắt biểu mẫu',
  'WORKFLOW_BUILDER.VIEW': 'Xem quy trình',
  'WORKFLOW_BUILDER.CREATE': 'Tạo quy trình',
  'WORKFLOW_BUILDER.UPDATE': 'Chỉnh sửa quy trình',
  'WORKFLOW_BUILDER.DELETE_DRAFT': 'Xóa quy trình nháp',
  'WORKFLOW_BUILDER.PUBLISH': 'Xuất bản & bật/tắt quy trình',
  'ROLE.VIEW': 'Xem vai trò & phân quyền',
  'ROLE.CREATE': 'Tạo vai trò & phân quyền',
  'ROLE.UPDATE': 'Chỉnh sửa vai trò & phân quyền',
  'ROLE.DELETE': 'Xóa vai trò & phân quyền',
  'AUDIT_LOG.VIEW': 'Xem nhật ký hệ thống',
  'WORKSPACE_MODULE.VIEW': 'Xem không gian làm việc',
  'WORKSPACE_MODULE.UPDATE': 'Chỉnh sửa không gian làm việc',
}

export function auditPermissionLabel(permissionKey: string): string {
  const normalized = permissionKey.trim().toUpperCase()
  return permissionActionLabels[normalized] ?? permissionKey
}

function auditActorLabel(actor: AuditActorDisplay): string {
  const name = actor.fullName?.trim() || actor.email?.trim()
  const code = actor.employeeCode?.trim()
  if (name) return code ? `${name} (${code})` : name
  if (!actor.userId && actor.kind === 'SYSTEM') return 'Hệ thống'
  return code ? `Người thực hiện (${code})` : 'Chưa xác định người thực hiện'
}

export function isMaintenanceAudit(input: Pick<AuditSentenceInput, 'actor' | 'metadata'>): boolean {
  return !input.actor?.userId?.trim() && input.metadata?.source === 'authorized-atlas-maintenance'
}

/** Empty means this event intentionally has no named performer. Callers may render an em dash in details. */
export function auditPerformerLabel(input: Pick<AuditSentenceInput, 'actor' | 'actorLabel' | 'metadata' | 'currentUserId'>): string {
  if (isMaintenanceAudit(input)) return ''
  if (!input.actor?.userId && input.metadata?.source === 'sla-scheduler') return 'Hệ thống'
  return input.actorLabel?.trim() || auditActorLabel(input.actor ?? {})
}

function metadataString(metadata: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = metadata?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function isTechnicalValue(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  return !normalized
    || normalized === 'unknown'
    || normalized === 'null'
    || normalized === 'undefined'
    || /^[a-f\d]{24}$/i.test(value.trim())
    || /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value.trim())
    || (/^[A-Za-z0-9_-]+$/.test(value.trim()) && value.trim().length > 32)
}

function resolveAttemptedEmail(
  metadata: Record<string, unknown> | undefined,
  actor: AuditActorDisplay | undefined,
  resourceCode: string | undefined,
): string | undefined {
  return metadataString(metadata, 'attemptedEmail')
    || actor?.email?.trim()
    || (resourceCode?.includes('@') ? resourceCode.trim() : undefined)
}

function formatAuthFailureSentence(
  actorFailurePrefix: string,
  anonymousLabel: string,
  capitalizedAnonymousLabel: string,
  performer: string,
  actor: AuditActorDisplay | undefined,
  attemptedEmail: string | undefined,
): string {
  const hasNamedActor = Boolean(actor?.userId)
    || (performer !== 'Hệ thống'
      && performer !== 'Không rõ tài khoản'
      && (!attemptedEmail || performer !== attemptedEmail)
      && !performer.includes('@'))
  if (hasNamedActor) {
    return `${performer} ${actorFailurePrefix}`
  }
  return attemptedEmail
    ? `${capitalizedAnonymousLabel} với email ${attemptedEmail}.`
    : `${anonymousLabel}.`
}

export function formatAuditSentence({
  action,
  resourceType,
  resourceName,
  resourceCode,
  metadata,
  changes,
  outcome,
  actor,
  actorLabel,
  currentUserId = '',
}: AuditSentenceInput): string {
  const normalizedAction = action.trim().toUpperCase()
  const operation = normalizedAction.split('.').at(-1) ?? normalizedAction
  const phrase = auditActionPhrases[normalizedAction]
    ?? auditActionPhrases[operation]
    ?? 'đã thực hiện thao tác với'
  const definitionPhrase = definitionAuditPhrase({ action: normalizedAction, resourceName, resourceType, metadata, changes, outcome })
  if (definitionPhrase) {
    const performer = auditPerformerLabel({ actorLabel, actor, metadata, currentUserId })
    if (!isMaintenanceAudit({ actor, metadata })) return `${performer} ${definitionPhrase}.`
    return `${definitionPhrase.charAt(0).toLocaleUpperCase('vi-VN')}${definitionPhrase.slice(1)}.`
  }
  if (isMaintenanceAudit({ actor, metadata })) {
    const objectName = resourceName.trim()
    const sentence = `${phrase} ${auditResourceLabel(resourceType)}${isTechnicalValue(objectName) ? '' : ` "${objectName.replaceAll('"', "'")}"`}.`.trim()
    return sentence.charAt(0).toLocaleUpperCase('vi-VN') + sentence.slice(1)
  }
  const performer = auditPerformerLabel({ actorLabel, actor, metadata, currentUserId })
  if (normalizedAction === 'USER.LOGIN_SUCCEEDED' || normalizedAction === 'AUTH.LOGIN_SUCCESS') {
    return `${performer} đã đăng nhập hệ thống.`
  }
  if (normalizedAction === 'USER.LOGOUT' || normalizedAction === 'AUTH.LOGOUT') {
    return `${performer} đã đăng xuất hệ thống.`
  }
  if (normalizedAction === 'USER.LOGIN_FAILED' || normalizedAction === 'AUTH.LOGIN_FAILED') {
    const attemptedEmail = resolveAttemptedEmail(metadata, actor, resourceCode)
    return attemptedEmail
      ? `Đăng nhập thất bại với email ${attemptedEmail}.`
      : 'Đăng nhập thất bại.'
  }
  if (normalizedAction === 'USER.LOGIN_LOCKED') return `Tài khoản của ${performer} đã bị khóa tạm thời do đăng nhập thất bại nhiều lần.`
  if (normalizedAction === 'AUTH.PASSWORD_RESET_OTP_REQUESTED') {
    return `${performer} đã yêu cầu gửi mã OTP đặt lại mật khẩu.`
  }
  if (normalizedAction === 'AUTH.PASSWORD_RESET_OTP_REQUEST_FAILED') {
    return formatAuthFailureSentence(
      'yêu cầu gửi mã OTP đặt lại mật khẩu thất bại.',
      'Yêu cầu gửi mã OTP đặt lại mật khẩu thất bại',
      'Yêu cầu gửi mã OTP đặt lại mật khẩu thất bại',
      performer,
      actor,
      resolveAttemptedEmail(metadata, actor, resourceCode),
    )
  }
  if (normalizedAction === 'AUTH.PASSWORD_RESET_OTP_VERIFIED') {
    return `${performer} đã xác minh mã OTP đặt lại mật khẩu.`
  }
  if (normalizedAction === 'AUTH.PASSWORD_RESET_OTP_FAILED') {
    return formatAuthFailureSentence(
      'xác minh mã OTP đặt lại mật khẩu thất bại.',
      'Xác minh mã OTP đặt lại mật khẩu thất bại',
      'Xác minh mã OTP đặt lại mật khẩu thất bại',
      performer,
      actor,
      resolveAttemptedEmail(metadata, actor, resourceCode),
    )
  }
  if (normalizedAction === 'AUTH.PASSWORD_RESET_OTP_INVALIDATED') {
    const ownerLabel = performer === 'Bạn' ? 'bạn' : performer
    return `Mã OTP đặt lại mật khẩu của ${ownerLabel} đã bị vô hiệu hóa do nhập sai quá số lần cho phép.`
  }
  if (normalizedAction === 'AUTH.PASSWORD_RESET_FAILED') {
    return formatAuthFailureSentence(
      'đặt lại mật khẩu thất bại.',
      'Đặt lại mật khẩu thất bại',
      'Đặt lại mật khẩu thất bại',
      performer,
      actor,
      resolveAttemptedEmail(metadata, actor, resourceCode),
    )
  }
  if (normalizedAction === 'USER.PASSWORD_CHANGE_FAILED') {
    return formatAuthFailureSentence(
      'đổi mật khẩu thất bại.',
      'Đổi mật khẩu thất bại',
      'Đổi mật khẩu thất bại',
      performer,
      actor,
      undefined,
    )
  }
  if (normalizedAction === 'USER.SESSION_REVOKED') return `Hệ thống đã thu hồi phiên đăng nhập của ${performer}.`
  if (normalizedAction === 'USER.SESSION_EXPIRED') return `Phiên đăng nhập của ${performer} đã hết hạn.`
  if (normalizedAction === 'USER.PREFERENCES_UPDATED') return `${performer} đã cập nhật tùy chọn cài đặt cá nhân.`
  if (normalizedAction === 'SYSTEM_SETTING.UPDATED') {
    const section = !isTechnicalValue(resourceName) ? resourceName.trim() : undefined
    return section
      ? `${performer} đã cập nhật cài đặt hệ thống (${section}).`
      : `${performer} đã cập nhật cài đặt hệ thống.`
  }
  if (normalizedAction === 'SYSTEM_SETTING.TEST_EMAIL') {
    const recipient = metadataString(metadata, 'recipientEmail') || resourceCode
    return recipient
      ? `${performer} đã gửi email kiểm tra SMTP tới ${recipient}.`
      : `${performer} đã gửi email kiểm tra kết nối SMTP.`
  }

  if (normalizedAction.startsWith('APPROVAL.')) {
    const approvalVerbMap: Record<string, string> = {
      APPROVED: 'đã phê duyệt',
      REJECTED: 'đã từ chối',
      REVISION_REQUESTED: 'đã yêu cầu bổ sung',
      RETURNED: 'đã yêu cầu bổ sung',
      REASSIGNED: 'đã chuyển giao',
      DELEGATED: 'đã chuyển giao',
    }
    const approvalVerb = approvalVerbMap[operation]
    if (approvalVerb) {
      const requestTitle = metadataString(metadata, 'requestTitle') || metadataString(metadata, 'requestNo')
      const stepName = metadataString(metadata, 'stepName')
        || (!isTechnicalValue(resourceName) ? resourceName.trim() : undefined)
      if (requestTitle && stepName) {
        return `${performer} ${approvalVerb} phiếu "${requestTitle.replaceAll('"', "'")}" (bước: ${stepName}).`
      }
      if (requestTitle) {
        return `${performer} ${approvalVerb} phiếu "${requestTitle.replaceAll('"', "'")}".`
      }
      if (stepName) {
        return `${performer} ${approvalVerb} phiếu tại bước "${stepName.replaceAll('"', "'")}".`
      }
      return `${performer} ${approvalVerb} phiếu.`
    }
  }

  const objectName = resourceName.trim()
  const objectLabel = auditResourceLabel(resourceType)
  return isTechnicalValue(objectName)
    ? `${performer} ${phrase} ${objectLabel}.`
    : `${performer} ${phrase} ${objectLabel} "${objectName.replaceAll('"', "'")}".`
}

export interface AuditSentenceParts {
  prefix: string
  actor: string
  suffix: string
}

export function formatAuditSentenceParts(input: AuditSentenceInput): AuditSentenceParts {
  const sentence = formatAuditSentence(input)
  const performer = auditPerformerLabel(input)
  if (!performer) {
    return { prefix: '', actor: '', suffix: sentence }
  }
  const index = sentence.indexOf(performer)
  if (index === -1) {
    return { prefix: '', actor: '', suffix: sentence }
  }
  return {
    prefix: sentence.slice(0, index),
    actor: performer,
    suffix: sentence.slice(index + performer.length),
  }
}

export function auditValue(value: unknown): string {
  if (value === undefined || value === null || value === '' || value === 'null' || value === 'undefined') {
    return 'Chưa cập nhật'
  }
  if (value === 'unknown') return 'Không xác định'
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'Có' : 'Không'
  return 'Đã cập nhật'
}

function areAuditValuesEqual(before: unknown, after: unknown): boolean {
  if (Object.is(before, after)) return true
  if (Array.isArray(before) && Array.isArray(after)) {
    return before.length === after.length && before.every((item, index) => areAuditValuesEqual(item, after[index]))
  }
  if (
    before &&
    after &&
    typeof before === 'object' &&
    typeof after === 'object' &&
    !Array.isArray(before) &&
    !Array.isArray(after)
  ) {
    const beforeRecord = before as Record<string, unknown>
    const afterRecord = after as Record<string, unknown>
    const beforeKeys = Object.keys(beforeRecord)
    const afterKeys = Object.keys(afterRecord)
    return (
      beforeKeys.length === afterKeys.length &&
      beforeKeys.every(
        (key) => Object.prototype.hasOwnProperty.call(afterRecord, key) && areAuditValuesEqual(beforeRecord[key], afterRecord[key]),
      )
    )
  }
  return false
}

export function auditChangeDetails(changes: AuditChangesDisplay | undefined, fields: AuditFieldDisplay[]): string[] {
  if (!changes?.before || !changes.after) return []
  const beforeSnapshot = flattenAuditSnapshot(changes.before)
  const afterSnapshot = flattenAuditSnapshot(changes.after)
  const keys = [...new Set([...fields.map((field) => field.key), ...Object.keys(beforeSnapshot), ...Object.keys(afterSnapshot)])]
  return keys.flatMap((key) => {
    if (key === 'roles' && keys.includes('roleIds')) return []
    if (key === 'employeeCode' && keys.includes('employeeId')) return []
    const field = fields.find((item) => item.key === key) ?? { key, label: auditFieldLabel(key) }
    const before = beforeSnapshot[key]
    const after = afterSnapshot[key]
    if (areAuditValuesEqual(before, after)) return []
    return [`${field.label}: ${auditFieldValue(changes, key, 'before', before, field.format)} → ${auditFieldValue(changes, key, 'after', after, field.format)}`]
  })
}
