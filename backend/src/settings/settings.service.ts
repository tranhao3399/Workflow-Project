import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { normalizeSenderEmail } from '../mail/sender-address.js';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types, type ClientSession, type Connection } from 'mongoose';
import { queryWithSession, withSerializedTransaction } from '../common/database/serialized-transaction.js';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { UserSession } from '../auth/schemas/user-session.schema.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { User, type UserPreferences } from '../users/schemas/user.schema.js';
import type { SafeUser } from '../users/users.service.js';
import {
  UpdatePersonalPreferencesDto,
  UpdateSystemSettingsDto,
} from './dto/settings.dto.js';
import {
  DEFAULT_EMAIL_SETTINGS,
  DEFAULT_GENERAL_SETTINGS,
  DEFAULT_SECURITY_SETTINGS,
  type EmailSystemSettings,
  type GeneralSystemSettings,
  type SecuritySystemSettings,
  SystemSetting,
} from './schemas/system-setting.schema.js';

export interface CachedSystemSettings {
  revision: number;
  general: GeneralSystemSettings;
  email: EmailSystemSettings;
  security: SecuritySystemSettings;
  updatedAt?: Date;
}

export interface NormalizedUserPreferences {
  emailNotifications: {
    approvalAssigned: boolean;
    revisionRequested: boolean;
    decisionCompleted: boolean;
    slaOverdue: boolean;
  };
  workspace: {
    defaultDashboardView?: 'MY_WORK' | 'HR' | 'SYSTEM';
    defaultPageSize: 10 | 20 | 50;
    sidebarCollapsedByDefault: boolean;
  };
}

const DEFAULT_USER_PREFERENCES: NormalizedUserPreferences = {
  emailNotifications: {
    approvalAssigned: true,
    revisionRequested: true,
    decisionCompleted: true,
    slaOverdue: true,
  },
  workspace: {
    defaultPageSize: 10,
    sidebarCollapsedByDefault: false,
  },
};

export function normalizeUserPreferences(raw?: UserPreferences | null): NormalizedUserPreferences {
  const email = raw?.emailNotifications;
  const ws = raw?.workspace;
  const pageSize = ws?.defaultPageSize === 20 || ws?.defaultPageSize === 50 ? ws.defaultPageSize : 10;
  const view = ws?.defaultDashboardView === 'MY_WORK' || ws?.defaultDashboardView === 'HR' || ws?.defaultDashboardView === 'SYSTEM'
    ? ws.defaultDashboardView
    : undefined;
  return {
    emailNotifications: {
      approvalAssigned: email?.approvalAssigned ?? true,
      revisionRequested: email?.revisionRequested ?? true,
      decisionCompleted: email?.decisionCompleted ?? true,
      slaOverdue: email?.slaOverdue ?? true,
    },
    workspace: {
      ...(view ? { defaultDashboardView: view } : {}),
      defaultPageSize: pageSize,
      sidebarCollapsedByDefault: Boolean(ws?.sidebarCollapsedByDefault),
    },
  };
}

@Injectable()
export class SettingsService implements OnModuleInit {
  private cache: CachedSystemSettings = {
    revision: 0,
    general: { ...DEFAULT_GENERAL_SETTINGS },
    email: { ...DEFAULT_EMAIL_SETTINGS, events: { ...DEFAULT_EMAIL_SETTINGS.events } },
    security: { ...DEFAULT_SECURITY_SETTINGS },
  };

