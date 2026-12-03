import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { MailService } from '../mail/mail.service.js';
import type { SafeUser } from '../users/users.service.js';
import {
  SendTestEmailDto,
  UpdatePersonalPreferencesDto,
  UpdateSystemSettingsDto,
} from './dto/settings.dto.js';
import { SettingsService } from './settings.service.js';

@Controller('settings')
@ApiTags('Settings')
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly mailService: MailService,
    private readonly auditLogs: AuditLogService,
  ) {}

  private requireUser(request: RequestWithContext): SafeUser {
    if (!request.user) {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ.');
    }
    return request.user;
  }

  @Get('public')
  @ApiOperation({ summary: 'Lấy cấu hình thương hiệu và quy tắc công khai' })
  getPublicSettings() {
    return this.settingsService.getPublicSettings();
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Lấy cài đặt cá nhân, phiên đăng nhập và cài đặt hệ thống theo vai trò' })
  async getMySettings(@Req() request: RequestWithContext) {
    const user = this.requireUser(request);
    const permissions = request.effectivePermissionKeys ?? user.permissionKeys ?? [];
    return this.settingsService.getMySettingsBundle(user, permissions);
  }

  @Patch('me/preferences')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Cập nhật tùy chọn thông báo và hiển thị cá nhân' })
  async updateMyPreferences(
    @Req() request: RequestWithContext,
    @Body() dto: UpdatePersonalPreferencesDto,
  ) {
    const user = this.requireUser(request);
    return this.settingsService.updateMyPreferences(request, user, dto);
  }

  @Post('me/sessions/revoke-others')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Đăng xuất khỏi tất cả các thiết bị khác' })
  async revokeOtherSessions(@Req() request: RequestWithContext) {
    const user = this.requireUser(request);
    return this.settingsService.revokeOtherSessions(request, user);
  }

  @Delete('me/sessions/:sessionId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Thu hồi một phiên đăng nhập cụ thể' })
  async revokeSession(
    @Req() request: RequestWithContext,
    @Param('sessionId') sessionId: string,
  ) {
    const user = this.requireUser(request);
    return this.settingsService.revokeSpecificSession(request, user, sessionId);
  }

  @Patch('system')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Cập nhật cài đặt hệ thống (chỉ dành cho Admin)' })
  async updateSystemSettings(
    @Req() request: RequestWithContext,
    @Body() dto: UpdateSystemSettingsDto,
  ) {
    const user = this.requireUser(request);
    const permissions = request.effectivePermissionKeys ?? user.permissionKeys ?? [];
    const updated = await this.settingsService.updateSystemSettings(
      request,
      user,
      permissions,
      dto,
    );
    if (dto.email) {
      this.mailService.invalidateTransporter();
    }
    return updated;
  }

  @Post('system/test-email')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Gửi email kiểm tra kết nối SMTP' })
  async sendTestEmail(
    @Req() request: RequestWithContext,
    @Body() dto: SendTestEmailDto,
  ) {
    const user = this.requireUser(request);
    const permissions = request.effectivePermissionKeys ?? user.permissionKeys ?? [];
    if (!this.settingsService.canUpdateSystem(user, permissions)) {
      throw new ForbiddenException('Bạn không có quyền gửi email kiểm tra hệ thống.');
    }
    const result = await this.mailService.sendTestEmail(
      dto.recipientEmail.trim(),
      user.fullName,
    );
    await this.auditLogs.record(request, {
      action: 'SYSTEM_SETTING.TEST_EMAIL',
      description: result.sent
        ? `Đã gửi email kiểm tra SMTP tới ${dto.recipientEmail.trim()}.`
        : `Gửi email kiểm tra SMTP tới ${dto.recipientEmail.trim()} thất bại.`,
      outcome: result.sent ? AuditOutcome.SUCCESS : AuditOutcome.FAILED,
      resource: {
        type: 'WORKSPACE_MODULE',
        id: 'SYSTEM_SETTINGS',
        code: dto.recipientEmail.trim(),
        name: 'Kiểm tra kết nối SMTP',
      },
      metadata: {
        recipientEmail: dto.recipientEmail.trim(),
      },
    });
    if (!result.sent) {
      throw new BadRequestException(result.message);
    }
    return result;
  }
}
