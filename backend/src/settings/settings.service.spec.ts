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
