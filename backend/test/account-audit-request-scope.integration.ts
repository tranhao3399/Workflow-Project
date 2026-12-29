import { WorkspaceModuleGroup } from '../src/workspace-modules/enums/workspace-module-group.enum.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, type TestingModule } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection, type Model } from 'mongoose';
import { UsersService } from '../src/users/users.service.js';
import { User } from '../src/users/schemas/user.schema.js';
import { Employee } from '../src/employees/schemas/employee.schema.js';
import { Role } from '../src/roles/schemas/role.schema.js';
import { Request } from '../src/requests/schemas/request.schema.js';
import { ApprovalTask } from '../src/approvals/schemas/approval-task.schema.js';
import { ApprovalHistory } from '../src/approvals/schemas/approval-history.schema.js';
import { AuditLog } from '../src/audit-logs/schemas/audit-log.schema.js';
import { ProfileHistoryService } from '../src/audit-logs/profile-history.service.js';
import { RequestQueryService } from '../src/requests/request-query.service.js';
import { RequestAccessPolicy } from '../src/requests/request-access.policy.js';
import { WorkflowRuntimeService } from '../src/workflow-runtime/workflow-runtime.service.js';
import { MailService } from '../src/mail/mail.service.js';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { WorkspaceModulesController } from '../src/workspace-modules/workspace-modules.controller.js';
import { WorkspaceModule } from '../src/workspace-modules/schemas/workspace-module.schema.js';
import type { RequestWithContext } from '../src/common/http/request-context.interface.js';
import { ListRequestsDto } from '../src/requests/dto/request.dto.js';
import { ListApprovalInboxDto } from '../src/approvals/dto/approval.dto.js';
import { recoverWorkflowFollowers } from '../scripts/recover-workflow-followers.mjs';

const uri = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/workflow_integration_test?replicaSet=rs0';
if (!uri.match(/\/([^/?]+)(?:\?|$)/)?.[1]?.endsWith('_test')) throw new Error('MONGODB_TEST_URI must target a _test database.');
const dbName = `workflow_account_scope_${process.pid}_${Date.now()}_test`;
process.env.MONGODB_URI = uri.replace(/\/[^/?]+(\?|$)/, `/${dbName}$1`);
const keys = ['actor', 'owner', 'viewer', 'outsider', 'actorEmployee', 'ownerEmployee', 'viewerEmployee', 'outsiderEmployee', 'department', 'otherDepartment', 'position', 'role', 'otherRole', 'form', 'workflow'] as const;
const ids = Object.fromEntries(keys.map(key => [key, new Types.ObjectId()]));
const query = () => Object.assign(new ListRequestsDto(), { page: 1, limit: 20 });

