import {
  evaluateWorkflowCondition,
  type ConditionEvaluationInput,
} from '../workflow-runtime/condition-evaluator.service.js';
import type {
  ApprovalTransitionOutcome,
  RuntimeCondition,
} from '../workflow-runtime/workflow-runtime.types.js';

export interface ParsedLeaveDeductionConfig {
  enabled: boolean;
  fieldKey?: string;
  allowNegative: boolean;
}

export interface LeaveDeductionEvaluationContext {
  formData?: unknown;
  requesterSnapshot?: unknown;
  startStepKey?: unknown;
}

export function roundLeaveDays(value: number): number {
  return Math.round(value * 100) / 100;
}

export function extractLeaveDeductionConfig(
  settings: unknown,
): ParsedLeaveDeductionConfig | undefined {
  if (!isPlainObject(settings) || !isPlainObject(settings.leaveDeduction)) {
    return undefined;
  }
  const config = settings.leaveDeduction;
  if (config.enabled !== true) {
    return { enabled: false, allowNegative: false };
  }
  const fieldKey = typeof config.fieldKey === 'string' ? config.fieldKey.trim() : '';
  return {
    enabled: true,
    ...(fieldKey ? { fieldKey } : {}),
    allowNegative: false,
  };
}

export function hasBalanceDeductWorkflowStep(workflowSteps?: unknown): boolean {
  if (!Array.isArray(workflowSteps)) return false;
  return workflowSteps.some(
    (step) =>
      isPlainObject(step) &&
      step.type === 'ACTION' &&
      isPlainObject(step.actionConfig) &&
      step.actionConfig.actionType === 'BALANCE_DEDUCT',
  );
}

/**
 * Resolves the `BALANCE_DEDUCT` fieldKey reachable from the workflow entry point
 * when evaluating CONDITION gateways against the provided `formData`.
 * When `formData` is omitted, falls back to scanning any reachable `BALANCE_DEDUCT` branch.
 */
