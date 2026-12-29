import 'reflect-metadata';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types, type Model } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { User } from '../users/schemas/user.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import type { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import { REQUIRED_PERMISSIONS_KEY } from '../common/authorization/require-permissions.decorator.js';
import { AuditLogController } from './audit-log.controller.js';
import { AuditLog } from './schemas/audit-log.schema.js';
import { DefinitionActivityQueryDto } from './dto/definition-activity-query.dto.js';
import { ProfileHistoryController, ProfileHistoryIdParamDto } from './profile-history.controller.js';
import { ProfileHistoryService } from './profile-history.service.js';
import { profileHistoryActions, toProfileHistoryEntry } from './profile-history-display.js';

const userId = '507f1f77bcf86cd799439011';
const employeeId = '507f1f77bcf86cd799439012';
const otherId = '507f1f77bcf86cd799439013';
const query = new DefinitionActivityQueryDto();
const chain = (value: unknown) => ({ select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), skip: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) });

function fixture({ linked = true, inScope = true, exists = true, actorExists = true } = {}) {
  const users = { findById: vi.fn().mockReturnValue(chain(actorExists ? { employeeId: linked ? employeeId : undefined } : null)), exists: vi.fn().mockReturnValue(chain(exists)) };
  const employees = { exists: vi.fn().mockReturnValue(chain(exists)) };
  const logs = { find: vi.fn().mockReturnValue(chain([])), countDocuments: vi.fn().mockReturnValue(chain(0)) };
  const scope = { canAccessEmployee: vi.fn().mockResolvedValue(inScope) };
  const service = new ProfileHistoryService(users as unknown as Model<User>, employees as unknown as Model<Employee>, logs as unknown as Model<AuditLog>, scope as unknown as OrganizationScopeService);
  return { service, logs, scope, users };
}

