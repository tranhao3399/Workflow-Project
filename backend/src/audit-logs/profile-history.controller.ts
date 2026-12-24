import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsMongoId } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../common/authorization/permission.guard.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { ApiAuthenticationErrors, ApiValidationError } from '../common/http/swagger-response.dto.js';
import { DefinitionActivityQueryDto } from './dto/definition-activity-query.dto.js';
import { ProfileHistoryService } from './profile-history.service.js';

export class ProfileHistoryIdParamDto {
  @ApiProperty({ description: 'ID đối tượng cần xem lịch sử.' })
  @IsMongoId()
  id!: string;
}

@Controller()
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiTags('Lịch sử hồ sơ và tài khoản')
@ApiBearerAuth('access-token')
@ApiAuthenticationErrors()
@ApiValidationError()
export class ProfileHistoryController {
  constructor(private readonly history: ProfileHistoryService) {}
  private read(request: RequestWithContext, type: 'EMPLOYEE' | 'USER', id: string | undefined, query: DefinitionActivityQueryDto) {
    return this.history.read(request.user!.id, request.effectivePermissionKeys ?? request.user?.permissionKeys ?? [], type, id, query);
  }
  @Get('employees/me/activity')
  @ApiOperation({ summary: 'Lịch sử hồ sơ nhân viên liên kết của chính mình.' })
  @ApiOkResponse({ type: Object })
  ownEmployee(@Req() request: RequestWithContext, @Query() query: DefinitionActivityQueryDto) { return this.read(request, 'EMPLOYEE', undefined, query); }
  @Get('users/me/activity')
  @ApiOperation({ summary: 'Lịch sử thay đổi tài khoản của chính mình.' })
  @ApiOkResponse({ type: Object })
  ownUser(@Req() request: RequestWithContext, @Query() query: DefinitionActivityQueryDto) { return this.read(request, 'USER', undefined, query); }
  @Get('employees/:id/activity')
  @ApiOperation({ summary: 'Lịch sử hồ sơ theo quyền đối tượng và phạm vi nhân viên.' })
  @ApiOkResponse({ type: Object })
  employee(@Req() request: RequestWithContext, @Param() params: ProfileHistoryIdParamDto, @Query() query: DefinitionActivityQueryDto) { return this.read(request, 'EMPLOYEE', params.id, query); }
  @Get('users/:id/activity')
  @ApiOperation({ summary: 'Lịch sử tài khoản; kiểm tra quyền độc lập với hồ sơ nhân viên.' })
  @ApiOkResponse({ type: Object })
  user(@Req() request: RequestWithContext, @Param() params: ProfileHistoryIdParamDto, @Query() query: DefinitionActivityQueryDto) { return this.read(request, 'USER', params.id, query); }
}
