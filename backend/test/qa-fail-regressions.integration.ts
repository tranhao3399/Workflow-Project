import { ValidationPipe } from '@nestjs/common';
import { createConnection, type Connection, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApprovalTaskSchema } from '../src/approvals/schemas/approval-task.schema.js';
import { AuditLogSchema } from '../src/audit-logs/schemas/audit-log.schema.js';
import { PasswordResetRequestSchema } from '../src/auth/schemas/password-reset-request.schema.js';
import { UserSessionSchema } from '../src/auth/schemas/user-session.schema.js';
import type { RequestWithContext } from '../src/common/http/request-context.interface.js';
import { DashboardService } from '../src/dashboard/dashboard.service.js';
import { DepartmentsService } from '../src/departments/departments.service.js';
import { OrganizationUnitType } from '../src/departments/enums/organization-unit-type.enum.js';
import { DepartmentPositionSchema } from '../src/departments/schemas/department-position.schema.js';
import { DepartmentSchema } from '../src/departments/schemas/department.schema.js';
import { CreateEmployeeDto } from '../src/employees/dto/create-employee.dto.js';
import { EmployeesService } from '../src/employees/employees.service.js';
import { EmployeeSchema } from '../src/employees/schemas/employee.schema.js';
import { FormDefinitionSchema } from '../src/form-definitions/schemas/form-definition.schema.js';
import { NotificationsService } from '../src/notifications/notifications.service.js';
import { NotificationReadSchema } from '../src/notifications/schemas/notification-read.schema.js';
import { NotificationSchema } from '../src/notifications/schemas/notification.schema.js';
import { PositionSchema } from '../src/positions/schemas/position.schema.js';
import { RequestSchema } from '../src/requests/schemas/request.schema.js';
import { RoleSchema } from '../src/roles/schemas/role.schema.js';
import { UserSchema } from '../src/users/schemas/user.schema.js';
import { UsersService, type SafeUser } from '../src/users/users.service.js';
import { WorkflowDefinitionSchema } from '../src/workflow-definitions/schemas/workflow-definition.schema.js';
import { WorkspaceModuleSchema } from '../src/workspace-modules/schemas/workspace-module.schema.js';

const dbName = `workflow_qa_fail_${process.pid}_${Date.now()}_test`;
const mongoUri = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0';

