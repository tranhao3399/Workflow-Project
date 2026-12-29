import * as bcrypt from 'bcrypt';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';

const now = new Date('2026-09-24T07:30:00.000Z');
const user = {
  id: '64b64b64b64b64b64b64b640',
  _id: { toString: () => '64b64b64b64b64b64b64b640' },
  fullName: 'Test User',
  email: 'test@example.com',
  roleIds: [{ toString: () => '64b64b64b64b64b64b64b642' }],
  department: 'Engineering',
  isActive: true,
  passwordHash: '',
  createdAt: now,
  updatedAt: now,
};
const safeUser = { id: user.id, fullName: user.fullName, email: user.email, role: 'EMPLOYEE' as const, roles: ['EMPLOYEE' as const], department: user.department, isActive: true, createdAt: now, updatedAt: now };
const request = { headers: { 'user-agent': 'vitest' }, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } };

function queryResult<T>(value: T) { return { exec: vi.fn().mockResolvedValue(value) }; }

function createService(overrides: {
  sessionFindOne?: ReturnType<typeof vi.fn>;
  sessionFindOneAndUpdate?: ReturnType<typeof vi.fn>;
  sessionCreate?: ReturnType<typeof vi.fn>;
  userFindByEmail?: ReturnType<typeof vi.fn>;
  userFindByIdForAuth?: ReturnType<typeof vi.fn>;
  userFindById?: ReturnType<typeof vi.fn>;
  resetPasswordFromForgotPassword?: ReturnType<typeof vi.fn>;
  passwordResetFindOne?: ReturnType<typeof vi.fn>;
  passwordResetFindOneAndUpdate?: ReturnType<typeof vi.fn>;
  passwordResetUpdateOne?: ReturnType<typeof vi.fn>;
  rateLimitFindOne?: ReturnType<typeof vi.fn>;
  rateLimitFindOneAndUpdate?: ReturnType<typeof vi.fn>;
  settingsService?: { getCached: ReturnType<typeof vi.fn> };
  configValues?: Record<string, string>;
} = {}) {
  const users = {
    findByEmailForAuth: overrides.userFindByEmail ?? vi.fn().mockResolvedValue(user),
    findByIdForAuth: overrides.userFindByIdForAuth ?? vi.fn().mockResolvedValue(user),
    resetPasswordFromForgotPassword: overrides.resetPasswordFromForgotPassword ?? vi.fn().mockResolvedValue(user),
    resetLoginFailures: vi.fn().mockResolvedValue(undefined),
    recordLogin: vi.fn().mockResolvedValue(undefined),
    toSafeUser: vi.fn().mockResolvedValue(safeUser),
    findSafeByIdWithPermissions: vi.fn().mockResolvedValue({ ...safeUser, permissionKeys: [] }),
    findById: overrides.userFindById ?? vi.fn().mockResolvedValue(user),
    recordLoginFailure: vi.fn(),
  };
  const session = {
    findOne: overrides.sessionFindOne ?? vi.fn(),
    findOneAndUpdate: overrides.sessionFindOneAndUpdate ?? vi.fn(),
    create: overrides.sessionCreate ?? vi.fn(),
  };
  const rateLimit = {
    findOne: overrides.rateLimitFindOne ?? vi.fn().mockReturnValue(queryResult(null)),
    findOneAndUpdate: overrides.rateLimitFindOneAndUpdate ?? vi.fn().mockReturnValue(queryResult(null)),
    updateOne: vi.fn().mockReturnValue(queryResult({ modifiedCount: 1 })),
    create: vi.fn().mockResolvedValue(undefined),
  };
  const jwt = { signAsync: vi.fn().mockResolvedValue('access-token') };
  const audit = { recordForResolvedActor: vi.fn().mockResolvedValue(undefined) };
  const mail = { sendPasswordResetOtp: vi.fn().mockResolvedValue(true) };
  const config = {
    get: vi.fn((key: string, fallback?: string) => (
      overrides.configValues?.[key] ?? (key === 'SESSION_ABSOLUTE_TTL_HOURS' ? '24' : fallback)
    )),
  };
  const passwordResetRequest = {
    db: { transaction: vi.fn(async (work) => work({})) },
    findOne: overrides.passwordResetFindOne ?? vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue(queryResult(null)), lean: vi.fn().mockReturnValue(queryResult(null)) }),
    findOneAndUpdate: overrides.passwordResetFindOneAndUpdate
      ?? vi.fn().mockReturnValue(queryResult({ id: 'password-reset-request' })),
    updateOne: overrides.passwordResetUpdateOne ?? vi.fn().mockReturnValue(queryResult({ modifiedCount: 1 })),
  };
  return { service: new AuthService(users as never, jwt as never, audit as never, mail as never, config as never, session as never, rateLimit as never, passwordResetRequest as never, overrides.settingsService as never), users, session, rateLimit, mail, jwt, audit, passwordResetRequest };
}

