import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import { assertPasswordMeetsPolicy } from '../common/validation/password-policy.js';
import { hasCurrentPasswordVersion } from './password-version.policy.js';
import { MailService } from '../mail/mail.service.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { extractClientIp } from '../common/http/request-ip.js';
import { UsersService } from '../users/users.service.js';
import type { SafeUser, SafeUserWithPermissions } from '../users/users.service.js';
import { LoginDto } from './dto/login.dto.js';
import { ForgotPasswordRequestDto, ForgotPasswordResetDto, ForgotPasswordVerifyDto } from './dto/forgot-password.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { JwtPayload } from './interfaces/jwt-payload.interface.js';
import { AuthRateLimit, type AuthRateLimitAction } from './schemas/auth-rate-limit.schema.js';
import { UserSession, UserSessionDocument } from './schemas/user-session.schema.js';
import { PasswordResetRequest } from './schemas/password-reset-request.schema.js';
import { SettingsService } from '../settings/settings.service.js';

const LOGIN_IP_LIMIT = 30;
const LOGIN_IP_WINDOW_MS = 60_000;
const FAILED_LOGIN_LIMIT = 5;
const FAILED_LOGIN_WINDOW_MS = 15 * 60_000;
const ACCOUNT_LOCK_MS = 10 * 60_000;
const PASSWORD_RESET_TTL_MS = 10 * 60_000;
const PASSWORD_RESET_MAX_ATTEMPTS = 5;
const PASSWORD_RESET_SEQUENCE_TTL_MS = 30 * 60_000;
const PASSWORD_RESET_SEND_DELAYS_MS = [60_000, 3 * 60_000, 5 * 60_000, 30 * 60_000] as const;

export interface PasswordResetRequestResult {
  message: string;
  canVerifyOtp: boolean;
  retryAfterSeconds: number;
  resendLocked: boolean;
}

interface PasswordResetSendClaim {
  shouldSend: boolean;
  retryAfterSeconds: number;
  resendLocked: boolean;
}

