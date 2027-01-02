import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { normalizeSenderEmail } from '../../mail/sender-address.js';

export class UpdateGeneralSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  companyName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  systemName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  companyTagline?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  supportEmail?: string;

  // Accepted from older clients during rolling deployment; never persisted.
  @IsOptional()
  @IsIn(['dd/MM/yyyy', 'yyyy-MM-dd'])
  dateFormat?: 'dd/MM/yyyy' | 'yyyy-MM-dd';
}

export class UpdateEmailEventSettingsDto {
  @IsOptional()
  @IsBoolean()
  approvalAssigned?: boolean;

  @IsOptional()
  @IsBoolean()
  revisionRequested?: boolean;

  @IsOptional()
  @IsBoolean()
  decisionCompleted?: boolean;

  @IsOptional()
  @IsBoolean()
  slaOverdue?: boolean;
}

export class UpdateEmailSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  smtpHost?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  smtpPort?: number;

  @IsOptional()
  @IsBoolean()
  smtpSecure?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  smtpUser?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  smtpPassword?: string;

  @IsOptional()
  @IsBoolean()
  clearSmtpPassword?: boolean;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? normalizeSenderEmail(value) : value)
  @ValidateIf((_object, value) => value !== '')
  @IsEmail()
  @MaxLength(160)
  fromEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  fromName?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateEmailEventSettingsDto)
  events?: UpdateEmailEventSettingsDto;
}

export class UpdateSecuritySettingsDto {
  @IsOptional()
  @IsInt()
  @Min(6)
  @Max(32)
  minPasswordLength?: number;

  @IsOptional()
  @IsBoolean()
  requireUppercase?: boolean;

  @IsOptional()
  @IsBoolean()
  requireNumber?: boolean;

  @IsOptional()
  @IsBoolean()
  requireSpecialChar?: boolean; // Legacy request property; validation does not use it.

  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(20)
  maxFailedLoginAttempts?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  lockoutDurationMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  sessionTtlHours?: number;
}

export class UpdateSystemSettingsDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateGeneralSettingsDto)
  general?: UpdateGeneralSettingsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateEmailSettingsDto)
  email?: UpdateEmailSettingsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateSecuritySettingsDto)
  security?: UpdateSecuritySettingsDto;
}

export class SendTestEmailDto {
  @IsEmail({}, { message: 'Vui lòng nhập địa chỉ email nhận thử hợp lệ.' })
  recipientEmail: string;
}

/** Legacy request shape for older clients. These preferences are no longer saved. */
export class UpdatePersonalWorkspacePreferencesDto {
  @IsOptional()
  @IsIn(['MY_WORK', 'HR', 'SYSTEM', ''])
  defaultDashboardView?: 'MY_WORK' | 'HR' | 'SYSTEM' | '';

  @IsOptional()
  @IsIn([10, 20, 50])
  defaultPageSize?: 10 | 20 | 50;

  @IsOptional()
  @IsBoolean()
  sidebarCollapsedByDefault?: boolean;
}

export class UpdatePersonalPreferencesDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateEmailEventSettingsDto)
  emailNotifications?: UpdateEmailEventSettingsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => UpdatePersonalWorkspacePreferencesDto)
  workspace?: UpdatePersonalWorkspacePreferencesDto;
}
