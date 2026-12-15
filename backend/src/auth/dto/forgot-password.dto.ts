import { Transform } from 'class-transformer';
import { IsByteLength, IsEmail, IsNotEmpty, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

const normalizeEmail = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toLowerCase() : value;

export class ForgotPasswordRequestDto {
  @ApiProperty({ example: 'employee@workflow.local', format: 'email', maxLength: 255 })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email: string;
}

export class ForgotPasswordVerifyDto {
  @ApiProperty({ example: 'employee@workflow.local', format: 'email', maxLength: 255 })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ example: '123456', minLength: 6, maxLength: 6, writeOnly: true })
  @IsString()
  @Matches(/^\d{6}$/)
  code: string;
}

export class ForgotPasswordResetDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @MinLength(32)
  @MaxLength(512)
  resetToken: string;

  @ApiProperty({ example: 'NewPassword123', maxLength: 72, description: 'Tối đa 72 byte UTF-8; độ mạnh theo cấu hình bảo mật.', writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @IsByteLength(0, 72, { message: 'Mật khẩu không được vượt quá 72 byte UTF-8.' })
  newPassword: string;

  @ApiProperty({ example: 'NewPassword123', maxLength: 72, description: 'Tối đa 72 byte UTF-8.', writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @IsByteLength(0, 72, { message: 'Mật khẩu không được vượt quá 72 byte UTF-8.' })
  confirmPassword: string;
}
