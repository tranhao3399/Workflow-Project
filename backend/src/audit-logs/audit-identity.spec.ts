import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import type { SafeUser } from '../users/users.service.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { AuditActorSnapshotService } from './audit-actor-snapshot.service.js';
import { AuditLogService } from './audit-log.service.js';
import { recordedReferenceChanges } from './audit-history-identity.js';
import { AuditOutcome } from './enums/audit-outcome.enum.js';

const actorId = new Types.ObjectId().toString(), targetId = new Types.ObjectId().toString();
const employeeId = new Types.ObjectId(), roleId = new Types.ObjectId().toString();
function fixture() {
  const user = { findOne: vi.fn().mockResolvedValue({ employeeId, displayName: 'Tài khoản', email: 'actor@example.test' }) };
  const employee = { findOne: vi.fn().mockResolvedValue({ fullName: 'Nguyễn Minh Anh', employeeCode: 'NV-001' }) };
  const connection = { collection: vi.fn((name: string) => name === 'users' ? user : employee) };
  const snapshots = new AuditActorSnapshotService(connection as never);
  const create = vi.fn().mockResolvedValue({});
  const service = new AuditLogService({ create } as never, undefined, undefined, snapshots);
  return { snapshots, service, create, user, employee };
}

describe('Audit performer snapshots', () => {
  it.each(['USER.CREATED', 'USER.UPDATED', 'USER.PASSWORD_RESET', 'USER.STATUS_CHANGED', 'USER.ROLES_ADDED', 'USER.ROLES_REMOVED', 'USER.EMPLOYEE_LINKED', 'USER.EMPLOYEE_UNLINKED', 'DEPARTMENT.UPDATED'])(
    'given an authenticated actor, when recording %s, snapshots that actor rather than the affected resource or request body', async action => {
      const { service, create, user, employee } = fixture();
      const session = {} as never;
      const request = { method: 'PATCH', originalUrl: '/api/users/' + targetId + '?token=sensitive-uri-token', headers: {}, user: { id: actorId, roles: ['MANAGER'] } as SafeUser, body: { actorId: targetId, fullName: 'Forged actor' } } as RequestWithContext;
      await service.record(request, { action, resource: { type: action.startsWith('USER.') ? 'USER' : 'DEPARTMENT', id: targetId }, outcome: AuditOutcome.SUCCESS,
        changes: { after: { roleIds: [roleId], passwordHash: 'sensitive-hash', newPassword: 'sensitive-password', token: 'sensitive-token', otp: 'sensitive-otp' } },
      }, session);
      expect(user.findOne).toHaveBeenCalledWith({ _id: new Types.ObjectId(actorId) }, expect.objectContaining({ session, projection: { displayName: 1, email: 1, employeeId: 1 } }));
      expect(employee.findOne).toHaveBeenCalledWith({ _id: employeeId }, expect.objectContaining({ session, projection: { fullName: 1, employeeCode: 1 } }));
      const document = create.mock.calls[0][0][0];
      expect(document.actor).toEqual({ userId: actorId, kind: 'USER', fullName: 'Nguyễn Minh Anh', employeeCode: 'NV-001', email: 'actor@example.test', rolesAtTime: ['MANAGER'] });
      expect(JSON.stringify(document)).not.toMatch(/sensitive-|Forged actor/);
      expect(create.mock.calls[0][1]).toEqual({ session });
    },
  );

  it('preserves the authenticated snapshot and copied roles when the actor is renamed or unlinked during the operation', async () => {
    const { service, create, user } = fixture();
    const actor = { id: actorId, fullName: 'Tên tại thời điểm thao tác', employeeCode: 'NV-OLD', email: 'old@example.test', roles: ['MANAGER'] } as SafeUser;
    await service.record({ method: 'PATCH', headers: {}, user: actor } as RequestWithContext, { action: 'USER.UPDATED', resource: { type: 'USER', id: actorId }, outcome: AuditOutcome.SUCCESS });
    actor.fullName = 'Tên sau đó'; actor.roles.push('ADMIN');
    expect(create.mock.calls[0][0].actor).toMatchObject({ fullName: 'Tên tại thời điểm thao tác', employeeCode: 'NV-OLD', rolesAtTime: ['MANAGER'] });
    expect(user.findOne).not.toHaveBeenCalled();
  });

  it('uses an unlinked account identity and distinguishes anonymous web activity from genuine automatic work', async () => {
    const { service, create, employee, user } = fixture();
    user.findOne.mockResolvedValueOnce({ employeeId: undefined, displayName: 'Quản trị độc lập', email: 'admin@example.test' } as never);
    await service.record({ method: 'PATCH', headers: {}, user: { id: actorId } } as RequestWithContext, { action: 'USER.UPDATED', resource: { type: 'USER', id: targetId }, outcome: AuditOutcome.SUCCESS });
    expect(create.mock.calls[0][0].actor).toMatchObject({ fullName: 'Quản trị độc lập', email: 'admin@example.test' });
    expect(employee.findOne).not.toHaveBeenCalled();
    for (const method of ['POST', 'SYSTEM']) await service.record({ method, headers: {} } as RequestWithContext, { action: 'USER.UPDATED', resource: { type: 'USER' }, outcome: AuditOutcome.SUCCESS });
    expect(create.mock.calls[1][0].actor.kind).toBe('UNKNOWN');
    expect(create.mock.calls[2][0].actor.kind).toBe('SYSTEM');
  });

  it('recovers only event-local employee codes and rejects a reference attached to the wrong ID', () => {
    const changes = { before: { employeeId: targetId, employeeCode: 'NV-OLD' }, after: { employeeId: actorId }, references: { after: { employeeId: { id: targetId, type: 'employees', name: 'Wrong person' } } } };
    const original = JSON.stringify(changes);
    const restored = recordedReferenceChanges(changes);
    expect(restored?.references?.before?.employeeId).toEqual({ id: targetId, type: 'employees', code: 'NV-OLD' });
    expect(restored?.references?.after?.employeeId).toBeUndefined();
    expect(JSON.stringify(changes)).toBe(original);
  });
});
