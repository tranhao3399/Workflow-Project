import { ArrayNotEmpty, IsArray, IsBoolean, IsByteLength, IsEmail, IsMongoId, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateManagedUserDto {
  @ApiPropertyOptional({ example: '66d0f0b74d5b5d4e65e75123', description: 'MongoDB ObjectId của nhân viên nếu có liên kết.' })
  @IsOptional()
  @IsMongoId()
  employeeId?: string;

  @ApiProperty({ example: 'employee@workflow.local', format: 'email', maxLength: 255 })
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ example: 'Temporary123', maxLength: 72, description: 'Tối đa 72 byte UTF-8; độ mạnh theo cấu hình bảo mật.', writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @IsByteLength(0, 72, { message: 'Mật khẩu không được vượt quá 72 byte UTF-8.' })
  temporaryPassword: string;

  @ApiProperty({ type: [String], example: ['66d0f0b74d5b5d4e65e75124'], description: 'Các MongoDB ObjectId của role.' })
  @IsArray() @ArrayNotEmpty() @IsMongoId({ each: true }) roleIds: string[];

  @ApiProperty({ example: true })
  @IsBoolean()
  isActive: boolean;
}