  constructor(
    @InjectModel(SystemSetting.name) private readonly settingsModel: Model<SystemSetting>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(UserSession.name) private readonly sessionModel: Model<UserSession>,
    private readonly auditLogs: AuditLogService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.reloadCache();
    } catch {
      // Keep default cache if DB is initializing.
    }
  }

  getCached(): CachedSystemSettings {
    return this.cache;
  }

  async reloadCache(): Promise<CachedSystemSettings> {
    const loaded = await this.readSettings();
    if (loaded.revision >= this.cache.revision) this.cache = loaded;
    return this.cache;
  }

  private async readSettings(session?: ClientSession): Promise<CachedSystemSettings> {
    let doc = await queryWithSession(this.settingsModel.findOne({ key: 'GLOBAL' }), session).lean().exec();
    if (!doc) {
      const envHost = this.configService?.get<string>('MAIL_HOST')?.trim() ?? '';
      const envPort = Number(this.configService?.get<string>('MAIL_PORT', '587'));
      const envUser = this.configService?.get<string>('MAIL_USER')?.trim() ?? '';
      const envFrom = this.configService?.get<string>('MAIL_FROM')?.trim() ?? '';
      const created = await this.settingsModel.findOneAndUpdate(
        { key: 'GLOBAL' },
        {
          $setOnInsert: {
            key: 'GLOBAL',
            general: DEFAULT_GENERAL_SETTINGS,
            email: {
              ...DEFAULT_EMAIL_SETTINGS,
              smtpHost: envHost,
              smtpPort: Number.isInteger(envPort) && envPort > 0 ? envPort : 587,
              smtpUser: envUser,
              fromEmail: envFrom,
            },
            security: DEFAULT_SECURITY_SETTINGS,
          },
        },
        { upsert: true, returnDocument: 'after', session },
      ).lean().exec();
      doc = created;
    }
    return this.normalizeSystemSettings(doc);
  }

  getPublicSettings() {
    const current = this.cache;
    return {
      general: current.general,
      security: {
        minPasswordLength: current.security.minPasswordLength,
        requireUppercase: current.security.requireUppercase,
        requireNumber: current.security.requireNumber,
        requireSpecialChar: current.security.requireSpecialChar,
      },
    };
  }

  canManageSystem(user: SafeUser, permissionKeys: readonly string[]): boolean {
    if (user.role === 'ADMIN' || user.roles?.includes('ADMIN')) return true;
    return permissionKeys.includes('WORKSPACE_MODULE.UPDATE') || permissionKeys.includes('WORKSPACE_MODULE.VIEW');
  }

  canUpdateSystem(_user: SafeUser, permissionKeys: readonly string[]): boolean {
    return permissionKeys.includes('WORKSPACE_MODULE.UPDATE');
  }

  async getMySettingsBundle(user: SafeUser, permissionKeys: readonly string[]) {
    const now = new Date();
    const [userDoc, activeSessions] = await Promise.all([
      this.userModel.findById(user.id).select({ preferences: 1 }).lean().exec(),
      this.sessionModel
        .find({
          userId: new Types.ObjectId(user.id),
          revokedAt: null,
          expiresAt: { $gt: now },
        })
        .sort({ lastSeenAt: -1 })
        .limit(15)
        .lean()
        .exec(),
    ]);

    const canManageSystemSettings = this.canManageSystem(user, permissionKeys);
    const canEditSystemSettings = this.canUpdateSystem(user, permissionKeys);
    const canApprove = Boolean(user.employeeId);

    return {
      preferences: normalizeUserPreferences(userDoc?.preferences ?? DEFAULT_USER_PREFERENCES),
      emailDeliveryEnabled: this.cache.email.enabled,
      canApprove,
      canManageSystemSettings,
      canEditSystemSettings,
      sessions: activeSessions.map((session) => ({
        id: session._id.toString(),
        ipAddress: session.ipAddress ?? 'Không ghi nhận',
        userAgent: session.userAgent ?? 'Thiết bị không xác định',
        createdAt: session.createdAt,
        lastSeenAt: session.lastSeenAt,
        expiresAt: session.expiresAt,
        isCurrent: session._id.toString() === user.sessionId,
      })),
      ...(canManageSystemSettings ? { system: this.toSafeSystemResponse(this.cache) } : {}),
    };
  }

  async updateMyPreferences(
    request: RequestWithContext,
    user: SafeUser,
    dto: UpdatePersonalPreferencesDto,
  ): Promise<NormalizedUserPreferences> {
    const existingUser = await this.userModel.findById(user.id).select({ preferences: 1 }).lean().exec();
    if (!existingUser) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');

    const current = normalizeUserPreferences(existingUser.preferences);
    const nextView = dto.workspace?.defaultDashboardView === ''
      ? undefined
      : (dto.workspace?.defaultDashboardView ?? current.workspace.defaultDashboardView);

    const next: NormalizedUserPreferences = {
      emailNotifications: {
        ...current.emailNotifications,
        ...dto.emailNotifications,
      },
      workspace: {
        ...current.workspace,
        ...(dto.workspace?.defaultPageSize ? { defaultPageSize: dto.workspace.defaultPageSize } : {}),
        ...(dto.workspace?.sidebarCollapsedByDefault !== undefined
          ? { sidebarCollapsedByDefault: dto.workspace.sidebarCollapsedByDefault }
          : {}),
        ...(nextView ? { defaultDashboardView: nextView } : {}),
      },
    };
    if (!nextView) {
      delete next.workspace.defaultDashboardView;
    }

    await this.userModel.updateOne(
      { _id: user.id },
      { $set: { preferences: next } },
    ).exec();

    await this.auditLogs.record(request, {
      action: 'USER.PREFERENCES_UPDATED',
      description: 'Đã cập nhật tùy chọn cài đặt cá nhân.',
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'USER', id: user.id, code: user.email, name: user.fullName },
      changes: {
        before: current as unknown as Record<string, unknown>,
        after: next as unknown as Record<string, unknown>,
      },
    });

    return next;
  }

  async revokeOtherSessions(request: RequestWithContext, user: SafeUser): Promise<{ revokedCount: number }> {
    const now = new Date();
    const filter: Record<string, unknown> = {
      userId: new Types.ObjectId(user.id),
      revokedAt: null,
      expiresAt: { $gt: now },
    };
    if (user.sessionId && Types.ObjectId.isValid(user.sessionId)) {
      filter._id = { $ne: new Types.ObjectId(user.sessionId) };
    }
    const result = await this.sessionModel.updateMany(
      filter,
      { $set: { revokedAt: now, revokedReason: 'USER_REVOKED_OTHER_SESSIONS' } },
    ).exec();

    if (result.modifiedCount > 0) {
      await this.auditLogs.record(request, {
        action: 'USER.SESSION_REVOKED',
        description: `Đã đăng xuất ${result.modifiedCount} phiên đăng nhập trên thiết bị khác.`,
        outcome: AuditOutcome.SUCCESS,
        resource: { type: 'USER_SESSION', id: user.id, code: user.email },
        metadata: { revokedCount: result.modifiedCount },
      });
    }
    return { revokedCount: result.modifiedCount };
  }

  async revokeSpecificSession(
    request: RequestWithContext,
    user: SafeUser,
    sessionId: string,
  ): Promise<{ revoked: boolean }> {
    if (!Types.ObjectId.isValid(sessionId)) {
      throw new BadRequestException('Mã phiên đăng nhập không hợp lệ.');
    }
    if (sessionId === user.sessionId) {
      throw new BadRequestException('Không thể thu hồi phiên đang sử dụng tại đây. Vui lòng dùng nút Đăng xuất.');
    }
    const now = new Date();
    const updated = await this.sessionModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(sessionId),
        userId: new Types.ObjectId(user.id),
        revokedAt: null,
      },
      { $set: { revokedAt: now, revokedReason: 'USER_REVOKED_SESSION' } },
      { returnDocument: 'after' },
    ).lean().exec();
    if (!updated) throw new NotFoundException('Phiên đăng nhập không tồn tại hoặc đã kết thúc.');

    await this.auditLogs.record(request, {
      action: 'USER.SESSION_REVOKED',
      description: 'Đã thu hồi một phiên đăng nhập từ xa.',
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'USER_SESSION', id: sessionId, code: user.email },
    });
    return { revoked: true };
  }

  async updateSystemSettings(
    request: RequestWithContext,
    user: SafeUser,
    permissionKeys: readonly string[],
    dto: UpdateSystemSettingsDto,
  ) {
    if (!this.canUpdateSystem(user, permissionKeys)) {
      throw new ForbiddenException('Bạn không có quyền thay đổi cài đặt hệ thống.');
    }

    const saved = await withSerializedTransaction(this.connection, 'SYSTEM_SETTINGS', async (session) => {
      const current = await this.readSettings(session);
      const beforeSafe = this.toSafeSystemResponse(current);
      const changedSections: string[] = [];

      const nextGeneral: GeneralSystemSettings = dto.general
        ? {
            ...current.general,
            ...(dto.general.companyName !== undefined ? { companyName: dto.general.companyName.trim() || 'NexaSport' } : {}),
            ...(dto.general.systemName !== undefined ? { systemName: dto.general.systemName.trim() || 'Workflow' } : {}),
            ...(dto.general.companyTagline !== undefined ? { companyTagline: dto.general.companyTagline.trim() } : {}),
            ...(dto.general.supportEmail !== undefined ? { supportEmail: dto.general.supportEmail.trim() } : {}),
            ...(dto.general.dateFormat !== undefined ? { dateFormat: dto.general.dateFormat } : {}),
          }
        : current.general;
      if (dto.general) changedSections.push('Thông tin chung');

      if (
        dto.email?.fromEmail !== undefined &&
        beforeSafe.email.deliveryChannel === 'WEBHOOK' &&
        normalizeSenderEmail(dto.email.fromEmail) !== current.email.fromEmail
      ) {
        throw new BadRequestException('Địa chỉ gửi cố định theo tài khoản Google Apps Script. Chỉ có thể thay đổi tên hiển thị.');
      }

      let nextSmtpPassword = current.email.smtpPassword ?? '';
      if (dto.email?.clearSmtpPassword) {
        nextSmtpPassword = '';
      } else if (dto.email?.smtpPassword !== undefined && dto.email.smtpPassword.trim().length > 0) {
        nextSmtpPassword = dto.email.smtpPassword.trim();
      }

      const nextEmail: EmailSystemSettings = dto.email
        ? {
            ...current.email,
            ...(dto.email.enabled !== undefined ? { enabled: dto.email.enabled } : {}),
            ...(dto.email.smtpHost !== undefined ? { smtpHost: dto.email.smtpHost.trim() } : {}),
            ...(dto.email.smtpPort !== undefined ? { smtpPort: dto.email.smtpPort } : {}),
            ...(dto.email.smtpSecure !== undefined ? { smtpSecure: dto.email.smtpSecure } : {}),
            ...(dto.email.smtpUser !== undefined ? { smtpUser: dto.email.smtpUser.trim() } : {}),
            smtpPassword: nextSmtpPassword,
            ...(dto.email.fromEmail !== undefined ? { fromEmail: normalizeSenderEmail(dto.email.fromEmail) } : {}),
            ...(dto.email.fromName !== undefined ? { fromName: dto.email.fromName.trim() || 'NexaSport Workflow' } : {}),
            events: {
              ...current.email.events,
              ...dto.email.events,
            },
          }
        : current.email;
      if (dto.email) changedSections.push('Email & Thông báo');

      const nextSecurity: SecuritySystemSettings = dto.security
        ? {
            ...current.security,
            ...(dto.security.minPasswordLength !== undefined ? { minPasswordLength: dto.security.minPasswordLength } : {}),
            ...(dto.security.requireUppercase !== undefined ? { requireUppercase: dto.security.requireUppercase } : {}),
            ...(dto.security.requireNumber !== undefined ? { requireNumber: dto.security.requireNumber } : {}),
            requireSpecialChar: false,
            ...(dto.security.maxFailedLoginAttempts !== undefined ? { maxFailedLoginAttempts: dto.security.maxFailedLoginAttempts } : {}),
            ...(dto.security.lockoutDurationMinutes !== undefined ? { lockoutDurationMinutes: dto.security.lockoutDurationMinutes } : {}),
            ...(dto.security.sessionTtlHours !== undefined ? { sessionTtlHours: dto.security.sessionTtlHours } : {}),
          }
        : current.security;
      if (dto.security) changedSections.push('Bảo mật');

      const updated = await this.settingsModel.findOneAndUpdate(
        { key: 'GLOBAL' },
        {
          $set: {
            general: nextGeneral,
            email: nextEmail,
            security: nextSecurity,
            updatedBy: new Types.ObjectId(user.id),
          },
          $inc: { revision: 1 },
        },
        { upsert: true, returnDocument: 'after', session },
      ).lean().exec();

      const cached = this.normalizeSystemSettings(updated);
      const afterSafe = this.toSafeSystemResponse(cached);
      const sectionLabel = changedSections.length ? changedSections.join(', ') : 'Cài đặt hệ thống';

      await this.auditLogs.record(request, {
        action: 'SYSTEM_SETTING.UPDATED',
        description: `Đã cập nhật cài đặt hệ thống (${sectionLabel}).`,
        outcome: AuditOutcome.SUCCESS,
        resource: {
          type: 'WORKSPACE_MODULE',
          id: 'SYSTEM_SETTINGS',
          code: 'SYSTEM_SETTINGS',
          name: sectionLabel,
        },
        changes: {
          before: beforeSafe as unknown as Record<string, unknown>,
          after: afterSafe as unknown as Record<string, unknown>,
        },
        metadata: {
          sections: changedSections,
        },
      }, session);

      return { cached, afterSafe };
    });
    if (saved.cached.revision >= this.cache.revision) this.cache = saved.cached;
    return saved.afterSafe;
  }

  toSafeSystemResponse(settings: CachedSystemSettings) {
    const webhook = this.configService?.get<string>('MAIL_WEBHOOK_URL')?.trim();
    const deliveryChannel = webhook && /^https?:\/\//i.test(webhook)
      ? 'WEBHOOK'
      : this.configService?.get<string>('BREVO_API_KEY')?.trim() ? 'BREVO' : 'SMTP';
    const envConfigured = Boolean(
      this.configService?.get<string>('MAIL_WEBHOOK_URL')?.trim() ||
      this.configService?.get<string>('BREVO_API_KEY')?.trim() ||
      (
        this.configService?.get<string>('MAIL_HOST')?.trim() &&
        this.configService?.get<string>('MAIL_USER')?.trim() &&
        this.configService?.get<string>('MAIL_PASSWORD')?.trim()
      ),
    );
    const { smtpPassword, ...emailWithoutPassword } = settings.email;
    return {
      general: settings.general,
      email: {
        ...emailWithoutPassword,
        deliveryChannel,
        deliveryConfigured: deliveryChannel !== 'SMTP' || Boolean(
          (settings.email.smtpHost || this.configService?.get<string>('MAIL_HOST')?.trim()) &&
          (settings.email.smtpUser || this.configService?.get<string>('MAIL_USER')?.trim()) &&
          (smtpPassword || this.configService?.get<string>('MAIL_PASSWORD')?.trim()),
        ),
        hasSmtpPassword: Boolean(smtpPassword && smtpPassword.trim().length > 0),
        hasEnvFallback: envConfigured,
      },
      security: settings.security,
      updatedAt: settings.updatedAt,
    };
  }

  private normalizeSystemSettings(doc?: Partial<SystemSetting> | null): CachedSystemSettings {
    const general = (doc?.general ?? {}) as Partial<GeneralSystemSettings>;
    const email = (doc?.email ?? {}) as Partial<EmailSystemSettings>;
    const security = (doc?.security ?? {}) as Partial<SecuritySystemSettings>;

    return {
      revision: doc?.revision ?? 0,
      general: {
        companyName: general.companyName?.trim() || DEFAULT_GENERAL_SETTINGS.companyName,
        systemName: general.systemName?.trim() || DEFAULT_GENERAL_SETTINGS.systemName,
        companyTagline: general.companyTagline?.trim() ?? DEFAULT_GENERAL_SETTINGS.companyTagline,
        supportEmail: general.supportEmail?.trim() ?? DEFAULT_GENERAL_SETTINGS.supportEmail,
        timezone: general.timezone?.trim() || DEFAULT_GENERAL_SETTINGS.timezone,
        dateFormat: general.dateFormat === 'yyyy-MM-dd' ? 'yyyy-MM-dd' : 'dd/MM/yyyy',
      },
      email: {
        enabled: email.enabled ?? DEFAULT_EMAIL_SETTINGS.enabled,
        smtpHost: email.smtpHost?.trim() ?? DEFAULT_EMAIL_SETTINGS.smtpHost,
        smtpPort: typeof email.smtpPort === 'number' ? email.smtpPort : DEFAULT_EMAIL_SETTINGS.smtpPort,
        smtpSecure: email.smtpSecure ?? DEFAULT_EMAIL_SETTINGS.smtpSecure,
        smtpUser: email.smtpUser?.trim() ?? DEFAULT_EMAIL_SETTINGS.smtpUser,
        smtpPassword: email.smtpPassword ?? '',
        fromEmail: normalizeSenderEmail(email.fromEmail || this.configService?.get<string>('MAIL_FROM')),
        fromName: email.fromName?.trim() || DEFAULT_EMAIL_SETTINGS.fromName,
        events: {
          approvalAssigned: email.events?.approvalAssigned ?? true,
          revisionRequested: email.events?.revisionRequested ?? true,
          decisionCompleted: email.events?.decisionCompleted ?? true,
          slaOverdue: email.events?.slaOverdue ?? true,
        },
      },
      security: {
        minPasswordLength: typeof security.minPasswordLength === 'number' ? security.minPasswordLength : DEFAULT_SECURITY_SETTINGS.minPasswordLength,
        requireUppercase: security.requireUppercase ?? DEFAULT_SECURITY_SETTINGS.requireUppercase,
        requireNumber: security.requireNumber ?? DEFAULT_SECURITY_SETTINGS.requireNumber,
        requireSpecialChar: false,
        maxFailedLoginAttempts: typeof security.maxFailedLoginAttempts === 'number' ? security.maxFailedLoginAttempts : DEFAULT_SECURITY_SETTINGS.maxFailedLoginAttempts,
        lockoutDurationMinutes: typeof security.lockoutDurationMinutes === 'number' ? security.lockoutDurationMinutes : DEFAULT_SECURITY_SETTINGS.lockoutDurationMinutes,
        sessionTtlHours: typeof security.sessionTtlHours === 'number' ? security.sessionTtlHours : DEFAULT_SECURITY_SETTINGS.sessionTtlHours,
      },
      updatedAt: doc?.updatedAt,
    };
  }
}