describe('AuthService failed login audit reasons', () => {
  it.each([
    ['missing', 'Email chưa được đăng ký tài khoản.'],
    ['inactive', 'Tài khoản đã ngưng hoạt động.'],
    ['password', 'Mật khẩu không chính xác.'],
    ['locked', 'Tài khoản đang bị khóa tạm thời do đăng nhập sai quá số lần cho phép.'],
  ] as const)('given %s login failure, when authenticating, then audit its specific reason without credentials', async (failure, reason) => {
    const account = failure === 'missing' ? null : { ...user, isActive: failure !== 'inactive',
      passwordHash: await bcrypt.hash('CorrectPassword123', 4),
      ...(failure === 'locked' ? { loginLockedUntil: new Date(Date.now() + 60_000) } : {}),
    };
    const { service, audit } = createService({ userFindByEmail: vi.fn().mockResolvedValue(account) });
    await expect(service.login(request as never, { email: user.email, password: 'WrongPrivatePassword123' })).rejects.toMatchObject({ status: 401 });
    expect(audit.recordForResolvedActor).toHaveBeenCalledWith(expect.anything(), failure === 'missing' || failure === 'inactive' ? undefined : safeUser, expect.objectContaining({ metadata: expect.objectContaining({ failureReason: reason }) }));
    expect(JSON.stringify(audit.recordForResolvedActor.mock.calls)).not.toContain('WrongPrivatePassword123');
  });
  it('given an IP login limit reached, when authenticating, then record the rate-limit reason', async () => {
    const { service, audit } = createService();
    vi.spyOn(service as unknown as { consumeRateLimit(): Promise<boolean> }, 'consumeRateLimit').mockResolvedValueOnce(true);
    await expect(service.login(request as never, { email: user.email, password: 'PrivatePassword123' })).rejects.toMatchObject({ status: 429 });
    expect(audit.recordForResolvedActor).toHaveBeenCalledWith(expect.anything(), undefined, expect.objectContaining({ metadata: expect.objectContaining({ failureReason: expect.stringContaining('địa chỉ IP') }) }));
  });
});

