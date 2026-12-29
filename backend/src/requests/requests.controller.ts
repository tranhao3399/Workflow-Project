import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../common/authorization/permission.guard.js';
import { RequirePermissions } from '../common/authorization/require-permissions.decorator.js';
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
  ComposeRequestParamDto,
  CreateRequestDto,
  ListRequestsDto,
  RequestCommentDto,
  RequestIdParamDto,
  RequestResponseDto,
  UpdateRequestDto,
  RequestVersionDto,
  requestStatusGroups,
} from './dto/request.dto.js';
import { RequestsService } from './requests.service.js';

@Controller('requests')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiTags('Requests')
@ApiBearerAuth('access-token')
@ApiAuthenticationErrors()
export class RequestsController {
  constructor(private readonly service: RequestsService) {}

  @Get('available-forms')
  @ApiOperation({ summary: 'Danh sách biểu mẫu có thể tạo phiếu' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  async availableForms(@Req() request: RequestWithContext) {
    return dataResponse(await this.service.availableForms(this.userId(request)));
  }

  @Get('all')
  @RequirePermissions('REQUESTS.VIEW_ALL')
  @ApiOperation({ summary: 'Danh sách tất cả phiếu yêu cầu' })
  @ApiOkResponse({ description: 'Danh sách có phân trang.', type: Object })
  @ApiQuery({ name: 'statusGroup', required: false, enum: requestStatusGroups })
  @ApiValidationError()
  findAll(@Req() request: RequestWithContext, @Query() query: ListRequestsDto) {
    return this.service.findAll(this.userId(request), query);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách phiếu của người gọi' })
  @ApiOkResponse({ description: 'Danh sách có phân trang.', type: Object })
  @ApiQuery({ name: 'statusGroup', required: false, enum: requestStatusGroups })
  @ApiValidationError()
  findOwn(@Req() request: RequestWithContext, @Query() query: ListRequestsDto) {
    return this.service.findOwn(this.userId(request), query);
  }

  @Get('managed')
  @ApiOperation({ summary: 'Danh sách phiếu thuộc phạm vi đơn vị người gọi quản lý' })
  @ApiOkResponse({ description: 'Danh sách có phân trang và giới hạn theo cây tổ chức.', type: Object })
  @ApiQuery({ name: 'statusGroup', required: false, enum: requestStatusGroups })
  @ApiValidationError()
  findManaged(@Req() request: RequestWithContext, @Query() query: ListRequestsDto) {
    return this.service.findManaged(this.userId(request), query, this.permissions(request));
  }

  @Get('managed/departments')
  @ApiOperation({ summary: 'Danh sách phòng ban / đơn vị thuộc phạm vi theo dõi phiếu của người gọi' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  async managedDepartments(@Req() request: RequestWithContext) {
    return dataResponse(await this.service.getManagedDepartments(
      this.userId(request),
      this.permissions(request),
    ));
  }

  @Get('compose/:formDefinitionId')
  @ApiOperation({ summary: 'Khởi tạo dữ liệu biểu mẫu trước khi lưu phiếu nháp' })
  @ApiParam({ name: 'formDefinitionId', description: 'MongoDB ObjectId của Form Definition đang PUBLISHED.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceNotFound()
  @ApiResourceConflict()
  @ApiValidationError()
  async composeDraftContext(
    @Req() request: RequestWithContext,
    @Param() params: ComposeRequestParamDto,
  ) {
    return dataResponse(await this.service.composeDraftContext(
      this.userId(request),
      params.formDefinitionId,
    ));
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Lịch sử xử lý phiếu' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của phiếu.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceNotFound()
  @ApiValidationError()
  async history(@Req() request: RequestWithContext, @Param() params: RequestIdParamDto) {
    return dataResponse(await this.service.history(
      this.userId(request),
      params.id,
      this.permissions(request),
    ));
  }

  @Post(':id/comments')
  @HttpCode(201)
  @ApiOperation({ summary: 'Thêm bình luận vào phiếu yêu cầu' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của phiếu.' })
  @ApiBody({ type: RequestCommentDto })
  @ApiCreatedResponse({ type: ApiDataResponseDto })
  @ApiResourceNotFound()
  @ApiValidationError()
  async addComment(
    @Req() request: RequestWithContext,
    @Param() params: RequestIdParamDto,
    @Body() input: RequestCommentDto,
  ) {
    return dataResponse(await this.service.addComment(
      request,
      this.userId(request),
      params.id,
      input.comment,
      this.permissions(request),
    ));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết phiếu yêu cầu' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của phiếu.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceNotFound()
  @ApiValidationError()
  async findOne(@Req() request: RequestWithContext, @Param() params: RequestIdParamDto) {
    return dataResponse(await this.service.findOne(
      this.userId(request),
      params.id,
      this.permissions(request),
    ));
  }

  @Post()
  @ApiOperation({ summary: 'Tạo phiếu DRAFT' })
  @ApiBody({ type: CreateRequestDto })
  @ApiCreatedResponse({ type: RequestResponseDto })
  @ApiResourceConflict()
  @ApiValidationError()
  async create(@Req() request: RequestWithContext, @Body() input: CreateRequestDto) {
    return dataResponse(await this.service.create(
      request,
      this.userId(request),
      input,
      this.permissions(request),
    ));
  }

  @Post(':id/recreate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Tạo phiếu DRAFT mới từ một bản nháp dùng Definition cũ' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của phiếu nháp nguồn.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async recreate(@Req() request: RequestWithContext, @Param() params: RequestIdParamDto) {
    return dataResponse(await this.service.recreateFromDraft(
      request,
      this.userId(request),
      params.id,
      this.permissions(request),
    ));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Cập nhật dữ liệu phiếu chưa hoàn tất' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của phiếu.' })
  @ApiBody({ type: UpdateRequestDto })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async update(
    @Req() request: RequestWithContext,
    @Param() params: RequestIdParamDto,
    @Body() input: UpdateRequestDto,
  ) {
    return dataResponse(await this.service.update(
      request,
      this.userId(request),
      params.id,
      input,
      this.permissions(request),
    ));
  }

  @Post(':id/submit')
  @ApiBody({ type: RequestVersionDto, required: false })
  @HttpCode(200)
  @ApiOperation({ summary: 'Gửi phiếu DRAFT vào Workflow' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của phiếu.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async submit(@Req() request: RequestWithContext, @Param() params: RequestIdParamDto, @Body() input?: RequestVersionDto) {
    return dataResponse(await this.service.submit(
      request,
      this.userId(request),
      params.id,
      this.permissions(request),
      input?.expectedVersion,
    ));
  }

  @Post(':id/resubmit')
  @ApiBody({ type: RequestVersionDto, required: false })
  @HttpCode(200)
  @ApiOperation({ summary: 'Gửi lại phiếu đã được yêu cầu chỉnh sửa' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của phiếu.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async resubmit(@Req() request: RequestWithContext, @Param() params: RequestIdParamDto, @Body() input?: RequestVersionDto) {
    return dataResponse(await this.service.resubmit(
      request,
      this.userId(request),
      params.id,
      this.permissions(request),
      input?.expectedVersion,
    ));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Xóa phiếu DRAFT chưa từng gửi' })
  @ApiParam({ name: 'id', description: 'MongoDB ObjectId của phiếu.' })
  @ApiOkResponse({ type: ApiDataResponseDto })
  @ApiResourceConflict()
  @ApiResourceNotFound()
  @ApiValidationError()
  async remove(@Req() request: RequestWithContext, @Param() params: RequestIdParamDto) {
    return dataResponse(await this.service.remove(request, this.userId(request), params.id));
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
