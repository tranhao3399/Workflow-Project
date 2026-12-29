import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { MailService } from '../src/mail/mail.service.js';
import { ApprovalSlaReminderService } from '../src/approvals/approval-sla-reminder.service.js';
import { TemporaryFileCleanupService } from '../src/files/temporary-file-cleanup.service.js';
import { HttpExceptionFilter } from '../src/common/http/http-exception.filter.js';
import { ALL_PERMISSION_KEYS } from '../src/roles/permission-registry.js';
import { AssigneeResolverService } from '../src/workflow-runtime/assignee-resolver.service.js';

const uri = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/workflow_integration_test?replicaSet=rs0';
if (!uri.match(/\/([^/?]+)(?:\?|$)/)?.[1]?.endsWith('_test')) throw new Error('MONGODB_TEST_URI must target a _test database.');
const dbName = `workflow_actor_lifecycle_${process.pid}_${Date.now()}_test`;
process.env.MONGODB_URI = uri.replace(/\/[^/?]+(\?|$)/, `/${dbName}$1`);
const keys = ['admin', 'approver', 'other', 'owner', 'employeeA', 'employeeB', 'employeeC', 'ownerEmployee', 'department', 'position', 'role', 'staffRole', 'adminRole', 'request', 'task', 'secondTask'] as const;
const ids = Object.fromEntries(keys.map(key => [key, new Types.ObjectId()])) as Record<typeof keys[number], Types.ObjectId>;
const password = 'LifecycleReview123!';

