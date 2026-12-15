import { ApiProperty } from '@nestjs/swagger';
import { IsByteLength, IsNotEmpty, IsString } from 'class-validator';

export class ResetManagedUserPasswordDto {
  @ApiProperty({ example: 'NewPassword123', maxLength: 72, description: 'Tối đa 72 byte UTF-8; độ mạnh theo cấu hình bảo mật.', writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @IsByteLength(0, 72, { message: 'Mật khẩu không được vượt quá 72 byte UTF-8.' })
  newPassword: string;
}
