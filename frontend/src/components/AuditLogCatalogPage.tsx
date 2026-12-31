import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react'
import { listAuditLogs } from '../services/audit-logs.service'
import type { AuditLogQuery, AuditLogRecord, AuditModuleFilter, AuditOutcome } from '../types/audit-logs'
import { auditFieldLabel, auditFieldValue, flattenAuditSnapshot, auditModuleLabel, auditObjectName, auditPerformerLabel, auditPermissionLabel, auditValue, formatAuditSentenceParts } from '../utils/audit-display'
import { formatDate, formatRole } from '../utils/formatters'
import { definitionChangeDisplay } from '../utils/definition-change-display'
import { ErrorState, LoadingState } from './DataStates'
import { AdvancedFilterPanel } from './ui/AdvancedFilterPanel'
import { DataTable, EmptyTableRow } from './ui/DataTable'
import { DatePicker } from './ui/DatePicker'
import { FilterSelect } from './ui/FilterSelect'
import { ClearFiltersButton, ListToolbar } from './ui/ListToolbar'
import { SurfaceCard } from './ui/SurfaceCard'
import { TablePagination } from './ui/TablePagination'

type PageSize = 10 | 20 | 50
type AuditFilters = Pick<AuditLogQuery, 'module' | 'outcome' | 'startDate' | 'endDate'>

const pageSizes: PageSize[] = [10, 20, 50]
const emptyFilters: AuditFilters = { module: '', outcome: undefined, startDate: '', endDate: '' }
const moduleOptions = [
  { value: '', label: 'Tất cả phân hệ' },
  { value: 'AUTH_ACCOUNT', label: 'Phân quyền & Tài khoản' },
  { value: 'EMPLOYEE', label: 'Nhân viên' },
  { value: 'ORGANIZATION', label: 'Cơ cấu tổ chức' },
  { value: 'JOB_TITLE', label: 'Chức danh' },
  { value: 'WORKSPACE', label: 'Không gian làm việc' },
  { value: 'WORKFLOW_FORM', label: 'Quy trình & Biểu mẫu' },
]
const outcomeOptions = [
  { value: '', label: 'Tất cả kết quả' },
  { value: 'SUCCESS', label: 'Thành công' },
  { value: 'DENIED', label: 'Bị từ chối' },
  { value: 'FAILED', label: 'Thất bại' },
]
const fieldLabels: Record<string, string> = {
  'general.companyName': 'Tên công ty', 'general.systemName': 'Tên hệ thống',
  'general.companyTagline': 'Khẩu hiệu', 'general.supportEmail': 'Email hỗ trợ', 'general.dateFormat': 'Định dạng ngày',
  'security.minPasswordLength': 'Độ dài mật khẩu tối thiểu', 'security.requireUppercase': 'Bắt buộc chữ hoa',
  'security.requireNumber': 'Bắt buộc chữ số', 'security.requireSpecialChar': 'Bắt buộc ký tự đặc biệt',
  'security.maxFailedLoginAttempts': 'Số lần đăng nhập sai tối đa',
  'security.lockoutDurationMinutes': 'Thời gian khóa tài khoản (phút)', 'security.sessionTtlHours': 'Thời hạn phiên (giờ)',
  'email.enabled': 'Gửi email', 'email.smtpHost': 'Máy chủ email', 'email.smtpPort': 'Cổng email',
  'email.smtpSecure': 'Kết nối email bảo mật', 'email.smtpUser': 'Tài khoản gửi email',
  'email.fromEmail': 'Địa chỉ email người gửi', 'email.fromName': 'Tên hiển thị người gửi',
  'email.events.approvalAssigned': 'Email giao việc phê duyệt', 'email.events.revisionRequested': 'Email yêu cầu bổ sung',
  'email.events.decisionCompleted': 'Email kết quả xử lý', 'email.events.slaOverdue': 'Email nhắc quá hạn',
  fullName: 'Họ và tên', email: 'Email', employeeCode: 'Mã nhân viên', workEmail: 'Email công việc',
  phone: 'Điện thoại', address: 'Địa chỉ', status: 'Trạng thái', isActive: 'Trạng thái hoạt động',
  isSystem: 'Vai trò hệ thống', key: 'Mã vai trò',
  role: 'Vai trò', roles: 'Vai trò', roleIds: 'Danh sách vai trò', permissionKeys: 'Quyền', permissions: 'Quyền',
  department: 'Phòng ban', departmentId: 'Phòng ban', workUnitId: 'Đơn vị làm việc', parentId: 'Đơn vị cha',
  managerEmployeeId: 'Trưởng đơn vị', position: 'Chức danh', positionId: 'Chức danh', positions: 'Chức danh',
  managerId: 'Quản lý trực tiếp', employeeId: 'Hồ sơ nhân viên', userId: 'Tài khoản liên kết',
  approverId: 'Người duyệt', submittedAt: 'Thời điểm gửi', approvedAt: 'Thời điểm duyệt', rejectedAt: 'Thời điểm từ chối',
  amount: 'Số tiền', moduleKey: 'Mã phân hệ', lastLoginAt: 'Đăng nhập gần nhất',
  avatarUpdated: 'Cập nhật ảnh đại diện', avatarRemoved: 'Xóa ảnh đại diện',
  name: 'Tên', code: 'Mã', title: 'Tiêu đề', description: 'Mô tả',
  group: 'Nhóm', sortOrder: 'Thứ tự', isEnabled: 'Trạng thái kích hoạt', version: 'Phiên bản',
  visibleToRoles: 'Vai trò hiển thị', groupKey: 'Nhóm phân hệ', requiredPermission: 'Quyền yêu cầu',
  annualLeaveDays: 'Quỹ phép năm', employmentType: 'Loại hợp đồng', gender: 'Giới tính',
  dateOfBirth: 'Ngày sinh', citizenId: 'CCCD/CMND', hiredAt: 'Ngày vào làm',
  requestNo: 'Mã phiếu', stepKey: 'Mã bước', stepRunNo: 'Lần chạy bước', approvalMode: 'Cơ chế duyệt',
  fileName: 'Tên tệp', mimeType: 'Loại tệp', sizeBytes: 'Dung lượng',
  formId: 'Biểu mẫu', workflowId: 'Quy trình', assigneeId: 'Người xử lý',
}

