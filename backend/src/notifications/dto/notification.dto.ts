import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsInt, IsMongoId, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { notificationTypes, type NotificationType } from '../schemas/notification.schema.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class NotificationIdParamDto { @IsMongoId() id: string; }
export class ListNotificationsDto {
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() isRead?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
}
export class CreateNotificationDto {
  @ApiPropertyOptional({ example: '66d0f0b74d5b5d4e65e75123', description: 'ObjectId người nhận; bỏ trống khi gửi broadcast toàn phạm vi.' })
  @IsOptional() @IsMongoId() userId?: string;
  @ApiPropertyOptional({ type: [String], description: 'Danh sách ObjectId người nhận khi gửi cho nhiều tài khoản cụ thể.' })
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsMongoId({ each: true }) userIds?: string[];
  @ApiPropertyOptional({ enum: notificationTypes, default: 'SYSTEM' })
  @IsOptional() @IsEnum(notificationTypes) type?: NotificationType = 'SYSTEM';
  @ApiProperty({ example: 'Thông báo lịch họp', maxLength: 160 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @IsNotEmpty() @MaxLength(160) title: string;
  @ApiProperty({ example: 'Mời toàn thể nhân sự tham gia họp giao ban đầu tuần.', maxLength: 500 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @IsNotEmpty() @MaxLength(500) description: string;
  @ApiPropertyOptional({ nullable: true, example: null, maxLength: 200 })
  @IsOptional() @ValidateIf((_, value) => value !== null && value !== undefined) @IsString() @MaxLength(200) link?: string | null;
  @ApiPropertyOptional({ example: 'REQUEST:REQ-001:STEP:MANAGER:ASSIGNED:RUN:1', maxLength: 160 })
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @IsNotEmpty() @MaxLength(160) dedupeKey?: string;
}
export class UpdateNotificationReadDto {
  @ApiProperty({ example: true }) @IsBoolean() isRead: boolean;
  @ApiPropertyOptional({ description: 'Số bình luận trong phiên bản thông báo người dùng đã nhìn thấy.' })
  @IsOptional() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) commentCount?: number;
}
