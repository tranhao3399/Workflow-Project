import type { ApprovalActorSnapshot, ApprovalHistory, WorkflowDefinitionSnapshot } from '../types/workflow'
import { normalizeWorkflowText } from './workflow-display'

export type RequestTimelineTone = 'neutral' | 'info' | 'warning' | 'success' | 'danger'

export interface RequestTimelineDisplayItem {
  id: string
  raw: ApprovalHistory
  actorLabel: string
  actionLabel: string
  summary: string
  stepName?: string
  revisionBadge?: string
  commentLabel?: string
  comment?: string
  tone: RequestTimelineTone
  isCompletedSuccess: boolean
  occurredAt: string
}

export interface BuildRequestTimelineOptions {
  currentUserId: string
  workflowSnapshot?: WorkflowDefinitionSnapshot
  currentStepKey?: string
  currentStepName?: string
}

const hiddenTimelineActions = new Set<string>([
  'COMMENTED',
  'ASSIGNED',
  'AUTO_SKIPPED',
  'CONDITION_EVALUATED',
  'ACTION_EXECUTED',
])

function isActorSnapshot(value: unknown): value is ApprovalActorSnapshot {
  return typeof value === 'object' && value !== null && 'fullName' in value
}

function formatPerson(
  userId: string | undefined,
  snapshot: ApprovalActorSnapshot | undefined,
  currentUserId: string,
): string {
  if (userId && userId === currentUserId) return 'Bạn'
  if (snapshot?.fullName) {
    return snapshot.employeeCode ? `${snapshot.fullName} (${snapshot.employeeCode})` : snapshot.fullName
  }
  return userId ? 'Người dùng hệ thống' : 'Hệ thống'
}

function revisionRoundOf(item: ApprovalHistory): number | undefined {
  if (typeof item.revisionRound === 'number') return item.revisionRound
  const metadataRound = item.metadata?.revisionRound
  return typeof metadataRound === 'number' ? metadataRound : undefined
}

function isTimelineVisible(item: ApprovalHistory): boolean {
  if (hiddenTimelineActions.has(item.action)) return false
  // BR-APR-03: task-level CANCELLED closes sibling pending approval tasks, not the request itself.
  if (item.action === 'CANCELLED' && Boolean(item.taskId)) return false
  return true
}

function buildStepNamesByKey(workflowSnapshot?: WorkflowDefinitionSnapshot): Map<string, string> {
  const stepNamesByKey = new Map<string, string>()
  for (const step of workflowSnapshot?.steps ?? []) {
    if (step.stepKey && step.name) {
      stepNamesByKey.set(step.stepKey.toUpperCase(), step.name)
    }
  }
  return stepNamesByKey
}

/**
 * Resolves the human-readable workflow step name for a history entry.
 */
export function resolveHistoryStepName(
  item: ApprovalHistory,
  options: Pick<BuildRequestTimelineOptions, 'workflowSnapshot' | 'currentStepKey' | 'currentStepName'>,
  stepNamesByKey: ReadonlyMap<string, string> = buildStepNamesByKey(options.workflowSnapshot),
): string | undefined {
  const metadataStepName = item.metadata?.stepName
  if (typeof metadataStepName === 'string' && metadataStepName.trim()) {
    return normalizeWorkflowText(metadataStepName)
  }
  if (!item.stepKey) return undefined
  return normalizeWorkflowText(
    stepNamesByKey.get(item.stepKey.toUpperCase())
    ?? (item.stepKey === options.currentStepKey ? options.currentStepName : undefined)
    ?? item.stepKey
  )
}

/**
 * Maps raw approval_histories audit documents into concise business milestones for end-user display.
 */
