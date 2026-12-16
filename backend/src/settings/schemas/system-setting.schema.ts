import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type SystemSettingDocument = HydratedDocument<SystemSetting>;

export interface GeneralSystemSettings {
  companyName: string;
  systemName: string;
  companyTagline: string;
  supportEmail: string;
  timezone: string;
  dateFormat: 'dd/MM/yyyy' | 'yyyy-MM-dd';
}

export interface EmailEventSettings {
  approvalAssigned: boolean;
  revisionRequested: boolean;
  decisionCompleted: boolean;
  slaOverdue: boolean;
}

export interface EmailSystemSettings {
  enabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassword?: string;
  fromEmail: string;
  fromName: string;
  events: EmailEventSettings;
}

export interface SecuritySystemSettings {
  minPasswordLength: number;
  requireUppercase: boolean;
  requireNumber: boolean;
  requireSpecialChar: boolean;
  maxFailedLoginAttempts: number;
  lockoutDurationMinutes: number;
  sessionTtlHours: number;
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSystemSettings = {
  companyName: 'NexaSport',
  systemName: 'Workflow',
  companyTagline: 'SPORTS ENTERPRISE',
  supportEmail: 'support@nexasport.vn',
  timezone: 'Asia/Ho_Chi_Minh',
  dateFormat: 'dd/MM/yyyy',
};

export const DEFAULT_EMAIL_SETTINGS: EmailSystemSettings = {
  enabled: true,
  smtpHost: '',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: '',
  smtpPassword: '',
  fromEmail: '',
  fromName: 'NexaSport Workflow',
  events: {
    approvalAssigned: true,
    revisionRequested: true,
    decisionCompleted: true,
    slaOverdue: true,
  },
};

export const DEFAULT_SECURITY_SETTINGS: SecuritySystemSettings = {
  minPasswordLength: 8,
  requireUppercase: true,
  requireNumber: true,
  requireSpecialChar: false,
  maxFailedLoginAttempts: 5,
  lockoutDurationMinutes: 10,
  sessionTtlHours: 24,
};

@Schema({ collection: 'system_settings', timestamps: true })
export class SystemSetting {
  @Prop({ required: true, default: 0, min: 0 })
  revision: number;
  @Prop({ required: true, unique: true, default: 'GLOBAL', trim: true })
  key: string;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true, default: () => ({ ...DEFAULT_GENERAL_SETTINGS }) })
  general: GeneralSystemSettings;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true, default: () => ({ ...DEFAULT_EMAIL_SETTINGS }) })
  email: EmailSystemSettings;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true, default: () => ({ ...DEFAULT_SECURITY_SETTINGS }) })
  security: SecuritySystemSettings;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: false })
  updatedBy?: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;
}

export const SystemSettingSchema = SchemaFactory.createForClass(SystemSetting);
