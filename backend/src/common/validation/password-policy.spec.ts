import { beforeAll, describe, expect, it } from 'vitest';
import { assertPasswordMeetsPolicy } from './password-policy.js';
import { DEFAULT_SECURITY_SETTINGS } from '../../settings/schemas/system-setting.schema.js';
import { configurePasswordPolicy, passwordPolicyError } from '../../../../frontend/src/utils/password-policy.js';
import { validateSync } from 'class-validator';
import { ChangePasswordDto } from '../../auth/dto/change-password.dto.js';
import { ForgotPasswordResetDto } from '../../auth/dto/forgot-password.dto.js';
import { CreateManagedUserDto } from '../../users/dto/create-managed-user.dto.js';
import { UpdateManagedUserDto } from '../../users/dto/update-managed-user.dto.js';
import { ResetManagedUserPasswordDto } from '../../users/dto/reset-managed-user-password.dto.js';

describe('Frontend/backend bcrypt UTF-8 password limit', () => {
  beforeAll(() => configurePasswordPolicy(DEFAULT_SECURITY_SETTINGS));

  it.each([
    { password: 'A1' + 'a'.repeat(70), bytes: 72, valid: true },
    { password: 'A1' + 'a'.repeat(71), bytes: 73, valid: false },
    { password: 'A1' + 'ắ'.repeat(23), bytes: 71, valid: true },
    { password: 'A1' + 'ắ'.repeat(24), bytes: 74, valid: false },
    { password: 'Ab12' + '😀'.repeat(17), bytes: 72, valid: true },
    { password: 'Ab12' + '😀'.repeat(18), bytes: 76, valid: false },
  ])('given a $bytes-byte UTF-8 password, when validating both layers, then valid=$valid', ({ password, bytes, valid }) => {
    expect(Buffer.byteLength(password, 'utf8')).toBe(bytes);
    for (const [Dto, field] of [
      [ChangePasswordDto, 'newPassword'], [ChangePasswordDto, 'confirmPassword'],
      [ForgotPasswordResetDto, 'newPassword'], [ForgotPasswordResetDto, 'confirmPassword'],
      [CreateManagedUserDto, 'temporaryPassword'], [UpdateManagedUserDto, 'newPassword'],
      [ResetManagedUserPasswordDto, 'newPassword'],
    ] as const) {
      const dto = Object.assign(new Dto(), { [field]: password });
      const errors = validateSync(dto).filter((error) => error.property === field);
      expect(errors.length, `${Dto.name}.${field}`).toBe(valid ? 0 : 1);
      if (!valid) expect(errors[0]?.constraints?.isByteLength).toBe('Mật khẩu không được vượt quá 72 byte UTF-8.');
    }
    if (valid) {
      expect(() => assertPasswordMeetsPolicy(password)).not.toThrow();
      expect(passwordPolicyError(password)).toBeUndefined();
    } else {
      expect(() => assertPasswordMeetsPolicy(password)).toThrow('Mật khẩu không được vượt quá 72 byte UTF-8.');
      expect(passwordPolicyError(password)).toBe('Mật khẩu không được vượt quá 72 byte UTF-8.');
    }
  });
});
