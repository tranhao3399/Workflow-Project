import { BadRequestException, Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { RequestDocument } from '../requests/schemas/request.schema.js';
import type { ApprovalTransitionOutcome, RuntimeCondition } from './workflow-runtime.types.js';

const REQUESTER_ATTRIBUTE_KEYS = [
  'employeeCode',
  'workUnitId',
  'departmentId',
  'positionId',
  'managerEmployeeId',
] as const;
type RequesterAttributeKey = (typeof REQUESTER_ATTRIBUTE_KEYS)[number];

type Comparable =
  | { kind: 'null'; value: null }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'date'; value: number };

export interface ConditionEvaluationInput {
  formData?: Record<string, unknown>;
  requesterSnapshot?: Partial<Record<RequesterAttributeKey, unknown>>;
  lastApprovalOutcome?: ApprovalTransitionOutcome;
}

export function evaluateWorkflowCondition(
  input: ConditionEvaluationInput,
  condition: RuntimeCondition,
): boolean {
  const actual = condition.source === 'FORM_FIELD'
    ? input.formData?.[condition.fieldKey]
    : condition.source === 'APPROVAL_OUTCOME'
      ? resolveApprovalOutcome(condition.fieldKey, input.lastApprovalOutcome)
      : resolveRequesterAttribute(input.requesterSnapshot, condition.fieldKey);

  switch (condition.operator) {
    case 'EQUALS':
      return areConditionValuesEqual(actual, condition.value);
    case 'NOT_EQUALS':
      return !areConditionValuesEqual(actual, condition.value);
    case 'IN':
      return isInConditionValues(actual, condition.value);
    case 'GREATER_THAN':
      return compareConditionValues(actual, condition.value, (left, right) => left > right);
    case 'GREATER_THAN_OR_EQUALS':
      return compareConditionValues(actual, condition.value, (left, right) => left >= right);
    case 'LESS_THAN':
      return compareConditionValues(actual, condition.value, (left, right) => left < right);
    case 'LESS_THAN_OR_EQUALS':
      return compareConditionValues(actual, condition.value, (left, right) => left <= right);
    default:
      throw invalidWorkflowCondition('Toán tử điều kiện Workflow không được hỗ trợ.');
  }
}

function resolveApprovalOutcome(
  fieldKey: string,
  lastApprovalOutcome?: ApprovalTransitionOutcome,
): 'APPROVED' | 'REJECTED' {
  if (fieldKey !== 'decision') {
    throw invalidWorkflowCondition(`Trường kết quả phê duyệt không được hỗ trợ: ${fieldKey}`);
  }
  if (lastApprovalOutcome !== 'APPROVED' && lastApprovalOutcome !== 'REJECTED') {
    throw invalidWorkflowCondition('Điều kiện kết quả phê duyệt chỉ dùng được sau bước phê duyệt.');
  }
  return lastApprovalOutcome;
}

function resolveRequesterAttribute(
  snapshot: Partial<Record<RequesterAttributeKey, unknown>> | undefined,
  fieldKey: string,
): unknown {
  if (!REQUESTER_ATTRIBUTE_KEYS.includes(fieldKey as RequesterAttributeKey)) {
    throw invalidWorkflowCondition(`Thuộc tính người gửi không được phép dùng trong điều kiện: ${fieldKey}`);
  }
  if (!snapshot) return undefined;
  switch (fieldKey as RequesterAttributeKey) {
    case 'employeeCode': return snapshot.employeeCode;
    case 'workUnitId': return snapshot.workUnitId;
    case 'departmentId': return snapshot.departmentId;
    case 'positionId': return snapshot.positionId;
    case 'managerEmployeeId': return snapshot.managerEmployeeId;
  }
}

function areConditionValuesEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => areConditionValuesEqual(value, right[index]));
  }
  const first = toComparableValue(left);
  const second = toComparableValue(right);
  return Boolean(first && second && first.kind === second.kind && first.value === second.value);
}

function isInConditionValues(actual: unknown, expected: unknown): boolean {
  if (!Array.isArray(expected)) throw invalidWorkflowCondition('Giá trị của toán tử IN phải là một mảng.');
  const actualValues = Array.isArray(actual) ? actual : [actual];
  return actualValues.some((value) => expected.some((candidate) => areConditionValuesEqual(value, candidate)));
}

function compareConditionValues(
  left: unknown,
  right: unknown,
  predicate: (leftValue: number | string, rightValue: number | string) => boolean,
): boolean {
  const first = toComparableValue(left);
  const second = toComparableValue(right);
  if (!first || !second || first.kind !== second.kind) return false;
  if (first.kind === 'number' && second.kind === 'number') return predicate(first.value, second.value);
  if (first.kind === 'string' && second.kind === 'string') return predicate(first.value, second.value);
  if (first.kind === 'date' && second.kind === 'date') return predicate(first.value, second.value);
  return false;
}

function toComparableValue(value: unknown): Comparable | undefined {
  if (value === null) return { kind: 'null', value: null };
  if (value instanceof Types.ObjectId) return { kind: 'string', value: value.toHexString() };
  if (value instanceof Date && Number.isFinite(value.getTime())) return { kind: 'date', value: value.getTime() };
  if (typeof value === 'string') return { kind: 'string', value };
  if (typeof value === 'number' && Number.isFinite(value)) return { kind: 'number', value };
  if (typeof value === 'boolean') return { kind: 'boolean', value };
  return undefined;
}

function invalidWorkflowCondition(message: string): BadRequestException {
  return new BadRequestException({ code: 'WORKFLOW_CONDITION_INVALID', message });
}

@Injectable()
export class ConditionEvaluatorService {
  evaluate(
    request: RequestDocument,
    condition: RuntimeCondition,
    lastApprovalOutcome?: ApprovalTransitionOutcome,
  ): boolean {
    return evaluateWorkflowCondition(
      {
        formData: request.formData,
        requesterSnapshot: request.requesterSnapshot,
        lastApprovalOutcome,
      },
      condition,
    );
  }
}
