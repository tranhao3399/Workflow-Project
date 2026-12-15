import { ApprovalTaskSchema } from '../src/approvals/schemas/approval-task.schema.js';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';
import { createConnection, type Connection, Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditLogService } from '../src/audit-logs/audit-log.service.js';
import { ApprovalHistorySchema } from '../src/approvals/schemas/approval-history.schema.js';
import { AuthService } from '../src/auth/auth.service.js';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard.js';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy.js';
import { PasswordResetRequestSchema } from '../src/auth/schemas/password-reset-request.schema.js';
import { UserSessionSchema } from '../src/auth/schemas/user-session.schema.js';
import { PermissionGuard } from '../src/common/authorization/permission.guard.js';
import type { RequestWithContext } from '../src/common/http/request-context.interface.js';
import { DepartmentSchema } from '../src/departments/schemas/department.schema.js';
import { EmployeeSchema } from '../src/employees/schemas/employee.schema.js';
import { FormDefinitionSchema } from '../src/form-definitions/schemas/form-definition.schema.js';
import { PositionSchema } from '../src/positions/schemas/position.schema.js';
import { RequestAccessPolicy } from '../src/requests/request-access.policy.js';
import { RequestQueryService } from '../src/requests/request-query.service.js';
import { RequestSchema } from '../src/requests/schemas/request.schema.js';
import { RoleSchema } from '../src/roles/schemas/role.schema.js';
import { DEFAULT_SECURITY_SETTINGS } from '../src/settings/schemas/system-setting.schema.js';
import { UserSchema } from '../src/users/schemas/user.schema.js';
import { UsersController } from '../src/users/users.controller.js';
import { UsersService } from '../src/users/users.service.js';

const databaseName = `workflow_security_patch_${process.pid}_${Date.now()}_test`;
const mongoUri = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/workflow_integration_test?replicaSet=rs0';