describe('AuthService password replacement authorization', () => {
  it('given a versioned account, when requesting recovery, then bind the OTP to that credential version', async () => {
    const { service, passwordResetRequest } = createService({
      userFindByEmail: vi.fn().mockResolvedValue({ ...user, passwordVersion: 7 }),
    });
    await service.requestPasswordReset(request as never, { email: user.email });
    expect(passwordResetRequest.findOneAndUpdate).toHaveBeenCalledWith(
      { userId: user._id },
      expect.objectContaining({ $set: expect.objectContaining({ passwordVersion: 7 }) }),
      expect.any(Object),
    );
  });

  it('given a versioned account, when verifying recovery, then only read OTPs for the same account and version', async () => {
    const { service, passwordResetRequest } = createService({
      userFindByEmail: vi.fn().mockResolvedValue({ ...user, passwordVersion: 7 }),
    });
    await expect(service.verifyPasswordResetOtp(request as never, { email: user.email, code: '123456' })).rejects.toMatchObject({ status: 400 });
    expect(passwordResetRequest.findOne).toHaveBeenCalledWith(expect.objectContaining({ userId: user._id, passwordVersion: 7 }));
  });

  it('given a verified recovery token, when replacing the password, then pass its version and the token transaction to the account update', async () => {
    const { service, users, passwordResetRequest } = createService({
      passwordResetFindOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue(queryResult({ userId: user._id, passwordVersion: 7 })),
      }),
    });
    await service.resetPassword(request as never, { resetToken: 'test-token', newPassword: 'NewPassword123', confirmPassword: 'NewPassword123' });
    expect(passwordResetRequest.db.transaction).toHaveBeenCalledOnce();
    expect(users.resetPasswordFromForgotPassword).toHaveBeenCalledWith(user.id, 'NewPassword123', 7, expect.any(Object));
    expect(passwordResetRequest.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ passwordVersion: { $exists: true } }),
      expect.any(Object), expect.objectContaining({ session: expect.any(Object) }),
    );
  });

  it('given a changed credential version, when an earlier self-change finishes, then return conflict without reporting success', async () => {
    const account = { ...user, passwordHash: await bcrypt.hash('CurrentPass123', 4), passwordVersion: 7 };
    const { service, users, audit } = createService({
      userFindByIdForAuth: vi.fn().mockResolvedValue(account),
      resetPasswordFromForgotPassword: vi.fn().mockResolvedValue(null),
    });
    await expect(service.changePassword({ ...request, user: { id: user.id } } as never, {
      currentPassword: 'CurrentPass123', newPassword: 'NewPassword123', confirmPassword: 'NewPassword123',
    })).rejects.toMatchObject({ status: 409 });
    expect(users.resetPasswordFromForgotPassword).toHaveBeenCalledWith(user.id, 'NewPassword123', 7);
    expect(audit.recordForResolvedActor).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: 'USER.PASSWORD_CHANGED' }));
  });
});

