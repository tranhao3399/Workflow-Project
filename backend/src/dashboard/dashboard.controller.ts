import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { dataResponse } from '../common/http/api-response.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { DashboardService } from './dashboard.service.js';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiAuthenticationErrors, ApiDataResponseDto } from '../common/http/swagger-response.dto.js';
import { DashboardQueryDto } from './dto/dashboard-query.dto.js';

@Controller('dashboard')
@UseGuards(JwtAuthGuard)
@ApiTags('Dashboard')
@ApiBearerAuth('access-token')
@ApiAuthenticationErrors()
export class DashboardController {
  constructor(private readonly service: DashboardService) {}

  @Get()
  @ApiOperation({ summary: 'Dữ liệu dashboard', description: 'Trả về dữ liệu tổng quan phù hợp với vai trò người dùng hiện tại.' })
  @ApiOkResponse({ description: 'Dữ liệu dashboard.', type: ApiDataResponseDto })
  async getDashboard(
    @Req() request: RequestWithContext,
    @Query() query: DashboardQueryDto,
  ) {
    return dataResponse(
      await this.service.getDashboard(
        request.user!,
        request.effectivePermissionKeys ?? request.user?.permissionKeys ?? [],
        query.view,
        query.requestStatus,
      ),
    );
  }
}