function isTechnicalReference(value?: string): boolean {
  if (!value) return true
  const trimmed = value.trim()
  const lower = trimmed.toLowerCase()
  return !trimmed
    || lower === 'unknown'
    || lower === 'null'
    || lower === 'undefined'
    || /^[a-f\d]{24}$/i.test(trimmed)
    || /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(trimmed)
}

function metadataString(metadata: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = metadata?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function snapshotString(snapshot: Record<string, unknown> | undefined, keys: readonly string[]): string | undefined {
  if (!snapshot) return undefined
  for (const key of keys) {
    const value = snapshot[key]
    if (typeof value === 'string' && !isTechnicalReference(value)) return value.trim()
  }
  return undefined
}

function resourceName(log: AuditLogRecord): string {
  const snapshotCandidate = snapshotString(log.changes?.after, ['name', 'fullName', 'title'])
    ?? snapshotString(log.changes?.before, ['name', 'fullName', 'title'])
  const candidates = [log.resource.name, snapshotCandidate, log.resource.code, log.resource.id]
  const valid = candidates.find((candidate) => !isTechnicalReference(candidate))
  return valid ? auditObjectName(log.resource.type, valid) : ''
}

function resourceReference(log: AuditLogRecord): string | undefined {
  const action = log.action.trim().toUpperCase()
  const type = log.resource.type.trim().toUpperCase()

  if (
    action === 'USER.LOGIN_SUCCEEDED'
    || action === 'USER.LOGOUT'
    || action === 'AUTH.LOGIN_SUCCESS'
    || action === 'AUTH.LOGOUT'
  ) {
    const email = metadataString(log.metadata, 'email')
      || log.actor.email?.trim()
      || (!isTechnicalReference(log.resource.code) ? log.resource.code?.trim() : undefined)
    return email ? `Email: ${email}` : undefined
  }

  if (action === 'USER.LOGIN_FAILED' || action === 'AUTH.LOGIN_FAILED') {
    const email = metadataString(log.metadata, 'attemptedEmail')
      || log.actor.email?.trim()
      || (!isTechnicalReference(log.resource.code) ? log.resource.code?.trim() : undefined)
    if (email) return `Email: ${email}`
    const ip = normalizedIpAddress(log.context?.ipAddress)
    return ip !== 'Không ghi nhận' ? `IP: ${ip}` : undefined
  }

  if (
    action.startsWith('REQUEST.')
    || action.startsWith('APPROVAL.')
    || type === 'REQUEST'
    || type === 'APPROVAL_TASK'
  ) {
    const requestNo = metadataString(log.metadata, 'requestNo')
      || (type === 'REQUEST' && !isTechnicalReference(log.resource.code) ? log.resource.code?.trim() : undefined)
    return requestNo ? `Mã phiếu: ${requestNo}` : undefined
  }

  if (type === 'FILE') {
    const requestNo = metadataString(log.metadata, 'requestNo')
    if (requestNo) return `Mã phiếu: ${requestNo}`
    return log.resource.name?.trim() ? `Tệp: ${log.resource.name.trim()}` : undefined
  }

  if (type === 'USER') {
    const code = !isTechnicalReference(log.resource.code) ? log.resource.code?.trim() : undefined
    if (!code) return undefined
    return code.includes('@') ? `Email: ${code}` : `Mã: ${code}`
  }

  if (!isTechnicalReference(log.resource.code)) {
    return `Mã: ${log.resource.code?.trim()}`
  }

  if (type === 'WORKSPACE_MODULE' && log.resource.id && !isTechnicalReference(log.resource.id)) {
    return `Phân hệ: ${auditObjectName('WORKSPACE_MODULE', log.resource.id)}`
  }

  if (!isTechnicalReference(log.resource.name)) {
    return `Tên: ${log.resource.name?.trim()}`
  }
  return undefined
}

function outcomeLabel(outcome: AuditOutcome): string {
  return outcome === 'SUCCESS' ? 'Thành công' : outcome === 'DENIED' ? 'Bị từ chối' : 'Thất bại'
}

function timeOnly(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value))
}

