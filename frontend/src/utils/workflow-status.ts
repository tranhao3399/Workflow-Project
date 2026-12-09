import {
  requestStatuses,
  type ApprovalTaskStatus,
  type DefinitionStatus,
  type FileScanStatus,
  type FileStatus,
  type RequestStatus,
} from '../types/workflow'

export type WorkflowEntityStatus = DefinitionStatus | RequestStatus | ApprovalTaskStatus | FileStatus | FileScanStatus
export type DefinitionStatusFilterValue = DefinitionStatus | 'ALL' | ''

const labels: Record<WorkflowEntityStatus, string> = {
  DRAFT: 'Nháp',
  PUBLISHED: 'Đã phát hành',
  INACTIVE: 'Ngưng hoạt động',
  ARCHIVED: 'Đã lưu trữ',
  IN_PROGRESS: 'Đang xử lý',
  REVISION_REQUESTED: 'Yêu cầu bổ sung',
  APPROVED: 'Đã phê duyệt',
  REJECTED: 'Đã từ chối',
  CANCELLED: 'Đã hủy',
  VOIDED: 'Đã vô hiệu hóa',
  PENDING: 'Đang xử lý',
  SKIPPED: 'Đã bỏ qua',
  EXPIRED: 'Quá hạn',
  TEMPORARY: 'Tạm thời',
  ATTACHED: 'Đã đính kèm',
  DELETED: 'Đã xóa',
  CLEAN: 'An toàn',
  INFECTED: 'Phát hiện nguy cơ',
  FAILED: 'Kiểm tra thất bại',
}

export function workflowStatusLabel(status: WorkflowEntityStatus): string {
  return labels[status]
}

export function workflowStatusClass(status: WorkflowEntityStatus): string {
  const normalized = status === 'PENDING' ? 'IN_PROGRESS' : status
  return `status-${normalized.toLowerCase()}`
}

export function buildRequestStatusFilterOptions(): Array<{ value: string; label: string }> {
  return [
    { value: '', label: 'Tất cả trạng thái' },
    ...requestStatuses
      .filter((status) => status !== 'VOIDED' && status !== 'CANCELLED')
      .map((status) => ({ value: status, label: workflowStatusLabel(status) })),
  ]
}

export function buildDefinitionStatusFilterOptions(): Array<{ value: DefinitionStatusFilterValue; label: string }> {
  return [
    { value: '', label: 'Hiện hành' },
    { value: 'PUBLISHED', label: workflowStatusLabel('PUBLISHED') },
    { value: 'DRAFT', label: workflowStatusLabel('DRAFT') },
    { value: 'ARCHIVED', label: workflowStatusLabel('ARCHIVED') },
    { value: 'ALL', label: 'Tất cả trạng thái' },
  ]
}
