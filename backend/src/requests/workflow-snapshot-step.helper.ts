import type { Model, Types } from 'mongoose';
import type { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import type { RequestStatus } from './schemas/request.schema.js';

export interface ApprovalStepProgress {
  approvedCount: number;
  totalCount: number;
}

export interface SnapshotWorkflowStep {
  stepKey: string;
  name?: string;
  type?: string;
  approvalMode?: string;
  statusLabel?: string;
  allowSelfApproval?: boolean;
  allowReassign?: boolean;
  allowRevision?: boolean;
}

export interface SnapshotRequestLike {
  _id?: Types.ObjectId;
  status: RequestStatus;
  currentStepKey?: string;
  currentStepRunNo?: number;
  workflowSnapshot?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Finds a step entry in a request's frozen `workflowSnapshot` matching `stepKey`.
 */
export function findWorkflowSnapshotStep(
  workflowSnapshot: unknown,
  stepKey: string | undefined,
): SnapshotWorkflowStep | undefined {
  if (!stepKey || !isRecord(workflowSnapshot) || !Array.isArray(workflowSnapshot.steps)) {
    return undefined;
  }
  for (const candidate of workflowSnapshot.steps) {
    if (!isRecord(candidate) || candidate.stepKey !== stepKey) continue;
    return {
      stepKey,
      ...(typeof candidate.name === 'string' ? { name: candidate.name } : {}),
      ...(typeof candidate.type === 'string' ? { type: candidate.type } : {}),
      ...(typeof candidate.approvalMode === 'string' ? { approvalMode: candidate.approvalMode } : {}),
      ...(typeof candidate.statusLabel === 'string' ? { statusLabel: candidate.statusLabel } : {}),
      ...(typeof candidate.allowSelfApproval === 'boolean'
        ? { allowSelfApproval: candidate.allowSelfApproval }
        : {}),
      ...(typeof candidate.allowReassign === 'boolean'
        ? { allowReassign: candidate.allowReassign }
        : {}),
      ...(typeof candidate.allowRevision === 'boolean'
        ? { allowRevision: candidate.allowRevision }
        : {}),
    };
  }
  return undefined;
}

/**
 * Resolves a boolean permission flag on an APPROVAL step with backward-compatible defaults.
 */
export function isApprovalStepFlagEnabled(
  workflowSnapshot: unknown,
  stepKey: string | undefined,
  flag: 'allowReassign' | 'allowRevision',
  defaultValue: boolean,
): boolean {
  const step = findWorkflowSnapshotStep(workflowSnapshot, stepKey);
  if (!step || step.type !== 'APPROVAL') return defaultValue;
  const value = step[flag];
  return typeof value === 'boolean' ? value : defaultValue;
}

/**
 * Checks whether a request needs task approval counts for its current multi-approver step.
 */
export function needsApprovalProgressCount(request: SnapshotRequestLike): boolean {
  if (
    request.status !== 'IN_PROGRESS'
    || !request.currentStepKey
    || typeof request.currentStepRunNo !== 'number'
  ) {
    return false;
  }
  const step = findWorkflowSnapshotStep(request.workflowSnapshot, request.currentStepKey);
  return Boolean(
    step
    && step.type === 'APPROVAL'
    && (step.approvalMode === 'ALL' || step.approvalMode === 'MAJORITY'),
  );
}

/**
 * Batch-loads approved/total task counts for requests paused at ALL or MAJORITY approval steps.
 */
export async function loadApprovalProgressMap(
  approvalTasks: Model<ApprovalTask> | undefined,
  requests: readonly SnapshotRequestLike[],
): Promise<Map<string, ApprovalStepProgress>> {
  if (!approvalTasks || typeof approvalTasks.aggregate !== 'function') return new Map();
  const targets = requests.flatMap((request) => (
    request._id && request.currentStepKey && request.currentStepRunNo !== undefined && needsApprovalProgressCount(request)
      ? [{
          requestId: request._id,
          stepKey: request.currentStepKey,
          stepRunNo: request.currentStepRunNo,
        }]
      : []
  ));
  if (!targets.length) return new Map();

  const rows = await approvalTasks.aggregate<{
    _id: { requestId: Types.ObjectId; stepKey: string; stepRunNo: number };
    totalCount: number;
    approvedCount: number;
  }>([
    { $match: { $or: targets } },
    {
      $group: {
        _id: {
          requestId: '$requestId',
          stepKey: '$stepKey',
          stepRunNo: '$stepRunNo',
        },
        totalCount: { $sum: 1 },
        approvedCount: {
          $sum: { $cond: [{ $eq: ['$status', 'APPROVED'] }, 1, 0] },
        },
      },
    },
  ]).exec();

  return new Map(
    rows.map((row) => [
      row._id.requestId.toString(),
      { approvedCount: row.approvedCount, totalCount: row.totalCount },
    ]),
  );
}

/**
 * Status column strictly displays standardized system status labels (separate from currentStepName).
 */
export function resolveRequestDisplayStatus(
  _request: Pick<SnapshotRequestLike, 'status' | 'currentStepKey' | 'workflowSnapshot'>,
  _progress?: ApprovalStepProgress,
): string | undefined {
  return undefined;
}
