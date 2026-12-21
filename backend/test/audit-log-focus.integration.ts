import { ValidationPipe, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { createConnection, type Connection, type Model, Types } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLogController } from '../src/audit-logs/audit-log.controller.js';
import { AuditLogService } from '../src/audit-logs/audit-log.service.js';
import { AuditOutcome } from '../src/audit-logs/enums/audit-outcome.enum.js';
import { AuditLog, AuditLogSchema } from '../src/audit-logs/schemas/audit-log.schema.js';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../src/common/authorization/permission.guard.js';
import { HttpExceptionFilter } from '../src/common/http/http-exception.filter.js';
import { Role, RoleSchema } from '../src/roles/schemas/role.schema.js';
import { User, UserSchema } from '../src/users/schemas/user.schema.js';

const id = (value: number) => new Types.ObjectId(value.toString(16).padStart(24, '0'));
const occurredAt = new Date('2026-12-18T03:00:00Z');
const databaseName = `workflow_audit_focus_${process.pid}_${Date.now()}_test`;

describe('Audit log deep links with real MongoDB pagination', () => {
  let connection: Connection;
  let app: INestApplication;
  let logs: Model<AuditLog>;
  let roles: Model<Role>;
  let roleId: Types.ObjectId;
  let actorId: string;
  let service: AuditLogService;
  const event = (value: number) => ({
    _id: id(value), occurredAt, requestId: `audit-focus-${value}`,
    actor: { fullName: 'Review actor', rolesAtTime: [] },
    action: value % 2 ? 'USER.LOGIN_FAILED' : 'USER.LOGIN_SUCCEEDED',
    description: `Review event ${value}`, resource: { type: 'USER', code: 'review@example.test' },
    outcome: value % 2 ? AuditOutcome.FAILED : AuditOutcome.SUCCESS,
    context: { method: 'POST', path: '/api/auth/login' },
  });

  beforeAll(async () => {
    connection = await createConnection(process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/workflow_integration_test?replicaSet=rs0', { dbName: databaseName, serverSelectionTimeoutMS: 5000 }).asPromise();
    logs = connection.model(AuditLog.name, AuditLogSchema);
    roles = connection.model(Role.name, RoleSchema);
    const users = connection.model(User.name, UserSchema);
    await Promise.all([logs.syncIndexes(), roles.syncIndexes(), users.syncIndexes()]);
    const role = await roles.create({ key: 'AUDIT_FOCUS_REVIEW', name: 'Review auditor', nameNormalized: 'review auditor', isActive: true, permissionKeys: ['AUDIT_LOG.VIEW'] });
    roleId = role._id;
    const actor = await users.create({ email: 'auditor@example.test', passwordHash: 'unused-auth-fixture', isActive: true, roleIds: [roleId] });
    actorId = actor.id;
    service = new AuditLogService(logs);
    const module = await Test.createTestingModule({ controllers: [AuditLogController], providers: [{ provide: AuditLogService, useValue: service }] })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate(context: ExecutionContext) { context.switchToHttp().getRequest().user = { id: actorId }; return true; } })
      .overrideGuard(PermissionGuard).useValue(new PermissionGuard(new Reflector(), connection)).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });
  beforeEach(async () => {
    await logs.deleteMany({});
    await roles.updateOne({ _id: roleId }, { $set: { permissionKeys: ['AUDIT_LOG.VIEW'] } });
    await logs.insertMany(Array.from({ length: 47 }, (_, index) => event(index + 1)));
    // Legacy refresh noise must be excluded from both rank and returned records.
    await logs.create({ ...event(200), context: { method: 'POST', path: '/api/auth/refresh' } });
  });
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => {
    if (app) await app.close();
    if (connection) { await connection.dropDatabase(); await connection.close(); }
  });

  it('given a target on page three, when following its ID, then return its full page and the original total', async () => {
    const response = await request(app.getHttpServer()).get('/audit-logs').query({ focusId: id(3).toString(), page: 1, limit: 20 });
    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({ page: 3, limit: 20, total: 47, totalPages: 3 });
    expect(response.body.focus).toEqual({ id: id(3).toString(), found: true });
    expect(response.body.data.map((log: { _id: string }) => log._id)).toEqual([7, 6, 5, 4, 3, 2, 1].map((value) => id(value).toString()));
    const next = await request(app.getHttpServer()).get('/audit-logs').query({ page: 2, limit: 20 });
    expect(next.body.data).toHaveLength(20);
    expect(next.body.pagination.total).toBe(47);
    expect(next.body).not.toHaveProperty('focus');
  });

  it.each([[47, 1], [8, 2], [7, 3]])('given equal timestamps at ID %s, when locating a page boundary, then consistently choose page %s', async (value, page) => {
    const result = await service.findAll({ focusId: id(value).toString(), page: 1, limit: 20 });
    expect(result.pagination.page).toBe(page);
    expect(result.data.some((log) => log._id.equals(id(value)))).toBe(true);
  });

  it('given active search, date, module and outcome filters, when locating a log, then retain those filters and paginate all matching rows', async () => {
    await logs.create({ ...event(300), resource: { type: 'WORKSPACE_MODULE', code: 'EMPLOYEES' }, outcome: AuditOutcome.FAILED });
    const result = await service.findAll({ focusId: id(3).toString(), search: 'Review actor', module: 'AUTH_ACCOUNT', outcome: AuditOutcome.FAILED, startDate: '2026-12-18T00:00:00Z', endDate: '2026-12-18T23:59:59Z', page: 1, limit: 10 });
    expect(result.pagination).toEqual({ page: 3, limit: 10, total: 24, totalPages: 3 });
    expect(result.data.map((log) => log._id.toString())).toEqual([7, 5, 3, 1].map((value) => id(value).toString()));
  });

  it.each([2, 200, 999])('given a filtered, excluded or missing target %s, when locating it, then keep the matching list intact', async (value) => {
    const response = await request(app.getHttpServer()).get('/audit-logs').query({ focusId: id(value).toString(), outcome: 'FAILED', page: 1, limit: 20 });
    expect(response.status).toBe(200);
    expect(response.body.focus.found).toBe(false);
    expect(response.body.data).toHaveLength(20);
    expect(response.body.pagination).toEqual({ page: 1, limit: 20, total: 24, totalPages: 2 });
  });

  it('given a concurrent insert after rank resolution, when reading the target page, then use one snapshot and retain the boundary record', async () => {
    const reader = service as unknown as { readPage: (...args: unknown[]) => Promise<unknown> };
    const readPage = reader.readPage.bind(service);
    vi.spyOn(reader, 'readPage').mockImplementation(async (...args) => {
      await connection.db!.collection('audit_logs').insertOne({ ...event(500), occurredAt: new Date(occurredAt.getTime() + 1000) });
      return readPage(...args);
    });
    const result = await service.findAll({ focusId: id(8).toString(), page: 1, limit: 20 });
    expect(result.pagination).toEqual({ page: 2, limit: 20, total: 47, totalPages: 3 });
    expect(result.data.some((log) => log._id.equals(id(8)))).toBe(true);
    expect(await logs.countDocuments({ 'context.path': '/api/auth/login' })).toBe(48);
  });

  it.each(['not-a-log-id', 'null'])('given invalid focusId %s, when calling the API, then return validation 400', async (focusId) => {
    expect((await request(app.getHttpServer()).get('/audit-logs').query({ focusId })).status).toBe(400);
  });

  it('given an account without audit permission, when locating a valid log, then deny the request with 403', async () => {
    await roles.updateOne({ _id: roleId }, { $set: { permissionKeys: [] } });
    expect((await request(app.getHttpServer()).get('/audit-logs').query({ focusId: id(3).toString() })).status).toBe(403);
  });
});
