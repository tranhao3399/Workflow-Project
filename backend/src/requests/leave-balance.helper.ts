import type { Model } from 'mongoose';
import { Types } from 'mongoose';
import type { Department } from '../departments/schemas/department.schema.js';
import {
  extractEffectiveLeaveDeductionConfig,
  extractLeaveDaysFromFormData,
  roundLeaveDays,
} from './leave-deduction.helper.js';
import type { Request, RequestStatus } from './schemas/request.schema.js';

export interface DepartmentHierarchyNodeSummary {
  id: string;
  code: string;
  name: string;
  unitType?: string;
}

export interface DirectManagerSummary {
  id: string;
  fullName: string;
  employeeCode: string;
}

export type EmployeeLeaveHistoryState = 'USED' | 'PENDING' | 'REFUNDED' | 'NONE';

export interface EmployeeLeaveHistoryItem {
  requestId: string;
  requestNo: string;
  title: string;
  status: RequestStatus;
  days: number;
  leaveState: EmployeeLeaveHistoryState;
  fromDate?: string;
  toDate?: string;
  submittedAt?: Date;
  completedAt?: Date;
  deductedAt?: Date;
  refundedAt?: Date;
}

export interface EmployeeAnnualLeaveSummary {
  totalDays?: number;
  usedDays: number;
  pendingDays: number;
  remainingDays?: number;
  availableDays?: number;
  history: EmployeeLeaveHistoryItem[];
}

const MAX_DEPARTMENT_HOPS = 20;

async function traceHierarchyChain(
  departmentModel: Model<Department>,
  leafId: string | undefined,
): Promise<DepartmentHierarchyNodeSummary[]> {
  if (!leafId || !Types.ObjectId.isValid(leafId)) return [];
  const chain: DepartmentHierarchyNodeSummary[] = [];
  const visited = new Set<string>();
  let currentId: string | undefined = leafId;
  let hops = 0;

  while (currentId && !visited.has(currentId) && hops < MAX_DEPARTMENT_HOPS) {
    visited.add(currentId);
    hops += 1;
    const unit = await departmentModel
      .findById(currentId)
      .select({ code: 1, name: 1, unitType: 1, parentId: 1 })
      .lean()
      .exec();
    if (!unit) break;
    chain.unshift({
      id: unit._id.toString(),
      code: unit.code,
      name: unit.name,
      ...(unit.unitType ? { unitType: unit.unitType } : {}),
    });
    currentId = unit.parentId?.toString();
  }
  return chain;
}

export async function buildEmployeeDepartmentHierarchy(
  departmentModel: Model<Department>,
  departmentId?: Types.ObjectId | string,
  workUnitId?: Types.ObjectId | string,
): Promise<DepartmentHierarchyNodeSummary[]> {
  if (typeof departmentModel?.findById !== 'function') return [];
  const workUnitChain = await traceHierarchyChain(
    departmentModel,
    workUnitId?.toString(),
  );
  const departmentChain = await traceHierarchyChain(
    departmentModel,
    departmentId?.toString(),
  );
  const seen = new Set(workUnitChain.map((item) => item.id));
  return [
    ...workUnitChain,
    ...departmentChain.filter((item) => !seen.has(item.id)),
  ];
}