export interface AuthTokenResult {
  accessToken: string;
  accessTokenExpiresAt: string;
  sessionExpiresAt: string;
  user: SafeUserWithPermissions;
  refreshToken: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly auditLogService: AuditLogService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
    @InjectModel(UserSession.name) private readonly sessionModel: Model<UserSession>,
    @InjectModel(AuthRateLimit.name) private readonly rateLimitModel: Model<AuthRateLimit>,
    @InjectModel(PasswordResetRequest.name) private readonly passwordResetRequestModel: Model<PasswordResetRequest>,
    @Optional() private readonly settingsService?: SettingsService,
  ) {}

  async requestPasswordReset(request: RequestWithContext, input: ForgotPasswordRequestDto): Promise<PasswordResetRequestResult> {
    const now = new Date();
    const email = input.email.trim().toLowerCase();
    const user = await this.usersService.findByEmailForAuth(email);
    const safeUser = user ? await this.usersService.toSafeUser(user) : undefined;
    const sendClaim = await this.claimPasswordResetSend(email, now);
    if (!sendClaim.shouldSend) {
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: 'AUTH.PASSWORD_RESET_OTP_REQUEST_FAILED',
        outcome: AuditOutcome.FAILED,
        description: 'Yêu cầu gửi mã OTP đặt lại mật khẩu bị từ chối do đang trong thời gian chờ.',
        resource: this.passwordResetUserResource(safeUser, email),
        metadata: {
          ...(email ? { attemptedEmail: email } : {}),
          retryAfterSeconds: sendClaim.retryAfterSeconds,
          failureReason: 'Yêu cầu gửi mã OTP quá nhanh (đang trong thời gian chờ).',
        },
      });
      const pending = user?.isActive && await this.passwordResetRequestModel.findOne({
        userId: user._id, passwordVersion: user.passwordVersion ?? 0, status: 'PENDING', expiresAt: { $gt: now },
      }).select('_id').lean().exec();
      return {
        ...this.passwordResetRequestResponse(sendClaim, Boolean(pending)),
        message: 'Vui lòng chờ trước khi yêu cầu gửi mã xác minh mới.',
      };
    }

    const otp = this.createPasswordResetOtp();
    const otpHash = await bcrypt.hash(otp, 12);
    if (!user?.isActive) {
      const failureReason = user
        ? 'Tài khoản đã ngưng hoạt động.'
        : 'Email chưa được đăng ký tài khoản.';
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: 'AUTH.PASSWORD_RESET_OTP_REQUEST_FAILED',
        outcome: AuditOutcome.FAILED,
        description: `Gửi mã OTP đặt lại mật khẩu thất bại: ${failureReason}`,
        resource: this.passwordResetUserResource(safeUser, email),
        metadata: {
          ...(email ? { attemptedEmail: email } : {}),
          failureReason,
        },
      });
      return this.passwordResetRequestResponse(sendClaim, false);
    }

    await this.passwordResetRequestModel.findOneAndUpdate(
      { userId: user._id },
      {
        $set: {
          emailSnapshot: email,
          passwordVersion: user.passwordVersion ?? 0,
          otpHash,
          attemptCount: 0,
          maxAttempts: PASSWORD_RESET_MAX_ATTEMPTS,
          lastSentAt: now,
          status: 'PENDING',
          expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
        },
        $unset: {
          verifiedAt: 1,
          resetTokenHash: 1,
          resetTokenExpiresAt: 1,
          usedAt: 1,
          invalidatedAt: 1,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).exec();
    const delivered = await this.mailService.sendPasswordResetOtp(email, otp).catch(() => false);
    if (!delivered) {
      await this.passwordResetRequestModel.updateOne(
        { userId: user._id, otpHash, status: 'PENDING' },
        { $set: { status: 'INVALIDATED', invalidatedAt: new Date() } },
      ).exec();
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: 'AUTH.PASSWORD_RESET_OTP_REQUEST_FAILED',
        outcome: AuditOutcome.FAILED,
        description: 'Dịch vụ email không tiếp nhận yêu cầu gửi mã xác minh.',
        resource: this.passwordResetUserResource(safeUser, email),
        metadata: { failureReason: 'Không gửi được qua kênh email đã cấu hình.' },
      });
      return {
        ...this.passwordResetRequestResponse(sendClaim, false),
        message: 'Không gửi được mã xác minh. Vui lòng thử lại sau thời gian chờ.',
      };
    }
    await this.auditLogService.recordForResolvedActor(request, undefined, {
      action: 'AUTH.PASSWORD_RESET_OTP_REQUESTED',
      outcome: AuditOutcome.SUCCESS,
      description: 'Dịch vụ email đã tiếp nhận yêu cầu gửi mã xác minh đặt lại mật khẩu.',
      resource: this.passwordResetUserResource(safeUser, email),
      metadata: {
        recipientEmail: email,
        retryAfterSeconds: sendClaim.retryAfterSeconds,
      },
    });
    return this.passwordResetRequestResponse(sendClaim, true);
  }

  async verifyPasswordResetOtp(request: RequestWithContext, input: ForgotPasswordVerifyDto): Promise<{ resetToken: string }> {
    const now = new Date();
    const email = input.email.trim().toLowerCase();
    const user = await this.usersService.findByEmailForAuth(email);
    const safeUser = user ? await this.usersService.toSafeUser(user) : undefined;
    if (!user || !user.isActive) {
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: 'AUTH.PASSWORD_RESET_OTP_FAILED',
        outcome: AuditOutcome.FAILED,
        description: 'Xác minh mã OTP đặt lại mật khẩu thất bại.',
        resource: this.passwordResetUserResource(safeUser, email),
        metadata: {
          ...(email ? { attemptedEmail: email } : {}),
          failureReason: !user
            ? 'Email chưa được đăng ký tài khoản.'
            : 'Tài khoản đã ngưng hoạt động.',
        },
      });
      throw new BadRequestException('Mã xác minh không hợp lệ hoặc đã hết hạn.');
    }
    const resetRequest = await this.passwordResetRequestModel.findOne({
      userId: user._id,
      passwordVersion: user.passwordVersion ?? 0,
      emailSnapshot: email,
      status: 'PENDING',
      attemptCount: { $lt: PASSWORD_RESET_MAX_ATTEMPTS },
      expiresAt: { $gt: now },
    }).select('+otpHash').exec();
    if (!resetRequest || !resetRequest.otpHash) {
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: 'AUTH.PASSWORD_RESET_OTP_FAILED',
        outcome: AuditOutcome.FAILED,
        description: 'Xác minh mã OTP đặt lại mật khẩu thất bại do mã không tồn tại hoặc đã hết hạn.',
        resource: this.passwordResetUserResource(safeUser, email),
        metadata: {
          ...(email ? { attemptedEmail: email } : {}),
          failureReason: 'Mã xác minh không hợp lệ hoặc đã hết hạn.',
        },
      });
      throw new BadRequestException('Mã xác minh không hợp lệ hoặc đã hết hạn.');
    }

    if (!await bcrypt.compare(input.code, resetRequest.otpHash)) {
      // Bind to the exact OTP generation so a delayed check cannot affect a resent code.
      const attempt = await this.passwordResetRequestModel.findOneAndUpdate(
        {
          _id: resetRequest._id,
          otpHash: resetRequest.otpHash,
          status: 'PENDING',
          attemptCount: { $lt: PASSWORD_RESET_MAX_ATTEMPTS },
          expiresAt: { $gt: new Date() },
        },
        { $inc: { attemptCount: 1 } },
        { returnDocument: 'after' },
      ).exec();
      const isInvalidated = Boolean(attempt && attempt.attemptCount >= PASSWORD_RESET_MAX_ATTEMPTS);
      if (isInvalidated) {
        await this.passwordResetRequestModel.updateOne(
          { _id: resetRequest._id, otpHash: resetRequest.otpHash, status: 'PENDING', attemptCount: { $gte: PASSWORD_RESET_MAX_ATTEMPTS } },
          { $set: { status: 'INVALIDATED', invalidatedAt: new Date() } },
        ).exec();
      }
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: isInvalidated ? 'AUTH.PASSWORD_RESET_OTP_INVALIDATED' : 'AUTH.PASSWORD_RESET_OTP_FAILED',
        outcome: AuditOutcome.FAILED,
        description: isInvalidated
          ? 'Mã OTP đặt lại mật khẩu đã bị vô hiệu hóa do nhập sai quá số lần cho phép.'
          : 'Nhập sai mã OTP đặt lại mật khẩu.',
        resource: this.passwordResetUserResource(safeUser, email),
        metadata: {
          ...(email ? { attemptedEmail: email } : {}),
          ...(attempt ? { attemptCount: attempt.attemptCount } : {}),
          maxAttempts: PASSWORD_RESET_MAX_ATTEMPTS,
          failureReason: !attempt
            ? 'Mã xác minh không hợp lệ hoặc đã hết hạn.'
            : isInvalidated
            ? 'Mã xác minh đã vượt quá số lần cho phép.'
            : 'Mã xác minh không hợp lệ.',
        },
      });
      if (isInvalidated) {
        throw new BadRequestException('Mã xác minh đã vượt quá số lần cho phép. Vui lòng gửi mã mới.');
      }
      throw new BadRequestException(attempt ? 'Mã xác minh không hợp lệ.' : 'Mã xác minh không hợp lệ hoặc đã hết hạn.');
    }

    const resetToken = this.createResetToken();
    const verifiedAt = new Date();
    const verified = await this.passwordResetRequestModel.findOneAndUpdate(
      {
        _id: resetRequest._id,
        otpHash: resetRequest.otpHash,
        status: 'PENDING',
        attemptCount: { $lt: PASSWORD_RESET_MAX_ATTEMPTS },
        expiresAt: { $gt: verifiedAt },
      },
      {
        $set: {
          verifiedAt,
          status: 'VERIFIED',
          resetTokenHash: this.hashResetToken(resetToken),
          resetTokenExpiresAt: new Date(verifiedAt.getTime() + PASSWORD_RESET_TTL_MS),
        },
      },
      { returnDocument: 'after' },
    ).exec();
    if (!verified) {
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: 'AUTH.PASSWORD_RESET_OTP_FAILED',
        outcome: AuditOutcome.FAILED,
        description: 'Xác minh mã OTP đặt lại mật khẩu thất bại do mã không hợp lệ hoặc đã hết hạn.',
        resource: this.passwordResetUserResource(safeUser, email),
        metadata: {
          ...(email ? { attemptedEmail: email } : {}),
          failureReason: 'Mã xác minh không hợp lệ hoặc đã hết hạn.',
        },
      });
      throw new BadRequestException('Mã xác minh không hợp lệ hoặc đã hết hạn.');
    }
    await this.auditLogService.recordForResolvedActor(request, safeUser, {
      action: 'AUTH.PASSWORD_RESET_OTP_VERIFIED',
      outcome: AuditOutcome.SUCCESS,
      description: 'Đã xác minh mã OTP đặt lại mật khẩu thành công.',
      resource: this.passwordResetUserResource(safeUser, email),
    });
    return { resetToken };
  }

  async resetPassword(request: RequestWithContext, input: ForgotPasswordResetDto): Promise<{ message: string }> {
    const now = new Date();
    const resolveActorForResetToken = async () => {
      if (typeof this.passwordResetRequestModel.findOne !== 'function') {
        return { actor: undefined, userId: undefined, email: undefined };
      }
      const pending = await this.passwordResetRequestModel.findOne({
        resetTokenHash: this.hashResetToken(input.resetToken),
        status: 'VERIFIED',
        resetTokenExpiresAt: { $gt: now },
      }).lean().exec();
      if (!pending) return { actor: undefined, userId: undefined, email: undefined };
      const targetUser = await this.usersService.findByIdForAuth(pending.userId.toString());
      const actor = targetUser ? await this.usersService.toSafeUser(targetUser) : undefined;
      return {
        actor,
        userId: pending.userId.toString(),
        email: actor?.email ?? pending.emailSnapshot,
      };
    };

    try {
      if (input.newPassword !== input.confirmPassword) {
        throw new BadRequestException('Xác nhận mật khẩu mới không khớp.');
      }
      this.assertPasswordMeetsSystemPolicy(input.newPassword);
    } catch (error) {
      const target = await resolveActorForResetToken().catch(() => ({
        actor: undefined,
        userId: undefined,
        email: undefined,
      }));
      await this.auditLogService.recordForResolvedActor(request, target.actor, {
        action: 'AUTH.PASSWORD_RESET_FAILED',
        outcome: AuditOutcome.FAILED,
        description: 'Đặt lại mật khẩu thất bại do mật khẩu mới không hợp lệ.',
        resource: {
          type: 'USER',
          ...(target.userId ? { id: target.userId } : {}),
          ...(target.email ? { code: target.email } : {}),
        },
        metadata: {
          ...(target.email ? { attemptedEmail: target.email } : {}),
          failureReason: error instanceof Error ? error.message : 'Mật khẩu mới không hợp lệ.',
        },
      });
      throw error;
    }

    const user = await this.passwordResetRequestModel.db.transaction(async (session) => {
      const resetRequest = await this.passwordResetRequestModel.findOneAndUpdate(
        {
          resetTokenHash: this.hashResetToken(input.resetToken),
          status: 'VERIFIED',
          resetTokenExpiresAt: { $gt: new Date() },
          passwordVersion: { $exists: true },
        },
        { $set: { usedAt: new Date(), status: 'USED' } },
        { returnDocument: 'before', session },
      ).select('+resetTokenHash').exec();
      if (!resetRequest) {
        throw new BadRequestException('Phiên đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Vui lòng xác minh mã lại.');
      }
      const updated = await this.usersService.resetPasswordFromForgotPassword(
        resetRequest.userId.toString(), input.newPassword, resetRequest.passwordVersion, session,
      );
      if (!updated) {
        throw new BadRequestException('Phiên đặt lại mật khẩu không còn hiệu lực. Vui lòng yêu cầu mã mới.');
      }
      return updated;
    }).catch(async (error: unknown) => {
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: 'AUTH.PASSWORD_RESET_FAILED',
        outcome: AuditOutcome.FAILED,
        description: 'Đặt lại mật khẩu thất bại do phiên đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.',
        resource: { type: 'USER' },
        metadata: {
          failureReason: 'Phiên đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.',
        },
      });
      throw error;
    });
    const safeUser = await this.usersService.toSafeUser(user);
    await this.auditLogService.recordForResolvedActor(request, safeUser, {
      action: 'AUTH.PASSWORD_RESET_SUCCEEDED',
      outcome: AuditOutcome.SUCCESS,
      description: 'Đã đặt lại mật khẩu thành công qua OTP.',
      resource: { type: 'USER', id: safeUser.id, code: safeUser.email },
    });
    return { message: 'Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.' };
  }

  async changePassword(request: RequestWithContext, input: ChangePasswordDto): Promise<{ message: string }> {
    const userId = request.user?.id;
    const resolveActor = async () => {
      if (!userId) return undefined;
      const found = await this.usersService.findByIdForAuth(userId);
      return found ? await this.usersService.toSafeUser(found) : undefined;
    };
    const recordChangeFailure = async (failureReason: string, resolvedSafeUser?: SafeUser) => {
      const safeUser = resolvedSafeUser ?? await resolveActor().catch(() => undefined);
      await this.auditLogService.recordForResolvedActor(request, safeUser, {
        action: 'USER.PASSWORD_CHANGE_FAILED',
        outcome: AuditOutcome.FAILED,
        description: `Đổi mật khẩu thất bại: ${failureReason}`,
        resource: {
          type: 'USER',
          ...(safeUser?.id ? { id: safeUser.id } : userId ? { id: userId } : {}),
          ...(safeUser?.email ? { code: safeUser.email } : {}),
        },
        metadata: { failureReason },
      });
    };

    try {
      if (input.newPassword !== input.confirmPassword) {
        throw new BadRequestException('Xác nhận mật khẩu mới không khớp.');
      }
      this.assertPasswordMeetsSystemPolicy(input.newPassword);
    } catch (error) {
      await recordChangeFailure(error instanceof Error ? error.message : 'Mật khẩu mới không hợp lệ.');
      throw error;
    }

    if (!userId) throw new UnauthorizedException('Phiên đăng nhập không hợp lệ.');

    const user = await this.usersService.findByIdForAuth(userId);
    if (!user || !user.isActive) {
      await recordChangeFailure('Tài khoản không còn hoạt động.');
      throw new UnauthorizedException('Tài khoản không còn hoạt động.');
    }
    const safeUser = await this.usersService.toSafeUser(user);
    if (!await bcrypt.compare(input.currentPassword, user.passwordHash)) {
      await recordChangeFailure('Mật khẩu hiện tại không chính xác.', safeUser);
      throw new BadRequestException('Mật khẩu hiện tại không chính xác.');
    }
    if (await bcrypt.compare(input.newPassword, user.passwordHash)) {
      await recordChangeFailure('Mật khẩu mới phải khác mật khẩu hiện tại.', safeUser);
      throw new BadRequestException('Mật khẩu mới phải khác mật khẩu hiện tại.');
    }

    const updated = await this.usersService.resetPasswordFromForgotPassword(userId, input.newPassword, user.passwordVersion ?? 0);
    if (!updated) {
      await recordChangeFailure('Mật khẩu đã thay đổi trong lúc xử lý.', safeUser);
      throw new ConflictException({ code: 'PASSWORD_CHANGED', message: 'Mật khẩu đã được thay đổi. Vui lòng đăng nhập lại.' });
    }
    const updatedSafeUser = await this.usersService.toSafeUser(updated);
    await this.auditLogService.recordForResolvedActor(request, updatedSafeUser, {
      action: 'USER.PASSWORD_CHANGED',
      outcome: AuditOutcome.SUCCESS,
      description: 'Đã đổi mật khẩu tài khoản thành công.',
      resource: { type: 'USER', id: updatedSafeUser.id, code: updatedSafeUser.email },
    });
    return { message: 'Đổi mật khẩu thành công. Vui lòng đăng nhập lại.' };
  }

  private passwordResetUserResource(safeUser: SafeUser | undefined, email?: string) {
    return {
      type: 'USER',
      ...(safeUser?.id ? { id: safeUser.id } : {}),
      ...(safeUser?.email || email ? { code: safeUser?.email ?? email } : {}),
    };
  }

  async login(request: RequestWithContext, loginDto: LoginDto): Promise<AuthTokenResult> {
    const now = new Date();
    const ipAddress = this.getIpAddress(request);
    const email = loginDto.email.trim().toLowerCase();
    if (await this.consumeRateLimit('LOGIN_IP', ipAddress, LOGIN_IP_LIMIT, LOGIN_IP_WINDOW_MS, now)) {
      await this.auditLogService.recordForResolvedActor(request, undefined, {
        action: 'USER.LOGIN_FAILED', outcome: AuditOutcome.FAILED,
        resource: { type: 'AUTH_SESSION', code: email },
        metadata: { attemptedEmail: email, failureReason: 'Vượt quá số lần đăng nhập cho phép từ địa chỉ IP này. Vui lòng thử lại sau.' },
      });
      throw this.tooManyLoginAttempts();
    }
    const user = await this.usersService.findByEmailForAuth(email);
    const authenticatedPasswordVersion = user?.passwordVersion ?? 0;
    if (!user || !user.isActive) {
      await this.recordFailedLogin(request, undefined, email, ipAddress, now,
        user ? 'Tài khoản đã ngưng hoạt động.' : 'Email chưa được đăng ký tài khoản.');
      throw this.invalidCredentials();
    }
    if (user.loginLockedUntil && user.loginLockedUntil > now) {
      await this.recordLoginLocked(request, await this.usersService.toSafeUser(user));
      throw new UnauthorizedException('Không thể đăng nhập. Vui lòng thử lại sau ít phút.');
    }
    if (!await bcrypt.compare(loginDto.password, user.passwordHash)) {
      await this.recordFailedLogin(request, await this.usersService.toSafeUser(user), email, ipAddress, now, 'Mật khẩu không chính xác.');
      throw this.invalidCredentials();
    }

    await Promise.all([this.usersService.resetLoginFailures(user.id), this.usersService.recordLogin(user.id)]);
    const safeUser = await this.usersService.toSafeUser(user);
    const { session, refreshToken } = await this.createSession(safeUser.id, request, now, authenticatedPasswordVersion);
    await this.assertSessionUsable(session, request, new Date());
    const userWithPermissions = await this.usersService.findSafeByIdWithPermissions(safeUser.id);
    const result = await this.issueTokens(userWithPermissions, session, refreshToken);
    await this.auditLogService.recordForResolvedActor(request, safeUser, {
      action: 'USER.LOGIN_SUCCEEDED', outcome: AuditOutcome.SUCCESS, resource: { type: 'USER', id: safeUser.id, code: safeUser.email },
    });
    return result;
  }

  async refresh(request: RequestWithContext, refreshToken?: string): Promise<AuthTokenResult> {
    if (!refreshToken) throw this.sessionError('SESSION_EXPIRED');
    const now = new Date();
    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const session = await this.sessionModel.findOne({ refreshTokenHash }).exec();
    if (!session) {
      const reusedSession = await this.sessionModel.findOne({ previousRefreshTokenHash: refreshTokenHash }).exec();
      if (reusedSession) {
        await this.revokeSession(reusedSession, 'REFRESH_TOKEN_REUSE', request, 'USER.SESSION_REVOKED');
        throw this.sessionError('SESSION_REVOKED');
      }
      throw this.sessionError('SESSION_EXPIRED');
    }
    await this.assertSessionUsable(session, request, now);
    const nextRefreshToken = this.createRefreshToken();
    const rotated = await this.sessionModel.findOneAndUpdate(
      { _id: session._id, refreshTokenHash, revokedAt: null, expiresAt: { $gt: now } },
      { $set: { refreshTokenHash: this.hashRefreshToken(nextRefreshToken), previousRefreshTokenHash: refreshTokenHash, lastSeenAt: now } },
      { returnDocument: 'after' },
    ).exec();
    if (!rotated) throw this.sessionError('SESSION_REVOKED');
    await this.assertSessionUsable(rotated, request, new Date());
    const user = await this.usersService.findSafeByIdWithPermissions(session.userId.toString());
    return this.issueTokens(user, rotated, nextRefreshToken);
  }

  async logout(request: RequestWithContext): Promise<{ message: string }> {
    const sessionId = request.user?.sessionId;
    if (sessionId) {
      const session = await this.sessionModel.findOne({ _id: sessionId, userId: request.user?.id, revokedAt: null }).exec();
      if (session) await this.revokeSession(session, 'LOGOUT', request, 'USER.LOGOUT');
    }
    return { message: 'Đã đăng xuất.' };
  }

  getRefreshCookieName(): string { return this.configService.get<string>('REFRESH_COOKIE_NAME', 'workflow.refresh-token'); }
  getRefreshCookieSameSite(): 'lax' | 'strict' | 'none' {
    const raw = this.configService.get<string>('REFRESH_COOKIE_SAME_SITE', '').trim().toLowerCase();
    if (raw === 'none' || raw === 'strict' || raw === 'lax') return raw;
    const isProduction = this.configService.get<string>('NODE_ENV', '').toLowerCase() === 'production';
    const isSecure = this.configService.get<string>('REFRESH_COOKIE_SECURE', 'false').toLowerCase() === 'true';
    return isProduction && isSecure ? 'none' : 'lax';
  }
  getRefreshCookieSecure(): boolean {
    if (this.getRefreshCookieSameSite() === 'none') return true;
    return this.configService.get<string>('REFRESH_COOKIE_SECURE', 'false').toLowerCase() === 'true';
  }

  private async createSession(userId: string, request: RequestWithContext, now: Date, passwordVersion: number): Promise<{ session: UserSessionDocument; refreshToken: string }> {
    const expiresAt = new Date(now.getTime() + this.sessionAbsoluteTtlHours() * 60 * 60 * 1000);
    const refreshToken = this.createRefreshToken();
    const session = await this.sessionModel.create({
      userId, passwordVersion, refreshTokenHash: this.hashRefreshToken(refreshToken), userAgent: request.headers['user-agent']?.slice(0, 1000), ipAddress: this.getIpAddress(request), createdAt: now, lastSeenAt: now, expiresAt, revokedAt: null,
    });
    return { session, refreshToken };
  }

  private async issueTokens(user: SafeUserWithPermissions, session: UserSessionDocument, rotatedRefreshToken?: string): Promise<AuthTokenResult> {
    const payload: JwtPayload = { sub: user.id, sid: session._id.toString(), email: user.email, passwordVersion: session.passwordVersion ?? 0 };
    const accessToken = await this.jwtService.signAsync(payload);
    const refreshToken = rotatedRefreshToken ?? '';
    if (!refreshToken) throw new UnauthorizedException('Không thể tạo phiên đăng nhập.');
    return {
      accessToken,
      accessTokenExpiresAt: new Date(Date.now() + this.accessTokenTtlMs()).toISOString(),
      sessionExpiresAt: session.expiresAt.toISOString(),
      user,
      refreshToken,
    };
  }

  private async assertSessionUsable(session: UserSessionDocument, request: RequestWithContext, now: Date): Promise<void> {
    if (session.revokedAt) throw this.sessionError('SESSION_REVOKED');
    if (session.expiresAt <= now) {
      await this.revokeSession(session, 'EXPIRED', request, 'USER.SESSION_EXPIRED');
      throw this.sessionError('SESSION_EXPIRED');
    }
    const user = await this.usersService.findById(session.userId.toString());
    if (!user || !user.isActive) {
      await this.revokeSession(session, 'ACCOUNT_INACTIVE', request, 'USER.SESSION_REVOKED');
      throw this.sessionError('SESSION_REVOKED');
    }
    if (!hasCurrentPasswordVersion(user, session)) {
      await this.revokeSession(session, 'PASSWORD_CHANGED', request, 'USER.SESSION_REVOKED');
      throw this.sessionError('SESSION_REVOKED');
    }
  }

  private async revokeSession(session: UserSessionDocument, reason: string, request: RequestWithContext, action: string): Promise<void> {
    const updated = await this.sessionModel.findOneAndUpdate(
      { _id: session._id, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: reason } }, { returnDocument: 'after' },
    ).exec();
    if (!updated) return;
    const user = await this.usersService.findById(session.userId.toString());
    const actor = user ? await this.usersService.toSafeUser(user) : undefined;
    await this.auditLogService.recordForResolvedActor(request, actor, {
      action, outcome: AuditOutcome.SUCCESS, resource: { type: 'USER_SESSION', id: session._id.toString() },
    });
  }

  private async recordFailedLogin(request: RequestWithContext, actor: SafeUser | undefined, email: string, ipAddress: string, now: Date, failureReason = 'Thông tin đăng nhập không chính xác.'): Promise<void> {
    const security = this.settingsService?.getCached().security;
    const failedLoginLimit = security?.maxFailedLoginAttempts ?? FAILED_LOGIN_LIMIT;
    const accountLockMs = security?.lockoutDurationMinutes
      ? security.lockoutDurationMinutes * 60_000
      : ACCOUNT_LOCK_MS;
    const pairExceeded = await this.consumeRateLimit('LOGIN_FAILURE', `${email}:${ipAddress}`, failedLoginLimit, FAILED_LOGIN_WINDOW_MS, now);
    let locked = false;
    if (actor) {
      const failedUser = await this.usersService.recordLoginFailure(
        actor.id,
        now,
        new Date(now.getTime() - FAILED_LOGIN_WINDOW_MS),
        new Date(now.getTime() + accountLockMs),
        failedLoginLimit,
      );
      locked = Boolean(failedUser?.loginLockedUntil && failedUser.loginLockedUntil > now);
    }
    await this.auditLogService.recordForResolvedActor(request, actor, {
      action: 'USER.LOGIN_FAILED',
      outcome: AuditOutcome.FAILED,
      resource: {
        type: 'AUTH_SESSION',
        ...(actor?.id ? { id: actor.id } : {}),
        ...(email ? { code: email } : {}),
      },
      metadata: {
        failureReason,
        ...(email ? { attemptedEmail: email } : {}),
        ...(ipAddress ? { ipAddress } : {}),
      },
    });
    if (locked && actor) await this.recordLoginLocked(request, actor);
    if (pairExceeded) throw this.tooManyLoginAttempts();
  }

  private async recordLoginLocked(request: RequestWithContext, actor: SafeUser): Promise<void> {
    await this.auditLogService.recordForResolvedActor(request, actor, {
      action: 'USER.LOGIN_LOCKED', outcome: AuditOutcome.FAILED,
      resource: { type: 'USER', id: actor.id, code: actor.email },
      metadata: { failureReason: 'Tài khoản đang bị khóa tạm thời do đăng nhập sai quá số lần cho phép.' },
    });
  }

  private async consumeRateLimit(action: AuthRateLimitAction, subject: string, limit: number, windowMs: number, now: Date): Promise<boolean> {
    const subjectHash = this.hashRateLimitSubject(subject);
    const active = await this.rateLimitModel.findOneAndUpdate({ action, subjectHash, expiresAt: { $gt: now } }, { $inc: { count: 1 }, $set: { updatedAt: now } }, { returnDocument: 'after' }).exec();
    if (active) return active.count > limit;
    const reset = await this.rateLimitModel.findOneAndUpdate({ action, subjectHash, expiresAt: { $lte: now } }, { $set: { count: 1, windowStartedAt: now, expiresAt: new Date(now.getTime() + windowMs), updatedAt: now }, $unset: { blockedUntil: 1 } }, { returnDocument: 'after' }).exec();
    if (reset) return false;
    try {
      await this.rateLimitModel.create({ action, subjectHash, count: 1, windowStartedAt: now, expiresAt: new Date(now.getTime() + windowMs), updatedAt: now });
      return false;
    } catch (error) {
      if (isMongoDuplicateKeyError(error)) return this.consumeRateLimit(action, subject, limit, windowMs, now);
      throw error;
    }
  }

  private hashRateLimitSubject(subject: string): string {
    return createHash('sha256').update(subject.trim().toLowerCase()).digest('hex');
  }

  private async claimPasswordResetSend(email: string, now: Date): Promise<PasswordResetSendClaim> {
    const action: AuthRateLimitAction = 'PASSWORD_RESET_COOLDOWN';
    const subjectHash = this.hashRateLimitSubject(email);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await this.rateLimitModel.findOne({ action, subjectHash }).exec();
      const isActive = Boolean(current && current.expiresAt > now);
      const blockedUntil = current?.blockedUntil ?? current?.expiresAt;

      if (current && isActive && blockedUntil && blockedUntil > now) {
        return {
          shouldSend: false,
          retryAfterSeconds: this.secondsUntil(blockedUntil, now),
          resendLocked: current.count >= PASSWORD_RESET_SEND_DELAYS_MS.length,
        };
      }

      const sendCount = isActive && current
        ? Math.min(current.count + 1, PASSWORD_RESET_SEND_DELAYS_MS.length)
        : 1;
      const delayMs = PASSWORD_RESET_SEND_DELAYS_MS[sendCount - 1];
      const nextAllowedAt = new Date(now.getTime() + delayMs);
      const expiresAt = new Date(now.getTime() + (
        sendCount === PASSWORD_RESET_SEND_DELAYS_MS.length
          ? delayMs
          : PASSWORD_RESET_SEQUENCE_TTL_MS
      ));

      if (current) {
        const result = await this.rateLimitModel.updateOne(
          { _id: current._id, count: current.count, updatedAt: current.updatedAt },
          {
            $set: {
              count: sendCount,
              windowStartedAt: isActive ? current.windowStartedAt : now,
              blockedUntil: nextAllowedAt,
              expiresAt,
              updatedAt: now,
            },
          },
        ).exec();
        if (result.modifiedCount !== 1) continue;
      } else {
        try {
          await this.rateLimitModel.create({
            action,
            subjectHash,
            count: sendCount,
            windowStartedAt: now,
            blockedUntil: nextAllowedAt,
            expiresAt,
            updatedAt: now,
          });
        } catch (error) {
          if (isMongoDuplicateKeyError(error)) continue;
          throw error;
        }
      }

      return {
        shouldSend: true,
        retryAfterSeconds: Math.ceil(delayMs / 1000),
        resendLocked: sendCount === PASSWORD_RESET_SEND_DELAYS_MS.length,
      };
    }

    const latest = await this.rateLimitModel.findOne({ action, subjectHash }).exec();
    const retryAt = latest?.blockedUntil ?? new Date(now.getTime() + PASSWORD_RESET_SEND_DELAYS_MS[0]);
    return {
      shouldSend: false,
      retryAfterSeconds: this.secondsUntil(retryAt, now),
      resendLocked: Boolean(latest && latest.count >= PASSWORD_RESET_SEND_DELAYS_MS.length),
    };
  }

  private secondsUntil(target: Date, now: Date): number {
    return Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 1000));
  }

  private passwordResetRequestResponse(claim: PasswordResetSendClaim, canVerifyOtp: boolean): PasswordResetRequestResult {
    return {
      message: canVerifyOtp
        ? 'Mã xác minh đã được gửi.'
        : 'Không thể gửi mã xác minh. Email chưa được đăng ký hoặc tài khoản đã ngưng hoạt động.',
      canVerifyOtp,
      retryAfterSeconds: claim.retryAfterSeconds,
      resendLocked: claim.resendLocked,
    };
  }

  private createPasswordResetOtp(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private createResetToken(): string { return randomBytes(48).toString('base64url'); }
  private hashResetToken(token: string): string { return createHash('sha256').update(token).digest('hex'); }
  private createRefreshToken(): string { return randomBytes(64).toString('base64url'); }
  private hashRefreshToken(token: string): string { return createHash('sha256').update(token).digest('hex'); }
  private accessTokenTtlMs(): number {
    const match = /^(\d+)(ms|s|m|h)$/.exec(this.configService.get<string>('JWT_ACCESS_TTL', '15m').trim());
    if (!match) return 15 * 60 * 1000;
    const amount = Number(match[1]);
    const multiplier = match[2] === 'h' ? 60 * 60 * 1000 : match[2] === 'm' ? 60 * 1000 : match[2] === 's' ? 1000 : 1;
    return amount * multiplier;
  }
  private sessionAbsoluteTtlHours(): number {
    const configuredHours = this.settingsService?.getCached().security.sessionTtlHours;
    if (typeof configuredHours === 'number' && configuredHours > 0) {
      return configuredHours;
    }
    const value = Number(this.configService.get<string>('SESSION_ABSOLUTE_TTL_HOURS', '24'));
    return Number.isFinite(value) && value > 0 ? value : 24;
  }

  private assertPasswordMeetsSystemPolicy(password: string): void {
    assertPasswordMeetsPolicy(password, this.settingsService?.getCached().security);
  }
  private getIpAddress(request: RequestWithContext): string {
    return extractClientIp(request) ?? 'unknown';
  }
  private invalidCredentials(): UnauthorizedException { return new UnauthorizedException('Email hoặc mật khẩu không chính xác'); }
  private tooManyLoginAttempts(): HttpException { return new HttpException('Không thể đăng nhập. Vui lòng thử lại sau ít phút.', HttpStatus.TOO_MANY_REQUESTS); }
  private sessionError(code: 'SESSION_EXPIRED' | 'SESSION_REVOKED'): UnauthorizedException { return new UnauthorizedException({ message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', code }); }
}
