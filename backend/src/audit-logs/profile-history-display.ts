import type { AuditActor, AuditChangeSet, AuditResource } from './schemas/audit-log.schema.js';
import { Types } from 'mongoose';

export const profileHistoryActions: Record<'EMPLOYEE' | 'USER', Record<string, string>> = {
  EMPLOYEE: {
    'EMPLOYEE.CREATED': 'đã tạo hồ sơ nhân viên', 'EMPLOYEE.UPDATED': 'đã cập nhật hồ sơ nhân viên',
    'EMPLOYEE.ACTIVATED': 'đã kích hoạt nhân viên', 'EMPLOYEE.DEACTIVATED': 'đã ngưng hoạt động nhân viên',
    'EMPLOYEE.AVATAR_UPDATED': 'đã cập nhật ảnh đại diện', 'EMPLOYEE.AVATAR_REMOVED': 'đã xóa ảnh đại diện',
    'EMPLOYEE.USER_LINKED': 'đã liên kết tài khoản',
  },
  USER: {
    'USER.CREATED': 'đã tạo tài khoản', 'USER.UPDATED': 'đã cập nhật tài khoản',
    'USER.STATUS_CHANGED': 'đã thay đổi trạng thái tài khoản', 'USER.ACTIVATED': 'đã kích hoạt tài khoản',
    'USER.DEACTIVATED': 'đã ngưng hoạt động tài khoản', 'USER.ROLES_ADDED': 'đã gán vai trò', 'USER.ROLES_REMOVED': 'đã gỡ vai trò',
    'USER.EMPLOYEE_LINKED': 'đã liên kết hồ sơ nhân viên', 'USER.EMPLOYEE_UNLINKED': 'đã gỡ liên kết hồ sơ nhân viên',
    'USER.PASSWORD_CHANGED': 'đã đổi mật khẩu', 'USER.PASSWORD_RESET': 'đã đặt lại mật khẩu', 'AUTH.PASSWORD_RESET_SUCCEEDED': 'đã đặt lại mật khẩu',
  },
};
const employeeFields = new Set(['employeeCode', 'fullName', 'workEmail', 'email', 'phone', 'address', 'dateOfBirth', 'gender', 'citizenId', 'hiredAt', 'annualLeaveDays', 'employmentType', 'isActive', 'departmentId', 'workUnitId', 'positionId', 'managerId', 'department', 'workUnit', 'position', 'avatarUpdated', 'avatarRemoved']);
const accountFields = new Set(['email', 'displayName', 'isActive', 'status', 'roles', 'roleIds', 'employeeId', 'employeeCode']);
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const scalar = (value: unknown) => value === null || ['string', 'number', 'boolean'].includes(typeof value);
const businessValue = (value: unknown) => value instanceof Date ? (Number.isFinite(value.getTime()) ? value.toISOString() : undefined)
  : value instanceof Types.ObjectId ? value.toHexString() : value;

function safeChanges(changes: AuditChangeSet | undefined, allowed: ReadonlySet<string>) {
  const side = (input?: Record<string, unknown>) => Object.fromEntries(Object.entries(input ?? {}).flatMap(([key, inputValue]) => {
    if (!allowed.has(key)) return [];
    const value = businessValue(inputValue);
    if (scalar(value)) return [[key, value]];
    if (Array.isArray(value) && value.map(businessValue).every(scalar)) return [[key, value.map(businessValue)]];
    return [];
  }));
  const references = (input?: Record<string, unknown>) => Object.fromEntries(Object.entries(input ?? {}).flatMap(([key, value]) => {
    if (!allowed.has(key)) return [];
    const identity = (item: unknown) => isRecord(item) ? Object.fromEntries(['id', 'type', 'name', 'code'].flatMap(field => typeof item[field] === 'string' ? [[field, item[field]]] : [])) : null;
    return [[key, Array.isArray(value) ? value.map(identity).filter(Boolean) : identity(value)]];
  }));
  return { before: side(changes?.before), after: side(changes?.after), references: { before: references(changes?.references?.before), after: references(changes?.references?.after) } };
}

/** Dedicated business DTO: never spread a stored audit record into this response. */
export function toProfileHistoryEntry(log: { _id?: unknown; occurredAt: Date; action: string; resource: AuditResource; actor?: AuditActor; changes?: AuditChangeSet; metadata?: Record<string, unknown> }, currentUserId: string) {
  const password = ['USER.PASSWORD_CHANGED', 'USER.PASSWORD_RESET', 'AUTH.PASSWORD_RESET_SUCCEEDED'].includes(log.action);
  const maintenance = !log.actor?.userId && log.metadata?.source === 'authorized-atlas-maintenance';
  const actor = maintenance || password ? {} : Object.fromEntries(['userId', 'fullName', 'employeeCode'].flatMap(key => {
    const value = log.actor?.[key as keyof AuditActor];
    return typeof value === 'string' ? [[key, value]] : [];
  }));
  const actorName = actor.userId === currentUserId ? 'Bạn' : actor.fullName ? `${actor.fullName}${actor.employeeCode ? ` (${actor.employeeCode})` : ''}` : actor.userId ? 'Người dùng' : 'Hệ thống';
  const phrase = profileHistoryActions[log.resource.type as 'EMPLOYEE' | 'USER']?.[log.action] ?? 'đã cập nhật thông tin';
  const summary = password ? (log.action === 'USER.PASSWORD_CHANGED' && log.actor?.userId === log.resource.id ? 'Đã đổi mật khẩu.' : 'Đã đặt lại mật khẩu.')
    : maintenance ? `${phrase.charAt(0).toLocaleUpperCase('vi')}${phrase.slice(1)}.` : `${actorName} ${phrase}.`;
  return {
    _id: String(log._id), occurredAt: log.occurredAt, action: log.action, summary,
    resource: { type: log.resource.type, id: log.resource.id },
    ...(password ? {} : { actor, changes: safeChanges(log.changes, log.resource.type === 'EMPLOYEE' ? employeeFields : accountFields) }),
  };
}
