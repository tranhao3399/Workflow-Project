import { BadRequestException } from '@nestjs/common';
import { DEFAULT_SECURITY_SETTINGS, type SecuritySystemSettings } from '../../settings/schemas/system-setting.schema.js';

export const MAX_PASSWORD_BYTES = 72;

export function assertPasswordMeetsPolicy(
  password: string,
  security: Pick<SecuritySystemSettings, 'minPasswordLength' | 'requireUppercase' | 'requireNumber'> = DEFAULT_SECURITY_SETTINGS,
): void {
  if (typeof password !== 'string' || !password.length) {
    throw new BadRequestException('Mật khẩu không được để trống.');
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new BadRequestException('Mật khẩu không được vượt quá 72 byte UTF-8.');
  }
  if (password.length < security.minPasswordLength) {
    throw new BadRequestException(`Mật khẩu phải có ít nhất ${security.minPasswordLength} ký tự.`);
  }
  if (security.requireUppercase && !/[A-Z]/.test(password)) {
    throw new BadRequestException('Mật khẩu phải chứa ít nhất 1 chữ cái in hoa.');
  }
  if (security.requireNumber && !/\d/.test(password)) {
    throw new BadRequestException('Mật khẩu phải chứa ít nhất 1 chữ số.');
  }
}
