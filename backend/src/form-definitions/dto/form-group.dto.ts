import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trim = ({ value }: { value: unknown }): unknown => typeof value === 'string' ? value.trim() : value;

export class CreateFormGroupDto {
  @ApiProperty({ example: 'HUMAN_RESOURCES', pattern: '^[A-Z][A-Z0-9_]*$', maxLength: 80 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @IsString() @IsNotEmpty() @MaxLength(80) @Matches(/^[A-Z][A-Z0-9_]*$/)
  code: string;

  @ApiProperty({ example: 'Nhân sự', maxLength: 160 })
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(160)
  name: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 9999 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(9999)
  sortOrder?: number;
}

export class UpdateFormGroupDto {
  @ApiPropertyOptional({ example: 'HUMAN_RESOURCES', pattern: '^[A-Z][A-Z0-9_]*$', maxLength: 80 })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @IsString({ message: 'Mã nhóm phải là chuỗi.' }) @IsNotEmpty({ message: 'Mã nhóm không được để trống.' })
  @MaxLength(80, { message: 'Mã nhóm không được vượt quá 80 ký tự.' })
  @Matches(/^[A-Z][A-Z0-9_]*$/, { message: 'Mã nhóm chỉ gồm A-Z, 0-9, dấu gạch dưới và bắt đầu bằng chữ cái.' })
  code?: string;

  @ApiPropertyOptional({ example: 'Nhân sự', maxLength: 160 })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trim) @IsString({ message: 'Tên nhóm phải là chuỗi.' }) @IsNotEmpty({ message: 'Tên nhóm không được để trống.' })
  @MaxLength(160, { message: 'Tên nhóm không được vượt quá 160 ký tự.' })
  name?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trim) @IsString({ message: 'Mô tả phải là chuỗi.' })
  @MaxLength(1000, { message: 'Mô tả không được vượt quá 1000 ký tự.' })
  description?: string;

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean({ message: 'Trạng thái phải là giá trị đúng hoặc sai.' })
  isActive?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 9999 })
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number) @IsInt({ message: 'Thứ tự phải là số nguyên.' })
  @Min(0, { message: 'Thứ tự không được nhỏ hơn 0.' }) @Max(9999, { message: 'Thứ tự không được lớn hơn 9999.' })
  sortOrder?: number;
}

export class FormGroupIdParamDto {
  @ApiProperty()
  @IsMongoId()
  id: string;
}

export class ListFormGroupFormsDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @Type(() => Number) @IsInt() @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 100 })
  @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit = 10;
}
