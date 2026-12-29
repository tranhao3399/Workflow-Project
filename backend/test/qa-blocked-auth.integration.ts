import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ValidationPipe } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createConnection, type Connection, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApprovalTaskSchema } from '../src/approvals/schemas/approval-task.schema.js';
import { AuditLogService } from '../src/audit-logs/audit-log.service.js';
import { AuditLogSchema, type AuditLog } from '../src/audit-logs/schemas/audit-log.schema.js';
import { AuthService } from '../src/auth/auth.service.js';
import type { JwtPayload } from '../src/auth/interfaces/jwt-payload.interface.js';
import { AuthRateLimitSchema } from '../src/auth/schemas/auth-rate-limit.schema.js';
import { PasswordResetRequestSchema } from '../src/auth/schemas/password-reset-request.schema.js';
import { UserSessionSchema, type UserSessionDocument } from '../src/auth/schemas/user-session.schema.js';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy.js';
import type { RequestWithContext } from '../src/common/http/request-context.interface.js';
import { DepartmentSchema } from '../src/departments/schemas/department.schema.js';
import { EmployeeSchema } from '../src/employees/schemas/employee.schema.js';
import { PositionSchema } from '../src/positions/schemas/position.schema.js';
import { RoleSchema } from '../src/roles/schemas/role.schema.js';
import { UpdateManagedUserDto } from '../src/users/dto/update-managed-user.dto.js';
import { UserSchema } from '../src/users/schemas/user.schema.js';
import { UsersService } from '../src/users/users.service.js';

const dbName = `workflow_blocked_auth_${process.pid}_${Date.now()}_test`;
const mongoUri = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0';

function pausePoint() {
  let arrive!: () => void;
  let release!: () => void;
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  return {
    arrive, release, released,
    async wait() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([arrived, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('The expected test pause point was not reached')), 5000);
        })]);
      } finally { clearTimeout(timer); }
    },
  };
}

