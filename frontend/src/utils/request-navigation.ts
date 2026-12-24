import type { ApprovalTask, Request as RequestRecord } from '../types/workflow'

export type RequestDetailContext = 'requester' | 'approver' | 'monitoring' | 'standalone'

/** List access includes both current permissions and enabled workspace modules. */
export interface RequestNavigationAccess {
  own: boolean
  approval: boolean
  monitoring: boolean
  monitorAll: boolean
}

export function isCurrentAssignedTask(request: RequestRecord, task: ApprovalTask | null, userId: string): boolean {
  return Boolean(request.status === 'IN_PROGRESS'
    && task?.requestId === request.id
    && task.status === 'PENDING'
    && task.assigneeUserId === userId
    && (!request.currentApprovalTaskId || task.id === request.currentApprovalTaskId))
}

export function resolveRequestNavigation(
  request: RequestRecord,
  task: ApprovalTask | null,
  userId: string,
  access: RequestNavigationAccess,
  inMonitoringScope = false,
): RequestDetailContext {
  const actions = request.availableActions
  const taskActions = task?.availableActions
  const canAct = isCurrentAssignedTask(request, task, userId) && Boolean(
    (actions.canApprove && taskActions?.canApprove)
    || (actions.canReject && taskActions?.canReject)
    || (actions.canRequestRevision && taskActions?.canRequestRevision)
    || ((actions.canReassign ?? true) && taskActions?.canReassign),
  )
  if (access.approval && canAct) return 'approver'
  if (access.own && request.requesterUserId === userId) return 'requester'
  if (access.monitoring && inMonitoringScope && request.status !== 'DRAFT') return 'monitoring'
  return 'standalone'
}
