import type { RequestStatus } from '../types/erp'
import type { ApprovalTaskStatus, DefinitionStatus } from '../types/workflow'
import { workflowStatusClass, workflowStatusLabel, type WorkflowEntityStatus } from '../utils/workflow-status'

interface StatusBadgeProps {
  status: RequestStatus
  label?: string
}

export function RequestStatusBadge({ status, label }: StatusBadgeProps) {
  const displayLabel = status === 'IN_PROGRESS' && label?.trim() ? label.trim() : undefined
  return <WorkflowEntityStatusBadge status={status} label={displayLabel} requestStatus />
}

function WorkflowEntityStatusBadge({ status, label, requestStatus = false }: { status: WorkflowEntityStatus; label?: string; requestStatus?: boolean }) {
  const displayText = label ?? workflowStatusLabel(status)
  return <span className={`status-badge ${workflowStatusClass(status)}${requestStatus ? ' request-status-badge' : ''}`} title={displayText}>{displayText}</span>
}

export function DefinitionStatusBadge({ status }: { status: DefinitionStatus }) {
  return <WorkflowEntityStatusBadge status={status} />
}

export function ApprovalTaskStatusBadge({ status, isOverdue = false, label }: { status: ApprovalTaskStatus; isOverdue?: boolean; label?: string }) {
  if (status === 'PENDING' && isOverdue) {
    return <span className="status-badge status-overdue" title="Quá hạn">Quá hạn</span>
  }
  const normalizedStatus: WorkflowEntityStatus = status === 'PENDING' ? 'IN_PROGRESS' : status
  return <WorkflowEntityStatusBadge status={normalizedStatus} label={label} />
}

export function ActivityStatusBadge({ isActive }: { isActive: boolean }) {
  return (
    <span className={isActive ? 'status-badge account-status-active' : 'status-badge account-status-inactive'}>
      {isActive ? 'Hoạt động' : 'Ngưng hoạt động'}
    </span>
  )
}

export function EmployeeStatusBadge({ isActive }: { isActive: boolean }) {
  return <span className={isActive ? 'status-badge employee-status-active' : 'status-badge employee-status-inactive'}>{isActive ? 'Hoạt động' : 'Ngưng hoạt động'}</span>
}
