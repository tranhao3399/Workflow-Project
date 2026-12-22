import { describe, expect, it, vi } from 'vitest';
import { AuditOutcome } from './enums/audit-outcome.enum.js';
import type { AuditChangeSet } from './schemas/audit-log.schema.js';
import { AuditLogService } from './audit-log.service.js';

type AuditSanitizer = {
  sanitizeChanges(changes?: AuditChangeSet, resourceType?: string, resourceId?: string): AuditChangeSet | undefined;
};

describe('AuditLogService system settings changes', () => {
  it('given nested settings with credentials, when recording changes, then retain policy values and safe fields only', () => {
    const service = new AuditLogService({} as never) as unknown as AuditSanitizer;
    const changes = {
      before: { security: { minPasswordLength: 8 } },
      after: {
        general: { companyName: 'Updated company', apiToken: 'secret' },
        security: { minPasswordLength: 12, requireUppercase: true, passwordHash: 'secret' },
        email: { fromName: 'Updated sender', smtpPassword: 'secret', events: { slaOverdue: false, token: 'secret' } },
        token: 'secret',
      },
    };
    expect(service.sanitizeChanges(changes, 'WORKSPACE_MODULE', 'SYSTEM_SETTINGS')).toEqual({
      before: { security: { minPasswordLength: 8 } },
      after: {
        general: { companyName: 'Updated company' },
        security: { minPasswordLength: 12, requireUppercase: true },
        email: { fromName: 'Updated sender', events: { slaOverdue: false } },
      },
    });
    const policy = { after: { general: changes.after.general, security: changes.after.security } };
    expect(service.sanitizeChanges(policy, 'WORKSPACE_MODULE', 'EMPLOYEES')).toBeUndefined();
    expect(service.sanitizeChanges(policy, 'USER', 'SYSTEM_SETTINGS')).toBeUndefined();
  });
});

describe('AuditLogService form group descriptions', () => {
  it.each(['Updated description', ''])('given a group description changed to %j, when sanitizing snapshots, then retain both values', (description) => {
    const service = new AuditLogService({} as never) as unknown as AuditSanitizer;
    expect(service.sanitizeChanges({ before: { description: 'Old description' }, after: { description } }, 'FORM_GROUP')).toEqual({
      before: { description: 'Old description' }, after: { description },
    });
  });

  it('given unrelated resources and sensitive fields, when sanitizing changes, then keep the scoped and credential restrictions', () => {
    const service = new AuditLogService({} as never) as unknown as AuditSanitizer;
    expect(service.sanitizeChanges({ after: { description: 'Not allowed here' } }, 'USER')).toBeUndefined();
    expect(service.sanitizeChanges({ after: { description: '', passwordHash: 'secret', resetToken: 'secret' } }, 'FORM_GROUP'))
      .toEqual({ after: { description: '' } });
  });
});

describe('AuditLogService employee change snapshots', () => {
  it('keeps every employee profile field needed to explain an update', () => {
    const service = new AuditLogService({} as never);
    const changes = (
      service as unknown as AuditSanitizer
    ).sanitizeChanges({
      before: {
        gender: 'MALE',
        citizenId: '079123456789',
        dateOfBirth: '1996-05-18T00:00:00.000Z',
        address: 'Địa chỉ cũ',
        annualLeaveDays: 12,
        workUnitId: '64b64b64b64b64b64b64b601',
      },
      after: {
        gender: 'FEMALE',
        citizenId: '079987654321',
        dateOfBirth: '1997-06-19T00:00:00.000Z',
        address: 'Địa chỉ mới',
        annualLeaveDays: 13,
        workUnitId: '64b64b64b64b64b64b64b602',
      },
    });

    expect(changes).toEqual({
      before: {
        gender: 'MALE',
        citizenId: '••••••••6789',
        dateOfBirth: '1996-05-18T00:00:00.000Z',
        address: 'Địa chỉ cũ',
        annualLeaveDays: 12,
        workUnitId: '64b64b64b64b64b64b64b601',
      },
      after: {
        gender: 'FEMALE',
        citizenId: '••••••••4321',
        dateOfBirth: '1997-06-19T00:00:00.000Z',
        address: 'Địa chỉ mới',
        annualLeaveDays: 13,
        workUnitId: '64b64b64b64b64b64b64b602',
      },
    });
  });
});

