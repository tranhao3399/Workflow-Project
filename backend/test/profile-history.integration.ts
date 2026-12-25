import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenException, UnauthorizedException, ValidationPipe, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import request from 'supertest';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard.js';
import { ProfileHistoryController } from '../src/audit-logs/profile-history.controller.js';
import { AuditLogController } from '../src/audit-logs/audit-log.controller.js';
import { AuditLogService } from '../src/audit-logs/audit-log.service.js';
import { createConnection, Types, type Connection } from 'mongoose';
import { ProfileHistoryService } from '../src/audit-logs/profile-history.service.js';
import { AuditLog, AuditLogSchema } from '../src/audit-logs/schemas/audit-log.schema.js';
import { User, UserSchema } from '../src/users/schemas/user.schema.js';
import { Employee, EmployeeSchema } from '../src/employees/schemas/employee.schema.js';
import { Role, RoleSchema } from '../src/roles/schemas/role.schema.js';
import { Department, DepartmentSchema } from '../src/departments/schemas/department.schema.js';
import { OrganizationScopeService } from '../src/common/organization/organization-scope.service.js';

const dbName = `workflow_profile_history_${process.pid}_${Date.now()}_test`;
const ids = Object.fromEntries(['self', 'manager', 'admin', 'other', 'employee', 'managerEmployee', 'otherEmployee', 'department', 'otherDepartment', 'fullRole'].map(key => [key, new Types.ObjectId()]));
const permissions = ['EMPLOYEE.VIEW', 'AUDIT_LOG.VIEW'];
const query = { page: 1, limit: 50 };

