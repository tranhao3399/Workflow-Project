import { requestStatus, type ApprovalHistory, type Request } from '../types/workflow'
import { normalizeWorkflowText } from './workflow-display'

export interface ProgressStepItem {
  key: string
  label: string
  sublabel?: string
  state: 'done' | 'current' | 'warning' | 'danger' | 'pending' | 'skipped' | 'ended'
}

export function orderedRequestHistory(history: readonly ApprovalHistory[]): ApprovalHistory[] {
  return [...history].sort((left, right) => left.sequenceNo - right.sequenceNo
    || new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime())
}

function conditionResult(
  request: Request,
  step: NonNullable<Request['workflowSnapshot']>['steps'][number],
  evaluated: ReadonlyMap<string, boolean>,
  approvalOutcome?: 'APPROVED' | 'REJECTED',
): boolean | undefined {
  if (evaluated.has(step.stepKey)) return evaluated.get(step.stepKey)
  const condition = step.condition
  if (!condition || request.status === requestStatus.draft) return undefined
  const actual = condition.source === 'FORM_FIELD'
    ? request.formData?.[condition.fieldKey]
    : condition.source === 'REQUESTER_ATTRIBUTE'
      ? (request.requesterSnapshot as unknown as Record<string, unknown>)?.[condition.fieldKey]
      : condition.source === 'APPROVAL_OUTCOME' && condition.fieldKey === 'decision'
        ? approvalOutcome
        : undefined
  if (actual === undefined) return undefined
  const target = condition.value
  if (condition.operator === 'EQUALS') return equalConditionValues(actual, target)
  if (condition.operator === 'NOT_EQUALS') return !equalConditionValues(actual, target)
  if (condition.operator === 'IN') {
    if (!Array.isArray(target)) return undefined
    return (Array.isArray(actual) ? actual : [actual]).some((value) => target.some((candidate) => equalConditionValues(value, candidate)))
  }
  // Match backend comparisons: do not coerce strings, booleans or null into numbers.
  if ((typeof actual !== 'number' && typeof actual !== 'string') || typeof target !== typeof actual) return false
  const left = actual as number | string
  const right = target as number | string
  if (typeof left === 'number' && (!Number.isFinite(left) || !Number.isFinite(right))) return false
  if (condition.operator === 'GREATER_THAN') return left > right
  if (condition.operator === 'GREATER_THAN_OR_EQUALS') return left >= right
  if (condition.operator === 'LESS_THAN') return left < right
  if (condition.operator === 'LESS_THAN_OR_EQUALS') return left <= right
  return undefined
}

function equalConditionValues(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => equalConditionValues(value, right[index]))
  }
  return left === right && (left === null || ['string', 'boolean'].includes(typeof left) || (typeof left === 'number' && Number.isFinite(left)))
}

