import type { AuditActor, AuditChangeSet, AuditIdentity } from './schemas/audit-log.schema.js';
import { Types } from 'mongoose';

export function auditActorName(actor: Partial<AuditActor> | undefined, source?: unknown): string {
  const name = actor?.fullName?.trim() || actor?.email?.trim();
  const code = actor?.employeeCode?.trim();
  if (name) return code ? `${name} (${code})` : name;
  if (!actor?.userId && (actor?.kind === 'SYSTEM' || source === 'sla-scheduler')) return 'Hệ thống';
  return code ? `Người thực hiện (${code})` : 'Chưa xác định người thực hiện';
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;
const identifier = (value: unknown) => value instanceof Types.ObjectId ? value.toHexString() : record(value) ? String(value.id ?? value._id ?? '') : typeof value === 'string' ? value : '';

/** Only restore identities actually embedded in this event; never query today's master data. */
export function recordedReferenceChanges(changes?: AuditChangeSet, recoverEmbedded = true): AuditChangeSet | undefined {
  if (!changes) return undefined;
  const references: NonNullable<AuditChangeSet['references']> = {};
  for (const side of ['before', 'after'] as const) {
    const values = changes[side] ?? {};
    const result: Record<string, AuditIdentity | AuditIdentity[] | null> = {};
    for (const [path, candidate] of Object.entries(changes.references?.[side] ?? {})) {
      if (/password|token|secret|otp|cookie|credential/i.test(path)) continue;
      const value = path.split('.').reduce<unknown>((current, key) => record(current) || Array.isArray(current) ? (current as Record<string, unknown>)[key] : undefined, values);
      if (value === undefined) continue;
      if (candidate === null && value == null) { result[path] = null; continue; }
      const ids = (Array.isArray(value) ? value : [value]).map(identifier);
      const codeReference = ['roles', 'visibleToRoles', 'allowedPositionCodes'].includes(path.split('.').at(-1) ?? '');
      const identity = (item: unknown): AuditIdentity | undefined => {
        if (!record(item)) return undefined;
        const id = text(item.id, 255), type = text(item.type, 80);
        if (!id || !type || (!ids.includes(id) && !(codeReference && ids.includes(String(item.code))))) return undefined;
        return { id, type, ...(text(item.name, 200) ? { name: text(item.name, 200) } : {}), ...(text(item.code, 255) ? { code: text(item.code, 255) } : {}) };
      };
      if (Array.isArray(candidate)) {
        const entries = candidate.map(identity).filter((item): item is AuditIdentity => Boolean(item));
        if (entries.length) result[path] = ids.map(id => entries.find(item => item.id === id || (codeReference && item.code === id))
          ?? { id, type: entries[0].type, ...(codeReference && !/^[a-f\d]{24}$/i.test(id) ? { code: id } : {}) });
      } else {
        const entry = identity(candidate);
        if (entry) result[path] = entry;
      }
    }
    const employeeId = identifier(values.employeeId);
    const employeeCode = text(values.employeeCode, 64);
    const employee = result.employeeId;
    if (recoverEmbedded && employeeId && employeeCode && (!employee || (!Array.isArray(employee) && !employee.name && !employee.code))) result.employeeId = { id: employeeId, type: 'employees', code: employeeCode };
    if (Object.keys(result).length) references[side] = result;
  }
  return { ...changes, ...(Object.keys(references).length ? { references } : { references: undefined }) };
}
