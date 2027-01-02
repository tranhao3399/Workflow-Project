import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createConnection, Types, type Connection, type Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApprovalTask, ApprovalTaskSchema } from '../src/approvals/schemas/approval-task.schema.js';
import { findApproverEligibleUserIds } from '../src/common/authorization/approver-eligibility.helper.js';
import { Department, DepartmentSchema } from '../src/departments/schemas/department.schema.js';
import { DepartmentPosition, DepartmentPositionSchema } from '../src/departments/schemas/department-position.schema.js';
import { Employee, EmployeeSchema } from '../src/employees/schemas/employee.schema.js';
import { FormDefinition, FormDefinitionSchema } from '../src/form-definitions/schemas/form-definition.schema.js';
import { FormGroup, FormGroupSchema } from '../src/form-definitions/schemas/form-group.schema.js';
import { Position, PositionSchema } from '../src/positions/schemas/position.schema.js';
import { ListRequestsDto } from '../src/requests/dto/request.dto.js';
import { RequestQueryService } from '../src/requests/request-query.service.js';
import { Request, RequestSchema } from '../src/requests/schemas/request.schema.js';
import { Role, RoleSchema } from '../src/roles/schemas/role.schema.js';
import { User, UserSchema } from '../src/users/schemas/user.schema.js';
import { UsersService } from '../src/users/users.service.js';
import { WorkflowDefinitionsService } from '../src/workflow-definitions/workflow-definitions.service.js';
import { WorkflowDefinition, WorkflowDefinitionSchema } from '../src/workflow-definitions/schemas/workflow-definition.schema.js';
import { AssigneeResolverService } from '../src/workflow-runtime/assignee-resolver.service.js';

const databaseName = `workflow_approval_overdue_${process.pid}_${Date.now()}_test`;