describe('Previously blocked authentication and account cases', () => {
  let connection: Connection;
  let usersService: UsersService;
  let auth: AuthService;
  let strategy: JwtStrategy;
  let jwt: JwtService;
  let roleId: Types.ObjectId;
  const deliveredCodes = new Map<string, string>();
  const context = { headers: {}, ip: '127.0.0.1' } as RequestWithContext;

  beforeAll(async () => {
    connection = await createConnection(mongoUri, { dbName, serverSelectionTimeoutMS: 5000 }).asPromise();
    const users = connection.model('User', UserSchema);
    const employees = connection.model('Employee', EmployeeSchema);
    const roles = connection.model('Role', RoleSchema);
    const sessions = connection.model('UserSession', UserSessionSchema);
    const departments = connection.model('Department', DepartmentSchema);
    const positions = connection.model('Position', PositionSchema);
    const audits = connection.model('AuditLog', AuditLogSchema);
    const resets = connection.model('PasswordResetRequest', PasswordResetRequestSchema);
    const tasks = connection.model('ApprovalTask', ApprovalTaskSchema);
    const rates = connection.model('AuthRateLimit', AuthRateLimitSchema);
    await Promise.all(Object.values(connection.models).map((model) => model.init()));
    const audit = new AuditLogService(audits);
    usersService = new UsersService(users, employees, roles, sessions, departments, positions, audit, resets, tasks, undefined, undefined, connection);
    const testSecret = 'local-isolated-qa-session-signing-secret';
    const config = new ConfigService({ JWT_ACCESS_SECRET: testSecret });
    jwt = new JwtService({ secret: testSecret });
    auth = new AuthService(usersService, jwt, audit, {
      sendPasswordResetOtp: async (email: string, code: string) => { deliveredCodes.set(email, code); return true; },
    } as never, config, sessions, rates, resets);
    strategy = new JwtStrategy(config, usersService, sessions);
    const role = await roles.create({ key: 'QA_ACCOUNT', name: 'QA account', nameNormalized: 'qa account', isActive: true, permissionKeys: [] });
    roleId = role._id;
  });

  afterAll(async () => {
    if (connection?.readyState === 1) {
      if (connection.name !== dbName || !dbName.endsWith('_test')) throw new Error('Refusing unsafe test cleanup');
      await connection.dropDatabase();
      await connection.close();
    }
  });

  async function account() {
    return connection.model('User').create({ email: `qa-${new Types.ObjectId()}@blocked.example`, displayName: 'QA account', roleIds: [roleId], passwordHash: await bcrypt.hash('OriginalPassword123', 4), isActive: true });
  }

  it.each(['correct', 'wrong'] as const)('TC-AUTH-106: given an old %s OTP check paused before its write, when a new OTP is sent, then the stale check cannot consume or invalidate the new generation', async (kind) => {
    const user = await account();
    const resets = connection.model('PasswordResetRequest');
    const oldHash = await bcrypt.hash('123456', 4);
    await resets.create({ userId: user._id, passwordVersion: 0, emailSnapshot: user.email, otpHash: oldHash, attemptCount: 4, maxAttempts: 5, status: 'PENDING', lastSentAt: new Date(Date.now() - 120_000), expiresAt: new Date(Date.now() + 600_000) });
    const gate = pausePoint();
    const original = resets.findOneAndUpdate.bind(resets);
    const spy = vi.spyOn(resets, 'findOneAndUpdate').mockImplementation((filter, update, options) => {
      const query = original(filter, update, options);
      if (filter && 'otpHash' in filter && filter.otpHash === oldHash) {
        const execute = query.exec.bind(query);
        query.exec = (async () => { gate.arrive(); await gate.released; return execute(); }) as typeof query.exec;
      }
      return query;
    });
    const oldResult = Promise.allSettled([auth.verifyPasswordResetOtp(context, { email: user.email, code: kind === 'correct' ? '123456' : '999999' })]);
    try {
      await gate.wait();
      expect((await auth.requestPasswordReset(context, { email: user.email })).canVerifyOtp).toBe(true);
      const sent = await resets.findOne({ userId: user._id }).select('+otpHash +resetTokenHash');
      expect(sent!.otpHash).not.toBe(oldHash);
      expect(sent).toMatchObject({ status: 'PENDING', attemptCount: 0 });
      gate.release();
      expect(await oldResult).toEqual([expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ status: 400 }) })]);
      const after = await resets.findOne({ userId: user._id }).select('+otpHash +resetTokenHash');
      expect(after).toMatchObject({ status: 'PENDING', attemptCount: 0, otpHash: sent!.otpHash });
      expect(after!.resetTokenHash).toBeUndefined();
      const newCode = deliveredCodes.get(user.email);
      expect(typeof newCode).toBe('string');
      expect(await auth.verifyPasswordResetOtp(context, { email: user.email, code: newCode! })).toHaveProperty('resetToken');
    } finally { gate.release(); await oldResult; spy.mockRestore(); }
  });

  it.each(['before-session-insert', 'after-session-validation'] as const)('TC-AUTH-108: given login paused %s, when an admin resets the password, then every old-version session, JWT and refresh token is unusable', async (phase) => {
    const user = await account();
    const gate = pausePoint();
    const internal = auth as unknown as { createSession(id: string, request: RequestWithContext, now: Date, version: number): Promise<{ session: UserSessionDocument; refreshToken: string }> };
    const createSession = internal.createSession.bind(auth);
    let candidateRefreshToken: string | undefined;
    const createSpy = vi.spyOn(internal, 'createSession').mockImplementationOnce(async (...args) => {
      if (phase === 'before-session-insert') { gate.arrive(); await gate.released; }
      const result = await createSession(...args);
      candidateRefreshToken = result.refreshToken;
      return result;
    });
    const safeUser = usersService.findSafeByIdWithPermissions.bind(usersService);
    const safeSpy = vi.spyOn(usersService, 'findSafeByIdWithPermissions').mockImplementationOnce(async (...args) => {
      if (phase === 'after-session-validation') { gate.arrive(); await gate.released; }
      return safeUser(...args);
    });
    const login = Promise.allSettled([auth.login(context, { email: user.email, password: 'OriginalPassword123' })]);
    try {
      await gate.wait();
      await usersService.updateManagedAccount(context, user.id, { newPassword: 'ReplacementPassword123' });
      gate.release();
      const [result] = await login;
      const saved = await connection.model('User').findById(user._id);
      expect(saved!.passwordVersion).toBe(1);
      const oldSessions = await connection.model('UserSession').find({ userId: user._id });
      expect(oldSessions).toHaveLength(1);
      for (const session of oldSessions) {
        expect(session.passwordVersion).toBe(0);
        await expect(strategy.validate({ sub: user.id, sid: session.id, email: user.email, passwordVersion: 0 })).rejects.toMatchObject({ status: 401 });
      }
      if (result.status === 'fulfilled') {
        await expect(strategy.validate(jwt.decode<JwtPayload>(result.value.accessToken))).rejects.toMatchObject({ status: 401 });
      } else expect(result.reason).toMatchObject({ status: 401 });
      expect(candidateRefreshToken).toBeDefined();
      await expect(auth.refresh(context, candidateRefreshToken)).rejects.toMatchObject({ status: 401 });
      const freshLogin = await auth.login(context, { email: user.email, password: 'ReplacementPassword123' });
      await expect(strategy.validate(jwt.decode<JwtPayload>(freshLogin.accessToken))).resolves.toMatchObject({ id: user.id });
    } finally { gate.release(); await login; createSpy.mockRestore(); safeSpy.mockRestore(); }
  });

  it('TC-USER-008 revised: given an account edit allowed by the current DTO, then save the new email and audit before/after while the name remains profile-owned', async () => {
    const user = await account();
    const email = `changed-${new Types.ObjectId()}@blocked.example`;
    const result = await usersService.updateManagedAccount(context, user.id, { email });
    expect(result.email).toBe(email);
    const audit = await connection.model<AuditLog>('AuditLog').findOne({ 'resource.id': user.id, action: 'USER.UPDATED' }).lean();
    expect(audit!.changes).toMatchObject({ before: { email: user.email }, after: { email } });
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    await expect(pipe.transform({ displayName: 'Unrelated new name' }, { type: 'body', metatype: UpdateManagedUserDto })).rejects.toMatchObject({ status: 400 });
  });

  it('TC-USER-008 profile ownership: given a linked account, when its employee name changes, then reflect that name without editing the account displayName', async () => {
    const user = await account();
    const department = await connection.model('Department').create({ code: 'QA_NAME_OWNER', name: 'QA department', nameNormalized: 'qa department', unitType: 'FUNCTIONAL', isActive: true });
    const position = await connection.model('Position').create({ code: 'QA_NAME_OWNER', name: 'QA position', nameNormalized: 'qa position', isActive: true });
    const employee = await connection.model('Employee').create({ employeeCode: `QA-${new Types.ObjectId()}`, fullName: 'Before profile update', fullNameNormalized: 'before profile update', workEmail: user.email, departmentId: department._id, positionId: position._id, isActive: true });
    await usersService.linkManagedEmployee(context, user.id, employee.id);
    expect((await usersService.findSafeByIdWithPermissions(user.id)).fullName).toBe('Before profile update');
    await connection.model('Employee').updateOne({ _id: employee._id }, { $set: { fullName: 'After profile update', fullNameNormalized: 'after profile update' } });
    expect((await usersService.findSafeByIdWithPermissions(user.id)).fullName).toBe('After profile update');
    expect((await connection.model('User').findById(user._id))!.displayName).toBe('QA account');
  });
});