describe('Final security patch against isolated MongoDB', () => {
  let connection: Connection;
  let app: INestApplication;
  let queries: RequestQueryService;
  let auth: AuthService;
  let userService: UsersService;
  let actorId: string;
  let targetId: string;
  let draftId: string;
  const security = { ...DEFAULT_SECURITY_SETTINGS };
  const targetEmail = 'target@security-patch.example';
  const context = { headers: {}, ip: '127.0.0.1' } as RequestWithContext;
  const audit = { record: async () => undefined, recordForResolvedActor: async () => undefined };

  beforeAll(async () => {
    // Override the DB name rather than mutating MONGODB_URI or the development database.
    connection = await createConnection(mongoUri, { dbName: databaseName, serverSelectionTimeoutMS: 5000 }).asPromise();
    const users = connection.model('User', UserSchema);
    const roles = connection.model('Role', RoleSchema);
    const employees = connection.model('Employee', EmployeeSchema);
    const departments = connection.model('Department', DepartmentSchema);
    const positions = connection.model('Position', PositionSchema);
    const sessions = connection.model('UserSession', UserSessionSchema);
    const resets = connection.model('PasswordResetRequest', PasswordResetRequestSchema);
    const requests = connection.model('Request', RequestSchema);
    const histories = connection.model('ApprovalHistory', ApprovalHistorySchema);
    const forms = connection.model('FormDefinition', FormDefinitionSchema);
    const resetRole = await roles.create({ key: 'RESET_ONLY', name: 'Reset operator', nameNormalized: 'reset operator', isActive: true, isSystem: false, permissionKeys: ['USER.RESET_PASSWORD'] });
    const targetRole = await roles.create({ key: 'TARGET', name: 'Target', nameNormalized: 'target', isActive: true, isSystem: false, permissionKeys: [] });
    const actor = await users.create({ displayName: 'Reset operator', email: 'operator@security-patch.example', passwordHash: await bcrypt.hash('Original12345', 4), roleIds: [resetRole._id], isActive: true });
    const target = await users.create({ displayName: 'Target', email: targetEmail, passwordHash: await bcrypt.hash('Original12345', 4), roleIds: [targetRole._id], isActive: true });
    actorId = actor.id; targetId = target.id;
    userService = new UsersService(users, employees, roles, sessions, departments, positions, audit as unknown as AuditLogService, resets, connection.model('ApprovalTask', ApprovalTaskSchema), undefined, { getCached: () => ({ security }) } as never);
    auth = new AuthService(userService, {} as never, audit as never, {} as never, {} as never, sessions, {} as never, resets);
    const scope = { canAccessRequest: async () => true };
    const policy = new RequestAccessPolicy(requests, {} as never, scope as never);
    queries = new RequestQueryService(requests, forms, {} as never, {} as never, {} as never, histories, policy, {} as never, scope as never);
    const formId = new Types.ObjectId();
    const draft = { _id: new Types.ObjectId(), requestNo: 'PRIVATE-DRAFT', title: 'Private draft', status: 'DRAFT', requesterUserId: target._id, requesterSnapshot: { departmentId: new Types.ObjectId() }, formDefinitionId: formId, formVersion: 1, createdAt: new Date(), updatedAt: new Date() };
    await requests.collection.insertOne(draft as never);
    draftId = draft._id.toString();
    await histories.collection.insertOne({ requestId: draft._id, action: 'CREATED', sequenceNo: 1, occurredAt: new Date() } as never);
    await requests.collection.insertOne({ ...draft, _id: new Types.ObjectId(), requestNo: 'OWN-DRAFT', requesterUserId: actor._id } as never);
    const module = await Test.createTestingModule({ controllers: [UsersController], providers: [{ provide: UsersService, useValue: userService }] })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate: (ctx: { switchToHttp(): { getRequest(): RequestWithContext } }) => { ctx.switchToHttp().getRequest().user = { id: actorId } as never; return true; } })
      .overrideGuard(PermissionGuard).useValue(new PermissionGuard(new Reflector(), connection))
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (connection?.readyState === 1) {
      if (connection.name !== databaseName || !databaseName.endsWith('_test')) throw new Error('Refusing unsafe test cleanup');
      await connection.dropDatabase();
      await connection.close();
    }
  });

  async function pendingOtp() {
    const resets = connection.model('PasswordResetRequest');
    await resets.deleteMany({ userId: targetId });
    const passwordVersion = (await connection.model('User').findById(targetId))!.passwordVersion;
    return resets.create({ userId: targetId, passwordVersion, emailSnapshot: targetEmail, otpHash: await bcrypt.hash('123456', 4), attemptCount: 0, maxAttempts: 5, status: 'PENDING', lastSentAt: new Date(), expiresAt: new Date(Date.now() + 600_000) });
  }

  it('given actual draft rows, when a global reader lists drafts or reads history, then exclude others and reject history with 403', async () => {
    const list = await queries.findAll(actorId, { page: 1, limit: 10, sortBy: 'createdAt', sortOrder: 'desc', status: 'DRAFT' });
    expect(list.data.map((row) => row.requestNo)).toEqual(['OWN-DRAFT']);
    expect(list.pagination.total).toBe(1);
    await expect(queries.history(actorId, draftId, ['REQUESTS.VIEW_ALL'])).rejects.toMatchObject({ status: 403 });
    await expect(queries.history(targetId, draftId, [])).resolves.toHaveLength(1);
  });

  it('given an actual pending OTP, when twelve wrong checks race, then count exactly five, invalidate it and reject the correct code afterwards', async () => {
    const otp = await pendingOtp();
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => auth.verifyPasswordResetOtp(context, { email: targetEmail, code: '999999' })));
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    const stored = await connection.model('PasswordResetRequest').findById(otp._id).lean();
    expect(stored).toMatchObject({ attemptCount: 5, status: 'INVALIDATED' });
    await expect(auth.verifyPasswordResetOtp(context, { email: targetEmail, code: '123456' })).rejects.toMatchObject({ status: 400 });
  });

  it('given an actual pending OTP, when two correct checks race, then authorize exactly one reset token', async () => {
    await pendingOtp();
    const results = await Promise.allSettled(Array.from({ length: 2 }, () => auth.verifyPasswordResetOtp(context, { email: targetEmail, code: '123456' })));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  });

  it('given a real reset-only role and active target session, when resetting through HTTP, then hash the new password and revoke the target session', async () => {
    const sessions = connection.model('UserSession');
    const session = { _id: new Types.ObjectId(), userId: new Types.ObjectId(targetId), refreshTokenHash: 'test-session-hash', revokedAt: null, expiresAt: new Date(Date.now() + 60_000) };
    await sessions.collection.insertOne(session as never);
    const response = await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'NewPassword12345' }).expect(200);
    expect(response.body.data).not.toHaveProperty('passwordHash');
    const target = await connection.model('User').findById(targetId).select('+passwordHash');
    expect(await bcrypt.compare('NewPassword12345', target!.passwordHash)).toBe(true);
    expect(bcrypt.getRounds(target!.passwordHash)).toBe(12);
    expect(target!.passwordVersion).toBe(1);
    expect(response.body.data).not.toHaveProperty('passwordVersion');
    expect((await sessions.findById(session._id))?.revokedAt).toBeInstanceOf(Date);
  });

  it('given a reset-only role, when trying to change email or using a password below the configured minimum, then retain authorization and policy checks', async () => {
    await request(app.getHttpServer()).patch(`/api/users/${targetId}`).send({ email: 'changed@security-patch.example' }).expect(403);
    security.minPasswordLength = 12;
    try {
      await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'Short123' }).expect(400);
    } finally { security.minPasswordLength = 8; }
    expect((await connection.model('User').findById(targetId))?.email).toBe(targetEmail);
  });

  it('given a login paused before session insertion, when an admin resets its password, then reject the late session and its JWT/refresh while accepting a fresh login', async () => {
    const users = connection.model('User');
    const sessions = connection.model('UserSession');
    const target = await users.findById(targetId);
    const versionBefore = target!.passwordVersion;
    let releaseInsertion!: () => void;
    let signalInsertion!: () => void;
    const insertionPaused = new Promise<void>((resolve) => { signalInsertion = resolve; });
    const insertionReleased = new Promise<void>((resolve) => { releaseInsertion = resolve; });
    let insertedSessionId = '';
    const create = vi.fn(async (input: Record<string, unknown>) => {
      signalInsertion();
      await insertionReleased;
      const created = await sessions.create(input);
      insertedSessionId = created.id;
      return created;
    });
    const config = { get: (_key: string, fallback?: string) => fallback ?? 'integration-test-signing-secret' };
    const signing = { signAsync: vi.fn(async () => 'integration-access-token') };
    const limits = { findOneAndUpdate: () => ({ exec: async () => ({ count: 1 }) }) };
    const loginAuth = new AuthService(userService, signing as never, audit as never, {} as never, config as never,
      { create, findOneAndUpdate: sessions.findOneAndUpdate.bind(sessions), findOne: sessions.findOne.bind(sessions) } as never, limits as never, {} as never);
    // Attach a rejection handler before releasing the deterministic race barrier.
    const pendingLogin = loginAuth.login(context, { email: targetEmail, password: 'NewPassword12345' }).then(
      (value) => ({ value, error: undefined }), (error: unknown) => ({ value: undefined, error }),
    );
    await insertionPaused;
    try {
      await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'AfterReset12345' }).expect(200);
      expect((await users.findById(targetId))!.passwordVersion).toBe(versionBefore + 1);
    } finally { releaseInsertion(); }
    const result = await pendingLogin;
    expect(result.error).toMatchObject({ status: 401 });
    expect(signing.signAsync).not.toHaveBeenCalled();
    const lateSession = await sessions.findById(insertedSessionId);
    expect(lateSession).toMatchObject({ passwordVersion: versionBefore, revokedReason: 'PASSWORD_CHANGED' });
    // Even without a revoked flag, the stored credential version is sufficient.
    await sessions.updateOne({ _id: insertedSessionId }, { $set: { revokedAt: null } });
    const jwt = new JwtStrategy(config as never, userService, sessions as never);
    await expect(jwt.validate({ sub: targetId, sid: insertedSessionId, email: targetEmail, passwordVersion: versionBefore })).rejects.toMatchObject({ status: 401 });
    const staleRefreshToken = 'late-session-test-refresh-token';
    await sessions.updateOne({ _id: insertedSessionId }, { $set: { refreshTokenHash: createHash('sha256').update(staleRefreshToken).digest('hex') } });
    await expect(loginAuth.refresh(context, staleRefreshToken)).rejects.toMatchObject({ status: 401 });
    const fresh = await loginAuth.login(context, { email: targetEmail, password: 'AfterReset12345' });
    expect(fresh.accessToken).toBe('integration-access-token');
    expect(signing.signAsync).toHaveBeenCalledWith(expect.objectContaining({ passwordVersion: versionBefore + 1 }));
    await expect(jwt.validate({ sub: targetId, sid: (await sessions.findOne({ refreshTokenHash: createHash('sha256').update(fresh.refreshToken).digest('hex') }))!.id,
      email: targetEmail, passwordVersion: versionBefore + 1 })).resolves.toMatchObject({ id: targetId });
  });

  it('given a reset target, when a new password exceeds 72 UTF-8 bytes, then reject without changing credentials and accept exactly 72 bytes', async () => {
    const users = connection.model('User');
    const versionBefore = (await users.findById(targetId))!.passwordVersion;
    for (const newPassword of ['A1' + 'x'.repeat(71), 'A1' + 'ắ'.repeat(24)]) {
      const response = await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword }).expect(400);
      expect(JSON.stringify(response.body)).toContain('72 byte UTF-8');
    }
    expect((await users.findById(targetId))!.passwordVersion).toBe(versionBefore);
    const newPassword = 'Ab12' + '😀'.repeat(17);
    expect(Buffer.byteLength(newPassword, 'utf8')).toBe(72);
    await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword }).expect(200);
    const stored = await users.findById(targetId).select('+passwordHash');
    expect(stored!.passwordVersion).toBe(versionBefore + 1);
    expect(await bcrypt.compare(newPassword, stored!.passwordHash)).toBe(true);
  });

  it('given legacy records without a password version, when changing the password, then increment from zero and invalidate the legacy JWT', async () => {
    const users = connection.model('User');
    const sessions = connection.model('UserSession');
    const legacyId = new Types.ObjectId();
    const sessionId = new Types.ObjectId();
    await users.collection.insertOne({ _id: legacyId, email: 'legacy@security-patch.example', displayName: 'Legacy', isActive: true,
      roleIds: [], passwordHash: await bcrypt.hash('LegacyPassword123', 4) } as never);
    await sessions.collection.insertOne({ _id: sessionId, userId: legacyId, refreshTokenHash: 'legacy-session-test', revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000) } as never);
    const jwt = new JwtStrategy({ get: () => 'integration-test-signing-secret' } as never, userService, sessions as never);
    const payload = { sub: legacyId.toString(), sid: sessionId.toString(), email: 'legacy@security-patch.example' };
    await expect(jwt.validate(payload)).resolves.toMatchObject({ id: legacyId.toString() });
    await userService.resetPasswordFromForgotPassword(legacyId.toString(), 'NewLegacyPassword123', 0);
    expect((await users.findById(legacyId))!.passwordVersion).toBe(1);
    await expect(jwt.validate(payload)).rejects.toMatchObject({ status: 401 });
  });

  it('given a password change or OTP reset, when replacing credentials, then increment the stored version in both flows', async () => {
    const users = connection.model('User');
    const versionBefore = (await users.findById(targetId))!.passwordVersion;
    const currentPassword = 'Ab12' + '😀'.repeat(17);
    await auth.changePassword({ ...context, user: { id: targetId } } as RequestWithContext, {
      currentPassword, newPassword: 'ChangedBySelf123', confirmPassword: 'ChangedBySelf123',
    });
    expect((await users.findById(targetId))!.passwordVersion).toBe(versionBefore + 1);
    const resets = connection.model('PasswordResetRequest');
    await resets.deleteMany({ userId: targetId });
    const resetToken = 'verified-test-reset-token-longer-than-32-characters';
    await resets.create({ userId: targetId, passwordVersion: versionBefore + 1, emailSnapshot: targetEmail, otpHash: await bcrypt.hash('123456', 4), maxAttempts: 5,
      status: 'VERIFIED', resetTokenHash: createHash('sha256').update(resetToken).digest('hex'),
      resetTokenExpiresAt: new Date(Date.now() + 60_000), expiresAt: new Date(Date.now() + 60_000), lastSentAt: new Date() });
    await auth.resetPassword(context, { resetToken, newPassword: 'ResetViaOtp123', confirmPassword: 'ResetViaOtp123' });
    const stored = await users.findById(targetId).select('+passwordHash');
    expect(stored!.passwordVersion).toBe(versionBefore + 2);
    expect(await bcrypt.compare('ResetViaOtp123', stored!.passwordHash)).toBe(true);
  });

  it('given concurrent replacements authorized at the same version, when both finish, then accept exactly one replacement', async () => {
    const users = connection.model('User');
    const versionBefore = (await users.findById(targetId))!.passwordVersion;
    const results = await Promise.all([
      userService.resetPasswordFromForgotPassword(targetId, 'ConcurrentFirst123', versionBefore),
      userService.resetPasswordFromForgotPassword(targetId, 'ConcurrentSecond123', versionBefore),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await users.findById(targetId))!.passwordVersion).toBe(versionBefore + 1);
  });

  it.each(['PENDING', 'VERIFIED'])('given a recovery proof issued before an admin reset (%s), when the password changes, then invalidate the old proof', async (status) => {
    const users = connection.model('User');
    const resets = connection.model('PasswordResetRequest');
    const versionBefore = (await users.findById(targetId))!.passwordVersion;
    await resets.deleteMany({ userId: targetId });
    const resetToken = 'pre-admin-reset-proof-with-more-than-32-characters';
    await resets.create({ userId: targetId, passwordVersion: versionBefore, emailSnapshot: targetEmail, otpHash: await bcrypt.hash('123456', 4), maxAttempts: 5,
      status, ...(status === 'VERIFIED' ? { resetTokenHash: createHash('sha256').update(resetToken).digest('hex'), resetTokenExpiresAt: new Date(Date.now() + 60_000) } : {}),
      expiresAt: new Date(Date.now() + 60_000), lastSentAt: new Date() });
    await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'AdminSecurePassword123' }).expect(200);
    expect((await resets.findOne({ userId: targetId }))!.status).toBe('INVALIDATED');
    if (status === 'PENDING') {
      await expect(auth.verifyPasswordResetOtp(context, { email: targetEmail, code: '123456' })).rejects.toMatchObject({ status: 400 });
    }
    await expect(auth.resetPassword(context, { resetToken, newPassword: 'OldRecoveryProof123', confirmPassword: 'OldRecoveryProof123' })).rejects.toMatchObject({ status: 400 });
    const stored = await users.findById(targetId).select('+passwordHash');
    expect(await bcrypt.compare('AdminSecurePassword123', stored!.passwordHash)).toBe(true);
    expect(stored!.passwordVersion).toBe(versionBefore + 1);
  });

  it('given an intervening admin reset, when an earlier self-change completes, then preserve the newer credentials', async () => {
    const users = connection.model('User');
    await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'OldKnownPassword123' }).expect(200);
    const versionBefore = (await users.findById(targetId))!.passwordVersion;
    const original = userService.resetPasswordFromForgotPassword.bind(userService);
    let release!: () => void;
    let signal!: () => void;
    const paused = new Promise<void>((resolve) => { signal = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    const spy = vi.spyOn(userService, 'resetPasswordFromForgotPassword').mockImplementationOnce(async (...args) => {
      signal(); await released; return original(...args);
    });
    const changing = auth.changePassword({ ...context, user: { id: targetId } } as RequestWithContext,
      { currentPassword: 'OldKnownPassword123', newPassword: 'StaleSelfChange123', confirmPassword: 'StaleSelfChange123' });
    const observed = changing.then((value) => ({ value }), (error: unknown) => ({ error }));
    try {
      await paused;
      await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'NewestAdminPassword123' }).expect(200);
      release();
      expect(await observed).toMatchObject({ error: { status: 409 } });
      const stored = await users.findById(targetId).select('+passwordHash');
      expect(await bcrypt.compare('StaleSelfChange123', stored!.passwordHash)).toBe(false);
      expect(await bcrypt.compare('NewestAdminPassword123', stored!.passwordHash)).toBe(true);
      expect(stored!.passwordVersion).toBe(versionBefore + 1);
    } finally { release(); spy.mockRestore(); }
  });

});
