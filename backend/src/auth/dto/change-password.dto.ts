import { IsByteLength, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ChangePasswordDto {
  @ApiProperty({ example: 'CurrentPassword123', maxLength: 128, writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  currentPassword: string;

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
