import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../common/authorization/permission.guard.js';
import { RequirePermissions } from '../common/authorization/require-permissions.decorator.js';
import { dataResponse } from '../common/http/api-response.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { CreateFormGroupDto, FormGroupIdParamDto, ListFormGroupFormsDto, UpdateFormGroupDto } from './dto/form-group.dto.js';
import { FormGroupsService } from './form-groups.service.js';
import { DefinitionActivityQueryDto } from '../audit-logs/dto/definition-activity-query.dto.js';

@Controller('form-groups')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiTags('Form Builder - Nhóm biểu mẫu')
@ApiBearerAuth('access-token')
export class FormGroupsController {
  constructor(private readonly service: FormGroupsService) {}

  @Get()
  @RequirePermissions('FORM_BUILDER.VIEW')
  @ApiOperation({ summary: 'Danh sách nhóm biểu mẫu' })
  async findAll() {
    return dataResponse(await this.service.findAll());
  }

  @Get(':id')
  @RequirePermissions('FORM_BUILDER.VIEW')
  @ApiOperation({ summary: 'Chi tiết nhóm biểu mẫu' })
  async findOne(@Param() params: FormGroupIdParamDto) {
    return dataResponse(await this.service.findOne(params.id));
  }

  @Get(':id/forms')
  @RequirePermissions('FORM_BUILDER.VIEW')
  @ApiOperation({ summary: 'Biểu mẫu thuộc nhóm, mỗi mã lấy phiên bản mới nhất' })
  @ApiOkResponse({ description: 'Danh sách biểu mẫu và phân trang theo số mã biểu mẫu khác nhau.' })
  async findForms(@Param() params: FormGroupIdParamDto, @Query() query: ListFormGroupFormsDto) {
    return this.service.findForms(params.id, query);
  }

  @Get(':id/activity')
  @RequirePermissions('FORM_BUILDER.VIEW')
  @ApiOperation({ summary: 'Lịch sử thay đổi của nhóm biểu mẫu' })
  @ApiOkResponse({ description: 'Lịch sử giới hạn trong nhóm biểu mẫu được chọn.' })
  async activity(@Param() params: FormGroupIdParamDto, @Query() query: DefinitionActivityQueryDto) {
    return this.service.activity(params.id, query);
  }

  @Post()
  @RequirePermissions('FORM_BUILDER.CREATE')
  @ApiOperation({ summary: 'Tạo nhóm biểu mẫu' })
  async create(@Req() request: RequestWithContext, @Body() input: CreateFormGroupDto) {
    return dataResponse(await this.service.create(request, input));
  }

  @Patch(':id')
  @RequirePermissions('FORM_BUILDER.UPDATE')
  @ApiOperation({ summary: 'Cập nhật nhóm biểu mẫu', description: 'Trường bỏ qua được giữ nguyên; null không hợp lệ. Gửi description là chuỗi rỗng để xóa mô tả.' })
  async update(
    @Req() request: RequestWithContext,
    @Param() params: FormGroupIdParamDto,
    @Body() input: UpdateFormGroupDto,
  ) {
    return dataResponse(await this.service.update(request, params.id, input));
  }

  @Delete(':id')
  @RequirePermissions('FORM_BUILDER.DELETE_DRAFT')
  @ApiOperation({ summary: 'Xóa nhóm biểu mẫu không có biểu mẫu' })
  async remove(@Req() request: RequestWithContext, @Param() params: FormGroupIdParamDto) {
    return dataResponse(await this.service.remove(request, params.id));
  }
}