describe('Approval actor lifecycle HTTP regression', () => {
  let app: INestApplication, connection: Connection, http: ReturnType<typeof request>;
  let adminToken: string, approverToken: string, passwordHash: string;
  const deliveredCodes = new Map<string, string>();
  const records = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const result = await http.post('/api/auth/login').send({ email, password });
    expect(result.status).toBe(201);
    return result.body.data.accessToken as string;
  };
  const assignedAt = new Date(Date.now() - 5 * 86_400_000);
  const taskRecord = () => ({
    _id: ids.task, requestId: ids.request, assigneeUserId: ids.approver, assigneeEmployeeId: ids.employeeA,
    assigneeSnapshot: { fullName: 'Lifecycle employee 1', employeeCode: 'LIFE-1' }, stepKey: 'APPROVE', stepNameSnapshot: 'Review',
    stepRunNo: 1, revisionRound: 0, approvalMode: 'ALL', requiredApprovals: 2, status: 'PENDING', assignedAt, createdAt: assignedAt, updatedAt: assignedAt, __v: 0,
  });
  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module.js');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue({
        sendRequestNotification: vi.fn().mockResolvedValue(false),
        sendPasswordResetOtp: vi.fn(async (email: string, code: string) => { deliveredCodes.set(email, code); return true; }),
      })
      .overrideProvider(ApprovalSlaReminderService).useValue({})
      .overrideProvider(TemporaryFileCleanupService).useValue({})
      .compile();
    connection = module.get(getConnectionToken());
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    await Promise.all(Object.values(connection.models).map(model => model.init()));
    http = request(app.getHttpServer());
    passwordHash = await bcrypt.hash(password, 12);
  });
  beforeEach(async () => {
    deliveredCodes.clear();
    await Promise.all(Object.values(connection.collections).map(collection => collection.deleteMany({})));
    await records('roles').insertMany([
      { _id: ids.adminRole, key: 'ADMIN', name: 'Administrator', permissionKeys: ALL_PERMISSION_KEYS, isActive: true },
      { _id: ids.role, key: 'LIFECYCLE_APPROVER', name: 'Approver', permissionKeys: ['APPROVALS.HANDLE'], isActive: true },
      { _id: ids.staffRole, key: 'LIFECYCLE_STAFF', name: 'Staff', permissionKeys: [], isActive: true },
    ]);
    await records('departments').insertOne({ _id: ids.department, code: 'LIFECYCLE', name: 'Lifecycle unit', unitType: 'HEADQUARTERS', isActive: true });
    await records('positions').insertOne({ _id: ids.position, code: 'LIFECYCLE', name: 'Reviewer', isActive: true });
    await records('employees').insertMany(['employeeA', 'employeeB', 'employeeC', 'ownerEmployee'].map((key, index) => ({
      _id: ids[key as keyof typeof ids], employeeCode: `LIFE-${index + 1}`, fullName: `Lifecycle employee ${index + 1}`, fullNameNormalized: `lifecycle employee ${index + 1}`,
      workEmail: `${key.toLowerCase()}@example.test`, departmentId: ids.department, workUnitId: ids.department, positionId: ids.position, employmentType: 'FULL_TIME', isActive: true,
    })));
    await records('users').insertMany([
      { _id: ids.admin, email: 'lifecycle-admin@example.test', displayName: 'Administrator', roleIds: [ids.adminRole] },
      { _id: ids.approver, email: 'lifecycle-approver@example.test', employeeId: ids.employeeA, roleIds: [ids.role] },
      { _id: ids.other, email: 'lifecycle-other@example.test', employeeId: ids.employeeC, roleIds: [ids.role] },
      { _id: ids.owner, email: 'lifecycle-owner@example.test', employeeId: ids.ownerEmployee, roleIds: [ids.staffRole] },
    ].map(user => ({ ...user, passwordHash, isActive: true, passwordVersion: 0, failedLoginCount: 0, approvalAssignmentVersion: 0, passwordChangedAt: new Date(), createdAt: new Date(), updatedAt: new Date() })));
    await records('requests').insertOne({
      _id: ids.request, requestNo: 'LIFECYCLE-000001', title: 'Lifecycle request', status: 'IN_PROGRESS', requesterUserId: ids.owner, requesterEmployeeId: ids.ownerEmployee,
      requesterSnapshot: { fullName: 'Owner', employeeCode: 'LIFE-4', departmentId: ids.department.toString(), workUnitId: ids.department.toString() },
      currentStepKey: 'APPROVE', currentStepRunNo: 1, revisionRound: 0, historySequence: 0, formVersion: 1, formData: {},
      workflowSnapshot: { steps: [{ stepKey: 'APPROVE', type: 'APPROVAL', allowRevision: true, allowReassign: true }] },
    });
    await records('approval_tasks').insertMany([
      taskRecord(),
      { ...taskRecord(), _id: ids.secondTask, assigneeUserId: ids.other, assigneeEmployeeId: ids.employeeC, assigneeSnapshot: { fullName: 'Other approver' } },
    ]);
    adminToken = await login('lifecycle-admin@example.test');
    approverToken = await login('lifecycle-approver@example.test');
  });
  afterAll(async () => { if (connection) await connection.dropDatabase(); if (app) await app.close(); });

  it.each(['unlink', 'update', 'link'] as const)('given a pending task, when the administrator changes the employee through %s, then return 409 without changing either identity', async method => {
    const response = method === 'unlink'
      ? await http.delete(`/api/users/${ids.approver}/employee`).auth(adminToken, { type: 'bearer' })
      : await http.patch(`/api/users/${ids.approver}${method === 'link' ? '/employee' : ''}`).auth(adminToken, { type: 'bearer' }).send({ employeeId: ids.employeeB.toString() });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('USER_HAS_PENDING_APPROVALS');
    expect((await records('users').findOne({ _id: ids.approver }))?.employeeId).toEqual(ids.employeeA);
    expect((await records('approval_tasks').findOne({ _id: ids.task }))?.assigneeEmployeeId).toEqual(ids.employeeA);
    expect(await records('audit_logs').countDocuments({ outcome: 'SUCCESS', 'resource.id': ids.approver.toString(), action: { $in: ['USER.UPDATED', 'USER.EMPLOYEE_LINKED', 'USER.EMPLOYEE_UNLINKED'] } })).toBe(0);
  });

  it('given no remaining approvals, when linking a different employee, then succeed and retain the link audit event', async () => {
    await records('approval_tasks').deleteMany({});
    const result = await http.patch(`/api/users/${ids.approver}/employee`).auth(adminToken, { type: 'bearer' }).send({ employeeId: ids.employeeB.toString() });
    expect(result.status).toBe(200);
    expect((await records('users').findOne({ _id: ids.approver }))?.employeeId).toEqual(ids.employeeB);
    expect(await records('audit_logs').countDocuments({ action: 'USER.EMPLOYEE_LINKED', 'resource.id': ids.approver.toString() })).toBe(1);
  });

  it.each([false, true])('given pending approvals with a legacy employee reference=%s, when deactivating an employee, then return 409 and retain the profile', async legacy => {
    if (legacy) await records('approval_tasks').updateOne({ _id: ids.task }, { $unset: { assigneeEmployeeId: 1 } });
    const result = await http.patch(`/api/employees/${ids.employeeA}`).auth(adminToken, { type: 'bearer' }).send({ isActive: false });
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('EMPLOYEE_HAS_PENDING_APPROVALS');
    expect((await records('employees').findOne({ _id: ids.employeeA }))?.isActive).toBe(true);
  });

  it('given no pending approvals, when deactivating an employee, then succeed without disabling an unrelated account', async () => {
    await records('approval_tasks').deleteMany({});
    const result = await http.patch(`/api/employees/${ids.employeeA}`).auth(adminToken, { type: 'bearer' }).send({ isActive: false });
    expect(result.status).toBe(200);
    expect((await records('employees').findOne({ _id: ids.employeeA }))?.isActive).toBe(false);
    expect((await records('users').findOne({ _id: ids.other }))?.isActive).toBe(true);
  });

  it.each(['approve', 'reject', 'request-revision', 'reassign'])('given an inactive historical employee, when calling %s, then deny without changing the task or history', async action => {
    await records('employees').updateOne({ _id: ids.employeeA }, { $set: { isActive: false } });
    const detail = await http.get(`/api/approvals/tasks/${ids.task}`).auth(approverToken, { type: 'bearer' });
    expect(detail.status).toBe(200);
    expect(detail.body.data.availableActions).toEqual({ canApprove: false, canReject: false, canRequestRevision: false, canReassign: false });
    const body = action === 'reassign' ? { newAssigneeUserId: ids.other.toString(), reason: 'Test transfer' } : { comment: 'Test decision' };
    const result = await http.post(`/api/approvals/tasks/${ids.task}/${action}`).auth(approverToken, { type: 'bearer' }).send(body);
    expect(result.status).toBe(403);
    expect(result.body.code).toBe('APPROVER_UNAVAILABLE');
    expect((await records('approval_tasks').findOne({ _id: ids.task }))?.status).toBe('PENDING');
    expect(await records('approval_histories').countDocuments({ requestId: ids.request })).toBe(0);
  });

  it('given an old task referring to another employee, when approving with the relinked account, then reject', async () => {
    await records('users').updateOne({ _id: ids.approver }, { $set: { employeeId: ids.employeeB } });
    const result = await http.post(`/api/approvals/tasks/${ids.task}/approve`).auth(approverToken, { type: 'bearer' }).send({});
    expect(result.status).toBe(403);
    expect((await records('approval_tasks').findOne({ _id: ids.task }))?.status).toBe('PENDING');
  });

  it('given an active approver, when approving and filtering processed dates, then keep the decision in its processing day', async () => {
    const result = await http.post(`/api/approvals/tasks/${ids.task}/approve`).auth(approverToken, { type: 'bearer' }).send({});
    expect(result.status).toBe(200);
    const dayRange = (date: Date) => ({ dateFrom: `${date.toISOString().slice(0, 10)}T00:00:00.000Z`, dateTo: `${date.toISOString().slice(0, 10)}T23:59:59.999Z` });
    const processed = (await records('approval_tasks').findOne({ _id: ids.task }))!;
    const list = (range: ReturnType<typeof dayRange>) => http.get('/api/approvals/inbox').auth(approverToken, { type: 'bearer' }).query({ scope: 'processed', ...range });
    expect((await list(dayRange(processed.actedAt))).body.pagination.total).toBe(1);
    expect((await list(dayRange(assignedAt))).body.pagination.total).toBe(0);
  });

  it('given a pending task, when filtering pending dates, then retain assignment-date semantics', async () => {
    const range = { dateFrom: new Date(assignedAt.getTime() - 1000).toISOString(), dateTo: new Date(assignedAt.getTime() + 1000).toISOString() };
    const result = await http.get('/api/approvals/inbox').auth(approverToken, { type: 'bearer' }).query({ scope: 'pending', ...range });
    expect(result.status).toBe(200);
    expect(result.body.pagination.total).toBe(1);
  });

  it('given an anonymous OTP request and failed verification, when reading audit records, then identify the target without impersonating its owner', async () => {
    const email = 'lifecycle-approver@example.test';
    expect((await http.post('/api/auth/forgot-password/request').send({ email })).status).toBe(200);
    const wrongCode = deliveredCodes.get(email) === '000000' ? '111111' : '000000';
    expect((await http.post('/api/auth/forgot-password/verify').send({ email, code: wrongCode })).status).toBe(400);
    const events = await records('audit_logs').find({ action: { $in: ['AUTH.PASSWORD_RESET_OTP_REQUESTED', 'AUTH.PASSWORD_RESET_OTP_FAILED'] } }).toArray();
    expect(events).toHaveLength(2);
    for (const event of events) {
      expect(event.actor.kind).toBe('UNKNOWN');
      expect(event.actor.userId).toBeUndefined();
      expect(event.resource.id).toBe(ids.approver.toString());
      expect(event).not.toHaveProperty('metadata.otp');
      expect(event).not.toHaveProperty('metadata.otpHash');
    }
    const verified = await http.post('/api/auth/forgot-password/verify').send({ email, code: deliveredCodes.get(email) });
    expect(verified.status).toBe(200);
    const success = await records('audit_logs').findOne({ action: 'AUTH.PASSWORD_RESET_OTP_VERIFIED' });
    expect(success?.actor.userId).toBe(ids.approver.toString());
  });

  async function dependOnApprover(kind: 'employee' | 'department') {
    await records('approval_tasks').deleteMany({});
    if (kind === 'employee') {
      await records('employees').updateOne({ _id: ids.ownerEmployee }, { $set: { managerId: ids.employeeA } });
    } else {
      await records('departments').updateOne({ _id: ids.department }, { $set: { managerEmployeeId: ids.employeeA } });
    }
  }

  it.each(['employee', 'department'] as const)('given an active %s depends on a manager without pending tasks, when deactivating the manager, then retain the hierarchy and return 409', async kind => {
    await dependOnApprover(kind);
    const result = await http.patch(`/api/employees/${ids.employeeA}`).auth(adminToken, { type: 'bearer' }).send({ isActive: false });
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('EMPLOYEE_HAS_MANAGEMENT_REFERENCES');
    expect((await records('employees').findOne({ _id: ids.employeeA }))?.isActive).toBe(true);
    expect(await records('audit_logs').countDocuments({ action: 'EMPLOYEE.DEACTIVATED' })).toBe(0);
  });

  it.each(['unlink', 'update-link', 'legacy-link', 'deactivate', 'replace-roles', 'remove-role'] as const)('given a manager has reports but no pending tasks, when applying account mutation %s, then preserve its identity and approval eligibility', async action => {
    await dependOnApprover('employee');
    await records('users').updateOne({ _id: ids.approver }, { $set: { roleIds: [ids.role, ids.staffRole] } });
    const result = action === 'unlink'
      ? await http.delete(`/api/users/${ids.approver}/employee`).auth(adminToken, { type: 'bearer' })
      : action === 'remove-role'
        ? await http.delete(`/api/users/${ids.approver}/roles`).auth(adminToken, { type: 'bearer' }).send({ roleIds: [ids.role.toString()] })
        : await http.patch(`/api/users/${ids.approver}${action === 'legacy-link' ? '/employee' : ''}`).auth(adminToken, { type: 'bearer' }).send(
          action === 'deactivate' ? { isActive: false }
            : action === 'replace-roles' ? { roleIds: [ids.staffRole.toString()] }
              : { employeeId: ids.employeeB.toString() },
        );
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('EMPLOYEE_HAS_MANAGEMENT_REFERENCES');
    expect(await records('users').findOne({ _id: ids.approver })).toMatchObject({ employeeId: ids.employeeA, isActive: true, roleIds: [ids.role, ids.staffRole] });
  });

  it.each(['permissions', 'status'] as const)('given a role is the sole approval authority for a unit manager, when changing its %s, then roll back the role change', async action => {
    await dependOnApprover('department');
    const result = await http.patch(`/api/roles/${ids.role}`).auth(adminToken, { type: 'bearer' }).send(action === 'status' ? { isActive: false } : { permissionKeys: [] });
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('EMPLOYEE_HAS_MANAGEMENT_REFERENCES');
    expect(await records('roles').findOne({ _id: ids.role })).toMatchObject({ isActive: true, permissionKeys: ['APPROVALS.HANDLE'] });
  });

  it('given a manager keeps an alternative active approval role, when removing another approval role, then allow the change without breaking the hierarchy', async () => {
    await dependOnApprover('employee');
    const alternative = new Types.ObjectId();
    await records('roles').insertOne({ _id: alternative, key: 'ALTERNATIVE_APPROVER', name: 'Alternative approver', permissionKeys: ['APPROVALS.HANDLE'], isActive: true });
    await records('users').updateOne({ _id: ids.approver }, { $set: { roleIds: [ids.role, alternative] } });
    expect((await http.delete(`/api/users/${ids.approver}/roles`).auth(adminToken, { type: 'bearer' }).send({ roleIds: [ids.role.toString()] })).status).toBe(200);
    expect((await records('users').findOne({ _id: ids.approver }))?.roleIds).toEqual([alternative]);
    expect((await http.patch(`/api/employees/${ids.ownerEmployee}`).auth(adminToken, { type: 'bearer' }).send({ phone: '0901234567' })).status).toBe(200);
  });

  it('given management references have been transferred, when deactivating the former manager, then allow offboarding and resolve the replacement', async () => {
    await dependOnApprover('employee');
    await records('departments').updateOne({ _id: ids.department }, { $set: { unitType: 'COMPANY', managerEmployeeId: ids.employeeA } });
    expect((await http.patch(`/api/employees/${ids.ownerEmployee}`).auth(adminToken, { type: 'bearer' }).send({ managerId: ids.employeeC.toString() })).status).toBe(200);
    expect((await http.patch(`/api/departments/${ids.department}`).auth(adminToken, { type: 'bearer' }).send({ managerEmployeeId: ids.employeeC.toString() })).status).toBe(200);
    expect((await http.patch(`/api/employees/${ids.employeeA}`).auth(adminToken, { type: 'bearer' }).send({ isActive: false })).status).toBe(200);
    const owner = (await records('employees').findOne({ _id: ids.ownerEmployee }))!;
    const candidates = await app.get(AssigneeResolverService).resolveCandidates({ requesterUserId: ids.owner, requesterSnapshot: { fullName: 'Owner', managerEmployeeId: owner.managerId } } as never, { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false });
    expect(candidates.map(candidate => candidate.userId.toString())).toEqual([ids.other.toString()]);
  });

  it.each(['employee', 'department'] as const)('given concurrent %s manager assignment and account deactivation, when both complete, then never retain a reference to an inactive approver', async kind => {
    await records('approval_tasks').deleteMany({});
    await records('departments').updateOne({ _id: ids.department }, { $set: { unitType: 'COMPANY' } });
    const assign = kind === 'employee'
      ? http.patch(`/api/employees/${ids.ownerEmployee}`).auth(adminToken, { type: 'bearer' }).send({ managerId: ids.employeeA.toString() })
      : http.patch(`/api/departments/${ids.department}`).auth(adminToken, { type: 'bearer' }).send({ managerEmployeeId: ids.employeeA.toString() });
    const deactivate = http.patch(`/api/users/${ids.approver}`).auth(adminToken, { type: 'bearer' }).send({ isActive: false });
    const results = await Promise.all([assign, deactivate]);
    const referenced = kind === 'employee'
      ? await records('employees').findOne({ _id: ids.ownerEmployee, managerId: ids.employeeA })
      : await records('departments').findOne({ _id: ids.department, managerEmployeeId: ids.employeeA });
    const account = await records('users').findOne({ _id: ids.approver });
    expect(Boolean(referenced) && account?.isActive === false).toBe(false);
    expect(results.filter(result => result.status === 200)).toHaveLength(1);
    expect(results.every(result => [200, 400, 409].includes(result.status))).toBe(true);
  });

  it.each([true, false])('given notification sender full employee scope=%s, when sending to the default audience, then derive the audience from permissions rather than the role key', async full => {
    await records('roles').updateOne({ _id: ids.role }, { $set: {
      key: full ? 'CUSTOM_HR' : 'DIRECTOR',
      permissionKeys: ['APPROVALS.HANDLE', 'NOTIFICATION.CREATE', ...(full ? ['EMPLOYEE.VIEW_ALL'] : [])],
    } });
    await records('departments').updateOne({ _id: ids.department }, { $set: { managerEmployeeId: ids.employeeA } });
    const result = await http.post('/api/notifications').auth(approverToken, { type: 'bearer' }).send({ title: 'Review scope', description: 'Isolated test only', dedupeKey: 'permission-scope' });
    expect(result.status).toBe(201);
    expect(result.body.data.targetType).toBe(full ? 'BROADCAST' : 'PERSONAL');
    const notifications = await records('notifications').find({ title: 'Review scope' }).toArray();
    if (full) {
      expect(notifications).toHaveLength(1);
      expect(notifications[0].targetType).toBe('BROADCAST');
    } else {
      expect(notifications.map(item => item.recipientUserId.toString()).sort()).toEqual([ids.owner, ids.other].map(id => id.toString()).sort());
      expect(notifications.every(item => item.targetType === 'PERSONAL')).toBe(true);
    }
  });

  it('given simultaneous assignment and offboarding, when both transactions finish, then never leave a pending task on an inactive employee', async () => {
    await records('approval_tasks').deleteMany({});
    const resolver = app.get(AssigneeResolverService);
    const assignment = connection.transaction(async session => {
      await resolver.resolve({ requesterUserId: ids.owner, requesterSnapshot: { fullName: 'Owner' } } as never, { type: 'SPECIFIC_USER', userIds: [ids.approver], includeInactive: false }, session);
      await records('approval_tasks').insertOne(taskRecord(), { session });
    });
    const offboarding = http.patch(`/api/employees/${ids.employeeA}`).auth(adminToken, { type: 'bearer' }).send({ isActive: false });
    const outcomes = await Promise.allSettled([assignment, offboarding]);
    const employee = await records('employees').findOne({ _id: ids.employeeA });
    const count = await records('approval_tasks').countDocuments({ assigneeUserId: ids.approver, status: 'PENDING' });
    expect(employee?.isActive === false && count > 0).toBe(false);
    if (employee?.isActive === false) expect(outcomes[0].status).toBe('rejected');
    else expect(count).toBe(1);
  });
});
