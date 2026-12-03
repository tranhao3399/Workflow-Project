import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../common/authorization/permission.guard.js';
import { RequirePermissions } from '../common/authorization/require-permissions.decorator.js';
import { dataResponse } from '../common/http/api-response.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { UserRole } from '../users/enums/user-role.enum.js';
import { CreateNotificationDto, ListNotificationsDto, NotificationIdParamDto, UpdateNotificationReadDto } from './dto/notification.dto.js';
import { NotificationsService } from './notifications.service.js';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ApiAuthenticationErrors, ApiDataResponseDto, ApiResourceNotFound, ApiValidationError } from '../common/http/swagger-response.dto.js';

@Controller('notifications')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiTags('Thông báo')
@ApiBearerAuth('access-token')
@ApiAuthenticationErrors()
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  private assertSystemAdmin(request: RequestWithContext): void {
    const user = request.user;
    const isAdmin = user?.role === UserRole.ADMIN || Boolean(user?.roles?.includes(UserRole.ADMIN));
    if (!isAdmin) {
      throw new ForbiddenException('Chỉ tài khoản Quản trị hệ thống mới có quyền tạo và gửi thông báo.');
    }
  }

  @Get() @ApiOperation({ summary: 'Danh sách thông báo', description: 'Mọi tài khoản đăng nhập đều xem được thông báo của chính mình.' }) @ApiQuery({ name: 'isRead', required: false, type: Boolean }) @ApiQuery({ name: 'page', required: false, type: Number }) @ApiQuery({ name: 'limit', required: false, type: Number }) @ApiOkResponse({ description: 'Danh sách thông báo theo response runtime.', type: Object }) @ApiValidationError() findAll(@Req() request: RequestWithContext, @Query() query: ListNotificationsDto) { return this.service.findAll(request.user!, query); }
  @Get('recipients') @RequirePermissions('NOTIFICATION.CREATE') @ApiOperation({ summary: 'Danh sách tài khoản nhận thông báo', description: 'Yêu cầu vai trò ADMIN và quyền NOTIFICATION.CREATE.' }) @ApiOkResponse({ description: 'Danh sách người dùng đang hoạt động để chọn gửi thông báo.', type: ApiDataResponseDto }) async listRecipients(@Req() request: RequestWithContext) { this.assertSystemAdmin(request); return dataResponse(await this.service.listRecipients()); }
  @Get(':id') @ApiOperation({ summary: 'Chi tiết thông báo', description: 'Mọi tài khoản đăng nhập đều xem được thông báo của chính mình.' }) @ApiParam({ name: 'id', description: 'MongoDB ObjectId của thông báo.' }) @ApiOkResponse({ description: 'Chi tiết thông báo.', type: ApiDataResponseDto }) @ApiResourceNotFound() @ApiValidationError() async findOne(@Req() request: RequestWithContext, @Param() params: NotificationIdParamDto) { return dataResponse(await this.service.findOne(request.user!, params.id)); }
  @Post()
  @RequirePermissions('NOTIFICATION.CREATE')
  @ApiOperation({ summary: 'Tạo thông báo', description: 'Yêu cầu vai trò ADMIN và quyền NOTIFICATION.CREATE.' })
  @ApiBody({ type: CreateNotificationDto })
  @ApiCreatedResponse({ description: 'Tạo thông báo thành công.', type: ApiDataResponseDto })
  @ApiValidationError()
  async create(@Req() request: RequestWithContext, @Body() input: CreateNotificationDto) { this.assertSystemAdmin(request); return dataResponse(await this.service.create(request, input)); }
  @Patch('read-all') @ApiOperation({ summary: 'Đánh dấu tất cả thông báo đã đọc', description: 'Mọi tài khoản đăng nhập đều cập nhật được thông báo của chính mình.' }) @ApiOkResponse({ description: 'Số thông báo vừa được đánh dấu đã đọc.', type: ApiDataResponseDto }) async markAllRead(@Req() request: RequestWithContext) { return dataResponse(await this.service.markAllRead(request.user!)); }
  @Patch(':id/read') @ApiOperation({ summary: 'Đánh dấu đã đọc', description: 'Mọi tài khoản đăng nhập đều cập nhật được thông báo của chính mình.' }) @ApiParam({ name: 'id', description: 'MongoDB ObjectId của thông báo.' }) @ApiBody({ type: UpdateNotificationReadDto }) @ApiOkResponse({ description: 'Thông báo sau cập nhật trạng thái đọc.', type: ApiDataResponseDto }) @ApiResourceNotFound() @ApiValidationError() async updateRead(@Req() request: RequestWithContext, @Param() params: NotificationIdParamDto, @Body() input: UpdateNotificationReadDto) { return dataResponse(await this.service.updateRead(request.user!, params.id, input.isRead)); }
}