describe('Approval eligibility and overdue request filtering with real MongoDB', () => {
  let connection: Connection;
  let users: Model<User>;
  let employees: Model<Employee>;
  let roles: Model<Role>;
  let tasks: Model<ApprovalTask>;
  let requests: Model<Request>;
  let queryService: RequestQueryService;
  let definitions: WorkflowDefinitionsService;
  let resolver: AssigneeResolverService;
  const actorId = new Types.ObjectId();
  const unitId = new Types.ObjectId();
  const roleId = new Types.ObjectId();
  const linkedId = new Types.ObjectId();
  const unlinkedId = new Types.ObjectId();
  const inactiveEmployeeUserId = new Types.ObjectId();
  const missingEmployeeUserId = new Types.ObjectId();
  const linkedEmployeeId = new Types.ObjectId();
  const inactiveEmployeeId = new Types.ObjectId();
  const noPermissionUserId = new Types.ObjectId();
  const noPermissionEmployeeId = new Types.ObjectId();
  const scope = {
    resolve: vi.fn(async () => ({ fullAccess: false, departmentIds: [unitId.toString()], directReportEmployeeIds: [] })),
    managedRequestFilter: vi.fn(async () => ({ 'requesterSnapshot.departmentId': unitId })),
    descendantUnitIds: vi.fn(async () => [unitId.toString()]),
  };
  const listQuery = (extra: Partial<ListRequestsDto> = {}): ListRequestsDto => ({
    page: 1, limit: 20, sortBy: 'createdAt', sortOrder: 'desc', ...extra,
  });

  beforeAll(async () => {
    connection = await createConnection(process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/workflow_integration_test?replicaSet=rs0', {
      dbName: databaseName, serverSelectionTimeoutMS: 5000,
    }).asPromise();
    users = connection.model<User>(User.name, UserSchema);
    employees = connection.model<Employee>(Employee.name, EmployeeSchema);
    roles = connection.model<Role>(Role.name, RoleSchema);
    tasks = connection.model<ApprovalTask>(ApprovalTask.name, ApprovalTaskSchema);
    requests = connection.model<Request>(Request.name, RequestSchema);
    const forms = connection.model<FormDefinition>(FormDefinition.name, FormDefinitionSchema);
    const groups = connection.model<FormGroup>(FormGroup.name, FormGroupSchema);
    const workflows = connection.model<WorkflowDefinition>(WorkflowDefinition.name, WorkflowDefinitionSchema);
    const departments = connection.model<Department>(Department.name, DepartmentSchema);
    const departmentPositions = connection.model<DepartmentPosition>(DepartmentPosition.name, DepartmentPositionSchema);
    const positions = connection.model<Position>(Position.name, PositionSchema);
    await Promise.all([users.init(), employees.init(), roles.init(), tasks.init(), requests.init()]);
    await roles.create({ _id: roleId, key: 'CUSTOM_APPROVER', name: 'Custom approver', nameNormalized: 'custom approver', isActive: true, permissionKeys: ['APPROVALS.HANDLE'] });
    // Raw fixtures deliberately cover historical dangling/inactive employee links.
    await employees.collection.insertMany([
      { _id: linkedEmployeeId, employeeCode: 'TEST001', fullName: 'Linked approver', isActive: true },
      { _id: inactiveEmployeeId, employeeCode: 'TEST002', fullName: 'Inactive approver', isActive: false },
      { _id: noPermissionEmployeeId, employeeCode: 'TEST003', fullName: 'User without approval permission', isActive: true },
    ].map((employee, index) => ({ ...employee, workEmail: `employee-${index}@example.test`, departmentId: unitId, positionId: new Types.ObjectId() })) as never);
    await users.collection.insertMany([
      { _id: linkedId, employeeId: linkedEmployeeId, isActive: true, roleIds: [roleId] },
      { _id: unlinkedId, isActive: true, roleIds: [roleId] },
      { _id: inactiveEmployeeUserId, employeeId: inactiveEmployeeId, isActive: true, roleIds: [roleId] },
      { _id: missingEmployeeUserId, employeeId: new Types.ObjectId(), isActive: true, roleIds: [roleId] },
      { _id: noPermissionUserId, isActive: true, roleIds: [], employeeId: noPermissionEmployeeId },
    ].map((user, index) => ({ ...user, email: `approver-${index}@example.test`, passwordHash: 'unused-fixture' })) as never);
    const now = new Date();
    const past = new Date(now.getTime() - 86_400_000);
    const future = new Date(now.getTime() + 86_400_000);
    const seeds = [
      'unit-1', 'unit-2', 'unit-3', 'outside-1', 'outside-2', 'future', 'no-deadline', 'closed-task', 'completed', 'draft',
    ].map((name, index) => ({
      _id: new Types.ObjectId(), title: name, requestNo: `TEST-${index}`, requesterUserId: actorId,
      formDefinitionId: new Types.ObjectId(), formVersion: 1,
      status: name === 'draft' ? 'DRAFT' : name === 'completed' ? 'APPROVED' : 'IN_PROGRESS',
      requesterSnapshot: { fullName: 'Requester', departmentId: name.startsWith('outside') ? new Types.ObjectId() : unitId },
      createdAt: new Date(now.getTime() - index * 1000), updatedAt: now,
    }));
    await requests.collection.insertMany(seeds as never);
    await tasks.collection.insertMany(seeds.flatMap((item) => Array.from({ length: item.title === 'unit-1' ? 2 : 1 }, (_, index) => ({
      requestId: item._id, stepKey: 'APPROVAL', stepRunNo: 1, assigneeUserId: index ? new Types.ObjectId() : linkedId,
      status: item.title === 'closed-task' ? 'APPROVED' : 'PENDING',
      ...(item.title === 'no-deadline' ? {} : { dueAt: item.title === 'future' ? future : past }),
    }))) as never);
    queryService = new RequestQueryService(
      requests, forms, groups, workflows, {} as never, {} as never, {} as never, {} as never,
      scope as never, undefined, departments, employees, users, tasks,
    );
    definitions = new WorkflowDefinitionsService(
      workflows, forms, requests, roles, positions, users, departments, employees, {} as never, { record: vi.fn() } as never,
    );
    resolver = new AssigneeResolverService(users, employees, roles, departments, positions, departmentPositions);
  });

  afterAll(async () => {
    if (connection) { await connection.dropDatabase(); await connection.close(); }
  });

  it('given active approval roles and mixed employee links, when finding eligible users, then only the active linked account is returned', async () => {
    const ids = await findApproverEligibleUserIds(roles, users, employees);
    expect(ids.map(String)).toEqual([linkedId.toString()]);
  });

  it.each([unlinkedId, inactiveEmployeeUserId, missingEmployeeUserId, noPermissionUserId])('given an ineligible explicit approver %s, when validating a workflow, then reject before saving', async (id) => {
    await expect(definitions.assertApprovalStepAssigneesAuthorized([{
      stepKey: 'APPROVAL', name: 'Approval', type: 'APPROVAL',
      assigneeRule: { type: 'SPECIFIC_USER', userIds: [id] },
    } as never])).rejects.toMatchObject({ status: 400, response: { code: 'APPROVER_USER_MISSING_PERMISSION' } });
  });

  it('given an active linked custom approver, when validating an explicit approval, then accept without relying on a role name', async () => {
    await expect(definitions.assertApprovalStepAssigneesAuthorized([{
      stepKey: 'APPROVAL', name: 'Approval', type: 'APPROVAL',
      assigneeRule: { type: 'SPECIFIC_USER', userIds: [linkedId] },
    } as never])).resolves.toBeUndefined();
  });

  it.each(['ROLE', 'SPECIFIC_USER'] as const)('given a %s rule selecting mixed employee links, when assigning approval tasks, then only the linked active user is assigned', async (type) => {
    const session = await connection.startSession();
    try {
      await session.withTransaction(async () => {
        const result = await resolver.resolve({ requesterUserId: actorId, requesterSnapshot: {} } as never,
          { type, roleIds: [roleId], userIds: [linkedId, unlinkedId, inactiveEmployeeUserId, missingEmployeeUserId] }, session);
        expect(result.map((item) => item.userId.toString())).toEqual([linkedId.toString()]);
      });
    } finally { await session.endSession(); }
  });

  it('given an unlinked notification recipient, when resolving an ACTION recipient, then preserve CC delivery', async () => {
    const session = await connection.startSession();
    try {
      const result = await resolver.resolveNotificationRecipients({ requesterSnapshot: {} } as never,
        { type: 'SPECIFIC_USER', userIds: [unlinkedId] }, session);
      expect(result.map((item) => item.userId.toString())).toEqual([unlinkedId.toString()]);
    } finally { await session.endSession(); }
  });

  it('given overdue and current tasks across units, when a global reader requests overdue, then count each in-progress request once before pagination', async () => {
    const first = await queryService.findManaged(actorId.toString(), listQuery({ overdue: true, limit: 2 }), ['REQUESTS.VIEW_ALL']);
    const second = await queryService.findManaged(actorId.toString(), listQuery({ overdue: true, limit: 2, page: 2 }), ['REQUESTS.VIEW_ALL']);
    const third = await queryService.findManaged(actorId.toString(), listQuery({ overdue: true, limit: 2, page: 3 }), ['REQUESTS.VIEW_ALL']);
    expect(first.pagination).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3 });
    const names = [...first.data, ...second.data, ...third.data].map((item) => item.title);
    expect(names).toEqual(['unit-1', 'unit-2', 'unit-3', 'outside-1', 'outside-2']);
  });

  it('given a scoped manager, when requesting overdue, then keep the organization restriction in both rows and total', async () => {
    const result = await queryService.findManaged(actorId.toString(), listQuery({ overdue: true }));
    expect(result.pagination.total).toBe(3);
    expect(result.data.map((item) => item.title)).toEqual(['unit-1', 'unit-2', 'unit-3']);
  });

  it('given a conflicting completed-state filter, when requesting overdue, then return no completed or draft requests', async () => {
    const result = await queryService.findManaged(actorId.toString(), listQuery({ overdue: true, status: 'APPROVED' }), ['REQUESTS.VIEW_ALL']);
    expect(result.data).toEqual([]);
    expect(result.pagination.total).toBe(0);
  });

  it('given no overdue filter, when listing requests, then retain normal monitoring results', async () => {
    const result = await queryService.findManaged(actorId.toString(), listQuery(), ['REQUESTS.VIEW_ALL']);
    expect(result.pagination.total).toBe(9);
  });

  it('given the overdue URL parameter, when transforming the DTO, then accept true/false and reject arbitrary strings', async () => {
    for (const value of ['true', 'false']) {
      const dto = plainToInstance(ListRequestsDto, { overdue: value });
      expect(dto.overdue).toBe(value === 'true');
      expect(await validate(dto)).toEqual([]);
    }
    expect((await validate(plainToInstance(ListRequestsDto, { overdue: 'invalid' }))).some((error) => error.property === 'overdue')).toBe(true);
  });

  it.each(['unlink', 'update'] as const)('given pending approvals, when removing the employee link through %s, then reject and retain the link without writing an audit', async (method) => {
    const audit = { record: vi.fn() };
    const service = new UsersService(users, employees, roles, {} as never, {} as never, {} as never, audit as never, {} as never, tasks, undefined, undefined, connection);
    const operation = method === 'unlink'
      ? service.unlinkManagedEmployee({} as never, linkedId.toString())
      : service.updateManagedAccount({} as never, linkedId.toString(), { employeeId: null });
    await expect(operation).rejects.toMatchObject({ status: 409, response: { code: 'USER_HAS_PENDING_APPROVALS' } });
    expect((await users.findById(linkedId).lean())?.employeeId?.toString()).toBe(linkedEmployeeId.toString());
    expect(audit.record).not.toHaveBeenCalled();
  });
});