describe('QA failed cases against an isolated MongoDB database', () => {
  let connection: Connection;
  let usersService: UsersService;
  let employeesService: EmployeesService;
  let departmentsService: DepartmentsService;
  let notificationsService: NotificationsService;
  let dashboard: DashboardService;
  let actor: SafeUser;
  let departmentId: string;
  let workUnitId: string;
  let nextCode = 1000;
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const scope = {
    resolve: vi.fn().mockResolvedValue({ fullAccess: true, departmentIds: [], managedRootDepartmentIds: [] }),
    canAccessDepartment: vi.fn().mockResolvedValue(true),
    canAccessEmployee: vi.fn().mockResolvedValue(true),
  };
  const context = () => ({ user: actor, headers: {}, ip: '127.0.0.1' }) as RequestWithContext;

  beforeAll(async () => {
    connection = await createConnection(mongoUri, { dbName, serverSelectionTimeoutMS: 5000 }).asPromise();
    const users = connection.model('User', UserSchema);
    const employees = connection.model('Employee', EmployeeSchema);
    const departments = connection.model('Department', DepartmentSchema);
    const positions = connection.model('Position', PositionSchema);
    const assignments = connection.model('DepartmentPosition', DepartmentPositionSchema);
    const roles = connection.model('Role', RoleSchema);
    const sessions = connection.model('UserSession', UserSessionSchema);
    const resets = connection.model('PasswordResetRequest', PasswordResetRequestSchema);
    const tasks = connection.model('ApprovalTask', ApprovalTaskSchema);
    const requests = connection.model('Request', RequestSchema);
    const forms = connection.model('FormDefinition', FormDefinitionSchema);
    const workflows = connection.model('WorkflowDefinition', WorkflowDefinitionSchema);
    const audits = connection.model('AuditLog', AuditLogSchema);
    const modules = connection.model('WorkspaceModule', WorkspaceModuleSchema);
    const notifications = connection.model('Notification', NotificationSchema);
    const reads = connection.model('NotificationRead', NotificationReadSchema);
    await Promise.all(Object.values(connection.models).map((model) => model.init()));
    usersService = new UsersService(users, employees, roles, sessions, departments, positions, audit as never, resets, tasks, requests, undefined, connection);
    employeesService = new EmployeesService(employees, departments, positions, assignments, usersService, audit as never, scope as never, {} as never, { allocateNext: async () => `NV-${++nextCode}` } as never, undefined, undefined, undefined, connection);
    departmentsService = new DepartmentsService(departments, employees, positions, assignments, audit as never, scope as never, undefined, undefined, connection);
    notificationsService = new NotificationsService(notifications, reads, audit as never);
    dashboard = new DashboardService(modules, employees, users, departments, positions, requests, tasks, forms, workflows, audits, scope as never, roles);
    const department = await departments.create({ code: 'QA_DEPT', name: 'QA department', nameNormalized: 'qa department', unitType: OrganizationUnitType.FUNCTIONAL });
    const workUnit = await departments.create({ code: 'QA_HQ', name: 'QA headquarters', nameNormalized: 'qa headquarters', unitType: OrganizationUnitType.HEADQUARTERS });
    departmentId = department.id;
    workUnitId = workUnit.id;
    actor = { id: new Types.ObjectId().toString(), fullName: 'QA operator', email: 'operator@qa.example', department: 'QA department', roles: [], role: '', isActive: true, createdAt: new Date(), updatedAt: new Date() };
  });

  afterAll(async () => {
    if (connection?.readyState === 1) {
      if (connection.name !== dbName || !dbName.endsWith('_test')) throw new Error('Refusing unsafe test cleanup');
      await connection.dropDatabase();
      await connection.close();
    }
  });

  async function positionFixture() {
    const code = `P_${new Types.ObjectId()}`;
    const position = await connection.model('Position').create({ code, name: code, nameNormalized: code.toLowerCase(), isActive: true });
    const assignment = await connection.model('DepartmentPosition').create({ departmentId, positionId: position._id });
    return { positionId: position.id as string, assignmentId: assignment.id as string };
  }

  function employeeInput(positionId: string): CreateEmployeeDto {
    return { fullName: 'QA employee', workEmail: `employee-${new Types.ObjectId()}@qa.example`, departmentId, workUnitId, positionId, annualLeaveDays: 12.5 };
  }

  it('TC-USER-105: given two accounts linking one employee concurrently, then one succeeds and the other returns 409', async () => {
    const { positionId } = await positionFixture();
    const employee = await employeesService.create(context(), employeeInput(positionId));
    const role = await connection.model('Role').create({ key: 'QA_LINK', name: 'QA link role', nameNormalized: 'qa link role', isActive: true, permissionKeys: [] });
    const users = await connection.model('User').create([1, 2].map((value) => ({ displayName: `QA ${value}`, email: `link-${value}@qa.example`, passwordHash: 'unused-test-hash', roleIds: [role._id], isActive: true })));
    // Barrier: both preflight uniqueness checks read the same old state.
    const model = connection.model('User');
    const originalFindOne = model.findOne.bind(model);
    let arrivals = 0;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const preflight = vi.spyOn(model, 'findOne').mockImplementation((filter) => {
      const query = originalFindOne(filter);
      const originalExec = query.exec.bind(query);
      query.exec = (async () => {
        const result = await originalExec();
        if (filter && 'employeeId' in filter) { arrivals += 1; if (arrivals === 2) release(); await ready; }
        return result;
      }) as typeof query.exec;
      return query;
    });
    try {
      const results = await Promise.allSettled(users.map((user: { id: string }) => usersService.linkManagedEmployee(context(), user.id, String(employee._id))));
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((result) => result.status === 'rejected')).toEqual([expect.objectContaining({ reason: expect.objectContaining({ status: 409 }) })]);
      expect(await model.countDocuments({ employeeId: employee._id })).toBe(1);
    } finally { preflight.mockRestore(); }
  });

  it('TC-EMP-002 and TC-ORG-010: given a valid employee with 12.5 leave days, then create succeeds and its assignment cannot be removed', async () => {
    const { positionId, assignmentId } = await positionFixture();
    const input = employeeInput(positionId);
    const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
    const validated = await pipe.transform(input, { type: 'body', metatype: CreateEmployeeDto });
    const created = await employeesService.create(context(), validated);
    expect(created.annualLeaveDays).toBe(12.5);
    await expect(departmentsService.removePositions(context(), departmentId, [assignmentId])).rejects.toMatchObject({ status: 409 });
    // Inactive employees still retain their department/position references.
    await connection.model('Employee').updateOne({ _id: created._id }, { $set: { isActive: false } });
    await expect(departmentsService.removePositions(context(), departmentId, [assignmentId])).rejects.toMatchObject({ status: 409 });
    expect(await connection.model('DepartmentPosition').exists({ _id: assignmentId })).toBeTruthy();
  });

  it('TC-ORG-010: given an unused assignment, when removal races employee creation or reassignment, then never commit a dangling employee reference', async () => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { positionId, assignmentId } = await positionFixture();
      const results = await Promise.allSettled([
        departmentsService.removePositions(context(), departmentId, [assignmentId]),
        employeesService.create(context(), employeeInput(positionId)),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const hasEmployee = await connection.model('Employee').exists({ departmentId, positionId });
      const hasAssignment = await connection.model('DepartmentPosition').exists({ _id: assignmentId });
      expect(!hasEmployee || Boolean(hasAssignment)).toBe(true);
    }
    const source = await positionFixture();
    const target = await positionFixture();
    const employee = await employeesService.create(context(), employeeInput(source.positionId));
    const results = await Promise.allSettled([
      departmentsService.removePositions(context(), departmentId, [target.assignmentId]),
      employeesService.update(context(), String(employee._id), { positionId: target.positionId }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const saved = await connection.model('Employee').findById(employee._id);
    expect(await connection.model('DepartmentPosition').exists({ departmentId: saved!.departmentId, positionId: saved!.positionId })).toBeTruthy();
  });

  it.each(['PERSONAL', 'BROADCAST'])('TC-NOTI-004: given an expired %s notification, then direct read and read-state update return 404 without deleting the log', async (targetType) => {
    const notifications = connection.model('Notification');
    const base = { targetType, ...(targetType === 'PERSONAL' ? { recipientUserId: actor.id } : {}), type: 'SYSTEM', title: 'QA notification', message: 'QA message' };
    const expired = await notifications.create({ ...base, expiresAt: new Date(Date.now() - 60_000) });
    const future = await notifications.create({ ...base, expiresAt: new Date(Date.now() + 60_000) });
    const permanent = await notifications.create(base);
    await expect(notificationsService.findOne(actor, expired.id)).rejects.toMatchObject({ status: 404 });
    await expect(notificationsService.updateRead(actor, expired.id, true)).rejects.toMatchObject({ status: 404 });
    await expect(notificationsService.findOne(actor, future.id)).resolves.toBeDefined();
    await expect(notificationsService.findOne(actor, permanent.id)).resolves.toBeDefined();
    expect(await notifications.exists({ _id: expired._id })).toBeTruthy();
    if (targetType === 'PERSONAL') await expect(notificationsService.findOne({ ...actor, id: new Types.ObjectId().toString() }, future.id)).rejects.toMatchObject({ status: 404 });
  });

  it('TC-DASH-004: given the creation module is disabled or missing, then hide creation and never query quick forms while preserving personal counts', async () => {
    const { positionId } = await positionFixture();
    const employee = await employeesService.create(context(), employeeInput(positionId));
    const linkedActor = { ...actor, employeeId: String(employee._id) };
    const modules = connection.model('WorkspaceModule');
    await modules.collection.insertOne({ moduleKey: 'MY_REQUESTS', isEnabled: false });
    const quickForms = vi.spyOn(connection.model('WorkflowDefinition'), 'distinct');
    try {
      for (const missing of [false, true]) {
        if (missing) await modules.deleteMany({ moduleKey: 'MY_REQUESTS' });
        const result = await dashboard.getDashboard(linkedActor, [], 'MY_WORK');
        expect(result.canCreateRequest).toBe(false);
        expect(result.quickForms).toEqual([]);
        expect(result.metrics).toHaveLength(4);
      }
      expect(quickForms).not.toHaveBeenCalled();
      await modules.collection.insertOne({ moduleKey: 'MY_REQUESTS', isEnabled: true });
      expect((await dashboard.getDashboard(linkedActor, [], 'MY_WORK')).canCreateRequest).toBe(true);
      expect(quickForms).toHaveBeenCalledOnce();
    } finally { quickForms.mockRestore(); }
  });
});