export function buildRequestTimeline(
  entries: readonly ApprovalHistory[],
  options: BuildRequestTimelineOptions,
): RequestTimelineDisplayItem[] {
  const stepNamesByKey = buildStepNamesByKey(options.workflowSnapshot)

  const resolveStepName = (item: ApprovalHistory) => resolveHistoryStepName(item, options, stepNamesByKey)

  const hasRejectionAction = entries.some((entry) => entry.action === 'REJECTED')
  const timeline: RequestTimelineDisplayItem[] = []
  let mergedSubmitId: string | null = null
  for (let index = 0; index < entries.length; index += 1) {
    const item = entries[index]
    if (!isTimelineVisible(item)) continue

    if (item.action === 'CREATED') {
      const next = entries[index + 1]
      const sameActor = Boolean(item.actorUserId && next?.actorUserId === item.actorUserId)
      const createdAtMs = new Date(item.occurredAt).getTime()
      const submittedAtMs = next ? new Date(next.occurredAt).getTime() : Number.NaN
      const isDirectSubmitBurst =
        next?.action === 'SUBMITTED'
        && sameActor
        && Number.isFinite(createdAtMs)
        && Number.isFinite(submittedAtMs)
        && Math.abs(submittedAtMs - createdAtMs) <= 5000
      if (isDirectSubmitBurst) {
        mergedSubmitId = next._id
        continue
      }
    }

    const actor = formatPerson(item.actorUserId, item.actorSnapshot, options.currentUserId)
    const comment = item.comment?.trim() || undefined
    let actorLabel = actor
    let actionLabel = 'đã cập nhật phiếu'
    let stepName: string | undefined
    let revisionBadge: string | undefined
    let commentLabel: string | undefined
    let tone: RequestTimelineTone = 'info'
    let isCompletedSuccess = false

    switch (item.action) {
      case 'CREATED':
        actionLabel = 'đã tạo phiếu nháp'
        tone = 'neutral'
        break
      case 'SUBMITTED': {
        const createdOnSubmit = item.metadata?.createdOnSubmit === true || mergedSubmitId === item._id
        actionLabel = createdOnSubmit
          ? 'đã tạo và gửi phiếu phê duyệt'
          : 'đã gửi phiếu phê duyệt'
        tone = 'info'
        break
      }
      case 'RESUBMITTED': {
        const round = revisionRoundOf(item)
        actionLabel = 'đã cập nhật và gửi lại phiếu'
        if (round !== undefined && round >= 1) {
          revisionBadge = `Bổ sung lần ${round}`
        }
        tone = 'info'
        break
      }
      case 'APPROVED':
        actionLabel = 'đã phê duyệt'
        stepName = resolveStepName(item)
        commentLabel = 'Ghi chú'
        tone = 'success'
        break
      case 'REJECTED':
        actionLabel = 'đã từ chối'
        stepName = resolveStepName(item)
        commentLabel = 'Lý do'
        tone = 'danger'
        break
      case 'REVISION_REQUESTED':
        actionLabel = 'đã yêu cầu bổ sung'
        stepName = resolveStepName(item)
        commentLabel = 'Lý do'
        tone = 'warning'
        break
      case 'REASSIGNED': {
        const targetUserId = typeof item.metadata?.newAssigneeUserId === 'string'
          ? item.metadata.newAssigneeUserId
          : undefined
        const targetSnapshot = isActorSnapshot(item.metadata?.newAssigneeSnapshot)
          ? item.metadata.newAssigneeSnapshot
          : undefined
        const targetLabel = targetUserId === options.currentUserId
          ? 'bạn'
          : targetSnapshot?.fullName
            ? formatPerson(targetUserId, targetSnapshot, options.currentUserId)
            : undefined
        actionLabel = targetLabel
          ? `đã chuyển giao phê duyệt cho ${targetLabel}`
          : 'đã chuyển giao phê duyệt'
        stepName = resolveStepName(item)
        commentLabel = 'Lý do'
        tone = 'info'
        break
      }
      case 'CANCELLED':
        actionLabel = 'đã hủy phiếu'
        commentLabel = 'Lý do'
        tone = 'danger'
        break
      case 'VOIDED':
        actionLabel = 'đã vô hiệu hóa phiếu'
        commentLabel = 'Lý do'
        tone = 'danger'
        break
      case 'COMPLETED': {
        const endResult = (
          typeof item.metadata?.endResult === 'string' ? item.metadata.endResult : item.toStatus
        )?.toUpperCase()
        if (endResult === 'APPROVED') {
          actorLabel = 'Phiếu'
          actionLabel = 'đã được phê duyệt hoàn tất'
          tone = 'success'
          isCompletedSuccess = true
        } else if (endResult === 'REJECTED') {
          if (hasRejectionAction) continue
          actorLabel = 'Phiếu'
          actionLabel = 'đã bị từ chối'
          tone = 'danger'
        } else {
          actorLabel = 'Quy trình xử lý phiếu'
          actionLabel = 'đã hoàn tất'
          tone = 'success'
          isCompletedSuccess = true
        }
        break
      }
      default:
        break
    }

    const summary = actionLabel ? `${actorLabel} ${actionLabel}` : actorLabel

    timeline.push({
      id: item._id,
      raw: item,
      actorLabel,
      actionLabel,
      summary,
      stepName,
      revisionBadge,
      commentLabel,
      comment,
      tone,
      isCompletedSuccess,
      occurredAt: item.occurredAt,
    })
  }
  return timeline.reverse()
}
