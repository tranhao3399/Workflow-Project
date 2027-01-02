import type { FormSettings } from './schemas/form-definition.schema.js';

/** Normalize legacy records only at authoring and new-snapshot boundaries. */
export function withoutRetiredFormSettings(settings: Record<string, unknown>): Record<string, unknown>;
export function withoutRetiredFormSettings(settings: FormSettings): FormSettings;
export function withoutRetiredFormSettings(settings: object & { toObject?: () => object }): object {
  const next: Record<string, unknown> = { ...(settings.toObject?.() ?? settings) };
  delete next.allowCancelAfterSubmit;
  delete next.allowSaveDraft;
  delete next.titleTemplate;
  if (next.leaveDeduction && typeof next.leaveDeduction === 'object' && !Array.isArray(next.leaveDeduction)) {
    const leaveDeduction = { ...next.leaveDeduction } as Record<string, unknown>;
    delete leaveDeduction.allowNegative;
    next.leaveDeduction = leaveDeduction;
  }
  return next;
}