type AuditStatusTone = 'active' | 'inactive'
type AuditOperationMode = 'create' | 'update' | 'delete'
type AuditDiffChip = { raw: string; label: string }

type AuditChangeEntry =
  | {
      kind: 'scalar'
      fieldKey: string
      label: string
      before: string
      after: string
      beforeTone?: AuditStatusTone
      afterTone?: AuditStatusTone
    }
  | {
      kind: 'singleScalar'
      fieldKey: string
      label: string
      value: string
      tone?: AuditStatusTone
    }
  | {
      kind: 'arrayDiff'
      fieldKey: string
      label: string
      added: AuditDiffChip[]
      removed: AuditDiffChip[]
    }

function auditOperationMode(log: AuditLogRecord): AuditOperationMode {
  const operation = log.action.trim().toUpperCase().split('.').at(-1) ?? ''
  if (['ROLES_ADDED', 'ROLES_REMOVED', 'EMPLOYEE_LINKED', 'EMPLOYEE_UNLINKED', 'POSITIONS_ADDED', 'POSITIONS_DELETED'].includes(operation)) return 'update'
  if (operation === 'DELETED' || operation === 'REMOVED' || operation === 'VOIDED') return 'delete'
  if (operation === 'CREATED' || operation === 'DRAFT_CREATED' || operation === 'CLONED' || operation === 'DUPLICATED') {
    return 'create'
  }
  const hasBefore = Boolean(log.changes?.before && Object.keys(log.changes.before).length > 0)
  const hasAfter = Boolean(log.changes?.after && Object.keys(log.changes.after).length > 0)
  if (hasBefore && !hasAfter) return 'delete'
  if (!hasBefore && hasAfter) return 'create'
  return 'update'
}

function formatArrayDiffItem(fieldKey: string, value: string): string {
  if (fieldKey === 'permissionKeys' || fieldKey === 'permissions') return auditPermissionLabel(value)
  if (fieldKey === 'roles' || fieldKey === 'visibleToRoles') return formatRole(value)
  return value
}

function auditArrayItemLabel(log: AuditLogRecord, key: string, raw: string, side: 'before' | 'after'): string {
  const identities = log.changes?.references?.[side]?.[key]
  if (Array.isArray(identities)) {
    const identity = identities.find((item) => item.id === raw || item.code === raw)
    if (identity) return auditFieldValue({ references: { [side]: { [key]: identity } } }, key, side, raw)
  }
  let value: unknown = raw
  try { value = JSON.parse(raw) as unknown } catch { /* primitive value */ }
  return auditFieldValue(undefined, key, side, [value], (item) => formatArrayDiffItem(key, String(item)))
}

function normalizeArrayItems(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const unique = new Set(
    value
      .filter((item) => item !== undefined && item !== null && item !== '')
      .map((item) => typeof item === 'object' ? JSON.stringify(item) : String(item).trim())
      .filter(Boolean),
  )
  return [...unique].sort((left, right) => left.localeCompare(right))
}

function booleanStatusTone(key: string, value: unknown): AuditStatusTone | undefined {
  if ((key !== 'isActive' && key !== 'isEnabled') || typeof value !== 'boolean') return undefined
  return value ? 'active' : 'inactive'
}

function displayFieldValue(key: string, value: unknown): string {
  if ((key === 'isActive' || key === 'isEnabled') && typeof value === 'boolean') {
    return value ? 'Hoạt động' : 'Ngưng hoạt động'
  }
  return displayValue(value)
}

function displayValue(value: unknown): string {
  if (Array.isArray(value)) {
    const items = value
      .filter((item) => item !== undefined && item !== null && item !== '')
      .map((item) => String(item))
    return items.length ? items.join(', ') : 'Không có'
  }
  if (value && typeof value === 'object') return JSON.stringify(value)
  return auditValue(value)
}