function readOptionalDateValue(
  formData: Record<string, unknown> | undefined,
  keys: readonly string[],
): string | undefined {
  if (!formData) return undefined;
  for (const key of keys) {
    const value = formData[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

export async function buildEmployeeAnnualLeaveSummary(
  requestModel: Model<Request> | undefined,
  employeeId: Types.ObjectId | string | undefined,
  rawAnnualLeaveDays?: number,
): Promise<EmployeeAnnualLeaveSummary | undefined> {
  if (!employeeId) return undefined;
  const remainingDays =
    typeof rawAnnualLeaveDays === 'number' && Number.isFinite(rawAnnualLeaveDays)
      ? roundLeaveDays(rawAnnualLeaveDays)
      : undefined;

  if (!requestModel || typeof requestModel.find !== 'function') {
    return {
      ...(remainingDays !== undefined
        ? {
            totalDays: remainingDays,
            remainingDays,
            availableDays: remainingDays,
          }
        : {}),
      usedDays: 0,
      pendingDays: 0,
      history: [],
    };
  }

  const leaveRequests = await requestModel
    .find({
      requesterEmployeeId: new Types.ObjectId(employeeId.toString()),
      status: { $ne: 'DRAFT' },
      $or: [
        { 'leaveDeductionApplied.days': { $exists: true } },
        { 'formSnapshot.settings.leaveDeduction.enabled': true },
        {
          'workflowSnapshot.steps': {
            $elemMatch: {
              type: 'ACTION',
              'actionConfig.actionType': 'BALANCE_DEDUCT',
            },
          },
        },
      ],
    })
    .select({
      requestNo: 1,
      title: 1,
      status: 1,
      formData: 1,
      requesterSnapshot: 1,
      'formSnapshot.settings.leaveDeduction': 1,
      'workflowSnapshot.steps': 1,
      'workflowSnapshot.startStepKey': 1,
      leaveDeductionApplied: 1,
      submittedAt: 1,
      completedAt: 1,
      createdAt: 1,
    })
    .sort({ submittedAt: -1, createdAt: -1, _id: -1 })
    .lean()
    .exec();

  let usedDays = 0;
  let pendingDays = 0;
  const history: EmployeeLeaveHistoryItem[] = [];

  for (const req of leaveRequests) {
    const formSettings = (req.formSnapshot as { settings?: unknown } | undefined)?.settings;
    const workflowSnapshot = req.workflowSnapshot as
      | { steps?: unknown; startStepKey?: unknown }
      | undefined;
    const workflowSteps = workflowSnapshot?.steps;
    const config = extractEffectiveLeaveDeductionConfig(formSettings, workflowSteps, {
      formData: req.formData,
      requesterSnapshot: req.requesterSnapshot,
      startStepKey: workflowSnapshot?.startStepKey,
    });
    const applied = req.leaveDeductionApplied;
    if (!applied && !config?.enabled) continue;

    const extractedDays = extractLeaveDaysFromFormData(req.formData, config?.fieldKey);
    const days =
      typeof applied?.days === 'number' && Number.isFinite(applied.days)
        ? roundLeaveDays(applied.days)
        : extractedDays ?? 0;

    let leaveState: EmployeeLeaveHistoryState = 'NONE';
    if (applied) {
      if (applied.refundedAt) {
        leaveState = 'REFUNDED';
      } else {
        leaveState = 'USED';
        if (days > 0) usedDays = roundLeaveDays(usedDays + days);
      }
    } else if (
      (req.status === 'IN_PROGRESS' || req.status === 'REVISION_REQUESTED') &&
      days > 0
    ) {
      leaveState = 'PENDING';
      pendingDays = roundLeaveDays(pendingDays + days);
    }

    const fromDate = readOptionalDateValue(req.formData, ['tu_ngay', 'fromDate', 'startDate']);
    const toDate = readOptionalDateValue(req.formData, ['den_ngay', 'toDate', 'endDate']);

    history.push({
      requestId: req._id.toString(),
      requestNo: req.requestNo,
      title: req.title,
      status: req.status,
      days,
      leaveState,
      ...(fromDate ? { fromDate } : {}),
      ...(toDate ? { toDate } : {}),
      ...(req.submittedAt ? { submittedAt: req.submittedAt } : {}),
      ...(req.completedAt ? { completedAt: req.completedAt } : {}),
      ...(applied?.deductedAt ? { deductedAt: applied.deductedAt } : {}),
      ...(applied?.refundedAt ? { refundedAt: applied.refundedAt } : {}),
    });
  }

  const totalDays =
    remainingDays !== undefined ? roundLeaveDays(remainingDays + usedDays) : undefined;
  const availableDays =
    remainingDays !== undefined ? roundLeaveDays(remainingDays - pendingDays) : undefined;

  return {
    ...(totalDays !== undefined ? { totalDays } : {}),
    usedDays,
    pendingDays,
    ...(remainingDays !== undefined ? { remainingDays } : {}),
    ...(availableDays !== undefined ? { availableDays } : {}),
    history,
  };
}