describe('AuditLogService catalog filters', () => {
  it('filters account changes before pagination without changing the system audit query', async () => {
    const exec = vi.fn().mockResolvedValue([]);
    const chain = { sort: vi.fn(), skip: vi.fn(), limit: vi.fn(), lean: vi.fn(), exec };
    chain.sort.mockReturnValue(chain);
    chain.skip.mockReturnValue(chain);
    chain.limit.mockReturnValue(chain);
    chain.lean.mockReturnValue(chain);
    const find = vi.fn().mockReturnValue(chain);
    const countDocuments = vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) });
    const service = new AuditLogService({ find, countDocuments } as never);
    await service.findAll({ resourceType: 'USER', resourceId: '123', actionGroup: 'USER_CHANGES', page: 1, limit: 10 });
    const filter = find.mock.calls[0][0];
    const condition = filter.$and[0];
    expect(condition.action.$in).toContain('USER.CREATED');
    expect(condition.action.$in).toContain('AUTH.PASSWORD_RESET_SUCCEEDED');
    expect(condition.action.$in).not.toContain('USER.LOGIN_SUCCEEDED');
    expect(condition.action.$in).not.toContain('USER.LOGIN_FAILED');
    expect(condition.outcome).toBe(AuditOutcome.SUCCESS);
    await service.findAll({ page: 1, limit: 10 });
    expect(find.mock.calls[1][0].$and).toBeUndefined();
  });
  it('áp dụng tìm kiếm, kết quả và phân trang ở truy vấn backend', async () => {
    const dataExec = vi.fn().mockResolvedValue([]);
    const lean = vi.fn().mockReturnValue({ exec: dataExec });
    const limit = vi.fn().mockReturnValue({ lean });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    const find = vi.fn().mockReturnValue({ sort });
    const countExec = vi.fn().mockResolvedValue(42);
    const countDocuments = vi.fn().mockReturnValue({ exec: countExec });
    const service = new AuditLogService({ find, countDocuments } as never);

    const result = await service.findAll({
      search: 'NV001',
      actorType: 'SYSTEM',
      module: 'WORKSPACE',
      actionGroup: 'UPDATE',
      outcome: AuditOutcome.FAILED,
      page: 2,
      limit: 10,
    });

    const filter = find.mock.calls[0][0] as Record<string, unknown>;
    expect(filter.outcome).toBe(AuditOutcome.FAILED);
    expect(filter['actor.userId']).toEqual({ $exists: false });
    expect(filter.$or).toHaveLength(8);
    expect(filter.$and).toEqual([
      { 'resource.type': { $in: ['WORKSPACE_MODULE'] } },
      { action: expect.any(RegExp) },
    ]);
    expect((filter.$and as Array<{ action?: RegExp }>)[1].action?.test('WORKSPACE_MODULE.UPDATED')).toBe(true);
    expect(skip).toHaveBeenCalledWith(10);
    expect(limit).toHaveBeenCalledWith(10);
    expect(result.pagination).toEqual({ page: 2, limit: 10, total: 42, totalPages: 5 });
  });

  it('từ chối khoảng ngày có Đến ngày nhỏ hơn Từ ngày', async () => {
    const service = new AuditLogService({} as never);

    await expect(service.findAll({
      startDate: '2026-11-12T00:00:00.000Z',
      endDate: '2026-11-11T23:59:59.999Z',
      page: 1,
      limit: 20,
    })).rejects.toThrow('Đến ngày phải lớn hơn hoặc bằng Từ ngày.');
  });

  it('trả danh sách người thực hiện duy nhất và hỗ trợ tìm theo danh tính', async () => {
    const actors = [{ id: '64b64b64b64b64b64b64b640', fullName: 'Trần Chí Hào', employeeCode: '123', email: 'hao@nexasport.local' }];
    const exec = vi.fn().mockResolvedValue(actors);
    const aggregate = vi.fn().mockReturnValue({ exec });
    const service = new AuditLogService({ aggregate } as never);

    const result = await service.findActorOptions({ search: 'Hào', limit: 30 });

    const pipeline = aggregate.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect((pipeline[0].$match as { $or: unknown[] }).$or).toHaveLength(3);
    expect(pipeline[2]).toEqual(expect.objectContaining({
      $group: expect.objectContaining({ _id: '$actor.userId' }),
    }));
    expect(result).toEqual(actors);
  });
});

describe('AuditLogService refresh-token noise', () => {
  it('không ghi nhật ký cho endpoint làm mới access token', async () => {
    const create = vi.fn();
    const service = new AuditLogService({ create } as never);

    await service.recordForResolvedActor({
      method: 'POST',
      originalUrl: '/api/auth/refresh',
      headers: {},
    } as never, undefined, {
      action: 'USER.SESSION_REVOKED',
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'USER_SESSION', id: '64b64b64b64b64b64b64b640' },
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('không ghi nhật ký cho các request chỉ đọc (GET/HEAD/OPTIONS)', async () => {
    const create = vi.fn();
    const service = new AuditLogService({ create } as never);

    await service.record({
      method: 'GET',
      originalUrl: '/api/employees',
      headers: {},
    } as never, {
      action: 'EMPLOYEE.VIEWED',
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'EMPLOYEE', id: '64b64b64b64b64b64b64b640' },
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('ưu tiên IP đầu tiên trong x-forwarded-for thay vì IP nội bộ của proxy', async () => {
    const create = vi.fn().mockResolvedValue({});
    const service = new AuditLogService({ create } as never);

    await service.record({
      method: 'DELETE',
      originalUrl: '/api/roles/123',
      ip: '10.29.62.5',
      headers: {
        'x-forwarded-for': '113.161.72.45, 10.29.62.5',
        'user-agent': 'Vitest',
      },
    } as never, {
      action: 'ROLE.DELETED',
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'ROLE', id: '123', code: 'PURCHASE_REQUESTER', name: 'Nhân viên đề xuất' },
    });

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      context: expect.objectContaining({ ipAddress: '113.161.72.45' }),
      resource: expect.objectContaining({ name: 'Nhân viên đề xuất', code: 'PURCHASE_REQUESTER' }),
    }));
  });
});