describe('Account audit identity and request ownership integration', () => {
  let module: TestingModule, connection: Connection;
  let users: UsersService, requests: RequestQueryService;
  const model = <T>(name: string): Model<T> => connection.model<T>(name);
  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module.js');
    module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    connection = module.get(getConnectionToken());
    users = module.get(UsersService, { strict: false });
    requests = module.get(RequestQueryService, { strict: false });
    vi.spyOn(module.get(MailService, { strict: false }), 'sendRequestNotification').mockResolvedValue(true);
    await Promise.all(Object.values(connection.models).map(item => item.init()));
  });
  beforeEach(async () => {
    await Promise.all(Object.values(connection.collections).map(collection => collection.deleteMany({})));
    await connection.collection('roles').insertMany([
      { _id: ids.role, key: 'SCOPE_REVIEW', name: 'Vai trò lúc thao tác', nameNormalized: 'vai tro', permissionKeys: ['APPROVALS.HANDLE'], isActive: true },
      { _id: ids.otherRole, key: 'FOLLOW_REVIEW', name: 'Người nhận thông tin', nameNormalized: 'nguoi nhan', permissionKeys: [], isActive: true },
    ]);
    await connection.collection('departments').insertMany([
      { _id: ids.department, code: 'REVIEW_ONE', name: 'Đơn vị một', isActive: true },
      { _id: ids.otherDepartment, code: 'REVIEW_TWO', name: 'Đơn vị hai', isActive: true },
    ]);
    await connection.collection('positions').insertOne({ _id: ids.position, code: 'REVIEW', name: 'Nhân viên', isActive: true });
    for (const key of ['actor', 'owner', 'viewer', 'outsider'] as const) {
      const employeeId = ids[`${key}Employee`];
      await connection.collection('employees').insertOne({ _id: employeeId, employeeCode: `NV-${key.toUpperCase()}`, fullName: key === 'actor' ? 'Tên người quản trị '.repeat(7).trim() : `Nhân viên ${key}`, departmentId: key === 'viewer' ? ids.otherDepartment : ids.department, positionId: ids.position, isActive: true, workEmail: `${key}@example.invalid` });
      await model<User>(User.name).create({ _id: ids[key], email: `${key}@example.invalid`, displayName: key, passwordHash: 'unused-fixture-hash', employeeId, roleIds: [ids.role], isActive: true });
    }
    await model<WorkspaceModule>(WorkspaceModule.name).create({ moduleKey: 'REQUEST_MONITORING', name: 'Theo dõi phiếu', path: '/request-monitoring', icon: 'clipboard-list', groupKey: WorkspaceModuleGroup.WORKSPACE, sortOrder: 35, isEnabled: true, isCore: false });
  });
  afterAll(async () => { vi.restoreAllMocks(); if (connection) await connection.dropDatabase(); if (module) await module.close(); });

  async function createRequest(overrides: Partial<Request> = {}) {
    return model<Request>(Request.name).create({ requestNo: `REVIEW-${new Types.ObjectId()}`, title: 'Phiếu kiểm tra phạm vi', formDefinitionId: ids.form, workflowDefinitionId: ids.workflow, formVersion: 1, workflowVersion: 1, requesterUserId: ids.owner, requesterEmployeeId: ids.ownerEmployee,
      requesterSnapshot: { employeeCode: 'NV-OWNER', fullName: 'Người tạo', departmentId: ids.department, departmentName: 'Đơn vị một', positionId: ids.position, positionName: 'Nhân viên' },
      formData: {}, formSnapshot: { name: 'Biểu mẫu', fields: [] }, workflowSnapshot: { startStepKey: 'END', steps: [{ stepKey: 'END', name: 'Kết thúc', type: 'END', endResult: 'APPROVED' }] }, status: 'APPROVED', submittedAt: new Date(), completedAt: new Date(), ...overrides });
  }

  it('persists the logged-in actor and named relation snapshots across account mutations, including password reset, and preserves them after records are renamed/deleted', async () => {
    const actor = await users.findSafeByIdWithPermissions(String(ids.actor));
    const context = { method: 'POST', headers: {}, originalUrl: '/api/users', user: actor } as RequestWithContext;
    const targetEmployeeId = new Types.ObjectId();
    await connection.collection('employees').insertOne({ _id: targetEmployeeId, employeeCode: 'NV-TARGET', fullName: 'Nhân viên đích', departmentId: ids.department, positionId: ids.position, isActive: true });
    const target = await users.createManagedAccount(context, { email: 'target@example.invalid', temporaryPassword: 'ReviewPassword123!', roleIds: [String(ids.role)], employeeId: String(targetEmployeeId), isActive: true });
    await users.updateManagedAccount(context, target.id, { email: 'changed@example.invalid' });
    await users.updateManagedAccount(context, target.id, { newPassword: 'NewReviewPassword123!' });
    await users.updateManagedAccount(context, target.id, { isActive: false });
    await users.updateManagedAccount(context, target.id, { isActive: true });
    await users.addManagedRoles(context, target.id, [String(ids.otherRole)]);
    await users.removeManagedRoles(context, target.id, [String(ids.otherRole)]);
    await users.unlinkManagedEmployee(context, target.id);
    await model<User>(User.name).updateOne({ _id: ids.outsider }, { $unset: { employeeId: 1 } });
    await users.linkManagedEmployee(context, target.id, String(ids.outsiderEmployee));
    const before = await model<AuditLog>(AuditLog.name).find({ 'resource.type': 'USER', 'resource.id': target.id }).sort({ occurredAt: 1 }).lean();
    expect(before.length).toBe(9);
    expect(before.every(log => log.actor.userId === String(ids.actor) && log.actor.fullName === actor.fullName && log.actor.employeeCode === 'NV-ACTOR')).toBe(true);
    expect(before.some(log => log.action === 'USER.PASSWORD_RESET')).toBe(true);
    expect(JSON.stringify(before)).not.toMatch(/ReviewPassword123|NewReviewPassword123|unused-fixture-hash|passwordHash|resetToken/);
    expect(before.find(log => log.action === 'USER.ROLES_ADDED')?.changes?.references?.after?.roleIds).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Người nhận thông tin', code: 'FOLLOW_REVIEW' })]));
    expect(before.find(log => log.action === 'USER.EMPLOYEE_LINKED')?.changes?.references?.after?.employeeId).toMatchObject({ name: 'Nhân viên outsider', code: 'NV-OUTSIDER' });
    await model<Employee>(Employee.name).deleteOne({ _id: ids.actorEmployee });
    await model<User>(User.name).deleteOne({ _id: ids.actor });
    await model<Role>(Role.name).updateOne({ _id: ids.otherRole }, { $set: { name: 'Đã đổi tên' } });
    const history = await module.get(ProfileHistoryService, { strict: false }).read(String(ids.owner), ['USER.VIEW', 'AUDIT_LOG.VIEW'], 'USER', target.id, { page: 1, limit: 50 });
    expect(history.data.every(log => log.summary.startsWith(`${actor.fullName} (NV-ACTOR)`))).toBe(true);
    const password = history.data.find(log => log.action === 'USER.PASSWORD_RESET');
    expect(password?.actor).toMatchObject({ userId: String(ids.actor), fullName: actor.fullName, employeeCode: 'NV-ACTOR' });
    expect(password).not.toHaveProperty('changes');
    expect(JSON.stringify(history)).not.toMatch(/passwordHash|resetToken|requestId|context/);
    expect(await model<AuditLog>(AuditLog.name).find({ 'resource.type': 'USER', 'resource.id': target.id }).sort({ occurredAt: 1 }).lean()).toEqual(before);
  });

  it('separates owners, current handlers, workflow followers and unrelated notification recipients before filtering and pagination', async () => {
    const own = await createRequest({ requesterUserId: ids.viewer, requesterEmployeeId: ids.viewerEmployee });
    const followed = await createRequest({ notifiedUserIds: [ids.viewer] });
    const secondFollowed = await createRequest({ title: 'Phiếu theo dõi khác', notifiedUserIds: [ids.viewer], requesterSnapshot: { employeeCode: 'NV-OWNER', fullName: 'Người tạo', departmentId: ids.otherDepartment, departmentName: 'Đơn vị hai', positionId: ids.position, positionName: 'Nhân viên' } });
    const unrelated = await createRequest();
    const draft = await createRequest({ status: 'DRAFT', notifiedUserIds: [ids.viewer] });
    const pending = await createRequest({ status: 'IN_PROGRESS', currentStepKey: 'APPROVAL', currentStepRunNo: 1 });
    await model<ApprovalTask>(ApprovalTask.name).create({ requestId: pending._id, stepKey: 'APPROVAL', stepNameSnapshot: 'Phê duyệt', stepRunNo: 1, assigneeUserId: ids.viewer, assigneeSnapshot: { fullName: 'Người xử lý' }, assigneeRuleSnapshot: {}, approvalMode: 'ANY', requiredApprovals: 1, revisionRound: 0, status: 'PENDING', assignedAt: new Date() });
    await connection.collection('notifications').insertOne({ recipientUserId: ids.viewer, type: 'SLA', resource: { type: 'REQUEST', id: unrelated._id } });
    expect((await requests.findOwn(String(ids.viewer), query())).data.map(row => row.id)).toEqual([String(own._id)]);
    const result = await requests.findManaged(String(ids.viewer), query(), []);
    expect(result.data.map(row => row.id).sort()).toEqual([String(followed._id), String(secondFollowed._id)].sort());
    expect(result.pagination.total).toBe(2);
    expect((await requests.findManaged(String(ids.viewer), query(), ['REQUESTS.VIEW_ALL'])).pagination.total).toBe(5);
    const filtered = await requests.findManaged(String(ids.viewer), Object.assign(query(), { departmentId: String(ids.department), search: followed.requestNo }), []);
    expect(filtered.data.map(row => row.id)).toEqual([String(followed._id)]);
    const firstPage = await requests.findManaged(String(ids.viewer), Object.assign(query(), { limit: 1 }), []);
    const secondPage = await requests.findManaged(String(ids.viewer), Object.assign(query(), { limit: 1, page: 2 }), []);
    expect(firstPage.pagination.total).toBe(2);
    expect(firstPage.data[0].id).not.toBe(secondPage.data[0].id);
    expect((await requests.getManagedDepartments(String(ids.viewer), [])).map(row => row.id).sort()).toEqual([String(ids.department), String(ids.otherDepartment)].sort());
    const access = module.get(RequestAccessPolicy, { strict: false });
    await expect(access.requireReadAccess(followed, String(ids.viewer), [])).resolves.toBeUndefined();
    await expect(access.requireReadAccess(unrelated, String(ids.viewer), [])).rejects.toMatchObject({ status: 404 });
    await expect(access.requireReadAccess(draft, String(ids.viewer), ['REQUESTS.VIEW_ALL'])).rejects.toMatchObject({ status: 403 });
    expect((await module.get(ApprovalsService, { strict: false }).inbox(String(ids.viewer), new ListApprovalInboxDto())).data.map(row => row.requestId)).toEqual([String(pending._id)]);
    expect((await users.findSafeByIdWithPermissions(String(ids.viewer))).hasFollowedRequests).toBe(true);
    const viewer = await users.findSafeByIdWithPermissions(String(ids.viewer));
    expect(viewer.hasManagedScope).toBe(false);
    expect((await module.get(WorkspaceModulesController, { strict: false }).findMyMenu({ user: viewer } as RequestWithContext)).some(item => item.moduleKey === 'REQUEST_MONITORING')).toBe(true);
    await expect(requests.findManaged(String(ids.outsider), query(), [])).rejects.toMatchObject({ status: 403 });
    await model<Request>(Request.name).updateMany({ _id: { $in: [own._id, pending._id] } }, { $addToSet: { notifiedUserIds: ids.viewer } });
    expect((await requests.findManaged(String(ids.viewer), query(), [])).pagination.total).toBe(4);
    expect((await requests.findOwn(String(ids.viewer), query())).pagination.total).toBe(1);
  });

  it.each([{ recipients: ['viewer'], assignment: 'SPECIFIC_USER' }, { recipients: ['viewer', 'outsider'], assignment: 'ROLE' }] as const)('runs a $assignment notification action for $recipients without ownership/task changes, and restores only verified missing follower relations idempotently', async ({ recipients, assignment }) => {
    if (assignment === 'ROLE') await model<User>(User.name).updateMany({ _id: { $in: recipients.map(key => ids[key]) } }, { $set: { roleIds: [ids.otherRole] } });
    const request = await createRequest({ status: 'IN_PROGRESS', workflowSnapshot: { startStepKey: 'NOTIFY', steps: [
      { stepKey: 'NOTIFY', name: 'Gửi tiếp nhận thông tin', type: 'ACTION', actionConfig: { actionType: 'SEND_NOTIFICATION', assigneeRule: assignment === 'ROLE' ? { type: 'ROLE', roleIds: [String(ids.otherRole)], includeInactive: false } : { type: 'SPECIFIC_USER', userIds: recipients.map(key => String(ids[key])), includeInactive: false } }, onNextStepKey: 'END' },
      { stepKey: 'END', name: 'Kết thúc', type: 'END', endResult: 'APPROVED' },
    ] } });
    await connection.transaction(async session => { const stored = await model<Request>(Request.name).findById(request._id).session(session); await module.get(WorkflowRuntimeService, { strict: false }).advance(stored!, 'NOTIFY', session); });
    expect(await model<ApprovalTask>(ApprovalTask.name).countDocuments({ requestId: request._id })).toBe(0);
    let stored = await model<Request>(Request.name).findById(request._id).lean();
    expect(stored!.requesterUserId.toString()).toBe(String(ids.owner));
    expect(stored!.notifiedUserIds?.map(String).sort()).toEqual(recipients.map(key => String(ids[key])).sort());
    await model<Request>(Request.name).updateOne({ _id: request._id }, { $set: { status: 'IN_PROGRESS' }, $unset: { completedAt: 1 } });
    await connection.transaction(async session => { const retry = await model<Request>(Request.name).findById(request._id).session(session); await module.get(WorkflowRuntimeService, { strict: false }).advance(retry!, 'NOTIFY', session); });
    stored = await model<Request>(Request.name).findById(request._id).lean();
    expect(stored!.notifiedUserIds).toHaveLength(recipients.length);
    expect((await requests.findOwn(String(ids.viewer), query())).pagination.total).toBe(0);
    expect((await requests.findManaged(String(ids.viewer), query(), [])).pagination.total).toBe(1);
    expect(await model<ApprovalHistory>(ApprovalHistory.name).countDocuments({ requestId: request._id, action: 'ACTION_EXECUTED' })).toBe(2);
    const unverified = await createRequest({ workflowSnapshot: request.workflowSnapshot });
    await connection.collection('notifications').insertOne({ type: 'WORKFLOW', recipientUserId: ids.viewer, resource: { type: 'REQUEST', id: unverified._id }, data: { requestId: String(unverified._id), stepKey: 'NOTIFY', stepRunNo: 1, actionType: 'SEND_NOTIFICATION' }, dedupeKey: `REQUEST:${unverified._id}:STEP:NOTIFY:RUN:1:ACTION_NOTIFICATION` });
    await model<Request>(Request.name).updateOne({ _id: request._id }, { $set: { notifiedUserIds: [] } });
    const dry = await recoverWorkflowFollowers(connection.db!, {});
    expect(dry.missingRelations).toBe(recipients.length);
    expect(dry.unverified).toBe(1);
    expect((await model<Request>(Request.name).findById(request._id).lean())!.notifiedUserIds).toHaveLength(0);
    expect((await recoverWorkflowFollowers(connection.db!, { apply: true })).added).toBe(recipients.length);
    expect((await recoverWorkflowFollowers(connection.db!, { apply: true })).added).toBe(0);
    expect((await model<Request>(Request.name).findById(unverified._id).lean())!.notifiedUserIds).toHaveLength(0);
  });
});
