import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsString, Matches, ValidateNested } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class WorkspaceModuleUpdateItemDto {
  @ApiProperty({ example: 'EMPLOYEES' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @IsString() @Matches(/^[A-Z][A-Z0-9_]*$/)
  moduleKey: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  isEnabled: boolean;
}

export class BatchUpdateWorkspaceModulesDto {
  @ApiProperty({ type: [WorkspaceModuleUpdateItemDto], minItems: 1, maxItems: 50 })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50)
  @ArrayUnique((item: WorkspaceModuleUpdateItemDto) => item.moduleKey)
  @ValidateNested({ each: true }) @Type(() => WorkspaceModuleUpdateItemDto)
  items: WorkspaceModuleUpdateItemDto[];
}
