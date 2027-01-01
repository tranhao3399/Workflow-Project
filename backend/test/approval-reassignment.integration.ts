import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnection, Types, type Connection } from 'mongoose';
import { AssigneeResolverService } from '../src/workflow-runtime/assignee-resolver.service.js';
import { WorkflowRuntimeService } from '../src/workflow-runtime/workflow-runtime.service.js';
import { OrganizationScopeService } from '../src/common/organization/organization-scope.service.js';
import { ApprovalReassignmentPolicy } from '../src/approvals/approval-reassignment.policy.js';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { User, UserSchema } from '../src/users/schemas/user.schema.js';
import { Role, RoleSchema } from '../src/roles/schemas/role.schema.js';
import { Employee, EmployeeSchema } from '../src/employees/schemas/employee.schema.js';
import { Department, DepartmentSchema } from '../src/departments/schemas/department.schema.js';
import { DepartmentPosition, DepartmentPositionSchema } from '../src/departments/schemas/department-position.schema.js';
import { Position, PositionSchema } from '../src/positions/schemas/position.schema.js';
import { Request, RequestSchema } from '../src/requests/schemas/request.schema.js';
import { ApprovalTask, ApprovalTaskSchema } from '../src/approvals/schemas/approval-task.schema.js';
import { ApprovalHistory, ApprovalHistorySchema } from '../src/approvals/schemas/approval-history.schema.js';
import type { RequestWithContext } from '../src/common/http/request-context.interface.js';
import type { RuntimeAssigneeRule } from '../src/workflow-runtime/workflow-runtime.types.js';

const dbName = `workflow_reassignment_${process.pid}_${Date.now()}_test`;
const names = ['requester', 'actor', 'head', 'companyHead', 'rolePeer', 'localPeer', 'foreignPeer', 'unrelated', 'inactive', 'noPermission', 'prior', 'future', 'otherFuture', 'requesterEmployee', 'actorEmployee', 'headEmployee', 'companyEmployee', 'department', 'otherDepartment', 'store', 'otherStore', 'company', 'position', 'otherPosition', 'role', 'otherRole', 'request', 'task'];
const ids = Object.fromEntries(names.map(name => [name, new Types.ObjectId()]));
const end = { stepKey: 'END', name: 'End', type: 'END', endResult: 'APPROVED' };
const rule = (type: RuntimeAssigneeRule['type'], extra: Partial<RuntimeAssigneeRule> = {}): RuntimeAssigneeRule => ({ type, includeInactive: false, ...extra });
const step = (key: string, assigneeRule: RuntimeAssigneeRule, next = 'END') => ({ stepKey: key, name: key, type: 'APPROVAL', approvalMode: 'ANY', allowReassign: true, assigneeRule, onApproveStepKey: next });