/** Presentation of recorded progress; this does not execute or modify workflow routing. */
export function buildWorkflowProgressSteps(
  request: Request,
  history: readonly ApprovalHistory[],
  currentApproverLabel?: string,
): ProgressStepItem[] {
  const orderedHistory = orderedRequestHistory(history)
  const lastRestart = orderedHistory.findLastIndex((entry) =>
    entry.action === 'RESUBMITTED' && entry.metadata?.routingRestarted === true,
  )
  const entries = orderedHistory.slice(lastRestart + 1)
  const workflowSteps = request.workflowSnapshot?.steps ?? []
  const stepByKey = new Map(workflowSteps.map((step) => [step.stepKey, step]))
  const evaluated = new Map<string, boolean>()
  const lastDecision = new Map<string, ApprovalHistory['action']>()
  const visited = new Set<string>()
  for (const item of entries) {
    if (!item.stepKey) continue
    // Discussion alone is not evidence that an approval step was executed.
    if (item.action !== 'COMMENTED') visited.add(item.stepKey)
    if (item.action === 'CONDITION_EVALUATED' && typeof item.metadata?.result === 'boolean') evaluated.set(item.stepKey, item.metadata.result)
    if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'AUTO_SKIPPED'].includes(item.action)) lastDecision.set(item.stepKey, item.action)
  }
  const revisionStep = [...entries].reverse().find((item) => item.action === 'REVISION_REQUESTED')?.stepKey
    ?? request.currentStepKey
  const rejectionStep = [...entries].reverse().find((item) => item.action === 'REJECTED')?.stepKey
    ?? request.currentStepKey
  const terminal = request.status === requestStatus.approved || request.status === requestStatus.rejected
  const ordered: Array<{ stepKey: string; name: string }> = []
  const seen = new Set<string>()
  let undetermined = false
  let outcome: 'APPROVED' | 'REJECTED' | undefined
  let cursor = request.workflowSnapshot?.startStepKey
  for (let guard = 0; guard < workflowSteps.length && cursor; guard += 1) {
    if (seen.has(cursor)) break
    seen.add(cursor)
    const step = stepByKey.get(cursor)
    if (!step) break
    if (step.type === 'APPROVAL') {
      ordered.push({ stepKey: step.stepKey, name: step.name || step.stepKey })
      const decision = lastDecision.get(step.stepKey)
      if (decision === 'APPROVED' || decision === 'REJECTED') outcome = decision
      cursor = decision === 'REJECTED'
        ? step.onRejectStepKey ?? step.onNextStepKey
        : step.onNextStepKey ?? step.onApproveStepKey
    } else if (step.type === 'CONDITION') {
      const result = conditionResult(request, step, evaluated, outcome)
      if (result === undefined) {
        if (step.onTrueStepKey && step.onTrueStepKey === step.onFalseStepKey) cursor = step.onTrueStepKey
        else { undetermined = true; break }
      } else cursor = result ? step.onTrueStepKey : step.onFalseStepKey
    } else if (step.type === 'END') break
    else cursor = step.onNextStepKey
  }
  // Include recorded non-default branches and legacy history even without a full snapshot.
  for (const item of entries) {
    if (!item.stepKey || seen.has(item.stepKey)) continue
    const step = stepByKey.get(item.stepKey)
    if (step?.type === 'APPROVAL' || ['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(item.action)) {
      seen.add(item.stepKey)
      const historicalName = typeof item.metadata?.stepName === 'string' ? item.metadata.stepName : undefined
      ordered.push({ stepKey: item.stepKey, name: historicalName || step?.name || item.stepKey })
    }
  }
  const active = request.currentStepKey ? stepByKey.get(request.currentStepKey) : undefined
  if (active?.type === 'APPROVAL' && !seen.has(active.stepKey)) ordered.push({ stepKey: active.stepKey, name: active.name || active.stepKey })
  const draft = request.status === requestStatus.draft
  const steps: ProgressStepItem[] = [{ key: '__SUBMIT__', label: 'Tạo & gửi phiếu', state: draft ? 'current' : 'done', ...(draft ? { sublabel: 'Bản nháp' } : {}) }]
  for (const approval of ordered) {
    // A closed request shows actual participation, not future steps on a hypothetical path.
    if (terminal && !visited.has(approval.stepKey) && approval.stepKey !== rejectionStep) continue
    const step: ProgressStepItem = { key: approval.stepKey, label: normalizeWorkflowText(approval.name), state: 'pending' }
    const decision = lastDecision.get(approval.stepKey)
    if (request.status === requestStatus.inProgress && request.currentStepKey === approval.stepKey) {
      step.state = 'current'
      step.sublabel = currentApproverLabel
    } else if (request.status === requestStatus.revisionRequested && approval.stepKey === revisionStep) {
      step.state = 'warning'
      step.sublabel = 'Yêu cầu bổ sung'
    } else if (decision === 'REJECTED' || (request.status === requestStatus.rejected && approval.stepKey === rejectionStep)) {
      step.state = 'danger'
      step.sublabel = 'Đã từ chối'
    } else if (decision === 'APPROVED') step.state = 'done'
    else if (decision === 'AUTO_SKIPPED') { step.state = 'skipped'; step.sublabel = 'Đã bỏ qua' }
    else if (terminal) { step.state = 'skipped'; step.sublabel = 'Chưa ghi nhận quyết định' }
    steps.push(step)
  }
  steps.push(request.status === requestStatus.approved
    ? { key: '__END__', label: 'Kết thúc', sublabel: 'Đã phê duyệt', state: 'done' }
    : request.status === requestStatus.rejected
      ? { key: '__END__', label: 'Đã kết thúc', state: 'ended' }
      : request.status === requestStatus.cancelled
        ? { key: '__END__', label: 'Kết thúc', sublabel: 'Đã hủy', state: 'danger' }
        : request.status === requestStatus.voided
          ? { key: '__END__', label: 'Kết thúc', sublabel: 'Đã vô hiệu hóa', state: 'danger' }
          : { key: '__END__', label: 'Kết thúc', state: 'pending', ...(undetermined ? { sublabel: 'Theo nhánh điều kiện' } : {}) })
  return steps
}
