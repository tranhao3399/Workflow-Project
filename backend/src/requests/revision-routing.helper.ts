import { isDeepStrictEqual } from 'node:util';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function captureRevisionRoutingData(
  workflowSnapshot: unknown,
  formData: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const steps = isRecord(workflowSnapshot) && Array.isArray(workflowSnapshot.steps)
    ? workflowSnapshot.steps
    : [];
  const keys = new Set<string>();
  for (const step of steps) {
    if (!isRecord(step) || step.type !== 'CONDITION' || !isRecord(step.condition)) continue;
    if (step.condition.source === 'FORM_FIELD' && typeof step.condition.fieldKey === 'string') {
      keys.add(step.condition.fieldKey);
    }
  }
  return Object.fromEntries([...keys].map((key) => [key, structuredClone(formData[key])]));
}

export function hasRevisionRoutingChanged(
  workflowSnapshot: unknown,
  previousRoutingData: unknown,
  formData: Readonly<Record<string, unknown>>,
): boolean {
  const current = captureRevisionRoutingData(workflowSnapshot, formData);
  // Old requests without a routing snapshot must re-evaluate their conditions.
  if (!isRecord(previousRoutingData)) return Object.keys(current).length > 0;
  return Object.keys(current).some((key) => !isDeepStrictEqual(previousRoutingData[key], current[key]));
}