describe('BPMN-derived reassignment authority against MongoDB', () => {
  let connection: Connection;
  let policy: ApprovalReassignmentPolicy;
  let resolver: AssigneeResolverService;
  let service: ApprovalsService;
  let afterCommit: ReturnType<typeof vi.fn>;
  beforeAll(async () => {
    connection = await createConnection(process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0', { dbName, serverSelectionTimeoutMS: 5000 }).asPromise();
    const users = connection.model(User.name, UserSchema);
    const employees = connection.model(Employee.name, EmployeeSchema);
    const roles = connection.model(Role.name, RoleSchema);
    const departments = connection.model(Department.name, DepartmentSchema);
    const departmentPositions = connection.model(DepartmentPosition.name, DepartmentPositionSchema);
    const positions = connection.model(Position.name, PositionSchema);
    const tasks = connection.model<ApprovalTask>(ApprovalTask.name, ApprovalTaskSchema);
    const requests = connection.model<Request>(Request.name, RequestSchema);
    const histories = connection.model<ApprovalHistory>(ApprovalHistory.name, ApprovalHistorySchema);
    await Promise.all([users.init(), employees.init(), roles.init(), departments.init(), positions.init(), tasks.init(), requests.init()]);
    resolver = new AssigneeResolverService(users, employees, roles, departments, positions, departmentPositions);
    const runtime = Object.create(WorkflowRuntimeService.prototype) as WorkflowRuntimeService;
    policy = new ApprovalReassignmentPolicy(resolver, runtime, new OrganizationScopeService(users, roles, employees, departments), tasks, users, employees, departments);
    afterCommit = vi.fn().mockResolvedValue(undefined);
    service = new ApprovalsService(connection, tasks, histories, requests, users, roles, employees, departments, positions, runtime, { record: afterCommit } as never, { record: afterCommit } as never, { createPersonal: afterCommit, sendPendingEmails: afterCommit, deliverPendingEmails: afterCommit } as never, policy);
  });
  beforeEach(async () => {
    afterCommit.mockClear();
    for (const name of ['User', 'Employee', 'Role', 'Department', 'DepartmentPosition', 'Position', 'Request', 'ApprovalTask', 'ApprovalHistory']) await connection.model(name).deleteMany({});
    await connection.model(Role.name).collection.insertMany([
      { _id: ids.role, key: 'CUSTOM_APPROVER', name: 'Custom', isActive: true, permissionKeys: ['APPROVALS.HANDLE'] },
      { _id: ids.otherRole, key: 'NO_HANDLE', name: 'Other', isActive: true, permissionKeys: [] },
    ]);
    await connection.model(Position.name).collection.insertMany([{ _id: ids.position, code: 'SHARED_TITLE', name: 'Shared', isActive: true }, { _id: ids.otherPosition, code: 'OTHER_TITLE', name: 'Other', isActive: true }]);
    await connection.model(Department.name).collection.insertMany([
      { _id: ids.company, code: 'COMPANY', name: 'Company', unitType: 'COMPANY', managerEmployeeId: ids.companyEmployee, isActive: true },
      { _id: ids.store, code: 'STORE_A', name: 'Store A', unitType: 'STORE', parentId: ids.company, managerEmployeeId: ids.actorEmployee, isActive: true },
      { _id: ids.otherStore, code: 'STORE_B', name: 'Store B', unitType: 'STORE', parentId: ids.company, managerEmployeeId: ids.foreignPeer, isActive: true },
      { _id: ids.department, code: 'FUNCTION_A', name: 'Department A', unitType: 'DEPARTMENT', parentId: ids.company, managerEmployeeId: ids.headEmployee, isActive: true },
      { _id: ids.otherDepartment, code: 'FUNCTION_B', name: 'Department B', unitType: 'DEPARTMENT', parentId: ids.company, isActive: true },
    ]);
    const employees = [
      { key: 'requester', _id: ids.requesterEmployee, managerId: ids.actorEmployee },
      { key: 'actor', _id: ids.actorEmployee, managerId: ids.headEmployee },
      { key: 'head', _id: ids.headEmployee, managerId: ids.companyEmployee },
      { key: 'companyHead', _id: ids.companyEmployee },
      ...['rolePeer', 'localPeer', 'foreignPeer', 'unrelated', 'inactive', 'noPermission', 'prior', 'future', 'otherFuture'].map(key => ({ key, _id: ids[key] })),
    ];
    await connection.model(Employee.name).collection.insertMany(employees.map((employee, index) => ({ ...employee, employeeCode: `NV-${index}`, fullName: employee.key, workEmail: `${employee.key}@example.test`, departmentId: employee.key === 'unrelated' ? ids.otherDepartment : ids.department, workUnitId: employee.key === 'foreignPeer' ? ids.otherStore : ids.store, positionId: employee.key === 'unrelated' ? ids.otherPosition : ids.position, isActive: employee.key !== 'inactive' })));
    await connection.model(User.name).collection.insertMany(employees.map(employee => ({ _id: ids[employee.key], email: `${employee.key}@example.test`, employeeId: employee._id, roleIds: [employee.key === 'noPermission' ? ids.otherRole : ids.role], isActive: true })));
    await connection.model<Request>(Request.name).collection.insertOne({
      _id: ids.request, requestNo: 'REASSIGN-0001', title: 'Scoped reassignment', status: 'IN_PROGRESS', currentStepKey: 'CURRENT', currentStepRunNo: 1,
      requesterUserId: ids.requester, requesterEmployeeId: ids.requesterEmployee,
      requesterSnapshot: { fullName: 'Requester', departmentId: ids.department, workUnitId: ids.store, managerEmployeeId: ids.actorEmployee },
      formData: { amount: 100 }, workflowSnapshot: { startStepKey: 'CURRENT', steps: [step('CURRENT', rule('REQUESTER_DIRECT_MANAGER')), end] },
    });
    await connection.model<ApprovalTask>(ApprovalTask.name).create({ _id: ids.task, requestId: ids.request, stepKey: 'CURRENT', stepNameSnapshot: 'Current', stepRunNo: 1, assigneeUserId: ids.actor, assigneeEmployeeId: ids.actorEmployee, assigneeSnapshot: { fullName: 'Actor' }, assigneeRuleSnapshot: { type: 'REQUESTER_DIRECT_MANAGER' }, approvalMode: 'ANY', requiredApprovals: 1, revisionRound: 0, status: 'PENDING' });
  });
  afterAll(async () => {
    if (connection) {
      if (connection.name === dbName && dbName.endsWith('_test')) await connection.dropDatabase();
      await connection.close();
    }
  });
  async function configure(current: RuntimeAssigneeRule, following: unknown[] = [], next = 'END') {
    await connection.model<Request>(Request.name).updateOne({ _id: ids.request }, { $set: { workflowSnapshot: { startStepKey: 'CURRENT', steps: [step('CURRENT', current, next), ...following, end] } } });
  }
  async function candidates() {
    const request = await connection.model<Request>(Request.name).findById(ids.request).lean().orFail().exec();
    const task = await connection.model<ApprovalTask>(ApprovalTask.name).findById(ids.task).lean().orFail().exec();
    return (await policy.findCandidates(request, task, ids.actor.toString())).map(candidate => candidate.userId.toString());
  }

  it('uses actual management authority and scope, excludes unrelated same-title staff and future directors, and makes no discovery writes', async () => {
    await configure(rule('REQUESTER_DIRECT_MANAGER'), [step('FUTURE', rule('COMPANY_MANAGER'))], 'FUTURE');
    const before = await connection.model(User.name).find().lean().exec();
    expect(await candidates()).toEqual([ids.head.toString()]);
    await service.listReassignCandidates(ids.actor.toString(), ids.task.toString(), ['APPROVALS.HANDLE']);
    expect(await connection.model(User.name).find().lean().exec()).toEqual(before);
    expect(await connection.model<ApprovalTask>(ApprovalTask.name).countDocuments()).toBe(1);
    expect(await connection.model<ApprovalHistory>(ApprovalHistory.name).countDocuments()).toBe(0);
    expect((await connection.model<Request>(Request.name).findById(ids.request).lean().exec())?.notifiedUserIds ?? []).toEqual([]);
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it.each(['REQUESTER_WORK_UNIT_MANAGER', 'REQUESTER_DEPARTMENT_MANAGER', 'REQUESTER_PARENT_WORK_UNIT_MANAGER', 'REQUESTER_PARENT_DEPARTMENT_MANAGER', 'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER', 'COMPANY_MANAGER'] as const)('derives authority for %s from the request snapshot organization rather than job-title names', async type => {
    await configure(rule(type));
    const found = await candidates();
    expect(found).toContain(ids.companyHead.toString());
    expect(found).not.toContain(ids.foreignPeer.toString());
    expect(found).not.toContain(ids.localPeer.toString());
  });

  it.each(['ROLE_IN_REQUESTER_DEPARTMENT', 'POSITION_IN_REQUESTER_DEPARTMENT'] as const)('respects configured %s and rejects same-department peers outside their work-unit scope', async type => {
    await configure(rule(type, { roleIds: [ids.role], positionIds: [ids.position] }));
    const found = await candidates();
    expect(found).toContain(ids.localPeer.toString());
    expect(found).not.toContain(ids.foreignPeer.toString());
    expect(found).not.toContain(ids.unrelated.toString());
    expect(found).not.toContain(ids.inactive.toString());
    expect(found).not.toContain(ids.noPermission.toString());
  });

  it('limits ROLE and SPECIFIC_USER to their explicit configured pool, including substitutes not assigned to the current task', async () => {
    await configure(rule('SPECIFIC_USER', { userIds: [ids.actor, ids.localPeer, ids.inactive, ids.noPermission] }));
    expect(await candidates()).toEqual([ids.localPeer.toString()]);
    await connection.model(User.name).updateOne({ _id: ids.unrelated }, { $set: { roleIds: [ids.otherRole] } });
    await configure(rule('ROLE', { roleIds: [ids.role] }));
    expect(await candidates()).toContain(ids.rolePeer.toString());
    expect(await candidates()).not.toContain(ids.unrelated.toString());
  });

  it('applies the fixed department to candidate discovery and reassign rejects a candidate after the binding changes', async () => {
    const bindings = connection.model<DepartmentPosition>(DepartmentPosition.name);
    await bindings.create({ departmentId: ids.otherDepartment, positionId: ids.otherPosition });
    await configure(rule('POSITION_IN_DEPARTMENT', { departmentId: ids.otherDepartment, positionIds: [ids.otherPosition] }));
    expect(await candidates()).toEqual([ids.unrelated.toString()]);
    expect(await service.listReassignCandidates(ids.actor.toString(), ids.task.toString(), ['APPROVALS.HANDLE']))
      .toEqual([expect.objectContaining({ userId: ids.unrelated.toString() })]);
    await bindings.deleteOne({ departmentId: ids.otherDepartment, positionId: ids.otherPosition });
    const ctx = { user: { id: ids.actor.toString() } } as RequestWithContext;
    await expect(service.reassign(ctx, ids.actor.toString(), ids.task.toString(), ids.unrelated.toString(), 'Chuyển giao', ['APPROVALS.HANDLE']))
      .rejects.toMatchObject({ response: { code: 'ASSIGNEE_OUTSIDE_REASSIGNMENT_AUTHORITY' } });
    expect(await connection.model<ApprovalTask>(ApprovalTask.name).countDocuments({ status: 'PENDING' })).toBe(1);
  });

  it('reserves future people only on reachable branches using typed gateway conditions from the frozen request version', async () => {
    const following = [
      { stepKey: 'GATE', name: 'Gate', type: 'CONDITION', condition: { source: 'FORM_FIELD', fieldKey: 'amount', operator: 'GREATER_THAN', value: 50 }, onTrueStepKey: 'HIGH', onFalseStepKey: 'LOW' },
      step('HIGH', rule('SPECIFIC_USER', { userIds: [ids.future] })), step('LOW', rule('SPECIFIC_USER', { userIds: [ids.otherFuture] })),
    ];
    await configure(rule('SPECIFIC_USER', { userIds: [ids.future, ids.otherFuture, ids.localPeer] }), following, 'GATE');
    expect(await candidates()).not.toContain(ids.future.toString());
    expect(await candidates()).toContain(ids.otherFuture.toString());
    await connection.model<Request>(Request.name).updateOne({ _id: ids.request }, { $set: { 'formData.amount': 10 } });
    expect(await candidates()).toContain(ids.future.toString());
    expect(await candidates()).not.toContain(ids.otherFuture.toString());
    // A later definition is never consulted by the policy.
    await connection.collection('workflow_definitions').insertOne({ code: 'LATEST_UNRELATED', steps: [step('CURRENT', rule('SPECIFIC_USER', { userIds: [ids.unrelated] }))] });
    expect(await candidates()).not.toContain(ids.unrelated.toString());
  });

  it('traverses notification actions without executing them, reserves multiple future levels and honors decision gateways', async () => {
    await configure(rule('SPECIFIC_USER', { userIds: [ids.localPeer, ids.future, ids.otherFuture] }), [
      { stepKey: 'NOTIFY', name: 'Notify', type: 'ACTION', actionConfig: { actionType: 'SEND_NOTIFICATION', assigneeRule: rule('SPECIFIC_USER', { userIds: [ids.unrelated] }) }, onNextStepKey: 'GATE' },
      { stepKey: 'GATE', name: 'Gate', type: 'CONDITION', condition: { source: 'APPROVAL_OUTCOME', fieldKey: 'decision', operator: 'EQUALS', value: 'APPROVED' }, onTrueStepKey: 'NEXT', onFalseStepKey: 'END' },
      step('NEXT', rule('SPECIFIC_USER', { userIds: [ids.future] }), 'LAST'), step('LAST', rule('SPECIFIC_USER', { userIds: [ids.otherFuture] })),
    ], 'NOTIFY');
    expect(await candidates()).toEqual([ids.localPeer.toString()]);
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it('excludes creator, already approved people and every assignee in the current run, regardless of task status', async () => {
    await configure(rule('ROLE', { roleIds: [ids.role] }));
    const template = (await connection.model<ApprovalTask>(ApprovalTask.name).findById(ids.task).lean().orFail().exec());
    await connection.model<ApprovalTask>(ApprovalTask.name).collection.insertMany([
      { ...template, _id: new Types.ObjectId(), assigneeUserId: ids.prior, stepKey: 'BEFORE', status: 'APPROVED', actedAt: new Date() },
      { ...template, _id: new Types.ObjectId(), assigneeUserId: ids.localPeer, status: 'CANCELLED', cancelReason: 'Earlier reassignment' },
    ]);
    const found = await candidates();
    for (const id of [ids.requester, ids.actor, ids.prior, ids.localPeer]) expect(found).not.toContain(id.toString());
  });

  it('returns empty on missing authority, invalid snapshots, inactive roles, and dangling future routing without widening to all handlers', async () => {
    await configure(rule('SPECIFIC_USER', { userIds: [ids.actor] }));
    expect(await candidates()).toEqual([]);
    await configure(rule('ROLE', { roleIds: [ids.otherRole] }));
    expect(await candidates()).toEqual([]);
    await configure(rule('ROLE', { roleIds: [ids.role] }));
    await connection.model(Role.name).updateOne({ _id: ids.role }, { $set: { isActive: false } });
    expect(await candidates()).toEqual([]);
    await connection.model(Role.name).updateOne({ _id: ids.role }, { $set: { isActive: true } });
    await configure(rule('SPECIFIC_USER', { userIds: [ids.localPeer] }), [], 'MISSING');
    expect(await candidates()).toEqual([]);
    await connection.model<Request>(Request.name).updateOne({ _id: ids.request }, { $set: { workflowSnapshot: {} } });
    expect(await candidates()).toEqual([]);
  });

  it('fails closed when a department-scoped current or future rule lacks the request department', async () => {
    await connection.model<Request>(Request.name).updateOne({ _id: ids.request }, { $unset: { 'requesterSnapshot.departmentId': 1 } });
    for (const type of ['ROLE_IN_REQUESTER_DEPARTMENT', 'POSITION_IN_REQUESTER_DEPARTMENT'] as const) {
      await configure(rule(type, { roleIds: [ids.role], positionIds: [ids.position] }));
      expect(await candidates()).toEqual([]);
      await configure(rule('SPECIFIC_USER', { userIds: [ids.localPeer] }), [step('FUTURE', rule(type, { roleIds: [ids.role], positionIds: [ids.position] }))], 'FUTURE');
      expect(await candidates()).toEqual([]);
    }
  });

  it('preserves segregation by employee identity when account links change after creation or an earlier approval', async () => {
    await configure(rule('ROLE', { roleIds: [ids.role] }));
    await connection.model<Request>(Request.name).updateOne({ _id: ids.request }, { $set: { requesterUserId: new Types.ObjectId() } });
    const template = await connection.model<ApprovalTask>(ApprovalTask.name).findById(ids.task).lean().orFail().exec();
    await connection.model<ApprovalTask>(ApprovalTask.name).collection.insertOne({ ...template, _id: new Types.ObjectId(), stepKey: 'BEFORE', assigneeUserId: new Types.ObjectId(), assigneeEmployeeId: ids.prior, status: 'APPROVED', actedAt: new Date() });
    const found = await candidates();
    expect(found).not.toContain(ids.requester.toString());
    expect(found).not.toContain(ids.prior.toString());
  });

  it('revalidates authority during confirmation, rejects stale/forged selection and rolls back without creating tasks', async () => {
    await configure(rule('SPECIFIC_USER', { userIds: [ids.localPeer] }));
    expect(await candidates()).toEqual([ids.localPeer.toString()]);
    await connection.model(User.name).updateOne({ _id: ids.localPeer }, { $set: { isActive: false } });
    const context = { method: 'POST', headers: {}, originalUrl: '/api/approvals/tasks/test/reassign' } as RequestWithContext;
    for (const id of [ids.localPeer, ids.unrelated]) {
      await expect(service.reassign(context, ids.actor.toString(), ids.task.toString(), id.toString(), 'Business reason', ['APPROVALS.HANDLE'])).rejects.toMatchObject({ response: { code: 'ASSIGNEE_OUTSIDE_REASSIGNMENT_AUTHORITY' } });
    }
    expect((await connection.model<ApprovalTask>(ApprovalTask.name).findById(ids.task).lean().exec())?.status).toBe('PENDING');
    expect(await connection.model<ApprovalTask>(ApprovalTask.name).countDocuments()).toBe(1);
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it('allows confirmation for the same candidate returned by discovery, retaining the workflow step and request state', async () => {
    await configure(rule('SPECIFIC_USER', { userIds: [ids.localPeer] }));
    const listed = await service.listReassignCandidates(ids.actor.toString(), ids.task.toString(), ['APPROVALS.HANDLE']);
    expect(listed.map(candidate => candidate.userId)).toEqual([ids.localPeer.toString()]);
    const result = await service.reassign({ method: 'POST', headers: {} } as RequestWithContext, ids.actor.toString(), ids.task.toString(), ids.localPeer.toString(), 'Business reason', ['APPROVALS.HANDLE']);
    expect((await connection.model<ApprovalTask>(ApprovalTask.name).findById(ids.task).lean().exec())?.status).toBe('CANCELLED');
    const replacement = await connection.model<ApprovalTask>(ApprovalTask.name).findById(result.newTaskId).lean().orFail().exec();
    expect(replacement.assigneeUserId.toString()).toBe(ids.localPeer.toString());
    expect(replacement).toMatchObject({ stepKey: 'CURRENT', stepRunNo: 1, status: 'PENDING' });
    expect((await connection.model<Request>(Request.name).findById(ids.request).lean().exec())?.status).toBe('IN_PROGRESS');
  });

  it('rechecks future routing at confirmation when a form value changed after the dropdown was loaded', async () => {
    await configure(rule('SPECIFIC_USER', { userIds: [ids.future, ids.otherFuture] }), [
      { stepKey: 'GATE', name: 'Gate', type: 'CONDITION', condition: { source: 'FORM_FIELD', fieldKey: 'amount', operator: 'GREATER_THAN', value: 50 }, onTrueStepKey: 'HIGH', onFalseStepKey: 'LOW' },
      step('HIGH', rule('SPECIFIC_USER', { userIds: [ids.future] })), step('LOW', rule('SPECIFIC_USER', { userIds: [ids.otherFuture] })),
    ], 'GATE');
    expect(await candidates()).toEqual([ids.otherFuture.toString()]);
    await connection.model<Request>(Request.name).updateOne({ _id: ids.request }, { $set: { 'formData.amount': 10 } });
    await expect(service.reassign({ method: 'POST', headers: {} } as RequestWithContext, ids.actor.toString(), ids.task.toString(), ids.otherFuture.toString(), 'Business reason', ['APPROVALS.HANDLE'])).rejects.toMatchObject({ response: { code: 'ASSIGNEE_OUTSIDE_REASSIGNMENT_AUTHORITY' } });
    expect(await connection.model<ApprovalTask>(ApprovalTask.name).countDocuments()).toBe(1);
  });
});