describe('Profile history MongoDB authorization and safe projection', () => {
  let connection: Connection;
  let service: ProfileHistoryService;
  let app: INestApplication;
  beforeAll(async () => {
    connection = await createConnection(process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0', { dbName, serverSelectionTimeoutMS: 5000 }).asPromise();
    const users = connection.model(User.name, UserSchema);
    const employees = connection.model(Employee.name, EmployeeSchema);
    const logs = connection.model(AuditLog.name, AuditLogSchema);
    const roles = connection.model(Role.name, RoleSchema);
    const departments = connection.model(Department.name, DepartmentSchema);
    service = new ProfileHistoryService(users, employees, logs, new OrganizationScopeService(users, roles, employees, departments));
    // Isolated test collections only; no application seeds or existing data.
    await users.collection.insertMany([
      { _id: ids.self, email: 'self@example.test', employeeId: ids.employee, roleIds: [], isActive: true },
      { _id: ids.manager, email: 'manager@example.test', employeeId: ids.managerEmployee, roleIds: [], isActive: true },
      { _id: ids.admin, email: 'admin@example.test', roleIds: [ids.fullRole], isActive: true },
      { _id: ids.other, email: 'other@example.test', employeeId: ids.otherEmployee, roleIds: [], isActive: true },
    ]);
    await employees.collection.insertMany([
      { _id: ids.employee, employeeCode: 'NV-SELF', isActive: true, departmentId: ids.department, managerId: ids.managerEmployee },
      { _id: ids.managerEmployee, employeeCode: 'NV-MANAGER', isActive: true, departmentId: ids.department },
      { _id: ids.otherEmployee, employeeCode: 'NV-OTHER', isActive: true, departmentId: ids.otherDepartment },
    ]);
    await departments.collection.insertMany([{ _id: ids.department, code: 'HR', unitType: 'DEPARTMENT' }, { _id: ids.otherDepartment, code: 'OTHER', unitType: 'DEPARTMENT' }]);
    await roles.collection.insertOne({ _id: ids.fullRole, key: 'CUSTOM_FULL_VIEW', isActive: true, permissionKeys: [...permissions, 'EMPLOYEE.VIEW_ALL', 'USER.VIEW'] });
    await logs.collection.insertMany([
      { occurredAt: new Date(), action: 'EMPLOYEE.UPDATED', outcome: 'SUCCESS', actor: { userId: ids.manager.toString(), fullName: 'Manager', rolesAtTime: ['MANAGER'], email: 'hidden@example.test' }, resource: { type: 'EMPLOYEE', id: ids.employee.toString() }, changes: { before: { annualLeaveDays: 12 }, after: { annualLeaveDays: 14, token: 'secret-token', otp: 'secret-otp' } }, requestId: 'internal-request', context: { path: '/internal-endpoint' }, metadata: { internal: true } },
      { occurredAt: new Date(), action: 'USER.ROLES_ADDED', outcome: 'SUCCESS', actor: { fullName: 'Admin' }, resource: { type: 'USER', id: ids.self.toString() }, changes: { before: { roles: ['EMPLOYEE'] }, after: { roles: ['EMPLOYEE', 'MANAGER'], password: 'secret-password' }, references: { after: { roles: [{ id: 'role', type: 'ROLE', code: 'MANAGER', name: 'Manager at event time' }] } } } },
      { occurredAt: new Date(), action: 'USER.LOGIN_SUCCEEDED', outcome: 'SUCCESS', resource: { type: 'USER', id: ids.self.toString() } },
      { occurredAt: new Date(), action: 'USER.PASSWORD_CHANGED', outcome: 'SUCCESS', actor: { userId: ids.manager.toString(), fullName: 'Manager' }, resource: { type: 'USER', id: ids.self.toString() }, changes: { after: { password: 'secret' } } },
      { occurredAt: new Date(), action: 'AUTH.PASSWORD_RESET_SUCCEEDED', outcome: 'SUCCESS', resource: { type: 'USER', id: ids.self.toString() } },
      { occurredAt: new Date(), action: 'USER.UPDATED', outcome: 'FAILED', resource: { type: 'USER', id: ids.self.toString() } },
    ]);
    const module = await Test.createTestingModule({
      controllers: [ProfileHistoryController, AuditLogController],
      providers: [{ provide: ProfileHistoryService, useValue: service }, { provide: AuditLogService, useValue: new AuditLogService(logs) }, { provide: getConnectionToken(), useValue: connection }],
    }).overrideGuard(JwtAuthGuard).useValue({
      // Inject a known authenticated test identity; production JWT strategy is unchanged.
      canActivate(context: ExecutionContext) {
        const req = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: { id: string; employeeId: string; permissionKeys: string[] } }>();
        if (req.headers['x-test-user'] !== 'self') throw new UnauthorizedException();
        req.user = { id: ids.self.toString(), employeeId: ids.otherEmployee.toString(), permissionKeys: [] };
        return true;
      },
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });
  afterAll(async () => {
    if (app) await app.close();
    if (connection) {
      if (connection.name === dbName && dbName.endsWith('_test')) await connection.dropDatabase();
      await connection.close();
    }
  });

  it('enforces real HTTP route validation and object authorization, while leaving global audit permissions intact', async () => {
    const http = app.getHttpServer();
    await request(http).get('/api/employees/me/activity').expect(401);
    const employee = await request(http).get('/api/employees/me/activity').set('x-test-user', 'self').expect(200);
    expect(employee.body.data).toHaveLength(1);
    const account = await request(http).get('/api/users/me/activity').set('x-test-user', 'self').expect(200);
    expect(account.body.data).toHaveLength(3);
    expect(JSON.stringify([employee.body, account.body])).not.toMatch(/secret|requestId|context|metadata|internal-endpoint|rolesAtTime/);
    await request(http).get(`/api/employees/${ids.otherEmployee}/activity`).set('x-test-user', 'self').expect(403);
    await request(http).get(`/api/users/${ids.other}/activity`).set('x-test-user', 'self').expect(403);
    await request(http).get('/api/employees/not-a-valid-id/activity').set('x-test-user', 'self').expect(400);
    await request(http).get(`/api/employees/me/activity?employeeId=${ids.otherEmployee}`).set('x-test-user', 'self').expect(400);
    await request(http).get('/api/audit-logs').set('x-test-user', 'self').expect(403);
  });

  it('returns own employee and account changes without audit access and filters credentials and authentication events at the server', async () => {
    const before = await connection.model(AuditLog.name).find().lean().exec();
    const employee = await service.read(ids.self.toString(), [], 'EMPLOYEE', undefined, query);
    expect(employee.data).toHaveLength(1);
    expect(employee.data[0].changes?.after).toEqual({ annualLeaveDays: 14 });
    const account = await service.read(ids.self.toString(), [], 'USER', undefined, query);
    expect(account.data).toHaveLength(3);
    expect(account.data.find(row => row.action === 'USER.ROLES_ADDED')?.changes?.references.after.roles).toEqual([{ id: 'EMPLOYEE', type: 'ROLE', code: 'EMPLOYEE' }, { id: 'role', type: 'ROLE', code: 'MANAGER', name: 'Manager at event time' }]);
    expect(account.data.filter(row => row.action.includes('PASSWORD')).every(row => 'actor' in row && !('changes' in row))).toBe(true);
    expect(JSON.stringify([employee, account])).not.toMatch(/secret|internal-request|internal-endpoint|rolesAtTime|hidden@example|metadata|context|LOGIN/);
    expect(await connection.model(AuditLog.name).find().lean().exec()).toEqual(before);
  });

  it('rejects ID substitution for another employee and another linked account', async () => {
    for (const [type, target] of [['EMPLOYEE', ids.otherEmployee], ['USER', ids.other]] as const) {
      await expect(service.read(ids.self.toString(), [], type, target.toString(), query)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('allows a manager within scope, denies outside scope and independently denies linked account history', async () => {
    expect((await service.read(ids.manager.toString(), permissions, 'EMPLOYEE', ids.employee.toString(), query)).data).toHaveLength(1);
    await expect(service.read(ids.manager.toString(), permissions, 'EMPLOYEE', ids.otherEmployee.toString(), query)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.read(ids.manager.toString(), permissions, 'USER', ids.self.toString(), query)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('honors a custom full-scope role without checking ADMIN and keeps account viewing independent', async () => {
    const adminPermissions = [...permissions, 'EMPLOYEE.VIEW_ALL', 'USER.VIEW'];
    expect((await service.read(ids.admin.toString(), adminPermissions, 'EMPLOYEE', ids.employee.toString(), query)).data).toHaveLength(1);
    expect((await service.read(ids.admin.toString(), adminPermissions, 'EMPLOYEE', ids.otherEmployee.toString(), query)).data).toEqual([]);
    expect((await service.read(ids.admin.toString(), adminPermissions, 'USER', ids.self.toString(), query)).data).toHaveLength(3);
  });

  it('rechecks current stored ownership after relinking instead of trusting a former employee link', async () => {
    const newEmployeeId = new Types.ObjectId();
    await connection.model(Employee.name).collection.insertOne({ _id: newEmployeeId, employeeCode: 'NV-RELINKED', departmentId: ids.otherDepartment, isActive: true });
    await connection.model(User.name).updateOne({ _id: ids.self }, { $set: { employeeId: newEmployeeId } });
    try {
      await expect(service.read(ids.self.toString(), [], 'EMPLOYEE', ids.employee.toString(), query)).rejects.toBeInstanceOf(ForbiddenException);
      expect((await service.read(ids.self.toString(), [], 'EMPLOYEE', undefined, query)).data).toEqual([]);
    } finally {
      await connection.model(User.name).updateOne({ _id: ids.self }, { $set: { employeeId: ids.employee } });
    }
  });
});
