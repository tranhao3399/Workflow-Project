import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../common/authorization/permission.guard.js';
import { RequirePermissions } from '../common/authorization/require-permissions.decorator.js';
import { APPROVAL_HANDLE_PERMISSION } from '../roles/permission-registry.js';
import { dataResponse } from '../common/http/api-response.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import {
  ApiAuthenticationErrors,
  ApiDataResponseDto,
  ApiResourceConflict,
  ApiResourceNotFound,
  ApiValidationError,
} from '../common/http/swagger-response.dto.js';
import {
  ApprovalTaskIdParamDto,
  ApproveTaskDto,
  ListApprovalInboxDepartmentsDto,
  ListApprovalInboxDto,
  ReassignApprovalTaskDto,
  RequiredDecisionCommentDto,
} from './dto/approval.dto.js';
import { ApprovalsService } from './approvals.service.js';

@Controller('approvals')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiTags('Approvals')
@ApiBearerAuth('access-token')
@ApiAuthenticationErrors()
export class ApprovalsController {
  constructor(private readonly service: ApprovalsService) {}

  @Get('inbox')
  @RequirePermissions(APPROVAL_HANDLE_PERMISSION)
  @ApiOperation({ summary: 'Hộp task phê duyệt của người gọi' })
  @ApiOkResponse({ description: 'Danh sách task có phân trang.', type: Object })
  @ApiValidationError()
  inbox(@Req() request: RequestWithContext, @Query() query: ListApprovalInboxDto) {
    return this.service.inbox(this.userId(request), query);
  }

  @Get('inbox/departments')
  @RequirePermissions(APPROVAL_HANDLE_PERMISSION)
  @ApiOperation({ summary: 'Phòng ban của người gửi trong hộp duyệt của người gọi' })
  @ApiValidationError()
  async inboxDepartments(@Req() request: RequestWithContext, @Query() query: ListApprovalInboxDepartmentsDto) {
    return dataResponse(await this.service.inboxDepartments(this.userId(request), query.scope));
  }

  @Get('tasks/:id')
  @RequirePermissions(APPROVAL_HANDLE_PERMISSION)
  @ApiOperation({ summary: 'Chi tiết task phê duyệt' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của task.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceNotFound()
  @ApiValidationError()
  async findOne(@Req() request: RequestWithContext, @Param() params: ApprovalTaskIdParamDto) {
    return dataResponse(await this.service.findOne(
      this.userId(request),
      params.id,
      this.permissions(request),
    ));
  }

  @Post('tasks/:id/approve')
  @HttpCode(200)
  @RequirePermissions(APPROVAL_HANDLE_PERMISSION)
  @ApiOperation({ summary: 'Phê duyệt task được giao' })
  @ApiBody({ type: ApproveTaskDto })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async approve(
    @Req() request: RequestWithContext,
    @Param() params: ApprovalTaskIdParamDto,
    @Body() input: ApproveTaskDto,
  ) {
    return dataResponse(await this.service.approve(
      request,
      this.userId(request),
      params.id,
      input.comment,
      this.permissions(request),
    ));
  }

  @Post('tasks/:id/reject')
  @HttpCode(200)
  @RequirePermissions(APPROVAL_HANDLE_PERMISSION)
  @ApiOperation({ summary: 'Từ chối task được giao' })
  @ApiBody({ type: RequiredDecisionCommentDto })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async reject(
    @Req() request: RequestWithContext,
    @Param() params: ApprovalTaskIdParamDto,
    @Body() input: RequiredDecisionCommentDto,
  ) {
    return dataResponse(await this.service.reject(
      request,
      this.userId(request),
      params.id,
      input.comment,
      this.permissions(request),
    ));
  }

  @Post('tasks/:id/request-revision')
  @HttpCode(200)
  @RequirePermissions(APPROVAL_HANDLE_PERMISSION)
  @ApiOperation({ summary: 'Yêu cầu người gửi chỉnh sửa phiếu' })
  @ApiBody({ type: RequiredDecisionCommentDto })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async requestRevision(
    @Req() request: RequestWithContext,
    @Param() params: ApprovalTaskIdParamDto,
    @Body() input: RequiredDecisionCommentDto,
  ) {
    return dataResponse(await this.service.requestRevision(
      request,
      this.userId(request),
      params.id,
      input.comment,
      this.permissions(request),
    ));
  }

  @Get('tasks/:id/reassign-candidates')
  @RequirePermissions(APPROVAL_HANDLE_PERMISSION)
  @ApiOperation({ summary: 'Danh sách nhân viên đủ điều kiện nhận chuyển giao task phê duyệt' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của task.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceNotFound()
  @ApiValidationError()
  async listReassignCandidates(
    @Req() request: RequestWithContext,
    @Param() params: ApprovalTaskIdParamDto,
  ) {
    return dataResponse(await this.service.listReassignCandidates(
      this.userId(request),
      params.id,
      this.permissions(request),
    ));
  }

  @Post('tasks/:id/reassign')
  @HttpCode(200)
  @RequirePermissions(APPROVAL_HANDLE_PERMISSION)
  @ApiOperation({ summary: 'Chuyển task cho người phê duyệt khác' })
  @ApiBody({ type: ReassignApprovalTaskDto })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async reassign(
    @Req() request: RequestWithContext,
    @Param() params: ApprovalTaskIdParamDto,
    @Body() input: ReassignApprovalTaskDto,
  ) {
    return dataResponse(await this.service.reassign(
      request,
      this.userId(request),
      params.id,
      input.newAssigneeUserId,
      input.reason,
      this.permissions(request),
    ));
  }

  private userId(request: RequestWithContext): string {
    const userId = request.user?.id;
    if (!userId) throw new UnauthorizedException('Không thể xác định người dùng hiện tại.');
    return userId;
  }

  private permissions(request: RequestWithContext): readonly string[] {
    return request.effectivePermissionKeys ?? request.user?.permissionKeys ?? [];
  }
}