function changeEntries(log: AuditLogRecord, mode: AuditOperationMode): AuditChangeEntry[] {
  if (mode === 'update' && ['FORM_DEFINITION', 'WORKFLOW_DEFINITION', 'DEFINITION_PACKAGE'].includes(log.resource.type)) {
    return definitionChangeDisplay(log).rows.map(row => ({
      kind: 'scalar', fieldKey: row.id, label: row.label, before: row.before, after: row.after,
    }))
  }
  const legacyPositionRemoval = log.action === 'DEPARTMENT.POSITIONS_DELETED' && !log.changes?.before
  const before = flattenAuditSnapshot(legacyPositionRemoval ? log.changes?.after ?? {} : log.changes?.before ?? {})
  const after = flattenAuditSnapshot(legacyPositionRemoval ? {} : log.changes?.after ?? {})
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  return keys.flatMap((key): AuditChangeEntry[] => {
    if (key === 'roles' && keys.includes('roleIds')) return []
    if (key === 'employeeCode' && keys.includes('employeeId')) return []
    const beforeValue = before[key]
    const afterValue = after[key]

    if (Array.isArray(beforeValue) || Array.isArray(afterValue)) {
      const beforeItems = normalizeArrayItems(beforeValue)
      const afterItems = normalizeArrayItems(afterValue)
      const beforeSet = new Set(beforeItems)
      const afterSet = new Set(afterItems)
      const added = afterItems
        .filter((item) => !beforeSet.has(item))
        .map((raw) => ({ raw, label: auditArrayItemLabel(log, key, raw, 'after') }))
      const removed = beforeItems
        .filter((item) => !afterSet.has(item))
        .map((raw) => ({ raw, label: formatArrayDiffItem(key, raw) }))
      if (added.length === 0 && removed.length === 0) return []
      return [{
        kind: 'arrayDiff',
        fieldKey: key,
        label: fieldLabels[key] ?? auditFieldLabel(key),
        added,
        removed,
      }]
    }

    if (mode === 'delete') {
      if (beforeValue === undefined) return []
      return [{
        kind: 'singleScalar',
        fieldKey: key,
        label: fieldLabels[key] ?? auditFieldLabel(key),
        value: auditFieldValue(log.changes, key, 'before', beforeValue, (value) => displayFieldValue(key, value)),
        tone: booleanStatusTone(key, beforeValue),
      }]
    }

    if (mode === 'create') {
      if (afterValue === undefined || afterValue === null || afterValue === '') return []
      return [{
        kind: 'singleScalar',
        fieldKey: key,
        label: fieldLabels[key] ?? auditFieldLabel(key),
        value: auditFieldValue(log.changes, key, 'after', afterValue, (value) => displayFieldValue(key, value)),
        tone: booleanStatusTone(key, afterValue),
      }]
    }

    const formattedBefore = auditFieldValue(log.changes, key, 'before', beforeValue, (value) => displayFieldValue(key, value))
    const formattedAfter = auditFieldValue(log.changes, key, 'after', afterValue, (value) => displayFieldValue(key, value))
    if (Object.is(beforeValue, afterValue)) return []
    return [{
      kind: 'scalar',
      fieldKey: key,
      label: fieldLabels[key] ?? auditFieldLabel(key),
      before: formattedBefore,
      after: formattedAfter,
      beforeTone: booleanStatusTone(key, beforeValue),
      afterTone: booleanStatusTone(key, afterValue),
    }]
  })
}

const metadataDetailLabels: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'reason', label: 'Lý do' },
  { key: 'comment', label: 'Ghi chú / Nhận xét' },
  { key: 'failureReason', label: 'Lý do thất bại' },
  { key: 'errorMessage', label: 'Chi tiết lỗi' },
  { key: 'attemptedEmail', label: 'Email yêu cầu' },
  { key: 'recipientEmail', label: 'Email người nhận' },
  { key: 'attemptCount', label: 'Số lần thử sai' },
  { key: 'retryAfterSeconds', label: 'Thời gian chờ gửi lại (giây)' },
  { key: 'requestNo', label: 'Mã phiếu' },
  { key: 'requestTitle', label: 'Tiêu đề phiếu' },
  { key: 'stepName', label: 'Bước xử lý' },
  { key: 'fromStatus', label: 'Trạng thái trước' },
  { key: 'toStatus', label: 'Trạng thái sau' },
  { key: 'reassignedToName', label: 'Người nhận bàn giao' },
  { key: 'newAssigneeName', label: 'Người xử lý mới' },
]

function businessMetadataEntries(log: AuditLogRecord): Array<{ label: string; value: string }> {
  const items: Array<{ label: string; value: string }> = []
  for (const field of metadataDetailLabels) {
    const raw = log.metadata?.[field.key]
    if (raw === undefined || raw === null || raw === '') continue
    const formatted = typeof raw === 'string' ? raw.trim() : displayValue(raw)
    if (!formatted || isTechnicalReference(formatted)) continue
    items.push({ label: field.label, value: formatted })
  }
  if (log.outcome !== 'SUCCESS' && !log.metadata?.failureReason && !log.metadata?.errorMessage) {
    items.push({ label: 'Lý do thất bại', value: 'Bản ghi này không lưu nguyên nhân thất bại.' })
  }
  return items
}

