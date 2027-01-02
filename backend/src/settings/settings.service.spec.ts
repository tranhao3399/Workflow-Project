import { ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { SettingsService } from './settings.service.js';

function leanQuery<T>(value: T) {
  return {
    select: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnValue({
      exec: vi.fn().mockResolvedValue(value),
    }),
  };
}

describe('SettingsService', () => {
  it('given an older cache reload finishing last, when publishing settings, then retain the newer committed revision', async () => {
    let release!: (value: unknown) => void;
    const older = new Promise((resolve) => { release = resolve; });
    const findOne = vi.fn().mockReturnValueOnce(leanQuery(older))
      .mockReturnValueOnce(leanQuery({ revision: 2, security: { minPasswordLength: 12 } }));
    const service = new SettingsService({ findOne } as never, {} as never, {} as never, {} as never);
    const pending = service.reloadCache();
    await service.reloadCache();
    release({ revision: 1, security: { minPasswordLength: 8 } });
    await pending;
    expect(service.getCached()).toMatchObject({ revision: 2, security: { minPasswordLength: 12 } });
  });

  it('given an ADMIN role without WORKSPACE_MODULE.UPDATE, when checking update access, then deny access based on permissions', () => {
    const service = new SettingsService({} as never, {} as never, {} as never, {} as never);
    expect(service.canUpdateSystem({ role: 'ADMIN', roles: ['ADMIN'] } as never, [])).toBe(false);
    expect(service.canUpdateSystem({ role: 'ADMIN', roles: ['ADMIN'] } as never, ['WORKSPACE_MODULE.VIEW'])).toBe(false);
    expect(service.canUpdateSystem({ role: 'CUSTOM', roles: ['CUSTOM'] } as never, ['WORKSPACE_MODULE.UPDATE'])).toBe(true);
    expect(service.canUpdateSystem({ role: 'ADMIN', roles: ['ADMIN'] } as never, ['WORKSPACE_MODULE.UPDATE'])).toBe(true);
  });

  it('given ADMIN without update permission, when calling updateSystemSettings directly, then return 403 before writing settings', async () => {
    const update = vi.fn();
    const service = new SettingsService({ findOneAndUpdate: update } as never, {} as never, {} as never, {} as never);
    await expect(service.updateSystemSettings({} as never, { role: 'ADMIN', roles: ['ADMIN'] } as never, [], { security: { minPasswordLength: 12 } })).rejects.toMatchObject({ status: 403 });
    expect(update).not.toHaveBeenCalled();
  });

  it('given Webhook delivery, when attempting to change the fixed sender email, then reject it without writing settings', async () => {
    const update = vi.fn();
    const service = new SettingsService(
      { findOne: () => leanQuery({ email: { fromEmail: 'fixed@example.com' } }), findOneAndUpdate: update } as never,
      {} as never, {} as never, {} as never,
      { get: (key: string) => key === 'MAIL_WEBHOOK_URL' ? 'https://script.google.com/macros/s/test/exec' : undefined } as never,
    );
    await service.reloadCache();
    await expect(service.updateSystemSettings({} as never, { id: new Types.ObjectId().toString() } as never, ['WORKSPACE_MODULE.UPDATE'], { email: { fromEmail: 'changed@example.com' } })).rejects.toMatchObject({ status: 400 });
    expect(update).not.toHaveBeenCalled();
  });

  it('given Webhook delivery, when changing only the sender display name, then save it while preserving the fixed address', async () => {
    const stored = { key: 'GLOBAL', email: { fromEmail: 'fixed@example.com', fromName: 'Original' } };
    const update = vi.fn((_filter, change) => leanQuery({ ...stored, email: { ...stored.email, fromName: change.$set['email.fromName'] } }));
    const service = new SettingsService(
      { findOne: () => leanQuery(stored), findOneAndUpdate: update } as never,
      {} as never, {} as never, { record: vi.fn().mockResolvedValue(undefined) } as never,
      { get: (key: string) => key === 'MAIL_WEBHOOK_URL' ? 'https://script.google.com/macros/s/test/exec' : undefined } as never,
    );
    await service.reloadCache();
    const result = await service.updateSystemSettings({} as never, { id: new Types.ObjectId().toString() } as never, ['WORKSPACE_MODULE.UPDATE'], { email: { fromName: 'Updated name' } });
    expect(result.email).toMatchObject({ fromEmail: 'fixed@example.com', fromName: 'Updated name', deliveryChannel: 'WEBHOOK' });
    expect(update).toHaveBeenCalledOnce();
    expect(update.mock.calls[0]?.[1].$set).toMatchObject({ 'email.fromName': 'Updated name', 'email.fromEmail': 'fixed@example.com' });
  });

  it('given webhook and SMTP configuration together, when loading settings, then expose the actual webhook channel and normalize the sender without leaking secrets', async () => {
    const stored = { email: { fromEmail: 'NexaSport <sender@example.com>', fromName: 'NexaSport', smtpPassword: 'private-password' } };
    const config = { get: vi.fn((key: string) => ({ MAIL_WEBHOOK_URL: 'https://script.google.com/macros/s/private/exec', MAIL_WEBHOOK_SECRET: 'private-secret', MAIL_HOST: 'smtp.example.com' })[key]) };
    const service = new SettingsService(
      { findOne: vi.fn().mockReturnValue(leanQuery(stored)) } as never,
      {} as never, {} as never, {} as never, config as never,
    );
    await service.reloadCache();
    const response = service.toSafeSystemResponse(service.getCached());
    expect(response.email).toMatchObject({ deliveryChannel: 'WEBHOOK', deliveryConfigured: true, fromEmail: 'sender@example.com' });
    expect(JSON.stringify(response)).not.toMatch(/private-password|private-secret|macros\/s\/private/);
  });

  const adminUser = {
    id: new Types.ObjectId().toString(),
    fullName: 'Trần Chí Hào',
    email: 'admin@nexasport.vn',
    role: 'ADMIN',
    roles: ['ADMIN'],
    department: 'Ban Giám đốc',
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const employeeUser = {
    ...adminUser,
    id: new Types.ObjectId().toString(),
    fullName: 'Lê Ngọc Hải',
    email: 'hai@nexasport.vn',
    role: 'EMPLOYEE',
    roles: ['EMPLOYEE'],
  };

  it('accepts legacy workspace input but writes only supplied email keys atomically', async () => {
    const legacyWorkspace = { defaultPageSize: 50 };
    const findOneAndUpdate = vi.fn().mockReturnValue(leanQuery({
      preferences: { workspace: legacyWorkspace, emailNotifications: { slaOverdue: false, approvalAssigned: false } },
    }));
    const service = new SettingsService(
      {} as never,
      { findById: () => leanQuery({ preferences: { workspace: legacyWorkspace, emailNotifications: { slaOverdue: false } } }), findOneAndUpdate } as never,
      {} as never, { record: vi.fn() } as never,
    );
    const result = await service.updateMyPreferences({} as never, employeeUser, {
      emailNotifications: { approvalAssigned: false }, workspace: { defaultPageSize: 20 },
    });
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: employeeUser.id },
      { $set: { 'preferences.emailNotifications.approvalAssigned': false } },
      { returnDocument: 'after', projection: { preferences: 1 } },
    );
    expect(result).toEqual({ emailNotifications: { slaOverdue: false, approvalAssigned: false, decisionCompleted: true, revisionRequested: true } });
    await service.updateMyPreferences({} as never, employeeUser, { workspace: { defaultPageSize: 20 } });
    expect(findOneAndUpdate).toHaveBeenCalledOnce();
  });

  it.each([false, true])('given email enabled=%s, when a staff member opens personal settings, then return the delivery flag without system configuration', async (enabled) => {
    const service = new SettingsService(
      { findOne: () => leanQuery({ email: { enabled, smtpPassword: 'private-value' } }) } as never,
      { findById: () => leanQuery({ preferences: {} }) } as never,
      { find: () => leanQuery([]) } as never,
      {} as never,
    );
    await service.reloadCache();
    const bundle = await service.getMySettingsBundle(employeeUser, []);
    expect(bundle.emailDeliveryEnabled).toBe(enabled);
    expect(bundle.system).toBeUndefined();
    expect(JSON.stringify(bundle)).not.toMatch(/private-value|smtpPassword|smtpHost/);
  });

  it('given stored SMTP password, when system settings are serialized for response or audit log, then raw password is never exposed and hasSmtpPassword is true', async () => {
    const storedDoc = {
      key: 'GLOBAL',
      general: {
        companyName: 'NexaSport',
        systemName: 'Workflow',
        companyTagline: 'SPORTS ENTERPRISE',
        supportEmail: 'support@nexasport.vn',
        timezone: 'Asia/Ho_Chi_Minh',
        dateFormat: 'dd/MM/yyyy',
      },
      email: {
        enabled: true,
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'noreply@nexasport.vn',
        smtpPassword: 'super-secret-app-password',
        fromEmail: 'noreply@nexasport.vn',
        fromName: 'NexaSport Workflow',
        events: {
          approvalAssigned: true,
          revisionRequested: true,
          decisionCompleted: true,
          slaOverdue: true,
        },
      },
      security: {
        minPasswordLength: 8,
        requireUppercase: true,
        requireNumber: true,
        requireSpecialChar: true,
        maxFailedLoginAttempts: 5,
        lockoutDurationMinutes: 15,
        sessionTtlHours: 24,
      },
    };

    const settingsModel = {
      findOne: vi.fn().mockReturnValue(leanQuery(storedDoc)),
      findOneAndUpdate: vi.fn().mockReturnValue(leanQuery(storedDoc)),
    };
    const userModel = {
      findById: vi.fn().mockReturnValue(leanQuery({ preferences: {} })),
    };
    const sessionModel = {
      find: vi.fn().mockReturnValue(leanQuery([])),
    };
    const auditLogs = {
      record: vi.fn().mockResolvedValue(undefined),
    };

    const service = new SettingsService(
      settingsModel as never,
      userModel as never,
      sessionModel as never,
      auditLogs as never,
    );

    await service.reloadCache();
    const bundle = await service.getMySettingsBundle(adminUser, ['WORKSPACE_MODULE.UPDATE']);

    expect(bundle.canManageSystemSettings).toBe(true);
    expect(bundle.system?.email.hasSmtpPassword).toBe(true);
    expect(bundle.system?.security.requireSpecialChar).toBe(false);
    expect((bundle.system?.email as Record<string, unknown> | undefined)?.smtpPassword).toBeUndefined();
  });

  it('given a regular employee without system permissions, when attempting to update system settings, then ForbiddenException is thrown', async () => {
    const service = new SettingsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.updateSystemSettings(
        {} as never,
        employeeUser,
        [],
        { general: { companyName: 'Hacked' } },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