export function resolveReachableBalanceDeductFieldKey(
  workflowSteps?: unknown,
  context?: LeaveDeductionEvaluationContext,
): string | undefined {
  if (!Array.isArray(workflowSteps) || workflowSteps.length === 0) return undefined;

  const stepsByKey = new Map<string, Record<string, unknown>>();
  const orderedKeys: string[] = [];
  const referencedKeys = new Set<string>();

  for (const rawStep of workflowSteps) {
    if (!isPlainObject(rawStep)) continue;
    const stepKey = normalizeStepKey(rawStep.stepKey);
    if (!stepKey) continue;
    stepsByKey.set(stepKey, rawStep);
    orderedKeys.push(stepKey);
    for (const transitionField of [
      'onApproveStepKey',
      'onRejectStepKey',
      'onRevisionStepKey',
      'onTrueStepKey',
      'onFalseStepKey',
      'onNextStepKey',
    ] as const) {
      const targetKey = normalizeStepKey(rawStep[transitionField]);
      if (targetKey) referencedKeys.add(targetKey);
    }
  }

  if (orderedKeys.length === 0) return undefined;

  const explicitStartKey = normalizeStepKey(context?.startStepKey);
  const entryKeys = explicitStartKey && stepsByKey.has(explicitStartKey)
    ? [explicitStartKey]
    : orderedKeys.filter((key) => !referencedKeys.has(key));
  const initialKeys = entryKeys.length > 0 ? entryKeys : [orderedKeys[0]];

  const hasFormData = isPlainObject(context?.formData);
  const formData = hasFormData ? (context.formData as Record<string, unknown>) : undefined;
  const requesterSnapshot = isPlainObject(context?.requesterSnapshot)
    ? (context.requesterSnapshot as ConditionEvaluationInput['requesterSnapshot'])
    : undefined;

  const queue: Array<{ stepKey: string; lastOutcome?: ApprovalTransitionOutcome }> = initialKeys.map(
    (stepKey) => ({ stepKey }),
  );
  const visited = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    const visitKey = `${current.stepKey}::${current.lastOutcome ?? ''}`;
    if (visited.has(visitKey)) continue;
    visited.add(visitKey);

    const step = stepsByKey.get(current.stepKey);
    if (!step) continue;

    if (step.type === 'ACTION' && isPlainObject(step.actionConfig)) {
      if (step.actionConfig.actionType === 'BALANCE_DEDUCT') {
        const fieldKey =
          typeof step.actionConfig.fieldKey === 'string' ? step.actionConfig.fieldKey.trim() : '';
        if (fieldKey) return fieldKey;
      }
      const nextKey = normalizeStepKey(step.onNextStepKey);
      if (nextKey) {
        queue.push({ stepKey: nextKey, lastOutcome: current.lastOutcome });
      }
      continue;
    }

    if (step.type === 'APPROVAL') {
      for (const field of ['onApproveStepKey', 'onNextStepKey'] as const) {
        const nextKey = normalizeStepKey(step[field]);
        if (nextKey) {
          queue.push({ stepKey: nextKey, lastOutcome: 'APPROVED' });
        }
      }
      continue;
    }

    if (step.type === 'CONDITION' && isPlainObject(step.condition)) {
      const trueKey = normalizeStepKey(step.onTrueStepKey);
      const falseKey = normalizeStepKey(step.onFalseStepKey);
      const condition = parseOptionalRuntimeCondition(step.condition);

      if (!condition) {
        if (trueKey) queue.push({ stepKey: trueKey, lastOutcome: current.lastOutcome });
        if (falseKey) queue.push({ stepKey: falseKey, lastOutcome: current.lastOutcome });
        continue;
      }

      if (condition.source === 'APPROVAL_OUTCOME') {
        try {
          const matched = evaluateWorkflowCondition(
            {
              formData,
              requesterSnapshot,
              lastApprovalOutcome: current.lastOutcome ?? 'APPROVED',
            },
            condition,
          );
          const nextKey = matched ? trueKey : falseKey;
          if (nextKey) queue.push({ stepKey: nextKey, lastOutcome: current.lastOutcome });
        } catch {
          if (trueKey) queue.push({ stepKey: trueKey, lastOutcome: current.lastOutcome });
          if (falseKey) queue.push({ stepKey: falseKey, lastOutcome: current.lastOutcome });
        }
        continue;
      }

      if (hasFormData) {
        try {
          const matched = evaluateWorkflowCondition(
            { formData, requesterSnapshot },
            condition,
          );
          const nextKey = matched ? trueKey : falseKey;
          if (nextKey) queue.push({ stepKey: nextKey, lastOutcome: current.lastOutcome });
        } catch {
          if (trueKey) queue.push({ stepKey: trueKey, lastOutcome: current.lastOutcome });
          if (falseKey) queue.push({ stepKey: falseKey, lastOutcome: current.lastOutcome });
        }
      } else {
        if (trueKey) queue.push({ stepKey: trueKey, lastOutcome: current.lastOutcome });
        if (falseKey) queue.push({ stepKey: falseKey, lastOutcome: current.lastOutcome });
      }
      continue;
    }
  }

  return undefined;
}

export function extractEffectiveLeaveDeductionConfig(
  settings: unknown,
  workflowSteps?: unknown,
  context?: LeaveDeductionEvaluationContext,
): ParsedLeaveDeductionConfig | undefined {
  if (hasBalanceDeductWorkflowStep(workflowSteps)) {
    const fieldKey = resolveReachableBalanceDeductFieldKey(workflowSteps, context);
    return fieldKey
      ? {
          enabled: true,
          fieldKey,
          allowNegative: false,
        }
      : {
          enabled: false,
          allowNegative: false,
        };
  }
  return extractLeaveDeductionConfig(settings);
}

export function extractLeaveDaysFromFormData(
  formData: unknown,
  fieldKey: string | undefined,
): number | undefined {
  if (!fieldKey || !isPlainObject(formData)) return undefined;
  const raw = formData[fieldKey];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return roundLeaveDays(raw);
}

function normalizeStepKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().toUpperCase();
  return trimmed || undefined;
}

function parseOptionalRuntimeCondition(value: Record<string, unknown>): RuntimeCondition | undefined {
  if (
    typeof value.source !== 'string' ||
    typeof value.fieldKey !== 'string' ||
    !value.fieldKey.trim() ||
    typeof value.operator !== 'string' ||
    value.value === undefined
  ) {
    return undefined;
  }
  return {
    source: value.source as RuntimeCondition['source'],
    fieldKey: value.fieldKey.trim(),
    operator: value.operator as RuntimeCondition['operator'],
    value: value.value,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