function normalizedIpAddress(value?: string): string {
  if (!value || value === 'unknown') return 'Không ghi nhận'
  if (value === '::1' || value === '::ffff:127.0.0.1') return '127.0.0.1 (Localhost)'
  return value.startsWith('::ffff:') ? value.slice('::ffff:'.length) : value
}

export function AuditLogCatalogPage() {
  const initialFilters: AuditFilters = (() => {
    const params = new URLSearchParams(window.location.search)
    const module = (params.get('module') ?? '') as AuditModuleFilter
    const rawOutcome = params.get('outcome')
    const outcome: AuditOutcome | undefined =
      rawOutcome === 'SUCCESS' || rawOutcome === 'FAILED' || rawOutcome === 'DENIED'
        ? rawOutcome
        : undefined
    return {
      ...emptyFilters,
      module,
      outcome,
    }
  })()
  const [items, setItems] = useState<AuditLogRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [hasError, setHasError] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [isFilterOpen, setIsFilterOpen] = useState(Boolean(initialFilters.module || initialFilters.outcome))
  const [filters, setFilters] = useState<AuditFilters>(initialFilters)
  const [openSelect, setOpenSelect] = useState<'module' | 'outcome' | null>(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<PageSize>(20)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [scrollTargetId, setScrollTargetId] = useState<string | null>(null)
  const [focusNotice, setFocusNotice] = useState('')
  const [copiedTechKey, setCopiedTechKey] = useState<string | null>(null)
  const [reloadVersion, setReloadVersion] = useState(0)
  const requestVersion = useRef(0)
  const pendingFocusId = useRef(new URLSearchParams(window.location.search).get('auditLogId'))
  const loadedRequestKey = useRef<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searchInput.trim() === search) return
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1) }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, search])

  useEffect(() => {
    function locateFromHistory() {
      pendingFocusId.current = new URLSearchParams(window.location.search).get('auditLogId')
      loadedRequestKey.current = null
      requestVersion.current += 1
      setHighlightedId(null)
      setScrollTargetId(null)
      setExpandedId(null)
      setFocusNotice('')
      if (!pendingFocusId.current) { setIsRefreshing(false); return }
      setIsRefreshing(true)
      setReloadVersion((value) => value + 1)
    }
    window.addEventListener('popstate', locateFromHistory)
    return () => window.removeEventListener('popstate', locateFromHistory)
  }, [])

  useEffect(() => {
    if (!scrollTargetId || isLoading || hasError) return
    const row = document.getElementById(`audit-log-${scrollTargetId}`)
    if (!row) return
    const frame = window.requestAnimationFrame(() => {
      row.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
      setHighlightedId(scrollTargetId)
      setScrollTargetId(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [scrollTargetId, isLoading, hasError, items])

  useEffect(() => {
    if (!highlightedId) return
    const timer = window.setTimeout(() => setHighlightedId(null), 2500)
    return () => window.clearTimeout(timer)
  }, [highlightedId])

  useEffect(() => {
    if (!focusNotice) return
    const timer = window.setTimeout(() => setFocusNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [focusNotice])

  const load = useCallback(async () => {
    const keyForPage = (value: number) => JSON.stringify([filters, search, value, pageSize, reloadVersion])
    if (loadedRequestKey.current === keyForPage(page) && !pendingFocusId.current) return
    const currentRequest = ++requestVersion.current
    const target = pendingFocusId.current
    const focusId = target && /^[a-f\d]{24}$/i.test(target) ? target : undefined
    if (target && !focusId) {
      pendingFocusId.current = null
      setFocusNotice('Liên kết nhật ký không hợp lệ.')
    }
    try {
      const result = await listAuditLogs({ ...filters, search, page, limit: pageSize, focusId })
      if (currentRequest !== requestVersion.current) return
      const nextTotalPages = Math.max(1, result.pagination.totalPages)
      const resolvedPage = result.pagination.page ?? page
      if (resolvedPage > nextTotalPages) {
        setPage(nextTotalPages)
        return
      }
      setItems(result.data)
      loadedRequestKey.current = keyForPage(resolvedPage)
      setPage(resolvedPage)
      setTotal(result.pagination.total)
      setTotalPages(nextTotalPages)
      setHasError(false)
      if (focusId) {
        pendingFocusId.current = null
        if (result.focus?.found && result.data.some((log) => log._id === focusId)) {
          setExpandedId(focusId)
          setScrollTargetId(focusId)
        } else {
          setFocusNotice('Không tìm thấy bản ghi nhật ký trong danh sách hiện tại.')
        }
      }
    } catch {
      if (currentRequest === requestVersion.current) setHasError(true)
    } finally {
      if (currentRequest === requestVersion.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [filters, page, pageSize, reloadVersion, search])

  // Đồng bộ danh sách với tiêu chí tra cứu và phân trang đang áp dụng.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load(); return () => { requestVersion.current += 1 } }, [load])

  const activeFilterCount = Number(Boolean(filters.module)) + Number(Boolean(filters.outcome))
    + Number(Boolean(filters.startDate)) + Number(Boolean(filters.endDate))
  const rangeStart = total ? (page - 1) * pageSize + 1 : 0
  const rangeEnd = Math.min(page * pageSize, total)

  function cancelPendingFocus() {
    const hadPendingFocus = Boolean(pendingFocusId.current)
    pendingFocusId.current = null
    loadedRequestKey.current = null
    // Typing does not necessarily change the trimmed query. Keep its in-flight
    // list response valid; only replace a pending deep-link request immediately.
    if (hadPendingFocus) {
      requestVersion.current += 1
      setReloadVersion((value) => value + 1)
    }
    setIsRefreshing(false)
    setHighlightedId(null)
    setScrollTargetId(null)
    setFocusNotice('')
  }

  function changePage(value: number) {
    cancelPendingFocus()
    setPage(value)
  }

  function updateFilters(patch: Partial<AuditFilters>) {
    cancelPendingFocus()
    setFilters((current) => ({ ...current, ...patch }))
    setPage(1)
    setExpandedId(null)
  }

  function resetFilters() {
    cancelPendingFocus()
    setFilters(emptyFilters)
    setOpenSelect(null)
    setPage(1)
    setExpandedId(null)
  }

  function refresh() {
    cancelPendingFocus()
    setIsRefreshing(true)
    setOpenSelect(null)
    setCopiedTechKey(null)
    setReloadVersion((value) => value + 1)
  }

  async function copyTechValue(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedTechKey(key)
      window.setTimeout(() => setCopiedTechKey((current) => current === key ? null : current), 1500)
    } catch {
      setCopiedTechKey(null)
    }
  }

  if (isLoading) return <LoadingState />
  if (hasError) return <ErrorState onRetry={() => { setIsLoading(true); setHasError(false); setReloadVersion((value) => value + 1) }} />

  return <>
    <SurfaceCard className="admin-section audit-log-catalog">
      <ListToolbar><div className="catalog-toolbar-main">
        <div className="catalog-search-row">
          <label className="catalog-search"><span>Tìm kiếm</span><span className="catalog-search-input"><input ref={searchRef} value={searchInput} onChange={(event) => { cancelPendingFocus(); setSearchInput(event.target.value) }} placeholder="Người thực hiện, hành động hoặc đối tượng" />{searchInput && <button className="clear-search-button" type="button" aria-label="Xóa nội dung tìm kiếm" onClick={() => { cancelPendingFocus(); setSearchInput(''); setSearch(''); setPage(1); searchRef.current?.focus() }}>×</button>}</span></label>
          <button className={isFilterOpen ? 'secondary-button filter-trigger is-active' : 'secondary-button filter-trigger'} type="button" aria-expanded={isFilterOpen} onClick={() => { setIsFilterOpen((open) => !open); setOpenSelect(null) }}><svg className="filter-trigger-icon" viewBox="0 0 16 16" aria-hidden="true"><path d={isFilterOpen ? 'm4 10 4-4 4 4' : 'M2.5 3.25h11L9.25 8v3.5L6.75 13V8L2.5 3.25Z'} /></svg><span>{isFilterOpen ? 'Ẩn bộ lọc' : 'Bộ lọc'}</span>{activeFilterCount > 0 && <span className="filter-count-badge">{activeFilterCount}</span>}</button>
          <button className="secondary-button catalog-refresh-button" type="button" disabled={isRefreshing} onClick={refresh}><span className={isRefreshing ? 'refresh-icon is-spinning' : 'refresh-icon'}>↻</span>{isRefreshing ? 'Đang làm mới...' : 'Làm mới'}</button>
          <ClearFiltersButton activeFilterCount={activeFilterCount} onClear={resetFilters} />
        </div>
        <AdvancedFilterPanel id="audit-log-filters" label="Bộ lọc nhật ký hệ thống" isOpen={isFilterOpen}><div className="advanced-filter-content audit-log-filter-content"><div className="advanced-filter-fields">
          <label><span>Phân hệ</span><FilterSelect ariaLabel="Lọc theo phân hệ" value={filters.module ?? ''} options={moduleOptions} onChange={(value) => updateFilters({ module: value as AuditModuleFilter | '' })} isOpen={openSelect === 'module'} onOpenChange={(open) => setOpenSelect(open ? 'module' : null)} /></label>
          <label><span>Kết quả</span><FilterSelect ariaLabel="Lọc theo kết quả" value={filters.outcome ?? ''} options={outcomeOptions} onChange={(value) => updateFilters({ outcome: value ? value as AuditOutcome : undefined })} isOpen={openSelect === 'outcome'} onOpenChange={(open) => setOpenSelect(open ? 'outcome' : null)} /></label>
          <label><span>Từ ngày</span><DatePicker ariaLabel="Từ ngày" value={filters.startDate} maxDate={filters.endDate} onChange={(value) => updateFilters({ startDate: value ?? '' })} /></label>
          <label><span>Đến ngày</span><DatePicker ariaLabel="Đến ngày" value={filters.endDate} minDate={filters.startDate} onChange={(value) => updateFilters({ endDate: value ?? '' })} /></label>
        </div></div></AdvancedFilterPanel>
      </div></ListToolbar>
      <DataTable className="audit-log-table" layout="auditLog"><thead><tr><th>Thời gian</th><th>Nội dung nhật ký</th><th className="data-table-center">Kết quả</th><th>Phân hệ</th><th className="data-table-center">Chi tiết</th></tr></thead><tbody>
        {items.length === 0 ? <EmptyTableRow colSpan={5} message="Không có nhật ký phù hợp với điều kiện tra cứu." /> : items.map((log) => {
          const isExpanded = expandedId === log._id
          const operationMode = auditOperationMode(log)
          const changes = changeEntries(log, operationMode)
          const businessDetails = businessMetadataEntries(log)
          const definitionSummary = operationMode === 'update' && ['FORM_DEFINITION', 'WORKFLOW_DEFINITION', 'DEFINITION_PACKAGE'].includes(log.resource.type)
            ? definitionChangeDisplay(log).summary
            : ''
          const sentenceParts = formatAuditSentenceParts({
            action: log.action,
            resourceType: log.resource.type,
            resourceName: resourceName(log),
            resourceCode: log.resource.code,
            metadata: log.metadata,
            actor: log.actor,
          })
          const hasBusinessSection = changes.length > 0 || businessDetails.length > 0
          const changeSectionTitle = operationMode === 'delete' && changes.length > 0
            ? (businessDetails.length > 0 ? 'Chi tiết nghiệp vụ & dữ liệu trước khi xóa' : 'Dữ liệu trước khi xóa')
            : operationMode === 'create' && changes.length > 0
              ? (businessDetails.length > 0 ? 'Chi tiết nghiệp vụ & dữ liệu được tạo' : 'Dữ liệu được tạo')
              : 'Chi tiết nghiệp vụ & dữ liệu thay đổi'
          const module = auditModuleLabel(log.action, log.resource.type)
          const reference = resourceReference(log)
          const internalResourceId = log.resource.id && log.resource.id !== 'unknown' ? log.resource.id : undefined
          const stepKey = metadataString(log.metadata, 'stepKey')
          const endpoint = log.context?.method && log.context.path ? `${log.context.method} ${log.context.path}` : 'Tác vụ nội bộ'
          const requestCopyKey = `${log._id}:requestId`
          const resourceCopyKey = `${log._id}:resourceId`
          return <Fragment key={log._id}><tr id={`audit-log-${log._id}`} className={`audit-log-row${isExpanded ? ' is-expanded' : ''}${highlightedId === log._id ? ' is-highlighted' : ''}`}><td><strong>{formatDate(log.occurredAt)}</strong><small className="data-table-secondary">{timeOnly(log.occurredAt)}</small></td><td><div className="audit-log-entry"><p className="audit-log-entry-sentence">{sentenceParts.actor ? <>{sentenceParts.prefix}<strong>{sentenceParts.actor}</strong>{sentenceParts.suffix}</> : sentenceParts.suffix}</p>{definitionSummary && <p className="audit-log-entry-summary">Thay đổi: {definitionSummary}</p>}<div><span className="audit-log-action-code">{log.action}</span>{reference && <><span aria-hidden="true">·</span><span>{reference}</span></>}</div></div></td><td className="data-table-center"><span className={`audit-outcome-badge audit-outcome-${log.outcome.toLowerCase()}`}>{outcomeLabel(log.outcome)}</span></td><td><span className="audit-module-tag">{module}</span></td><td className="data-table-center"><button className="audit-log-detail-toggle" type="button" aria-expanded={isExpanded} onClick={() => setExpandedId(isExpanded ? null : log._id)}><span>{isExpanded ? 'Thu gọn' : 'Xem'}</span>{isExpanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}</button></td></tr>
            {isExpanded && <tr className="audit-log-detail-row"><td colSpan={5}><div className="audit-log-detail-panel">
              {hasBusinessSection && (
                <div className="audit-log-change-list">
                  <h3>{changeSectionTitle}{changes.length > 0 && <span className="audit-log-change-count">{changes.length} thay đổi</span>}</h3>
                  {businessDetails.map((detail) => (
                    <div className="audit-log-business-item" key={detail.label}>
                      <strong>{detail.label}</strong>
                      <span>{detail.value}</span>
                    </div>
                  ))}
                  {changes.length > 0 && <div className="audit-log-change-scroll" role="region" aria-label="Dữ liệu thay đổi" tabIndex={0}>{changes.map((change) => (
                    change.kind === 'arrayDiff' ? (
                      <div className="audit-log-change-item is-array-diff" key={change.fieldKey}>
                        <strong>{change.label}</strong>
                        <div className="audit-log-diff-values">
                          {change.removed.length > 0 && (
                            <div className="audit-diff-group">
                              <span className="audit-diff-prefix is-removed">- Bỏ:</span>
                              {change.removed.map((item) => (
                                <span className="audit-diff-badge is-removed" key={`rm-${item.raw}`} title={item.raw !== item.label ? item.raw : undefined}>{item.label}</span>
                              ))}
                            </div>
                          )}
                          {change.added.length > 0 && (
                            <div className="audit-diff-group">
                              <span className="audit-diff-prefix is-added">+ Thêm:</span>
                              {change.added.map((item) => (
                                <span className="audit-diff-badge is-added" key={`add-${item.raw}`} title={item.raw !== item.label ? item.raw : undefined}>{item.label}</span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : change.kind === 'singleScalar' ? (
                      <div className="audit-log-change-item is-single-value" key={change.fieldKey}>
                        <strong>{change.label}</strong>
                        <span className={change.tone ? `is-tone-${change.tone}` : undefined}>{change.value}</span>
                      </div>
                    ) : (
                      <div className="audit-log-change-item" key={change.fieldKey}>
                        <strong>{change.label}</strong>
                        <span className={change.beforeTone ? `is-tone-${change.beforeTone}` : undefined}>{change.before}</span>
                        <span aria-hidden="true">→</span>
                        <span className={change.afterTone ? `is-tone-${change.afterTone}` : undefined}>{change.after}</span>
                      </div>
                    )
                  ))}</div>}
                </div>
              )}
              <div className={hasBusinessSection ? 'audit-log-detail-meta has-divider' : 'audit-log-detail-meta'}>
                <div><span>Người thực hiện</span><strong>{auditPerformerLabel({ actor: log.actor, metadata: log.metadata }) || '—'}</strong></div>
                <div><span>Mã yêu cầu truy vết (Request ID)</span><div className="audit-log-copy-value"><code className="audit-log-tech-value">{log.requestId}</code><button type="button" aria-label="Sao chép mã yêu cầu truy vết" title={copiedTechKey === requestCopyKey ? 'Đã sao chép' : 'Sao chép'} onClick={() => void copyTechValue(requestCopyKey, log.requestId)}>{copiedTechKey === requestCopyKey ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}</button></div></div>
                <div><span>Địa chỉ IP</span><code className="audit-log-tech-value">{normalizedIpAddress(log.context?.ipAddress)}</code></div>
                <div><span>Đường dẫn API (Endpoint)</span><code className="audit-log-tech-value">{endpoint}</code></div>
                {internalResourceId && <div><span>ID đối tượng nội bộ</span><div className="audit-log-copy-value"><code className="audit-log-tech-value">{internalResourceId}</code><button type="button" aria-label="Sao chép ID đối tượng nội bộ" title={copiedTechKey === resourceCopyKey ? 'Đã sao chép' : 'Sao chép'} onClick={() => void copyTechValue(resourceCopyKey, internalResourceId)}>{copiedTechKey === resourceCopyKey ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}</button></div></div>}
                {log.changes?.references && <div><span>Định danh tham chiếu (kỹ thuật)</span><details><summary>Xem ObjectId trước/sau</summary>{(['before', 'after'] as const).map((side) => <div key={side}><strong>{side === 'before' ? 'Trước' : 'Sau'}</strong>{Object.entries(log.changes?.references?.[side] ?? {}).map(([path, value]) => <div key={path}><span>{auditFieldLabel(path)}</span><code className="audit-log-tech-value">{(Array.isArray(value) ? value : value ? [value] : []).map((item) => item.id).join(', ') || 'Không có'}</code></div>)}</div>)}</details></div>}
                {stepKey && <div><span>Mã bước xử lý (stepKey)</span><code className="audit-log-tech-value">{stepKey}</code></div>}
              </div>
            </div></td></tr>}
          </Fragment>
        })}
      </tbody></DataTable>
      <TablePagination currentPage={page} totalPages={totalPages} onPrevious={() => changePage(Math.max(1, page - 1))} onNext={() => changePage(Math.min(totalPages, page + 1))} onPageChange={changePage} rangeLabel={`${rangeStart}–${rangeEnd} trên ${total} nhật ký`} pageSize={pageSize} pageSizes={pageSizes} onPageSizeChange={(value) => { cancelPendingFocus(); setPageSize(value as PageSize); setPage(1) }} />
    </SurfaceCard>
    {focusNotice && <div className="toast-message toast-error" role="alert">{focusNotice}</div>}
  </>
}