describe('AuthService credential-version races', () => {
  const currentSession = (passwordVersion: number) => ({
    _id: { toString: () => '64b64b64b64b64b64b64b641' }, userId: user._id,
    passwordVersion, revokedAt: null, expiresAt: new Date(Date.now() + 60_000),
  });

  it('given a password reset completed before a pending login inserts its session, when login resumes, then revoke the stale session without issuing tokens', async () => {
    const snapshot = { ...user, passwordHash: await bcrypt.hash('Original12345', 4), passwordVersion: 0 };
    let version = 0;
    const session = currentSession(0);
    const sessionCreate = vi.fn().mockImplementation(async () => { version = 1; return session; });
    const revoke = vi.fn().mockReturnValue(queryResult({ ...session, revokedAt: new Date() }));
    const { service, jwt } = createService({
      userFindByEmail: vi.fn().mockResolvedValue(snapshot),
      userFindById: vi.fn().mockImplementation(async () => ({ ...user, passwordVersion: version })),
      sessionCreate, sessionFindOneAndUpdate: revoke,
    });
    await expect(service.login(request as never, { email: user.email, password: 'Original12345' })).rejects.toMatchObject({ status: 401, response: { code: 'SESSION_REVOKED' } });
    expect(sessionCreate).toHaveBeenCalledWith(expect.objectContaining({ passwordVersion: 0 }));
    expect(revoke).toHaveBeenCalledWith(expect.anything(), { $set: expect.objectContaining({ revokedReason: 'PASSWORD_CHANGED' }) }, expect.anything());
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('given a stale session without revokedAt, when refreshing after password reset, then deny refresh and revoke the session', async () => {
    const session = currentSession(0);
    const revoke = vi.fn().mockReturnValue(queryResult({ ...session, revokedAt: new Date() }));
    const { service, jwt } = createService({ sessionFindOne: vi.fn().mockReturnValue(queryResult(session)), sessionFindOneAndUpdate: revoke, userFindById: vi.fn().mockResolvedValue({ ...user, passwordVersion: 1 }) });
    await expect(service.refresh(request as never, 'test-refresh-token')).rejects.toMatchObject({ status: 401 });
    expect(revoke).toHaveBeenCalledWith(expect.anything(), { $set: expect.objectContaining({ revokedReason: 'PASSWORD_CHANGED' }) }, expect.anything());
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('given password reset during refresh rotation, when rotation finishes, then recheck the version before issuing a token', async () => {
    const session = currentSession(0);
    const { service, jwt } = createService({
      sessionFindOne: vi.fn().mockReturnValue(queryResult(session)),
      sessionFindOneAndUpdate: vi.fn().mockReturnValueOnce(queryResult(session)).mockReturnValueOnce(queryResult({ ...session, revokedAt: new Date() })),
      userFindById: vi.fn().mockResolvedValueOnce({ ...user, passwordVersion: 0 }).mockResolvedValue({ ...user, passwordVersion: 1 }),
    });
    await expect(service.refresh(request as never, 'test-refresh-token')).rejects.toMatchObject({ status: 401 });
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('given matching versions after reset, when refreshing, then issue a token carrying the session credential version', async () => {
    const session = currentSession(2);
    const { service, jwt } = createService({ sessionFindOne: vi.fn().mockReturnValue(queryResult(session)), sessionFindOneAndUpdate: vi.fn().mockReturnValue(queryResult(session)), userFindById: vi.fn().mockResolvedValue({ ...user, passwordVersion: 2 }) });
    await expect(service.refresh(request as never, 'test-refresh-token')).resolves.toHaveProperty('accessToken');
    expect(jwt.signAsync).toHaveBeenCalledWith(expect.objectContaining({ passwordVersion: 2 }));
  });
});

describe('AuthService concurrent OTP verification', () => {
  async function setup(initialAttempts = 0) {
    const state = {
      _id: 'otp-concurrency-test', emailSnapshot: user.email, userId: user._id,
      otpHash: await bcrypt.hash('123456', 4), status: 'PENDING', attemptCount: initialAttempts,
      expiresAt: new Date(Date.now() + 60_000),
    };
    const matches = (filter: Record<string, unknown>) => {
      if (filter._id && filter._id !== state._id) return false;
      if (filter.status && filter.status !== state.status) return false;
      if (filter.emailSnapshot && filter.emailSnapshot !== state.emailSnapshot) return false;
      if (filter.otpHash && filter.otpHash !== state.otpHash) return false;
      const attempts = filter.attemptCount as { $lt?: number; $gte?: number } | undefined;
      if (attempts?.$lt !== undefined && state.attemptCount >= attempts.$lt) return false;
      if (attempts?.$gte !== undefined && state.attemptCount < attempts.$gte) return false;
      const expires = filter.expiresAt as { $gt: Date } | undefined;
      return !expires || state.expiresAt > expires.$gt;
    };
    type Update = { $inc?: { attemptCount: number }; $set?: Record<string, unknown> };
    const hooks: { beforeUpdate?: (update: Update) => Promise<void> } = {};
    const apply = (filter: Record<string, unknown>, update: Update) => {
      if (!matches(filter)) return null;
      if (update.$inc) state.attemptCount += update.$inc.attemptCount;
      if (update.$set) Object.assign(state, update.$set);
      return { ...state };
    };
    const findOne = vi.fn((filter: Record<string, unknown>) => ({ select: () => ({ exec: async () => matches(filter) ? { ...state } : null }) }));
    const findOneAndUpdate = vi.fn((filter: Record<string, unknown>, update: Update) => ({ exec: async () => {
      await hooks.beforeUpdate?.(update);
      return apply(filter, update);
    } }));
    const updateOne = vi.fn((filter: Record<string, unknown>, update: Update) => ({ exec: async () => ({ modifiedCount: apply(filter, update) ? 1 : 0 }) }));
    const { service, audit } = createService({ passwordResetFindOne: findOne, passwordResetFindOneAndUpdate: findOneAndUpdate, passwordResetUpdateOne: updateOne });
    return { service, state, audit, findOneAndUpdate, updateOne, hooks };
  }

  it('given simultaneous wrong codes, when more than five checks run, then cap the atomic counter at five and invalidate the OTP', async () => {
    const { service, state, audit } = await setup();
    const attempts = await Promise.allSettled(Array.from({ length: 12 }, () => service.verifyPasswordResetOtp(request as never, { email: user.email, code: '999999' })));
    expect(attempts.every((result) => result.status === 'rejected')).toBe(true);
    expect(state.attemptCount).toBe(5);
    expect(state.status).toBe('INVALIDATED');
    expect(audit.recordForResolvedActor.mock.calls.filter((call) => call[2].action === 'AUTH.PASSWORD_RESET_OTP_INVALIDATED')).toHaveLength(1);
    await expect(service.verifyPasswordResetOtp(request as never, { email: user.email, code: '123456' })).rejects.toMatchObject({ status: 400 });
    expect(state.status).toBe('INVALIDATED');
  });

  it('given two simultaneous correct codes, when verifying, then issue exactly one reset token', async () => {
    const { service, state } = await setup();
    const results = await Promise.allSettled(Array.from({ length: 2 }, () => service.verifyPasswordResetOtp(request as never, { email: user.email, code: '123456' })));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(state.status).toBe('VERIFIED');
  });

  it('given a delayed correct check and five concurrent wrong codes, when the limit is reached first, then reject the delayed verification', async () => {
    const { service, state, findOneAndUpdate, hooks } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    hooks.beforeUpdate = async (update) => { if (update.$set?.status === 'VERIFIED') await gate; };
    const correct = service.verifyPasswordResetOtp(request as never, { email: user.email, code: '123456' });
    const rejected = expect(correct).rejects.toMatchObject({ status: 400 });
    await vi.waitFor(() => expect(findOneAndUpdate).toHaveBeenCalledOnce());
    await Promise.allSettled(Array.from({ length: 5 }, () => service.verifyPasswordResetOtp(request as never, { email: user.email, code: '999999' })));
    release();
    await rejected;
    expect(state.attemptCount).toBe(5);
    expect(state.status).toBe('INVALIDATED');
  });

  it('given an already exhausted pending OTP, when the correct code is submitted, then never authorize verification', async () => {
    const { service, state, findOneAndUpdate } = await setup(5);
    await expect(service.verifyPasswordResetOtp(request as never, { email: user.email, code: '123456' })).rejects.toMatchObject({ status: 400 });
    expect(findOneAndUpdate).not.toHaveBeenCalled();
    expect(state.status).not.toBe('VERIFIED');
  });

  it.each([true, false])('given a resent OTP during a delayed check (matching old code=%s), when the old check completes, then leave the new OTP untouched', async (matchingOldCode) => {
    const { service, state, findOneAndUpdate, hooks } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    hooks.beforeUpdate = async () => { await gate; };
    const pending = service.verifyPasswordResetOtp(request as never, { email: user.email, code: matchingOldCode ? '123456' : '999999' });
    const rejected = expect(pending).rejects.toMatchObject({ status: 400 });
    await vi.waitFor(() => expect(findOneAndUpdate).toHaveBeenCalledOnce());
    state.otpHash = await bcrypt.hash('654321', 4);
    release();
    await rejected;
    expect(state.attemptCount).toBe(0);
    expect(state.status).toBe('PENDING');
  });
});

describe('AuthService password reset eligibility', () => {
  it('given an active account, when password reset is requested, then OTP verification is allowed and an email is dispatched', async () => {
    const { service, mail } = createService();

    await expect(service.requestPasswordReset(request as never, { email: user.email }))
      .resolves.toMatchObject({
        message: 'Mã xác minh đã được gửi.',
        canVerifyOtp: true,
        resendLocked: false,
      });
    expect(mail.sendPasswordResetOtp).toHaveBeenCalledOnce();
  });

  it.each([false, new Error('mail offline')])('reports mail failure and disables OTP verification for that send', async (result) => {
    const { service, mail } = createService();
    if (result instanceof Error) mail.sendPasswordResetOtp.mockRejectedValueOnce(result);
    else mail.sendPasswordResetOtp.mockResolvedValueOnce(result);
    await expect(service.requestPasswordReset(request as never, { email: user.email })).resolves.toMatchObject({
      canVerifyOtp: false,
      message: expect.stringContaining('Không gửi được'),
    });
  });

  it('given an unregistered email, when password reset is requested, then OTP verification is blocked without dispatching an email', async () => {
    const { service, rateLimit, mail } = createService({ userFindByEmail: vi.fn().mockResolvedValue(null) });

    await expect(service.requestPasswordReset(request as never, { email: 'missing@example.com' }))
      .resolves.toMatchObject({
        message: 'Không thể gửi mã xác minh. Email chưa được đăng ký hoặc tài khoản đã ngưng hoạt động.',
        canVerifyOtp: false,
        resendLocked: false,
      });
    expect(rateLimit.create).toHaveBeenCalledOnce();
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
  });

  it('given an inactive account, when password reset is requested, then OTP verification is blocked without dispatching an email', async () => {
    const { service, rateLimit, mail } = createService({
      userFindByEmail: vi.fn().mockResolvedValue({ ...user, isActive: false }),
    });

    await expect(service.requestPasswordReset(request as never, { email: user.email }))
      .resolves.toMatchObject({
        message: 'Không thể gửi mã xác minh. Email chưa được đăng ký hoặc tài khoản đã ngưng hoạt động.',
        canVerifyOtp: false,
        resendLocked: false,
      });
    expect(rateLimit.create).toHaveBeenCalledOnce();
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
  });
});

describe('AuthService session lifecycle', () => {
  it('returns unauthorized and records the failure when an existing user enters a wrong password', async () => {
    user.passwordHash = await bcrypt.hash('correct-password', 4);
    const { service, users } = createService();

    await expect(service.login(request as never, { email: user.email, password: 'wrong-password' }))
      .rejects.toMatchObject({
        status: 401,
        response: { message: 'Email hoặc mật khẩu không chính xác', statusCode: 401 },
      });
    expect(users.recordLoginFailure).toHaveBeenCalledOnce();
  });

  it('creates a session that expires exactly 24 hours after a successful login', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    user.passwordHash = await bcrypt.hash('password123', 4);
    const session = { _id: { toString: () => '64b64b64b64b64b64b64b641' }, userId: user._id, expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000) };
    const { service, session: sessionModel, jwt } = createService({ sessionCreate: vi.fn().mockResolvedValue(session) });

    const result = await service.login(request as never, { email: user.email, password: 'password123' });

    expect(sessionModel.create).toHaveBeenCalledWith(expect.objectContaining({ expiresAt: new Date('2026-09-25T07:30:00.000Z') }));
    expect(result.sessionExpiresAt).toBe('2026-09-25T07:30:00.000Z');
    expect(result.refreshToken).not.toHaveLength(0);
    expect(jwt.signAsync).toHaveBeenCalledWith(expect.objectContaining({ sub: user.id, sid: '64b64b64b64b64b64b64b641' }));
    expect(jwt.signAsync).not.toHaveBeenCalledWith(expect.objectContaining({ role: expect.anything() }));
    vi.useRealTimers();
  });

  it('rotates the refresh token without extending the absolute session expiry', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const session = { _id: { toString: () => '64b64b64b64b64b64b64b641' }, userId: user._id, refreshTokenHash: 'current-hash', expiresAt: new Date('2026-09-25T07:30:00.000Z'), revokedAt: null };
    const rotated = { ...session, refreshTokenHash: 'next-hash', previousRefreshTokenHash: 'current-hash', lastSeenAt: now };
    const findOne = vi.fn().mockReturnValue(queryResult(session));
    const findOneAndUpdate = vi.fn().mockReturnValue(queryResult(rotated));
    const { service } = createService({ sessionFindOne: findOne, sessionFindOneAndUpdate: findOneAndUpdate });

    const result = await service.refresh(request as never, 'refresh-token');

    expect(result.sessionExpiresAt).toBe('2026-09-25T07:30:00.000Z');
    expect(findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({ expiresAt: { $gt: now } }), expect.any(Object), expect.any(Object));
    vi.useRealTimers();
  });

  it('revokes the session when an immediately previous refresh token is reused', async () => {
    const session = { _id: { toString: () => '64b64b64b64b64b64b64b641' }, userId: user._id, expiresAt: new Date('2026-09-25T07:30:00.000Z'), revokedAt: null };
    const findOne = vi.fn().mockReturnValueOnce(queryResult(null)).mockReturnValueOnce(queryResult(session));
    const findOneAndUpdate = vi.fn().mockReturnValue(queryResult({ ...session, revokedAt: now }));
    const { service } = createService({ sessionFindOne: findOne, sessionFindOneAndUpdate: findOneAndUpdate });

    await expect(service.refresh(request as never, 'reused-token')).rejects.toMatchObject({ status: 401 });
    expect(findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({ revokedAt: null }), expect.objectContaining({ $set: expect.objectContaining({ revokedReason: 'REFRESH_TOKEN_REUSE' }) }), expect.any(Object));
  });

  it('given an active account, when changing password without special characters, then changePassword succeeds under unified policy', async () => {
    user.passwordHash = await bcrypt.hash('CurrentPass123', 4);
    const { service, users } = createService({
      settingsService: {
        getCached: vi.fn().mockReturnValue({
          security: {
            minPasswordLength: 8,
            requireUppercase: true,
            requireNumber: true,
            requireSpecialChar: true,
          },
        }),
      },
    });

    await expect(
      service.changePassword({ ...request, user: { id: user.id } } as never, {
        currentPassword: 'CurrentPass123',
        newPassword: 'NewPassword123',
        confirmPassword: 'NewPassword123',
      }),
    ).resolves.toEqual({ message: 'Đổi mật khẩu thành công. Vui lòng đăng nhập lại.' });
    expect(users.resetPasswordFromForgotPassword).toHaveBeenCalledWith(user.id, 'NewPassword123', 0);
  });
});

describe('AuthService refresh cookie configuration', () => {
  it('given production with REFRESH_COOKIE_SECURE=true and no explicit SameSite, when reading cookie flags, then SameSite=none and Secure=true are returned for cross-origin deploy', () => {
    const { service } = createService({
      configValues: {
        NODE_ENV: 'production',
        REFRESH_COOKIE_SECURE: 'true',
      },
    });

    expect(service.getRefreshCookieSameSite()).toBe('none');
    expect(service.getRefreshCookieSecure()).toBe(true);
  });

  it('given REFRESH_COOKIE_SAME_SITE=none even when REFRESH_COOKIE_SECURE=false, when reading cookie flags, then Secure is enforced true', () => {
    const { service } = createService({
      configValues: {
        REFRESH_COOKIE_SAME_SITE: 'none',
        REFRESH_COOKIE_SECURE: 'false',
      },
    });

    expect(service.getRefreshCookieSameSite()).toBe('none');
    expect(service.getRefreshCookieSecure()).toBe(true);
  });

  it('given local development defaults, when reading cookie flags, then SameSite=lax and Secure=false are returned', () => {
    const { service } = createService({
      configValues: {
        NODE_ENV: 'development',
      },
    });

    expect(service.getRefreshCookieSameSite()).toBe('lax');
    expect(service.getRefreshCookieSecure()).toBe(false);
  });
});

describe('AuthService OTP & password audit logging', () => {
  it('records AUTH.PASSWORD_RESET_OTP_REQUESTED when an active user requests an OTP without logging secrets', async () => {
    const { service, audit } = createService();

    await service.requestPasswordReset(request as never, { email: user.email });

    expect(audit.recordForResolvedActor).toHaveBeenCalledWith(
      request,
      undefined,
      expect.objectContaining({
        action: 'AUTH.PASSWORD_RESET_OTP_REQUESTED',
        outcome: 'SUCCESS',
        resource: { type: 'USER', id: safeUser.id, code: safeUser.email },
        metadata: expect.objectContaining({ recipientEmail: safeUser.email }),
      }),
    );
  });

  it('records AUTH.PASSWORD_RESET_OTP_REQUEST_FAILED when an unregistered email requests an OTP', async () => {
    const { service, audit } = createService({ userFindByEmail: vi.fn().mockResolvedValue(null) });

    await service.requestPasswordReset(request as never, { email: 'missing@example.com' });

    expect(audit.recordForResolvedActor).toHaveBeenCalledWith(
      request,
      undefined,
      expect.objectContaining({
        action: 'AUTH.PASSWORD_RESET_OTP_REQUEST_FAILED',
        outcome: 'FAILED',
        resource: { type: 'USER', code: 'missing@example.com' },
        metadata: expect.objectContaining({ attemptedEmail: 'missing@example.com' }),
      }),
    );
  });

  it('records AUTH.PASSWORD_RESET_OTP_VERIFIED when OTP verification succeeds', async () => {
    const otpHash = await bcrypt.hash('123456', 4);
    const { service, audit } = createService({
      passwordResetFindOne: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue(queryResult({
          _id: 'reset-req-1',
          userId: user._id,
          attemptCount: 0,
          otpHash,
        })),
      }),
      passwordResetFindOneAndUpdate: vi.fn().mockReturnValue(queryResult({ _id: 'reset-req-1', status: 'VERIFIED' })),
    });

    const result = await service.verifyPasswordResetOtp(request as never, { email: user.email, code: '123456' });

    expect(result.resetToken).toBeTruthy();
    expect(audit.recordForResolvedActor).toHaveBeenCalledWith(
      request,
      safeUser,
      expect.objectContaining({
        action: 'AUTH.PASSWORD_RESET_OTP_VERIFIED',
        outcome: 'SUCCESS',
        resource: { type: 'USER', id: safeUser.id, code: safeUser.email },
      }),
    );
  });

  it('records AUTH.PASSWORD_RESET_OTP_INVALIDATED when OTP fails at max attempts', async () => {
    const otpHash = await bcrypt.hash('123456', 4);
    const { service, audit } = createService({
      passwordResetFindOne: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue(queryResult({
          _id: 'reset-req-1',
          userId: user._id,
          attemptCount: 4,
          otpHash,
        })),
      }),
      passwordResetFindOneAndUpdate: vi.fn().mockReturnValue(queryResult({ _id: 'reset-req-1', status: 'PENDING', attemptCount: 5 })),
    });

    await expect(
      service.verifyPasswordResetOtp(request as never, { email: user.email, code: '999999' }),
    ).rejects.toMatchObject({ status: 400 });

    expect(audit.recordForResolvedActor).toHaveBeenCalledWith(
      request,
      undefined,
      expect.objectContaining({
        action: 'AUTH.PASSWORD_RESET_OTP_INVALIDATED',
        outcome: 'FAILED',
        resource: { type: 'USER', id: safeUser.id, code: safeUser.email },
        metadata: expect.objectContaining({
          attemptedEmail: safeUser.email,
          attemptCount: 5,
          maxAttempts: 5,
        }),
      }),
    );
  });

  it('records AUTH.PASSWORD_RESET_FAILED when resetToken is invalid or expired', async () => {
    const { service, audit } = createService({
      passwordResetFindOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue(queryResult(null)),
      }),
    });

    await expect(
      service.resetPassword(request as never, {
        resetToken: 'invalid-token',
        newPassword: 'NewPassword123',
        confirmPassword: 'NewPassword123',
      }),
    ).rejects.toMatchObject({ status: 400 });

    expect(audit.recordForResolvedActor).toHaveBeenCalledWith(
      request,
      undefined,
      expect.objectContaining({
        action: 'AUTH.PASSWORD_RESET_FAILED',
        outcome: 'FAILED',
        resource: { type: 'USER' },
      }),
    );
  });

  it('records USER.PASSWORD_CHANGE_FAILED when currentPassword is incorrect', async () => {
    user.passwordHash = await bcrypt.hash('CurrentPass123', 4);
    const { service, audit } = createService();

    await expect(
      service.changePassword({ ...request, user: { id: user.id } } as never, {
        currentPassword: 'WrongPassword123',
        newPassword: 'NewPassword123',
        confirmPassword: 'NewPassword123',
      }),
    ).rejects.toMatchObject({ status: 400 });

    expect(audit.recordForResolvedActor).toHaveBeenCalledWith(
      expect.anything(),
      safeUser,
      expect.objectContaining({
        action: 'USER.PASSWORD_CHANGE_FAILED',
        outcome: 'FAILED',
        resource: { type: 'USER', id: safeUser.id, code: safeUser.email },
        metadata: { failureReason: 'Mật khẩu hiện tại không chính xác.' },
      }),
    );
  });
});
