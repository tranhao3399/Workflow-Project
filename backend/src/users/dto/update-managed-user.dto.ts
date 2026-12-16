import { IsArray, IsBoolean, IsByteLength, IsEmail, IsMongoId, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateManagedUserDto {
  @ApiPropertyOptional({ nullable: true, description: 'Hồ sơ nhân viên; null để gỡ liên kết trong cùng lần lưu tài khoản.' })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsMongoId({ message: 'Mã hồ sơ nhân viên không hợp lệ.' })
  employeeId?: string | null;
  @ApiPropertyOptional({ example: 'employee@workflow.local', format: 'email', maxLength: 255 })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ type: [String], example: ['66d0f0b74d5b5d4e65e75124'] })
  @IsOptional() @IsArray() @IsMongoId({ each: true }) roleIds?: string[];

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: 'NewPassword123', maxLength: 72, description: 'Tối đa 72 byte UTF-8; độ mạnh theo cấu hình bảo mật.', writeOnly: true })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @IsByteLength(0, 72, { message: 'Mật khẩu không được vượt quá 72 byte UTF-8.' })
  newPassword?: string;
}

export class UpdateManagedUserStatusDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  isActive: boolean;
}