describe('Profile history object authorization', () => {
  it('allows own linked employee and account history without global permissions, using the stored relationship', async () => {
    const { service, logs, scope, users } = fixture();
    for (const [type, id] of [['EMPLOYEE', employeeId], ['EMPLOYEE', employeeId.toUpperCase()], ['EMPLOYEE', undefined], ['USER', userId], ['USER', undefined]] as const) {
      await expect(service.read(userId, [], type, id, query)).resolves.toMatchObject({ data: [] });
    }
    expect(users.findById).toHaveBeenCalledWith(userId);
    expect(scope.canAccessEmployee).not.toHaveBeenCalled();
    expect(logs.find).toHaveBeenCalledWith(expect.objectContaining({ 'resource.id': employeeId }));
    expect(logs.find).toHaveBeenCalledWith(expect.objectContaining({ 'resource.id': userId }));
  });

  it('denies changed URL IDs, missing stored links and nonexistent authenticated users before querying audit data', async () => {
    const { service, logs } = fixture();
    for (const type of ['EMPLOYEE', 'USER'] as const) await expect(service.read(userId, [], type, otherId, query)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(fixture({ linked: false }).service.read(userId, [], 'EMPLOYEE', undefined, query)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(fixture({ actorExists: false }).service.read(userId, [], 'USER', undefined, query)).rejects.toBeInstanceOf(ForbiddenException);
    expect(logs.find).not.toHaveBeenCalled();
  });

  it('requires employee viewing plus audit access and a matching management scope for another employee', async () => {
    const { service, logs, scope } = fixture();
    for (const permissions of [[], ['EMPLOYEE.VIEW'], ['AUDIT_LOG.VIEW'], ['USER.VIEW', 'AUDIT_LOG.VIEW']]) await expect(service.read(userId, permissions, 'EMPLOYEE', otherId, query)).rejects.toBeInstanceOf(ForbiddenException);
    expect(logs.find).not.toHaveBeenCalled();
    await service.read(userId, ['EMPLOYEE.VIEW', 'AUDIT_LOG.VIEW'], 'EMPLOYEE', otherId, query);
    expect(scope.canAccessEmployee).toHaveBeenCalledWith(userId, otherId);
    await expect(fixture({ inScope: false }).service.read(userId, ['EMPLOYEE.VIEW', 'EMPLOYEE.VIEW_ALL', 'AUDIT_LOG.VIEW'], 'EMPLOYEE', otherId, query)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('checks another account independently, retaining the existing Users module scope', async () => {
    const { service, scope } = fixture();
    await expect(service.read(userId, ['EMPLOYEE.VIEW', 'EMPLOYEE.VIEW_ALL', 'AUDIT_LOG.VIEW'], 'USER', otherId, query)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.read(userId, ['USER.VIEW'], 'USER', otherId, query)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.read(userId, ['USER.VIEW', 'AUDIT_LOG.VIEW'], 'USER', otherId, query)).resolves.toMatchObject({ data: [] });
    expect(scope.canAccessEmployee).not.toHaveBeenCalled();
  });

  it('checks existence only after authorization and filters successful business events before pagination', async () => {
    const { service, logs } = fixture();
    await service.read(userId, [], 'USER', userId, { page: 2, limit: 5 });
    expect(logs.find).toHaveBeenCalledWith({ 'resource.type': 'USER', 'resource.id': userId, outcome: 'SUCCESS', action: { $in: Object.keys(profileHistoryActions.USER) } });
    const selection = logs.find.mock.results[0].value;
    expect(selection.skip).toHaveBeenCalledWith(5);
    expect(selection.limit).toHaveBeenCalledWith(5);
    expect(logs.countDocuments).toHaveBeenCalledWith(logs.find.mock.calls[0][0]);
    expect(profileHistoryActions.USER).not.toHaveProperty('USER.LOGIN_SUCCEEDED');
    expect(profileHistoryActions.USER).not.toHaveProperty('USER.SESSION_REVOKED');
    await expect(fixture({ exists: false }).service.read(userId, [], 'USER', undefined, query)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('validates IDs and rejects query parameters that try to replace the server-resolved owner', async () => {
    expect(await validate(plainToInstance(ProfileHistoryIdParamDto, { id: 'me-not-an-id' }))).not.toHaveLength(0);
    for (const input of [{ employeeId: otherId }, { userId: otherId }, { resourceType: 'USER' }, { limit: 100 }]) {
      expect(await validate(plainToInstance(DefinitionActivityQueryDto, input), { whitelist: true, forbidNonWhitelisted: true })).not.toHaveLength(0);
    }
    const controller = new ProfileHistoryController(fixture().service);
    const request = { user: { id: userId, employeeId: otherId, permissionKeys: [] } };
    await expect(controller.ownEmployee(request as unknown as Parameters<typeof controller.ownEmployee>[0], query)).resolves.toMatchObject({ data: [] });
    expect(new Reflector().get(REQUIRED_PERMISSIONS_KEY, AuditLogController.prototype.findAll)).toEqual(['AUDIT_LOG.VIEW']);
  });
});

describe('Profile history business response allowlist', () => {
  const log = {
    _id: 'audit', occurredAt: new Date('2026-12-24T01:00:00Z'), action: 'EMPLOYEE.UPDATED', resource: { type: 'EMPLOYEE', id: employeeId },
    actor: { userId: otherId, fullName: 'Quản lý', employeeCode: 'NV-001', email: 'private@example.test', rolesAtTime: ['ADMIN'] },
    requestId: 'trace-private', context: { path: '/private', userAgent: 'secret-agent' }, metadata: { reason: 'internal', token: 'secret-token' },
    changes: { before: { fullName: 'Cũ', annualLeaveDays: 12 }, after: { fullName: 'Mới', annualLeaveDays: 13, managerId: otherId, password: 'secret-password', token: 'secret-token', otp: 'secret-otp', cookie: 'secret-cookie', nested: { secret: true }, rolesAtTime: ['ADMIN'] }, references: { after: { managerId: { id: otherId, type: 'EMPLOYEE', name: 'Quản lý cũ', code: 'NV-001', token: 'reference-secret' }, token: { id: otherId, type: 'EMPLOYEE', name: 'hidden-reference' } } } },
  };

  it('returns permitted before/after and immutable identity snapshots, without credentials or internal metadata', () => {
    const original = JSON.stringify(log);
    const result = toProfileHistoryEntry(log, userId);
    expect(result).toMatchObject({ actor: { fullName: 'Quản lý', employeeCode: 'NV-001' }, changes: { before: { fullName: 'Cũ', annualLeaveDays: 12 }, after: { fullName: 'Mới', annualLeaveDays: 13 }, references: { after: { managerId: { name: 'Quản lý cũ', code: 'NV-001' } } } } });
    expect(Object.keys(result)).toEqual(['_id', 'occurredAt', 'action', 'summary', 'resource', 'actor', 'changes']);
    expect(JSON.stringify(result)).not.toMatch(/secret|trace-private|private@example|rolesAtTime|hidden-reference|requestId|metadata|context|endpoint|otp|cookie/);
    expect(JSON.stringify(log)).toBe(original);
  });

  it('uses separate account and employee field allowlists, including false, zero and removed values', () => {
    const result = toProfileHistoryEntry({ ...log, action: 'USER.UPDATED', resource: { type: 'USER', id: userId }, changes: { before: { isActive: true, roles: ['MANAGER'], employeeId }, after: { isActive: false, roles: [], employeeId: null, annualLeaveDays: 0, passwordVersion: 8 } } }, userId);
    expect(result.changes?.after).toEqual({ isActive: false, roles: [], employeeId: null });
    expect(toProfileHistoryEntry({ ...log, changes: { after: { annualLeaveDays: 0 } } }, userId).changes?.after).toEqual({ annualLeaveDays: 0 });
  });

  it('normalizes legacy BSON dates and reference IDs without admitting arbitrary nested objects', () => {
    const result = toProfileHistoryEntry({ ...log, changes: { after: { hiredAt: new Date('2026-01-01T00:00:00Z'), managerId: new Types.ObjectId(otherId), address: { password: 'secret' } } } }, userId);
    expect(result.changes?.after).toEqual({ hiredAt: '2026-01-01T00:00:00.000Z', managerId: otherId });
  });

  it.each(['USER.PASSWORD_CHANGED', 'USER.PASSWORD_RESET', 'AUTH.PASSWORD_RESET_SUCCEEDED'])('retains the performer snapshot but excludes credential changes for %s', action => {
    const result = toProfileHistoryEntry({ ...log, action, resource: { type: 'USER', id: userId } }, userId);
    expect(result.actor).toEqual({ userId: otherId, fullName: 'Quản lý', employeeCode: 'NV-001' });
    expect(result).not.toHaveProperty('changes');
    expect(result.summary).toBe(`Quản lý (NV-001) ${action === 'USER.PASSWORD_CHANGED' ? 'đã đổi mật khẩu' : 'đã đặt lại mật khẩu'}.`);
    expect(JSON.stringify(result)).not.toMatch(/secret|metadata|context|private@example/);
  });

  it('preserves user, genuine system and maintenance actor presentation without exposing maintenance metadata', () => {
    expect(toProfileHistoryEntry(log, otherId).summary).toMatch(/^Quản lý \(NV-001\) /);
    expect(toProfileHistoryEntry({ ...log, actor: { kind: 'SYSTEM', rolesAtTime: [] } }, userId).summary).toMatch(/^Hệ thống /);
    const maintenance = toProfileHistoryEntry({ ...log, actor: { fullName: 'Codex', rolesAtTime: [] }, metadata: { source: 'authorized-atlas-maintenance' } }, userId);
    expect(maintenance.summary).toBe('Đã cập nhật hồ sơ nhân viên.');
    expect(maintenance.actor).toEqual({});
    expect(maintenance).not.toHaveProperty('metadata');
  });
});
