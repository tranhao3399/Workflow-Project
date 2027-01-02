import { randomUUID } from 'node:crypto';
import { AuditOutcome } from '../src/audit-logs/enums/audit-outcome.enum.js';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { RolesController } from '../src/roles/roles.controller.js';
import { ApprovalsController } from '../src/approvals/approvals.controller.js';
import { NotificationsService } from '../src/notifications/notifications.service.js';
import { Notification } from '../src/notifications/schemas/notification.schema.js';
import { HttpException, ValidationPipe } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, type TestingModule } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Readable } from 'node:stream';
import { Types, type Connection, type Model, type ClientSession } from 'mongoose';
import { AuditLogService } from '../src/audit-logs/audit-log.service.js';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PermissionGuard } from '../src/common/authorization/permission.guard.js';
import { HttpExceptionFilter } from '../src/common/http/http-exception.filter.js';
import { FormGroupsController } from '../src/form-definitions/form-groups.controller.js';
import { FormDefinitionsController } from '../src/form-definitions/form-definitions.controller.js';
import httpRequest from 'supertest';
import { WorkspaceModulesService } from '../src/workspace-modules/workspace-modules.service.js';
import { AssigneeResolverService } from '../src/workflow-runtime/assignee-resolver.service.js';
import { AppModule } from '../src/app.module.js';
import { MailService } from '../src/mail/mail.service.js';
import { ApprovalHistory } from '../src/approvals/schemas/approval-history.schema.js';
import { ApprovalTask } from '../src/approvals/schemas/approval-task.schema.js';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import type { RequestWithContext } from '../src/common/http/request-context.interface.js';
import { DefinitionPublishingService } from '../src/definition-packages/definition-publishing.service.js';
import { DashboardService } from '../src/dashboard/dashboard.service.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { SystemSetting } from '../src/settings/schemas/system-setting.schema.js';
import { AuditLog } from '../src/audit-logs/schemas/audit-log.schema.js';
import { DefinitionActivityQueryDto } from '../src/audit-logs/dto/definition-activity-query.dto.js';
import { FormDefinitionsService } from '../src/form-definitions/form-definitions.service.js';
import { WorkflowDefinitionsService } from '../src/workflow-definitions/workflow-definitions.service.js';
import { Department } from '../src/departments/schemas/department.schema.js';
import { DepartmentPosition } from '../src/departments/schemas/department-position.schema.js';
import { DepartmentsService } from '../src/departments/departments.service.js';
import { FormGroupsService } from '../src/form-definitions/form-groups.service.js';
import { PositionsService } from '../src/positions/positions.service.js';
import { RolesService } from '../src/roles/roles.service.js';
import { Employee } from '../src/employees/schemas/employee.schema.js';
import { EmploymentType } from '../src/employees/enums/employment-type.enum.js';
import { EmployeesService } from '../src/employees/employees.service.js';
import { ListEmployeesDto } from '../src/employees/dto/list-employees.dto.js';
import { FilesService } from '../src/files/files.service.js';
import { StoredFile } from '../src/files/schemas/stored-file.schema.js';
import { FILE_STORAGE, type StorageAdapter } from '../src/files/storage/storage-adapter.js';
import { FormDefinition } from '../src/form-definitions/schemas/form-definition.schema.js';
import { FormGroup } from '../src/form-definitions/schemas/form-group.schema.js';
import { Position } from '../src/positions/schemas/position.schema.js';
import { Request } from '../src/requests/schemas/request.schema.js';
import { RequestsService } from '../src/requests/requests.service.js';
import { Role } from '../src/roles/schemas/role.schema.js';
import { User } from '../src/users/schemas/user.schema.js';
import { UsersService, type SafeUser } from '../src/users/users.service.js';
import { WorkflowDefinition } from '../src/workflow-definitions/schemas/workflow-definition.schema.js';
import { WorkspaceModuleGroup } from '../src/workspace-modules/enums/workspace-module-group.enum.js';
import { WorkspaceModule } from '../src/workspace-modules/schemas/workspace-module.schema.js';

const TEST_MONGODB_URI = process.env.MONGODB_TEST_URI
  ?? 'mongodb://127.0.0.1:27017/workflow_integration_test?replicaSet=rs0';
const TEST_DATABASE_NAME = TEST_MONGODB_URI.match(/\/([^/?]+)(?:\?|$)/)?.[1];

if (!TEST_DATABASE_NAME?.endsWith('_test')) {
  throw new Error('MONGODB_TEST_URI must target a database whose name ends with _test.');
}
process.env.MONGODB_URI = TEST_MONGODB_URI;

const REQUEST_PERMISSIONS: readonly string[] = [];
const APPROVAL_PERMISSIONS: readonly string[] = ['APPROVALS.HANDLE'];

interface BusinessFixture {
  requesterUserId: string;
  approverUserId: string;
  outsiderUserId: string;
  requester: SafeUser;
  approver: SafeUser;
  outsider: SafeUser;
  formId: string;
  workflowId: string;
}

describe('Workflow business integration', () => {
  let moduleRef: TestingModule;
  let connection: Connection;
  let requestsService: RequestsService;
  let approvalsService: ApprovalsService;
  let publishingService: DefinitionPublishingService;
  let filesService: FilesService;
  let storage: StorageAdapter;
  let storedKeys: string[];

  const model = <T>(name: string): Model<T> => connection.model<T>(name);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    requestsService = moduleRef.get(RequestsService, { strict: false });
    approvalsService = moduleRef.get(ApprovalsService, { strict: false });
    publishingService = moduleRef.get(DefinitionPublishingService, { strict: false });
    filesService = moduleRef.get(FilesService, { strict: false });
    storage = moduleRef.get(FILE_STORAGE, { strict: false });

    await connection.dropDatabase();
    await Promise.all(Object.values(connection.models).map((registeredModel) => registeredModel.syncIndexes()));
  });

  beforeEach(async () => {
    storedKeys = [];
    await Promise.all(Object.values(connection.collections).map((collection) => collection.deleteMany({})));
  });

  afterEach(async () => {
    await Promise.all(storedKeys.map((storageKey) => storage.remove(storageKey)));
  });

  afterAll(async () => {
    await connection.dropDatabase();
    await moduleRef.close();
  });

  async function reviewPermissions(userId: string, permissions: readonly string[]) {
    const role = await model<Role>(Role.name).create({ key: `REVIEW_${Date.now()}`, name: 'Review permissions', nameNormalized: 'review permissions', permissionKeys: [...permissions] });
    await model<User>(User.name).updateOne({ _id: userId }, { $addToSet: { roleIds: role._id } });
  }

  async function reviewHttp(controller: typeof RolesController | typeof ApprovalsController | typeof FormDefinitionsController, provider: typeof RolesService | typeof ApprovalsService | typeof FormDefinitionsService, actorId: string) {
    const guard = new PermissionGuard(new Reflector(), connection);
    const ref = await Test.createTestingModule({ controllers: [controller], providers: [{ provide: provider, useValue: moduleRef.get(provider, { strict: false }) }] })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate(context: ExecutionContext) { context.switchToHttp().getRequest().user = { id: actorId }; return true; } })
      .overrideGuard(PermissionGuard).useValue(guard).compile();
    const app = ref.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    return app;
  }

  async function configureSubmissionDateForm(fixture: BusinessFixture, withBranch = false) {
    const field = { key: 'official', label: 'Ngày đề nghị', type: 'DATE', required: true, order: 3,
      autoFill: { source: 'REQUEST_SUBMISSION_DATE', readOnly: true } };
    await model<FormDefinition>(FormDefinition.name).updateOne({ _id: fixture.formId }, { $set: { fields: [
      { key: 'reason', label: 'Reason', type: 'TEXT', required: true, order: 1 },
      { key: 'started', label: 'Ngày tạo', type: 'DATE', required: true, order: 2, autoFill: { source: 'CURRENT_DATE', readOnly: true } },
      field,
      { ...field, key: 'official_time', label: 'Giờ gửi', type: 'DATETIME', order: 4 },
      { key: 'manual', label: 'Ngày nghiệp vụ', type: 'DATE', required: true, order: 5,
        ...(withBranch ? { validation: { minDateFieldKey: 'official' } } : {}) },
    ] } });
    if (withBranch) {
      await model<WorkflowDefinition>(WorkflowDefinition.name).updateOne({ _id: fixture.workflowId }, { $set: {
        startStepKey: 'BY_DATE',
        steps: [{
          stepKey: 'BY_DATE', name: 'Ngày gửi', type: 'CONDITION',
          condition: { source: 'FORM_FIELD', fieldKey: 'official', operator: 'EQUALS', value: '2026-12-29' },
          onTrueStepKey: 'MANAGER_APPROVAL', onFalseStepKey: 'REJECTED_END',
        }, ...runtimeSteps()],
      } });
    }
  }

  it('reports the official attempt time for a required field revealed at Vietnam midnight and rolls back the submit', async () => {
    const fixture = await seedPublishedFixture();
    await configureSubmissionDateForm(fixture, true);
    await model<FormDefinition>(FormDefinition.name).updateOne({ _id: fixture.formId }, { $push: { fields: {
      key: 'evidence',
      label: 'Evidence',
      type: 'TEXT',
      order: 6,
      required: true,
      visibilityCondition: { fieldKey: 'official', operator: 'EQUALS', value: '2026-12-29' },
    } } });
    const user = fixture.requesterUserId;
    const ctx = requestContext(fixture.requester, [], 'POST', '/requests');
    const formData = { reason: 'Before midnight', manual: '2026-12-31' };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-28T16:59:59.000Z'));
      const draft = await requestsService.create(ctx, user, { formDefinitionId: fixture.formId, formData });
      expect(draft.formData.official).toBe('2026-12-28');

      const attempt = '2026-12-28T17:00:00.000Z';
      vi.setSystemTime(new Date(attempt));
      const validationFailure = {
        status: 400,
        response: {
          field: 'evidence',
          errors: [expect.objectContaining({ fieldKey: 'evidence', code: 'REQUIRED' })],
          details: { submissionDatePreviewAt: attempt },
        },
      };
      await expect(requestsService.submit(ctx, user, draft.id)).rejects.toMatchObject(validationFailure);
      const operationId = randomUUID();
      await expect(requestsService.create(ctx, user, {
        formDefinitionId: fixture.formId, formData, operationId, submit: true,
      })).rejects.toMatchObject(validationFailure);
      expect(await model<Request>(Request.name).exists({ operationId })).toBeNull();
      const afterFailure = await model<Request>(Request.name).findById(draft.id).orFail();
      expect(afterFailure.status).toBe('DRAFT');
      expect(afterFailure.formData.official).toBe('2026-12-28');
      expect(afterFailure.submittedAt).toBeUndefined();
      expect(await model<ApprovalHistory>(ApprovalHistory.name).countDocuments({ requestId: draft.id, action: 'SUBMITTED' })).toBe(0);
      expect(await model<ApprovalTask>(ApprovalTask.name).countDocuments({ requestId: draft.id })).toBe(0);

      const edited = await requestsService.update(ctx, user, draft.id, { formData: { ...formData, evidence: 'Receipt' } });
      expect(edited.formData.official).toBe('2026-12-28');
      const sent = await requestsService.submit(ctx, user, draft.id, [], edited.version);
      expect(sent.status).toBe('IN_PROGRESS');
      expect(sent.formData).toMatchObject({ official: '2026-12-29', evidence: 'Receipt' });
      const task = await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: draft.id, status: 'PENDING' }).orFail();
      await approvalsService.requestRevision(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/revision'),
        fixture.approverUserId, task.id, 'Bổ sung', APPROVAL_PERMISSIONS);
      vi.setSystemTime(new Date('2026-12-30T03:00:00.000Z'));
      await requestsService.update(ctx, user, draft.id, { formData });
      await expect(requestsService.resubmit(ctx, user, draft.id)).rejects.toMatchObject({ status: 400, response: { field: 'evidence' } });
      await requestsService.update(ctx, user, draft.id, { formData: { ...formData, evidence: 'Receipt updated' } });
      const resent = await requestsService.resubmit(ctx, user, draft.id);
      expect(resent.formData.official).toBe('2026-12-29');
      expect(resent.submittedAt).toEqual(sent.submittedAt);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshes only configured submission dates after draft edits and preserves the stored values on revision', async () => {
    const fixture = await seedPublishedFixture();
    await configureSubmissionDateForm(fixture, true);
    const user = fixture.requesterUserId;
    const ctx = requestContext(fixture.requester, [], 'POST', '/requests');
    const formData = { reason: 'Mua thiết bị', manual: '2026-12-31' };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-23T03:00:00.000Z'));
      const draft = await requestsService.create(ctx, user, { formDefinitionId: fixture.formId, formData });
      const storedDraft = await model<Request>(Request.name).findById(draft.id).orFail();
      expect(draft.formData).toMatchObject({ started: '2026-12-23', official: '2026-12-23' });

      vi.setSystemTime(new Date('2026-12-26T03:00:00.000Z'));
      const edited = await requestsService.update(ctx, user, draft.id, { formData: { ...formData, official: '2026-12-25' } });
      expect(edited.formData).toMatchObject({ started: '2026-12-23', official: '2026-12-23' });

      vi.setSystemTime(new Date('2026-12-28T17:00:00.000Z'));
      const sent = await requestsService.submit(ctx, user, draft.id, [], edited.version);
      expect(sent.status).toBe('IN_PROGRESS');
      expect(sent.formData).toMatchObject({
        started: '2026-12-23', official: '2026-12-29', official_time: '2026-12-29T00:00', manual: '2026-12-31',
      });
      const after = await model<Request>(Request.name).findById(draft.id).orFail();
      expect(after.createdAt).toEqual(storedDraft.createdAt);
      expect(after.submittedAt?.toISOString()).toBe('2026-12-28T17:00:00.000Z');
      await expect(requestsService.submit(ctx, user, draft.id)).rejects.toMatchObject({ status: 409 });

      const task = await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: draft.id, status: 'PENDING' }).orFail();
      await approvalsService.requestRevision(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/revision'),
        fixture.approverUserId, task.id, 'Bổ sung', APPROVAL_PERMISSIONS);
      vi.setSystemTime(new Date('2026-12-30T03:00:00.000Z'));
      await requestsService.update(ctx, user, draft.id, { formData: { ...formData, reason: 'Đã bổ sung', official: '2026-12-30' } });
      const resent = await requestsService.resubmit(ctx, user, draft.id);
      expect(resent.formData).toMatchObject({ official: '2026-12-29', official_time: '2026-12-29T00:00', started: '2026-12-23' });
      expect(resent.submittedAt).toEqual(sent.submittedAt);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rolls back a failed first submit and preserves a successful create-and-submit replay across midnight', async () => {
    const fixture = await seedPublishedFixture();
    await configureSubmissionDateForm(fixture, true);
    const ctx = requestContext(fixture.requester, [], 'POST', '/requests');
    const user = fixture.requesterUserId;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-23T09:00:00.000Z'));
      const draft = await requestsService.create(ctx, user, {
        formDefinitionId: fixture.formId, formData: { reason: 'Test ràng buộc', manual: '2026-12-28' },
      });
      vi.setSystemTime(new Date('2026-12-28T17:00:00.000Z'));
      await expect(requestsService.submit(ctx, user, draft.id)).rejects.toMatchObject({ status: 400 });
      const afterFailure = await model<Request>(Request.name).findById(draft.id).orFail();
      expect(afterFailure.status).toBe('DRAFT');
      expect(afterFailure.formData.official).toBe('2026-12-23');
      expect(afterFailure.submittedAt).toBeUndefined();
      await requestsService.update(ctx, user, draft.id, { formData: { reason: 'Đã chỉnh', manual: '2026-12-31' } });
      expect((await requestsService.submit(ctx, user, draft.id)).formData.official).toBe('2026-12-29');

      vi.setSystemTime(new Date('2026-12-29T16:59:59.000Z'));
      const input = { formDefinitionId: fixture.formId, operationId: randomUUID(), submit: true,
        formData: { reason: 'Gửi ngay', manual: '2026-12-31', official: '2099-01-01' } };
      const send = () => requestsService.create(ctx, user, input);
      const first = await send();
      expect(first.formData).toMatchObject({ started: '2026-12-29', official: '2026-12-29', official_time: '2026-12-29T23:59' });
      vi.setSystemTime(new Date('2026-12-29T17:00:00.000Z'));
      const replay = await send();
      expect(replay).toMatchObject({ id: first.id, submittedAt: first.submittedAt, formData: first.formData });
      expect(await model<ApprovalTask>(ApprovalTask.name).countDocuments({ requestId: first.id })).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('replays a retried creation only once and rejects reuse with different content', async () => {
    const fixture = await seedPublishedFixture();
    const context = requestContext(fixture.requester, [], 'POST', '/requests');
    const input = { formDefinitionId: fixture.formId, operationId: randomUUID(), formData: { reason: 'One submission' }, submit: true };
    const send = () => requestsService.create(context, fixture.requesterUserId, input);
    const [first, second] = await Promise.all([send(), send()]);
    expect(first.id).toBe(second.id);
    expect(await model<Request>(Request.name).countDocuments({ requesterUserId: fixture.requesterUserId })).toBe(1);
    expect(await model<ApprovalTask>(ApprovalTask.name).countDocuments({ requestId: first.id, status: 'PENDING' })).toBe(1);
    await expect(requestsService.create(context, fixture.requesterUserId, { ...input, formData: { reason: 'Different' } }))
      .rejects.toMatchObject({ status: 409, response: { code: 'REQUEST_OPERATION_MISMATCH' } });
  });

  it('rejects stale draft edits and submission when a different tab saves a new version', async () => {
    const fixture = await seedPublishedFixture();
    const context = requestContext(fixture.requester, [], 'POST', '/requests');
    const userId = fixture.requesterUserId;
    const draft = await requestsService.create(context, userId, { formDefinitionId: fixture.formId, formData: { reason: 'First' } });
    const updated = await requestsService.update(context, userId, draft.id, { expectedVersion: draft.version, formData: { reason: 'New' } });
    expect(updated.version).toBeGreaterThan(draft.version);
    await expect(requestsService.update(context, userId, draft.id, { expectedVersion: draft.version, formData: { reason: 'Stale' } }))
      .rejects.toMatchObject({ status: 409 });
    await expect(requestsService.submit(context, userId, draft.id, [], draft.version)).rejects.toMatchObject({ status: 409 });
    expect(await requestsService.submit(context, userId, draft.id, [], updated.version)).toMatchObject({ status: 'IN_PROGRESS', formData: { reason: 'New' } });
  });

  it.each([false, true])('rejects resubmission after requester relinking or unlinking (relink=%s)', async (relink) => {
    const fixture = await seedPublishedFixture();
    const { requestId, taskId } = await createSubmittedRequest(fixture);
    const owner = requestContext(fixture.requester, [], 'POST', '/requests');
    await approvalsService.requestRevision(
      requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/revision'),
      fixture.approverUserId, taskId, 'More details', APPROVAL_PERMISSIONS,
    );
    const users = model<User>(User.name);
    const current = await users.findById(fixture.requesterUserId).orFail();
    const replacement = await model<Employee>(Employee.name).findById(current.employeeId).lean().orFail();
    const replacementId = new Types.ObjectId();
    if (relink) {
      await model<Employee>(Employee.name).create({
        ...replacement, _id: replacementId, employeeCode: 'EMP-REPLACEMENT',
        fullName: 'Replacement Employee', fullNameNormalized: 'replacement employee',
        workEmail: 'replacement@example.test',
      });
      await users.updateOne({ _id: current._id }, { $set: { employeeId: replacementId } });
    } else {
      await users.updateOne({ _id: current._id }, { $unset: { employeeId: 1 } });
    }
    await expect(requestsService.resubmit(owner, current.id, requestId)).rejects.toMatchObject({
      status: 409, response: { code: relink ? 'REQUEST_EMPLOYEE_CHANGED' : 'ACTIVE_EMPLOYEE_REQUIRED' },
    });
    expect((await model<Request>(Request.name).findById(requestId).orFail()).status).toBe('REVISION_REQUESTED');
  });

  it('assigns the active direct manager on resubmission while preserving the submitted snapshot', async () => {
    const fixture = await seedPublishedFixture();
    await reviewPermissions(fixture.outsiderUserId, APPROVAL_PERMISSIONS);
    const { requestId, taskId } = await createSubmittedRequest(fixture);
    const owner = requestContext(fixture.requester, [], 'POST', '/requests');
    await approvalsService.requestRevision(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/revision'),
      fixture.approverUserId, taskId, 'More details', APPROVAL_PERMISSIONS);
    const requests = model<Request>(Request.name);
    const before = await requests.findById(requestId).orFail();
    const employees = model<Employee>(Employee.name);
    await employees.updateOne({ _id: before.requesterEmployeeId }, { $set: { managerId: fixture.outsider.employeeId } });
    await model<User>(User.name).updateOne({ _id: fixture.approverUserId }, { $set: { isActive: false } });
    await requestsService.resubmit(owner, fixture.requesterUserId, requestId);
    const task = await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId, status: 'PENDING' }).orFail();
    expect(task.assigneeUserId.toString()).toBe(fixture.outsiderUserId);
    const after = await requests.findById(requestId).orFail();
    expect(after.requesterSnapshot.managerEmployeeId?.toString()).toBe(before.requesterSnapshot.managerEmployeeId?.toString());
  });

  it('keeps future approvers out, retains previous participants and preserves automatic handoff access through a real multi-step workflow', async () => {
    const fixture = await seedPublishedFixture();
    await reviewPermissions(fixture.outsiderUserId, APPROVAL_PERMISSIONS);
    const ownerRecord = (await model<User>(User.name).findById(fixture.requesterUserId))!;
    const handoff = await model<User>(User.name).create({ displayName: 'Người tiếp nhận', email: 'handoff@example.test', passwordHash: 'integration-test-hash', roleIds: ownerRecord.roleIds, isActive: true });
    await model<WorkflowDefinition>(WorkflowDefinition.name).updateOne({ _id: fixture.workflowId }, { $set: {
      startStepKey: 'REVIEW', steps: [
        { stepKey: 'REVIEW', name: 'Duyệt cấp một', type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'SPECIFIC_USER', userIds: [fixture.approverUserId], includeInactive: false }, onNextStepKey: 'SECOND' },
        { stepKey: 'SECOND', name: 'Duyệt cấp hai', type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'SPECIFIC_USER', userIds: [fixture.outsiderUserId], includeInactive: false }, onNextStepKey: 'HANDOFF' },
        { stepKey: 'HANDOFF', name: 'Thông báo tiếp nhận', type: 'ACTION', actionConfig: { actionType: 'SEND_NOTIFICATION', assigneeRule: { type: 'SPECIFIC_USER', userIds: [handoff.id], includeInactive: false } }, onNextStepKey: 'END' },
        { stepKey: 'END', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' },
      ],
    } });
    const submitted = await createSubmittedRequest(fixture);
    await expect(requestsService.findOne(fixture.outsiderUserId, submitted.requestId, [])).rejects.toMatchObject({ status: 404 });
    const comment = (id: string, actor: SafeUser) => requestsService.addComment(requestContext(actor, [], 'POST', '/comments'), id, submitted.requestId, 'Trao đổi nghiệp vụ', []);
    await comment(fixture.requesterUserId, fixture.requester);
    expect(await model<Notification>(Notification.name).countDocuments({ recipientUserId: fixture.outsiderUserId, type: 'COMMENT' })).toBe(0);
    await approvalsService.approve(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/approve'), fixture.approverUserId, submitted.taskId, undefined, APPROVAL_PERMISSIONS);
    const previousView = await requestsService.findOne(fixture.approverUserId, submitted.requestId, APPROVAL_PERMISSIONS);
    expect(previousView.availableActions).toMatchObject({ canComment: true, canApprove: false });
    await expect(approvalsService.approve(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/approve'), fixture.approverUserId, submitted.taskId, undefined, APPROVAL_PERMISSIONS)).rejects.toMatchObject({ status: 409 });
    await comment(fixture.requesterUserId, fixture.requester);
    expect(await model<Notification>(Notification.name).countDocuments({ recipientUserId: fixture.outsiderUserId, type: 'COMMENT' })).toBe(1);
    const second = (await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: submitted.requestId, status: 'PENDING' }))!;
    await approvalsService.approve(requestContext(fixture.outsider, [...APPROVAL_PERMISSIONS], 'POST', '/approve'), fixture.outsiderUserId, second.id, undefined, APPROVAL_PERMISSIONS);
    const received = await requestsService.findOne(handoff.id, submitted.requestId, []);
    expect(received.status).toBe('APPROVED');
    expect(received.availableActions).toMatchObject({ canComment: true, canApprove: false });
    const before = (await model<Request>(Request.name).findById(submitted.requestId))!.toObject();
    await comment(fixture.requesterUserId, fixture.requester);
    const handoffNotice = await model<Notification>(Notification.name).findOne({ recipientUserId: handoff._id, type: 'COMMENT' });
    expect(handoffNotice?.data?.commentCount).toBe(1);
    await comment(handoff.id, { ...fixture.outsider, id: handoff.id, email: handoff.email });
    const after = (await model<Request>(Request.name).findById(submitted.requestId))!;
    expect(after.notifiedUserIds?.map(String)).toEqual(before.notifiedUserIds?.map(String));
    expect(after.notifiedUserIds?.map(String)).toContain(handoff.id);
    expect(after.formData).toEqual(before.formData);
    expect(after.status).toBe('APPROVED');
    await expect(requestsService.history(handoff.id, submitted.requestId, [])).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ action: 'COMMENTED' })]));
  });

  it('validates and publishes department/position notification targets, resolves current staff and continues with a warning when empty', async () => {
    const fixture = await seedPublishedFixture();
    const definitions = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const employees = model<Employee>(Employee.name);
    const owner = await employees.findById(fixture.requester.employeeId).orFail();
    const target = await model<Department>(Department.name).create({
      code: 'HANDOFF', name: 'Handoff', nameNormalized: 'handoff', isActive: true,
    });
    const form = await model<FormDefinition>(FormDefinition.name).findById(fixture.formId).orFail();
    const ctx = requestContext(fixture.requester, ['WORKFLOW_BUILDER.PUBLISH'], 'POST', '/workflows');
    const rule = `assigneeRuleType="POSITION_IN_DEPARTMENT" departmentId="${target.id}" positionIds="${owner.positionId}"`;
    const xml = validBpmnXml()
      .replace('<bpmn:endEvent id="End_Approved"', `<bpmn:serviceTask id="Notify" name="Tiếp nhận">
        <bpmn:extensionElements><wf:action stepKey="NOTIFY" actionType="SEND_NOTIFICATION" ${rule} nextFlow="Flow_Notify" /></bpmn:extensionElements>
      </bpmn:serviceTask><bpmn:endEvent id="End_Approved"`)
      .replace('sourceRef="Task_Manager" targetRef="End_Approved" />',
        'sourceRef="Task_Manager" targetRef="Notify" /><bpmn:sequenceFlow id="Flow_Notify" sourceRef="Notify" targetRef="End_Approved" />');
    const version = await definitions.clone(ctx, fixture.workflowId, {});
    const configure = () => definitions.update(ctx, version.id, { expectedRevision: version.revision, name: 'Notification workflow', bpmnXml: xml });
    await expect(configure()).rejects.toMatchObject({ response: { code: 'NOTIFICATION_POSITION_INVALID' } });
    const mappings = model<DepartmentPosition>(DepartmentPosition.name);
    await mappings.create({ departmentId: target._id, positionId: owner.positionId });
    const draft = await configure();
    expect((await definitions.referenceData()).departments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: target.id, notificationPositionIds: [owner.positionId.toString()] }),
    ]));
    await mappings.deleteMany({ departmentId: target._id });
    const publish = () => publishingService.publish(ctx, {
      formDefinitionId: form.id, workflowDefinitionId: draft.id, publishMode: 'WORKFLOW_ONLY',
    });
    await expect(publish()).rejects.toMatchObject({ response: { code: 'NOTIFICATION_POSITION_INVALID' } });
    await mappings.create({ departmentId: target._id, positionId: owner.positionId });
    await publish();

    const approve = (taskId: string) => approvalsService.approve(
      requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/approve'),
      fixture.approverUserId, taskId, undefined, APPROVAL_PERMISSIONS,
    );
    const first = await createSubmittedRequest(fixture);
    await employees.updateOne({ _id: fixture.outsider.employeeId }, { $set: { departmentId: target._id } });
    await approve(first.taskId);
    const requests = model<Request>(Request.name);
    expect((await requests.findById(first.requestId).orFail()).notifiedUserIds?.map(String)).toEqual([fixture.outsiderUserId]);
    expect(await model<Notification>(Notification.name).countDocuments({
      'resource.id': new Types.ObjectId(first.requestId), 'data.actionType': 'SEND_NOTIFICATION', recipientUserId: fixture.outsiderUserId,
    })).toBe(1);

    const second = await createSubmittedRequest(fixture);
    await model<User>(User.name).updateOne({ _id: fixture.outsiderUserId }, { $set: { isActive: false } });
    await approve(second.taskId);
    expect((await requests.findById(second.requestId).orFail()).status).toBe('APPROVED');
    const action = await model<ApprovalHistory>(ApprovalHistory.name).findOne({ requestId: second.requestId, action: 'ACTION_EXECUTED' }).orFail();
    expect(action.metadata).toMatchObject({ warningCode: 'NO_NOTIFICATION_RECIPIENTS', recipientCount: 0 });
  });

  it('assigns approvers by active job titles with optional requester-department scope and keeps existing eligibility rules', async () => {
    const fixture = await seedPublishedFixture();
    const employees = model<Employee>(Employee.name);
    const users = model<User>(User.name);
    const manager = await employees.findById(fixture.approver.employeeId).orFail();
    const outsideDepartment = await model<Department>(Department.name).create({
      code: 'OTHER', name: 'Other', nameNormalized: 'other', isActive: true,
    });
    const approver = await users.findById(fixture.approverUserId).orFail();
    const outsider = await employees.findById(fixture.outsider.employeeId).orFail();
    await employees.updateOne({ _id: outsider._id }, { $set: { positionId: manager.positionId, departmentId: outsideDepartment._id } });
    await employees.updateOne({ _id: fixture.requester.employeeId }, { $set: { positionId: manager.positionId } });
    await users.updateOne({ _id: fixture.requesterUserId }, { $set: { roleIds: approver.roleIds } });
    const resolver = moduleRef.get(AssigneeResolverService, { strict: false });
    const submitted = await createSubmittedRequest(fixture);
    const request = await model<Request>(Request.name).findById(submitted.requestId).orFail();
    const rules = { positionIds: [manager.positionId], includeInactive: false };
    const resolve = async (type: 'POSITION' | 'POSITION_IN_REQUESTER_DEPARTMENT') =>
      (await resolver.resolveCandidates(request, { ...rules, type })).map((candidate) => candidate.userId.toString());
    expect(await resolve('POSITION')).toEqual([fixture.approverUserId]);
    await users.updateOne({ _id: fixture.outsiderUserId }, { $set: { roleIds: approver.roleIds } });
    expect(await resolve('POSITION')).toEqual(expect.arrayContaining([fixture.approverUserId, fixture.outsiderUserId]));
    expect(await resolve('POSITION_IN_REQUESTER_DEPARTMENT')).toEqual([fixture.approverUserId]);
    const definitions = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const publisher = requestContext(fixture.requester, ['WORKFLOW_BUILDER.PUBLISH'], 'POST', '/workflows');
    const xml = validBpmnXml().replace('assigneeRuleType="REQUESTER_DIRECT_MANAGER"',
      `assigneeRuleType="POSITION" positionIds="${manager.positionId}"`);
    const version = await definitions.clone(publisher, fixture.workflowId, {});
    const change = { expectedRevision: version.revision, name: 'Position approval' };
    await expect(definitions.update(publisher, version.id, {
      ...change, bpmnXml: xml.replace(manager.positionId.toString(), new Types.ObjectId().toString()),
    })).rejects.toMatchObject({ response: { code: 'APPROVER_POSITION_INVALID' } });
    const draft = await definitions.update(publisher, version.id, { ...change, bpmnXml: xml });
    await publishingService.publish(publisher, {
      formDefinitionId: fixture.formId, workflowDefinitionId: draft.id, publishMode: 'WORKFLOW_ONLY',
    });
    const byPosition = await createSubmittedRequest(fixture);
    const tasks = await model<ApprovalTask>(ApprovalTask.name).find({ requestId: byPosition.requestId }).lean();
    expect(tasks.map((task) => task.assigneeUserId.toString()).sort())
      .toEqual([fixture.approverUserId, fixture.outsiderUserId].sort());
    expect((await model<Request>(Request.name).findById(submitted.requestId).orFail()).workflowSnapshot)
      .toMatchObject({ version: 1 });
    await employees.updateOne({ _id: outsider._id }, { $set: { isActive: false } });
    expect(await resolve('POSITION')).toEqual([fixture.approverUserId]);
    await users.updateOne({ _id: fixture.approverUserId }, { $set: { isActive: false } });
    expect(await resolve('POSITION')).toEqual([]);
  });

  it.each(['POSITION', 'POSITION_IN_REQUESTER_DEPARTMENT', 'POSITION_IN_DEPARTMENT'] as const)(
    'enforces authoring policy for %s on both task kinds and keeps their runtime behavior',
    async (type) => {
      const fixture = await seedPublishedFixture();
      const employees = model<Employee>(Employee.name);
      const users = model<User>(User.name);
      const departments = model<Department>(Department.name);
      const manager = await employees.findById(fixture.approver.employeeId).orFail();
      const requester = await employees.findById(fixture.requester.employeeId).orFail();
      const external = await departments.create({ code: 'EXTERNAL', name: 'External', nameNormalized: 'external', isActive: true });
      const closed = await departments.create({ code: 'CLOSED', name: 'Closed', nameNormalized: 'closed', isActive: false });
      const otherPosition = await model<Position>(Position.name).create({ code: 'ALT_ROLE', name: 'Alternate', nameNormalized: 'alternate', isActive: true });
      const approver = await users.findById(fixture.approverUserId).orFail();
      const requesterAccount = await users.findById(fixture.requesterUserId).orFail();
      const createStaff = async (code: string, departmentId: Types.ObjectId, positionId: Types.ObjectId, canApprove: boolean, isActive = true) => {
        const employee = await employees.create({
          ...manager.toObject(), _id: new Types.ObjectId(), employeeCode: code, departmentId, positionId,
          fullName: code, fullNameNormalized: code.toLowerCase(), workEmail: `${code.toLowerCase()}@example.test`, isActive: true,
        });
        return users.create({ email: employee.workEmail, employeeId: employee._id, displayName: code, passwordHash: 'test-hash',
          roleIds: canApprove ? approver.roleIds : requesterAccount.roleIds, isActive });
      };
      const second = await createStaff('QA-SECOND', manager.departmentId, otherPosition._id, true);
      const remote = await createStaff('QA-REMOTE', external._id, manager.positionId, true);
      const withoutPermission = await createStaff('QA-NO-PERM', manager.departmentId, otherPosition._id, false);
      const wrongPosition = await createStaff('QA-WRONG-TITLE', manager.departmentId, requester.positionId, true);
      const inactiveUser = await createStaff('QA-INACTIVE-USER', manager.departmentId, manager.positionId, true, false);
      const inactiveDepartment = await createStaff('QA-INACTIVE-DEPT', closed._id, manager.positionId, true);
      const bindings = model<DepartmentPosition>(DepartmentPosition.name);
      const chosenPositions = [manager.positionId, otherPosition._id];
      const xmlRule = `assigneeRuleType="${type}" positionIds="${chosenPositions.join(',')}"${type === 'POSITION_IN_DEPARTMENT' ? ` departmentId="${manager.departmentId}"` : ''}`;
      const xml = validBpmnXml()
        .replace('assigneeRuleType="REQUESTER_DIRECT_MANAGER"', xmlRule)
        .replace('<bpmn:endEvent id="End_Approved"', `<bpmn:serviceTask id="Notify" name="Tiếp nhận"><bpmn:extensionElements>
          <wf:action stepKey="NOTIFY" actionType="SEND_NOTIFICATION" ${xmlRule} nextFlow="Flow_Notify" />
        </bpmn:extensionElements></bpmn:serviceTask><bpmn:endEvent id="End_Approved"`)
        .replace('sourceRef="Task_Manager" targetRef="End_Approved" />',
          'sourceRef="Task_Manager" targetRef="Notify" /><bpmn:sequenceFlow id="Flow_Notify" sourceRef="Notify" targetRef="End_Approved" />');
      const definitions = moduleRef.get(WorkflowDefinitionsService, { strict: false });
      const ctx = requestContext(fixture.requester, ['WORKFLOW_BUILDER.PUBLISH'], 'POST', '/workflows');
      const definition = await definitions.clone(ctx, fixture.workflowId, {});
      const update = (bpmnXml: string) => definitions.update(ctx, definition.id, {
        expectedRevision: definition.revision, name: 'Shared scope', bpmnXml,
      });
      const legacyErrors = {
        response: { errors: expect.arrayContaining(['Task_Manager', 'Notify'].map((elementId) =>
          expect.objectContaining({ elementId, code: 'LEGACY_POSITION_SCOPE' }))) },
      };
      if (type === 'POSITION_IN_DEPARTMENT') {
        await expect(update(xml)).rejects.toMatchObject({ response: { code: 'APPROVER_POSITION_INVALID' } });
        await expect(update(xml.replace(` departmentId="${manager.departmentId}"`, '')))
          .rejects.toMatchObject({ response: { errors: expect.arrayContaining([expect.objectContaining({ elementId: 'Task_Manager', path: expect.stringMatching(/departmentId$/) })]) } });
      }
      await expect(update(xml.replace(`positionIds="${chosenPositions.join(',')}"`, '')))
        .rejects.toMatchObject({ response: { errors: expect.arrayContaining([expect.objectContaining({ elementId: 'Task_Manager', path: 'bpmnXml.positionIds' })]) } });
      await bindings.updateOne({ departmentId: manager.departmentId, positionId: otherPosition._id }, { $setOnInsert: { departmentId: manager.departmentId, positionId: otherPosition._id } }, { upsert: true });
      await bindings.updateOne({ departmentId: manager.departmentId, positionId: manager.positionId }, { $setOnInsert: { departmentId: manager.departmentId, positionId: manager.positionId } }, { upsert: true });
      const legacy = type === 'POSITION_IN_REQUESTER_DEPARTMENT';
      const modernXml = xml.replaceAll('POSITION_IN_REQUESTER_DEPARTMENT', 'POSITION');
      if (legacy) {
        await expect(update(xml)).rejects.toMatchObject(legacyErrors);
      }
      const draft = await update(modernXml);
      const workflows = model<WorkflowDefinition>(WorkflowDefinition.name);
      if (legacy) {
        await expect(definitions.update(ctx, draft.id, { expectedRevision: draft.revision, bpmnXml: xml }))
          .rejects.toMatchObject(legacyErrors);
        // Simulate a draft saved before the authoring restriction.
        const persisted = await workflows.findById(draft.id).lean().orFail();
        const steps = persisted.steps.map((step) => {
          if (step.assigneeRule) return { ...step, assigneeRule: { ...step.assigneeRule, type } };
          if (step.actionConfig?.assigneeRule) return {
            ...step, actionConfig: { ...step.actionConfig, assigneeRule: { ...step.actionConfig.assigneeRule, type } },
          };
          return step;
        });
        await workflows.updateOne({ _id: draft.id }, { $set: { steps, bpmnXml: xml } });
        expect(await definitions.validate(draft.id)).toEqual(expect.objectContaining({
          valid: false, errors: legacyErrors.response.errors,
        }));
        await expect(definitions.update(ctx, draft.id, {
          expectedRevision: draft.revision, bpmnXml: xml.replace(chosenPositions.join(','), String(manager.positionId)),
        })).rejects.toMatchObject({ response: { errors: expect.arrayContaining([
          expect.objectContaining({ code: 'LEGACY_POSITION_SCOPE', elementId: 'Task_Manager' }),
        ]) } });
      }
      const saved = await definitions.update(ctx, draft.id, { expectedRevision: draft.revision, name: 'Shared scope updated', bpmnXml: xml });
      const reopened = await definitions.findOne(saved.id);
      expect(reopened.name).toBe('Shared scope updated');
      expect(reopened.steps[0].assigneeRule?.type).toBe(type);
      expect(reopened.steps[1].actionConfig?.assigneeRule?.type).toBe(type);
      const publish = (id: string) => publishingService.publish(ctx, { formDefinitionId: fixture.formId, workflowDefinitionId: id, publishMode: 'WORKFLOW_ONLY' });
      if (legacy) {
        await expect(publish(draft.id)).rejects.toMatchObject(legacyErrors);
        expect(await workflows.findById(draft.id).orFail()).toMatchObject({ status: 'DRAFT' });
        // Simulate the workflow version published before this change.
        await workflows.updateOne({ _id: fixture.workflowId }, { $set: { status: 'ARCHIVED' } });
        await workflows.updateOne({ _id: draft.id }, { $set: { status: 'PUBLISHED' } });
      } else {
        await publish(draft.id);
      }

      const submitted = await createSubmittedRequest(fixture);
      const tasks = model<ApprovalTask>(ApprovalTask.name);
      const assigned = await tasks.find({ requestId: submitted.requestId, status: 'PENDING' });
      const outsideIds = type === 'POSITION' ? [remote.id] : [];
      expect(assigned.map((task) => task.assigneeUserId.toString()).sort()).toEqual([fixture.approverUserId, second.id, ...outsideIds].sort());
      const request = await model<Request>(Request.name).findById(submitted.requestId).orFail();
      const resolver = moduleRef.get(AssigneeResolverService, { strict: false });
      const rule = { type, positionIds: chosenPositions, includeInactive: false, ...(type === 'POSITION_IN_DEPARTMENT' ? { departmentId: manager.departmentId } : {}) };
      if (type === 'POSITION_IN_REQUESTER_DEPARTMENT') {
        const withoutDepartment = { requesterUserId: request.requesterUserId, requesterSnapshot: { ...request.requesterSnapshot, departmentId: undefined } };
        expect(await resolver.resolveNotificationRecipients(withoutDepartment, rule)).toEqual([]);
        await expect(resolver.resolveCandidates(withoutDepartment, rule)).rejects.toMatchObject({ response: { code: 'REQUESTER_DEPARTMENT_REQUIRED' } });
      }
      const actingTask = assigned.find((task) => task.assigneeUserId.equals(approver._id))!;
      const approve = () => approvalsService.approve(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/approve'),
        fixture.approverUserId, actingTask.id, undefined, APPROVAL_PERMISSIONS);
      const both = await Promise.allSettled([approve(), approve()]);
      expect(both.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(await tasks.countDocuments({ requestId: request._id })).toBe(assigned.length);
      const notices = await model<Notification>(Notification.name).find({ 'resource.id': request._id, 'data.actionType': 'SEND_NOTIFICATION' });
      expect(notices.map((notice) => notice.recipientUserId?.toString()).sort())
        .toEqual([fixture.approverUserId, second.id, withoutPermission.id, ...outsideIds].sort());
      expect(notices.every((notice) => ![wrongPosition.id, inactiveUser.id, inactiveDepartment.id].includes(String(notice.recipientUserId)))).toBe(true);
      const read = await requestsService.findOne(withoutPermission.id, request.id, []);
      expect(read).toMatchObject({ status: 'APPROVED', availableActions: { canApprove: false } });
      const cloned = await definitions.clone(ctx, draft.id, {});
      expect(cloned).toMatchObject({ version: reopened.version + 1, status: 'DRAFT' });
      expect(cloned.steps[0].assigneeRule?.type).toBe(type);
      expect(cloned.steps[1].actionConfig?.assigneeRule?.type).toBe(type);
      if (legacy) {
        await expect(publish(cloned.id)).rejects.toMatchObject(legacyErrors);
        await definitions.update(ctx, cloned.id, { expectedRevision: cloned.revision, bpmnXml: modernXml });
        await publish(cloned.id);
        expect(await workflows.findById(cloned.id).orFail()).toMatchObject({ status: 'PUBLISHED' });
        expect((await model<Request>(Request.name).findById(request.id).orFail()).workflowSnapshot)
          .toMatchObject({ steps: expect.arrayContaining([
            expect.objectContaining({ assigneeRule: expect.objectContaining({ type }) }),
            expect.objectContaining({ actionConfig: expect.objectContaining({ assigneeRule: expect.objectContaining({ type }) }) }),
          ]) });
      }

      const ownerContext = requestContext(fixture.requester, [], 'POST', '/requests');
      const pendingDraft = await requestsService.create(ownerContext, fixture.requesterUserId, { formDefinitionId: fixture.formId, formData: { reason: 'Rollback scope fixture' } });
      await model<Position>(Position.name).updateMany({ _id: { $in: chosenPositions } }, { $set: { isActive: false } });
      await expect(requestsService.submit(ownerContext, fixture.requesterUserId, pendingDraft.id, [], pendingDraft.version))
        .rejects.toMatchObject({ response: { code: 'NO_APPROVER_FOUND' } });
      expect(await model<Request>(Request.name).findById(pendingDraft.id).orFail()).toMatchObject({ status: 'DRAFT' });
      expect(await tasks.countDocuments({ requestId: pendingDraft.id })).toBe(0);
    },
  );

  it('uses the deciding revision task for comments and returns to current assignees after a real resubmission', async () => {
    const fixture = await seedPublishedFixture();
    const submitted = await createSubmittedRequest(fixture);
    await approvalsService.requestRevision(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/revision'), fixture.approverUserId, submitted.taskId, 'Bổ sung chứng từ', APPROVAL_PERMISSIONS);
    const ownerView = await requestsService.findOne(fixture.requesterUserId, submitted.requestId, []);
    expect(ownerView.status).toBe('REVISION_REQUESTED');
    expect(ownerView.availableActions.canComment).toBe(true);
    await requestsService.addComment(requestContext(fixture.requester, [], 'POST', '/comments'), fixture.requesterUserId, submitted.requestId, 'Cần bổ sung chứng từ nào?', []);
    expect((await model<Notification>(Notification.name).findOne({ recipientUserId: fixture.approverUserId, type: 'COMMENT' }))?.data?.commentCount).toBe(1);
    await requestsService.addComment(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/comments'), fixture.approverUserId, submitted.requestId, 'Bổ sung báo giá.', APPROVAL_PERMISSIONS);
    expect((await model<Notification>(Notification.name).findOne({ recipientUserId: fixture.requesterUserId, type: 'COMMENT' }))?.data?.commentCount).toBe(1);
    await requestsService.resubmit(requestContext(fixture.requester, [], 'POST', '/resubmit'), fixture.requesterUserId, submitted.requestId, []);
    const resubmitted = await requestsService.findOne(fixture.requesterUserId, submitted.requestId, []);
    expect(resubmitted.status).toBe('IN_PROGRESS');
    await requestsService.addComment(requestContext(fixture.requester, [], 'POST', '/comments'), fixture.requesterUserId, submitted.requestId, 'Đã gửi bổ sung.', []);
    expect((await model<Notification>(Notification.name).findOne({ recipientUserId: fixture.approverUserId, type: 'COMMENT' }))?.data?.commentCount).toBe(2);
    expect(await model<ApprovalTask>(ApprovalTask.name).countDocuments({ requestId: submitted.requestId, status: 'PENDING', revisionRound: 1 })).toBe(1);
  });

  it('combines resubmission and assignment once per recipient and round without modifying older approval or comment notifications', async () => {
    const fixture = await seedPublishedFixture();
    const mail = moduleRef.get(MailService, { strict: false });
    const enabled = vi.spyOn(mail, 'isRequestNotificationEmailEnabled').mockReturnValue(true);
    const send = vi.spyOn(mail, 'sendRequestNotification').mockResolvedValue(true);
    try {
      const submitted = await createSubmittedRequest(fixture);
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      await model<Notification>(Notification.name).updateOne({ recipientUserId: fixture.approverUserId, type: 'APPROVAL' }, { $set: { isRead: true } });
      const original = await model<Notification>(Notification.name).findOne({ recipientUserId: fixture.approverUserId, type: 'APPROVAL' }).lean();
      let currentTaskId = submitted.taskId;
      for (let round = 1; round <= 2; round++) {
        const emailsBeforeRevision = send.mock.calls.length;
        await approvalsService.requestRevision(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/revision'), fixture.approverUserId, currentTaskId, 'Bổ sung chứng từ', APPROVAL_PERMISSIONS);
        await vi.waitFor(() => expect(send.mock.calls.length).toBe(emailsBeforeRevision + 1));
        await requestsService.addComment(requestContext(fixture.requester, [], 'POST', '/comments'), fixture.requesterUserId, submitted.requestId, `Bình luận thực sự ${round}`, []);
        const commentsBefore = await model<Notification>(Notification.name).find({ recipientUserId: fixture.approverUserId, type: 'COMMENT' }).lean();
        const emailsBefore = send.mock.calls.length;
        await requestsService.resubmit(requestContext(fixture.requester, [], 'POST', '/resubmit'), fixture.requesterUserId, submitted.requestId, []);
        await vi.waitFor(() => expect(send.mock.calls.length).toBe(emailsBefore + 1));
        const task = await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: submitted.requestId, status: 'PENDING' }).lean();
        currentTaskId = task!._id.toString();
        const notifications = await model<Notification>(Notification.name).find({ recipientUserId: fixture.approverUserId, 'data.revisionRound': round }).lean();
        expect(notifications).toHaveLength(1);
        expect(notifications[0]).toMatchObject({ type: 'APPROVAL', title: 'Phiếu đã được bổ sung và gửi lại', resource: { type: 'APPROVAL_TASK', id: task!._id }, data: { action: 'RESUBMITTED_FOR_APPROVAL', revisionRound: round } });
        expect(notifications[0].message).toContain((await model<Request>(Request.name).findById(submitted.requestId).lean())!.requesterSnapshot.fullName);
        expect(notifications[0].message).toContain(task!.stepNameSnapshot);
        expect(notifications[0].link).toContain(`taskId=${currentTaskId}`);
        expect(send.mock.calls.at(-1)![0]).toMatchObject({ notificationAction: 'RESUBMITTED_FOR_APPROVAL', actionUrl: expect.stringContaining(`taskId=${currentTaskId}`) });
        expect(await model<Notification>(Notification.name).find({ recipientUserId: fixture.approverUserId, type: 'COMMENT' }).lean()).toEqual(commentsBefore);
        expect(await model<Notification>(Notification.name).findById(original!._id).lean()).toEqual(original);
      }
      expect(await model<Notification>(Notification.name).countDocuments({ recipientUserId: fixture.approverUserId, 'data.action': 'RESUBMITTED_FOR_APPROVAL' })).toBe(2);
    } finally { enabled.mockRestore(); send.mockRestore(); }
  });

  it.each(['restart', 'new-assignee'])('keeps resubmission-only recipients informational when routing uses %s', async mode => {
    const fixture = await seedPublishedFixture();
    const originalApprover = await model<User>(User.name).findById(fixture.approverUserId).lean();
    if (mode === 'restart') {
      await model<User>(User.name).updateOne({ _id: fixture.outsiderUserId }, { $set: { roleIds: originalApprover!.roleIds } });
      await model<WorkflowDefinition>(WorkflowDefinition.name).updateOne({ _id: fixture.workflowId }, { $set: { steps: [
        { stepKey: 'MANAGER_APPROVAL', name: 'Cấp một', type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'SPECIFIC_USER', userIds: [fixture.approverUserId], includeInactive: false }, onNextStepKey: 'SECOND' },
        { stepKey: 'SECOND', name: 'Cấp hai', type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'SPECIFIC_USER', userIds: [fixture.outsiderUserId], includeInactive: false }, onNextStepKey: 'END', onRevisionStepKey: 'MANAGER_APPROVAL' },
        { stepKey: 'END', name: 'Kết thúc', type: 'END', endResult: 'APPROVED' },
      ] } });
    } else {
      await model<WorkflowDefinition>(WorkflowDefinition.name).updateOne({ _id: fixture.workflowId, 'steps.type': 'APPROVAL' }, { $set: { 'steps.$.assigneeRule': { type: 'ROLE', roleIds: originalApprover!.roleIds, includeInactive: false } } });
    }
    const submitted = await createSubmittedRequest(fixture);
    let revisionActor = fixture.approver;
    let taskId = submitted.taskId;
    if (mode === 'restart') {
      await approvalsService.approve(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/approve'), fixture.approverUserId, taskId, undefined, APPROVAL_PERMISSIONS);
      taskId = (await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: submitted.requestId, status: 'PENDING' }))!._id.toString();
      revisionActor = fixture.outsider;
    }
    await approvalsService.requestRevision(requestContext(revisionActor, APPROVAL_PERMISSIONS, 'POST', '/revision'), revisionActor.id, taskId, 'Bổ sung chứng từ', APPROVAL_PERMISSIONS);
    if (mode === 'new-assignee') {
      await model<User>(User.name).updateOne({ _id: fixture.approverUserId }, { $set: { roleIds: [] } });
      await model<User>(User.name).updateOne({ _id: fixture.outsiderUserId }, { $set: { roleIds: originalApprover!.roleIds } });
    }
    await requestsService.resubmit(requestContext(fixture.requester, [], 'POST', '/resubmit'), fixture.requesterUserId, submitted.requestId, []);
    const fresh = await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: submitted.requestId, status: 'PENDING' }).lean();
    expect(fresh!.assigneeUserId.toString()).not.toBe(revisionActor.id);
    const info = await model<Notification>(Notification.name).find({ recipientUserId: revisionActor.id, 'data.action': 'RESUBMITTED', 'data.revisionRound': 1 }).lean();
    expect(info).toHaveLength(1);
    expect(info[0]).toMatchObject({ type: 'REVISION', resource: { type: 'REQUEST' } });
    expect(info[0].message).not.toContain('Cần phê duyệt');
    expect(info[0].link).not.toContain('taskId');
    const assigned = await model<Notification>(Notification.name).find({ recipientUserId: fresh!.assigneeUserId, 'data.revisionRound': 1 }).lean();
    expect(assigned).toHaveLength(1);
    expect(assigned[0]).toMatchObject({ type: 'APPROVAL', title: 'Bạn có phiếu cần phê duyệt', resource: { id: fresh!._id } });
  });

  it.each(['code', 'name', 'description', 'fields', 'settings'])('given form PATCH %s null, when calling the protected endpoint, then return 400 without changing the form', async (field) => {
    const fixture = await seedPublishedFixture();
    await model<FormDefinition>(FormDefinition.name).updateOne({ _id: fixture.formId }, { $set: { status: 'DRAFT' } });
    const before = await model<FormDefinition>(FormDefinition.name).findById(fixture.formId).lean();
    await reviewPermissions(fixture.requesterUserId, ['FORM_BUILDER.UPDATE']);
    const app = await reviewHttp(FormDefinitionsController, FormDefinitionsService, fixture.requesterUserId);
    try {
      const response = await httpRequest(app.getHttpServer()).patch(`/form-definitions/${fixture.formId}`).send({ [field]: null });
      expect(response.status).toBe(400);
      expect(await model<FormDefinition>(FormDefinition.name).findById(fixture.formId).lean()).toEqual(before);
    } finally { await app.close(); }
  });

  it('given a form description, when PATCH clears it and keeps nullable legacy category, then preserve omitted fields', async () => {
    const fixture = await seedPublishedFixture();
    await model<FormDefinition>(FormDefinition.name).updateOne({ _id: fixture.formId }, { $set: { status: 'DRAFT', description: 'Old description', category: 'HR' } });
    const before = await model<FormDefinition>(FormDefinition.name).findById(fixture.formId).lean();
    await reviewPermissions(fixture.requesterUserId, ['FORM_BUILDER.UPDATE']);
    const app = await reviewHttp(FormDefinitionsController, FormDefinitionsService, fixture.requesterUserId);
    try {
      const response = await httpRequest(app.getHttpServer()).patch(`/form-definitions/${fixture.formId}`).send({ description: '', category: null });
      expect(response.status).toBe(200);
      const saved = await model<FormDefinition>(FormDefinition.name).findById(fixture.formId).lean();
      expect(saved).toMatchObject({ name: before!.name, code: before!.code, description: '' });
      expect(saved).not.toHaveProperty('category');
    } finally { await app.close(); }
  });

  it.each(['key', 'name', 'description', 'permissionKeys'])('given role PATCH %s null, when calling the protected endpoint, then return 400', async (field) => {
    const fixture = await seedPublishedFixture();
    await reviewPermissions(fixture.requesterUserId, ['ROLE.UPDATE']);
    const roles = moduleRef.get(RolesService, { strict: false });
    const role = await roles.create(requestContext(fixture.requester, [], 'POST', '/roles'), { key: `NULL_${field.toUpperCase()}`, name: 'Null role test' });
    const app = await reviewHttp(RolesController, RolesService, fixture.requesterUserId);
    try {
      const response = await httpRequest(app.getHttpServer()).patch(`/roles/${role.id}`).send({ [field]: null });
      expect(response.status).toBe(400);
      expect(await model<Role>(Role.name).findById(role.id).lean()).toMatchObject({ name: 'Null role test' });
    } finally { await app.close(); }
  });


  it.each([
    ['user roles', false], ['user roles', true], ['remove role', false], ['remove role', true],
    ['role permissions', false], ['role permissions', true], ['role inactive', false], ['role inactive', true],
  ] as const)('given pending tasks and %s with alternative=%s, when changing approval access, then preserve an authorized handler', async (path, alternative) => {
    const fixture = await seedPublishedFixture();
    const { taskId } = await createSubmittedRequest(fixture);
    const users = moduleRef.get(UsersService, { strict: false });
    const roles = moduleRef.get(RolesService, { strict: false });
    const context = requestContext(fixture.requester, [], 'PATCH', '/users');
    const actor = await model<User>(User.name).findById(fixture.approverUserId).lean();
    const original = actor!.roleIds[0].toString();
    const basic = await model<Role>(Role.name).create({ key: 'BASIC_RETAINED', name: 'Basic', nameNormalized: 'basic', permissionKeys: [] });
    await users.addManagedRoles(context, fixture.approverUserId, [basic.id]);
    const other = alternative ? await model<Role>(Role.name).create({ key: 'ALTERNATIVE_APPROVER', name: 'Alternative approver', nameNormalized: 'alternative approver', permissionKeys: ['APPROVALS.HANDLE'] }) : null;
    if (other) await users.addManagedRoles(context, fixture.approverUserId, [other.id]);
    const mutation = () => path === 'user roles' ? users.updateManagedAccount(context, fixture.approverUserId, { roleIds: [basic.id, ...(other ? [other.id] : [])] })
      : path === 'remove role' ? users.removeManagedRoles(context, fixture.approverUserId, [original])
        : roles.update(context, original, path === 'role inactive' ? { isActive: false } : { permissionKeys: [] });
    if (alternative) await mutation();
    else await expect(mutation()).rejects.toMatchObject({ status: 409, response: { code: 'USER_HAS_PENDING_APPROVALS' } });
    expect((await users.findSafeByIdWithPermissions(fixture.approverUserId)).permissionKeys).toContain('APPROVALS.HANDLE');
    expect(await model<ApprovalTask>(ApprovalTask.name).findById(taskId).lean()).toMatchObject({ status: 'PENDING' });
  });

  it.each([['user', 'assignment'], ['role', 'assignment'], ['user', 'withdrawal'], ['role', 'withdrawal']] as const)(
    'given %s permission withdrawal racing assignment with %s first, when committing, then never strand pending work', async (path, winner) => {
      const fixture = await seedPublishedFixture();
      await useUnreferencedApprover(fixture);
      const users = moduleRef.get(UsersService, { strict: false });
      const role = await model<User>(User.name).findById(fixture.approverUserId).lean();
      const basic = await model<Role>(Role.name).create({ key: 'BASIC_RACE', name: 'Basic', nameNormalized: 'basic', permissionKeys: [] });
      const context = requestContext(fixture.requester, [], 'PATCH', '/users');
      const withdraw = () => path === 'user' ? users.updateManagedAccount(context, fixture.approverUserId, { roleIds: [basic.id] })
        : moduleRef.get(RolesService, { strict: false }).update(context, role!.roleIds[0].toString(), { permissionKeys: [] });
      let ready!: () => void; let release!: () => void;
      const held = new Promise<void>((resolve) => { ready = resolve; });
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const resolver = moduleRef.get(AssigneeResolverService, { strict: false });
      const audit = moduleRef.get(AuditLogService, { strict: false });
      const resolveOriginal = resolver.resolve.bind(resolver);
      const auditOriginal = audit.record.bind(audit);
      const resolverSpy = winner === 'assignment' ? vi.spyOn(resolver, 'resolve').mockImplementationOnce(async (...args) => {
        const result = await resolveOriginal(...args); ready(); await gate; return result;
      }) : undefined;
      let paused = false;
      const auditSpy = winner === 'withdrawal' ? vi.spyOn(audit, 'record').mockImplementation(async (request, event, session) => {
        await auditOriginal(request, event, session);
        if (!paused && (path === 'user' ? event.action === 'USER.UPDATED' : event.action === 'ROLE.PERMISSIONS_UPDATED')) {
          paused = true; ready(); await gate;
        }
      }) : undefined;
      const first = Promise.allSettled([winner === 'assignment' ? createSubmittedRequest(fixture) : withdraw()]);
      let second: Promise<PromiseSettledResult<unknown>[]> | undefined;
      try {
        await held;
        second = Promise.allSettled([winner === 'assignment' ? withdraw() : createSubmittedRequest(fixture)]);
        release();
        expect((await first)[0].status).toBe('fulfilled');
        expect((await second)[0]).toMatchObject({ status: 'rejected', reason: { status: 409 } });
        expect(await model<ApprovalTask>(ApprovalTask.name).countDocuments({ status: 'PENDING' })).toBe(winner === 'assignment' ? 1 : 0);
      } finally { release(); await first; await second; resolverSpy?.mockRestore(); auditSpy?.mockRestore(); }
    });

  it('given conflicting employee linking, when saving account and employee together, then preserve the original account fields', async () => {
    const fixture = await seedPublishedFixture();
    const users = moduleRef.get(UsersService, { strict: false });
    const context = requestContext(fixture.requester, [], 'PATCH', '/users');
    const before = await model<User>(User.name).findById(fixture.approverUserId).lean();
    const taken = await model<User>(User.name).findById(fixture.outsiderUserId).lean();
    await expect(users.updateManagedAccount(context, fixture.approverUserId, { email: 'atomic-change@example.test', employeeId: taken!.employeeId!.toString() })).rejects.toMatchObject({ status: 409 });
    expect(await model<User>(User.name).findById(fixture.approverUserId).lean()).toMatchObject({ email: before!.email, employeeId: before!.employeeId });
  });

  it('given valid combined account edits, when audit persistence fails, then roll back all fields and employee linking', async () => {
    const fixture = await seedPublishedFixture();
    const users = moduleRef.get(UsersService, { strict: false });
    const before = await model<User>(User.name).findById(fixture.outsiderUserId).lean();
    const audit = moduleRef.get(AuditLogService, { strict: false });
    const spy = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('Audit unavailable'));
    try {
      await expect(users.updateManagedAccount(requestContext(fixture.requester, [], 'PATCH', '/users'), fixture.outsiderUserId, { email: 'atomic-change@example.test', employeeId: null })).rejects.toThrow('Audit unavailable');
      expect(await model<User>(User.name).findById(fixture.outsiderUserId).lean()).toMatchObject({ email: before!.email, employeeId: before!.employeeId });
    } finally { spy.mockRestore(); }
  });

  it('given a combined account save, when unlinking then linking a free employee, then commit fields and explain employee changes in audit', async () => {
    const fixture = await seedPublishedFixture();
    const users = moduleRef.get(UsersService, { strict: false });
    const before = await model<User>(User.name).findById(fixture.outsiderUserId).lean();
    const context = requestContext(fixture.requester, [], 'PATCH', '/users');
    const unlinked = await users.updateManagedAccount(context, fixture.outsiderUserId, { email: 'atomic-change@example.test', employeeId: null });
    expect(unlinked.employeeId).toBeUndefined();
    expect(unlinked.email).toBe('atomic-change@example.test');
    const linked = await users.updateManagedAccount(context, fixture.outsiderUserId, { employeeId: before!.employeeId!.toString() });
    expect(linked.employeeId).toBe(before!.employeeId!.toString());
    const log = await model<AuditLog>(AuditLog.name).findOne({ action: 'USER.UPDATED', 'changes.after.employeeId': before!.employeeId!.toString() }).lean();
    expect(log?.changes?.after?.employeeCode).toBeTruthy();
  });

  it.each(['recipient write', 'audit write'] as const)('given a manual notification batch and %s failure, when retrying, then roll back the failed batch and deliver once', async (failure) => {
    const fixture = await seedPublishedFixture();
    await reviewPermissions(fixture.requesterUserId, ['EMPLOYEE.VIEW_ALL']);
    const notifications = moduleRef.get(NotificationsService, { strict: false });
    const collection = model<Notification>(Notification.name);
    const context = requestContext(fixture.requester, [], 'POST', '/notifications');
    const input = { userIds: [fixture.approverUserId, fixture.outsiderUserId], title: 'Atomic notification', description: 'Batch content', dedupeKey: 'batch-retry' };
    const original = collection.create.bind(collection);
    const createSpy = failure === 'recipient write' ? vi.spyOn(collection, 'create').mockImplementationOnce(original).mockRejectedValueOnce(new Error('Injected failure')) : undefined;
    const auditSpy = failure === 'audit write' ? vi.spyOn(moduleRef.get(AuditLogService, { strict: false }), 'record').mockRejectedValueOnce(new Error('Injected failure')) : undefined;
    try {
      await expect(notifications.create(context, input)).rejects.toThrow('Injected failure');
      expect(await collection.countDocuments({ title: input.title })).toBe(0);
    } finally { createSpy?.mockRestore(); auditSpy?.mockRestore(); }
    const results = await Promise.all([notifications.create(context, input), notifications.create(context, { ...input, userIds: [...input.userIds].reverse() })]);
    expect(results[0]._id.toString()).toBe(results[1]._id.toString());
    expect(await collection.countDocuments({ title: input.title })).toBe(2);
    expect(await model<AuditLog>(AuditLog.name).countDocuments({ action: 'NOTIFICATION.CREATED' })).toBe(1);
    await expect(notifications.create(context, { ...input, title: 'Changed batch' })).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    ['missing', 'Email chưa được đăng ký tài khoản.'],
    ['inactive', 'Tài khoản đã ngưng hoạt động.'],
    ['password', 'Mật khẩu không chính xác.'],
    ['locked', 'Tài khoản đang bị khóa tạm thời do đăng nhập sai quá số lần cho phép.'],
  ] as const)('given %s login failure, when recording the real audit, then persist the reason without credentials', async (failure, reason) => {
    const fixture = await seedPublishedFixture();
    if (failure === 'inactive') await model<User>(User.name).updateOne({ _id: fixture.requesterUserId }, { $set: { isActive: false } });
    if (failure === 'locked') await model<User>(User.name).updateOne({ _id: fixture.requesterUserId }, { $set: { loginLockedUntil: new Date(Date.now() + 60_000) } });
    const email = failure === 'missing' ? 'unknown@example.test' : fixture.requester.email;
    await expect(moduleRef.get(AuthService, { strict: false }).login(requestContext(fixture.requester, [], 'POST', '/auth/login'),
      { email, password: 'PrivateWrongPassword123' })).rejects.toMatchObject({ status: 401 });
    const event = await model<AuditLog>(AuditLog.name).findOne({ action: failure === 'locked' ? 'USER.LOGIN_LOCKED' : 'USER.LOGIN_FAILED' }).lean();
    expect(event?.metadata?.failureReason).toBe(reason);
    expect(JSON.stringify(event)).not.toContain('PrivateWrongPassword123');
  });

  async function positionMutation(mode: 'apply' | 'create' | 'update') {
    const fixture = await seedPublishedFixture();
    const role = await model<Role>(Role.name).create({ key: 'POSITION_REVIEW', name: 'Position reviewer', nameNormalized: 'position reviewer', permissionKeys: ['DEPARTMENT.VIEW_ALL'] });
    await model<User>(User.name).updateOne({ _id: fixture.requesterUserId }, { $addToSet: { roleIds: role._id } });
    const context = requestContext(fixture.requester, [], 'POST', '/departments');
    const positions = moduleRef.get(PositionsService, { strict: false });
    const departments = moduleRef.get(DepartmentsService, { strict: false });
    const position = await positions.createCatalog(context, { code: 'SAFE_POSITION', name: 'Safe position' });
    const department = await model<Department>(Department.name).create({ code: 'SAFE_DEPARTMENT', name: 'Original department', nameNormalized: 'original department' });
    const bind = () => mode === 'apply' ? departments.applyPositions(context, department.id, [position.id])
      : mode === 'create' ? departments.create(context, { code: 'NEW_SAFE_DEPARTMENT', name: 'New department', positionIds: [position.id] })
        : departments.update(context, department.id, { name: 'Changed department', positionIds: [position.id] });
    return { context, positions, position, department, bind };
  }

  it.each([
    ['apply', 'binding'], ['create', 'binding'], ['update', 'binding'],
    ['apply', 'deletion'], ['create', 'deletion'], ['update', 'deletion'],
  ] as const)('given %s position assignment racing deletion with %s first, when both finish, then preserve references', async (mode, winner) => {
    const { context, positions, position, bind } = await positionMutation(mode);
    const audit = moduleRef.get(AuditLogService, { strict: false });
    const original = audit.record.bind(audit);
    let ready!: () => void; let release!: () => void;
    const held = new Promise<void>((resolve) => { ready = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let paused = false;
    const spy = vi.spyOn(audit, 'record').mockImplementation(async (request, event, session) => {
      await original(request, event, session);
      if (!paused && (winner === 'deletion' ? event.action === 'POSITION.DELETED' : event.resource.type === 'DEPARTMENT')) {
        paused = true; ready(); await gate;
      }
    });
    const first = Promise.allSettled([winner === 'binding' ? bind() : positions.removeCatalog(context, position.id)]);
    let second: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await held;
      second = Promise.allSettled([winner === 'binding' ? positions.removeCatalog(context, position.id) : bind()]);
      release();
      expect((await first)[0].status).toBe('fulfilled');
      expect((await second)[0]).toMatchObject({ status: 'rejected', reason: { status: winner === 'binding' ? 409 : 400 } });
      expect(await model<Position>(Position.name).countDocuments({ _id: position.id })).toBe(winner === 'binding' ? 1 : 0);
      expect(await model<DepartmentPosition>(DepartmentPosition.name).countDocuments({ positionId: position.id })).toBe(winner === 'binding' ? 1 : 0);
      if (mode === 'create' && winner === 'deletion') expect(await model<Department>(Department.name).exists({ code: 'NEW_SAFE_DEPARTMENT' })).toBeNull();
    } finally { release(); await first; await second; spy.mockRestore(); }
  });

  it.each(['apply', 'create', 'update'] as const)('given %s position binding and audit failure, when saving, then roll back all department and assignment changes', async (mode) => {
    const { department, position, bind } = await positionMutation(mode);
    const audit = moduleRef.get(AuditLogService, { strict: false });
    const spy = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('Audit unavailable'));
    try {
      await expect(bind()).rejects.toThrow('Audit unavailable');
      expect(await model<DepartmentPosition>(DepartmentPosition.name).countDocuments({ positionId: position.id })).toBe(0);
      expect(await model<Department>(Department.name).exists({ code: 'NEW_SAFE_DEPARTMENT' })).toBeNull();
      expect(await model<Department>(Department.name).findById(department.id).lean()).toMatchObject({ name: 'Original department' });
    } finally { spy.mockRestore(); }
  });

  it('given a position deletion and audit failure, when deleting, then restore the position', async () => {
    const { context, positions, position } = await positionMutation('apply');
    const audit = moduleRef.get(AuditLogService, { strict: false });
    const spy = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('Audit unavailable'));
    try {
      await expect(positions.removeCatalog(context, position.id)).rejects.toThrow('Audit unavailable');
      expect(await model<Position>(Position.name).exists({ _id: position.id })).not.toBeNull();
    } finally { spy.mockRestore(); }
  });

  it('given overlapping settings saves, when a second save waits for the first, then preserve both sections and audit the latest state', async () => {
    const fixture = await seedPublishedFixture();
    const service = moduleRef.get(SettingsService, { strict: false });
    const settings = model<SystemSetting>(SystemSetting.name);
    const initial = await settings.create({ key: 'GLOBAL', email: { smtpPassword: 'test-only-secret' } });
    await service.reloadCache();
    const internal = service as unknown as { readSettings(session?: ClientSession): Promise<unknown> };
    const original = internal.readSettings.bind(service);
    let ready!: () => void;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { ready = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const spy = vi.spyOn(internal, 'readSettings').mockImplementationOnce(async (session) => {
      const value = await original(session); ready(); await gate; return value;
    });
    const context = requestContext(fixture.requester, ['WORKSPACE_MODULE.UPDATE'], 'PATCH', '/settings/system');
    const security = service.updateSystemSettings(context, fixture.requester, ['WORKSPACE_MODULE.UPDATE'], { security: { minPasswordLength: 12 } });
    const observedSecurity = Promise.allSettled([security]);
    let observedGeneral: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await held;
      observedGeneral = Promise.allSettled([service.updateSystemSettings(context, fixture.requester, ['WORKSPACE_MODULE.UPDATE'], { general: { companyName: 'Concurrent company' } })]);
      release();
      expect((await observedSecurity)[0].status).toBe('fulfilled');
      expect((await observedGeneral)[0].status).toBe('fulfilled');
      const saved = await settings.findById(initial._id).lean().exec();
      expect(saved).toMatchObject({ revision: 2, security: { minPasswordLength: 12 }, general: { companyName: 'Concurrent company' } });
      expect(service.getCached()).toMatchObject({ revision: 2, security: { minPasswordLength: 12 }, general: { companyName: 'Concurrent company' } });
      const logs = await model<AuditLog>(AuditLog.name).find({ action: 'SYSTEM_SETTING.UPDATED' }).sort({ occurredAt: 1 }).lean().exec();
      expect(logs).toHaveLength(2);
      expect(JSON.stringify(logs)).not.toContain('test-only-secret');
      expect(logs[0].changes).toMatchObject({ before: { security: { minPasswordLength: 8 } }, after: { security: { minPasswordLength: 12 } } });
      expect(logs[1].changes).toMatchObject({ before: { security: { minPasswordLength: 12 } }, after: { general: { companyName: 'Concurrent company' } } });
    } finally { release(); spy.mockRestore(); await observedSecurity; await observedGeneral; }
  });

  it('given settings audit persistence failure, when saving security, then roll back settings and leave the published cache unchanged', async () => {
    const fixture = await seedPublishedFixture();
    const service = moduleRef.get(SettingsService, { strict: false });
    const settings = model<SystemSetting>(SystemSetting.name);
    const initial = await settings.create({ key: 'GLOBAL', revision: 10 });
    await service.reloadCache();
    const before = service.getCached();
    const audit = moduleRef.get(AuditLogService, { strict: false });
    const spy = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('Audit unavailable'));
    try {
      await expect(service.updateSystemSettings(requestContext(fixture.requester, [], 'PATCH', '/settings/system'), fixture.requester,
        ['WORKSPACE_MODULE.UPDATE'], { security: { minPasswordLength: 14 } })).rejects.toThrow('Audit unavailable');
      expect(await settings.findById(initial._id).lean().exec()).toMatchObject({ revision: 10, security: { minPasswordLength: 8 } });
      expect(service.getCached()).toBe(before);
    } finally { spy.mockRestore(); }
  });

  it('accepts a retry of an upload even after its first response was lost and its field is full', async () => {
    const fixture = await seedPublishedFixture();
    const context = requestContext(fixture.requester, [], 'POST', '/files');
    const draft = await requestsService.create(context, fixture.requesterUserId, { formDefinitionId: fixture.formId });
    await model<Request>(Request.name).updateOne({ _id: draft.id }, { $set: { 'formSnapshot.fields.$[field].fileConfig.maxFiles': 1 } },
      { arrayFilters: [{ 'field.key': 'attachment' }] });
    const operationId = randomUUID();
    const upload = { originalname: 'test.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nProof\n%%EOF') } as Express.Multer.File;
    const send = () => filesService.uploadToRequest(context, draft.id, 'attachment', upload, fixture.requester, operationId);
    const [stored, retry] = await Promise.all([send(), send()]);
    expect(retry.id).toBe(stored.id);
    expect(await model<StoredFile>(StoredFile.name).countDocuments({ ownerId: draft.id })).toBe(1);
    const file = await model<StoredFile>(StoredFile.name).findById(stored.id).orFail();
    storedKeys.push(file.storageKey);
    await expect(filesService.uploadToRequest(context, draft.id, 'attachment', { ...upload, originalname: 'different.pdf' }, fixture.requester, operationId))
      .rejects.toMatchObject({ status: 409 });
  });

  it('given two uploads to a field allowing one file, when both blobs finish together, then accept one and remove the rejected blob', async () => {
    const fixture = await seedPublishedFixture();
    const context = requestContext(fixture.requester, [], 'POST', '/files');
    const draft = await requestsService.create(context, fixture.requesterUserId, { formDefinitionId: fixture.formId });
    await model<Request>(Request.name).updateOne({ _id: draft.id }, { $set: { 'formSnapshot.fields.$[field].fileConfig.maxFiles': 1 } },
      { arrayFilters: [{ 'field.key': 'attachment' }] });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let arrived = 0;
    const original = storage.store.bind(storage);
    const storeSpy = vi.spyOn(storage, 'store').mockImplementation(async (input) => {
      const stored = await original(input); storedKeys.push(stored.storageKey);
      if (++arrived === 2) release();
      await gate; return stored;
    });
    const removeSpy = vi.spyOn(storage, 'remove');
    try {
      const upload = { originalname: 'test.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nReview upload content\n%%EOF') } as Express.Multer.File;
      const results = await Promise.allSettled([filesService.uploadToRequest(context, draft.id, 'attachment', upload, fixture.requester),
        filesService.uploadToRequest(context, draft.id, 'attachment', upload, fixture.requester)]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { status: 400 } });
      expect(await model<StoredFile>(StoredFile.name).countDocuments({ ownerId: draft.id })).toBe(1);
      expect(removeSpy).toHaveBeenCalledOnce();
      await expect(storage.open(removeSpy.mock.calls[0][0])).rejects.toBeDefined();
      expect(await model<AuditLog>(AuditLog.name).countDocuments({ action: 'FILE.UPLOADED' })).toBe(1);
    } finally { release(); storeSpy.mockRestore(); removeSpy.mockRestore(); }
  });

  it.each(['closed', 'audit failure'] as const)('given an upload with %s after storing the blob, when metadata is saved, then reject and remove the orphan', async (failure) => {
    const fixture = await seedPublishedFixture();
    const context = requestContext(fixture.requester, [], 'POST', '/files');
    const draft = await requestsService.create(context, fixture.requesterUserId, { formDefinitionId: fixture.formId });
    const original = storage.store.bind(storage);
    const storeSpy = vi.spyOn(storage, 'store').mockImplementationOnce(async (input) => {
      const stored = await original(input); storedKeys.push(stored.storageKey);
      if (failure === 'closed') await model<Request>(Request.name).updateOne({ _id: draft.id }, { $set: { status: 'IN_PROGRESS' } });
      return stored;
    });
    const removeSpy = vi.spyOn(storage, 'remove');
    const audit = moduleRef.get(AuditLogService, { strict: false });
    const auditSpy = failure === 'audit failure' ? vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('Audit unavailable')) : undefined;
    try {
      const upload = { originalname: 'test.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nReview upload content\n%%EOF') } as Express.Multer.File;
      const promise = filesService.uploadToRequest(context, draft.id, 'attachment', upload, fixture.requester);
      if (failure === 'closed') await expect(promise).rejects.toMatchObject({ status: 403 });
      else await expect(promise).rejects.toThrow('Audit unavailable');
      expect(await model<StoredFile>(StoredFile.name).countDocuments({ ownerId: draft.id })).toBe(0);
      expect(removeSpy).toHaveBeenCalledOnce();
      await expect(storage.open(storedKeys[0])).rejects.toBeDefined();
    } finally { storeSpy.mockRestore(); removeSpy.mockRestore(); auditSpy?.mockRestore(); }
  });


  it.each([
    ['create', 'binding'], ['clone', 'binding'], ['relink', 'binding'],
    ['create', 'deletion'], ['clone', 'deletion'], ['relink', 'deletion'],
  ] as const)('given %s racing form deletion with %s first, when both finish, then preserve referential integrity', async (mode, winner) => {
    const fixture = await seedPublishedFixture();
    const forms = model<FormDefinition>(FormDefinition.name);
    const workflows = model<WorkflowDefinition>(WorkflowDefinition.name);
    const sourceForm = await forms.findById(fixture.formId).lean().exec();
    const target = await forms.create({ code: mode === 'clone' ? sourceForm!.code : 'REFERENCE_TARGET', version: 2, name: 'Target', status: 'DRAFT',
      fields: sourceForm!.fields, settings: sourceForm!.settings, createdBy: fixture.requesterUserId });
    const initialUpdatedAt = target.updatedAt.getTime();
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const workflowService = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const context = requestContext(fixture.requester, [], 'POST', '/workflow-definitions');
    const input = { code: 'REFERENCE_WORKFLOW', name: 'Reference workflow', formDefinitionId: target.id, bpmnXml: validBpmnXml() };
    let relinkId = '';
    let revision = 0;
    if (mode === 'relink') {
      const originalForm = await forms.create({ code: target.code, version: 1, name: 'Original', status: 'PUBLISHED',
        fields: sourceForm!.fields, settings: sourceForm!.settings, createdBy: fixture.requesterUserId,
        publishedBy: fixture.requesterUserId, publishedAt: new Date() });
      const workflow = await workflowService.create(context, { ...input, formDefinitionId: originalForm.id });
      relinkId = workflow.id;
      revision = workflow.revision;
    }
    const bind = () => mode === 'create' ? workflowService.create(context, input)
      : mode === 'clone' ? workflowService.clone(context, fixture.workflowId, { formDefinitionId: target.id })
        : workflowService.update(context, relinkId, { formDefinitionId: target.id, expectedRevision: revision });
    let ready!: () => void;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { ready = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    if (winner === 'binding') {
      const internal = workflowService as unknown as {
        requireWorkflowForm(id: string, session?: ClientSession): Promise<unknown>;
      };
      const original = internal.requireWorkflowForm.bind(workflowService);
      const bindingSpy = vi.spyOn(internal, 'requireWorkflowForm').mockImplementationOnce(async (...args) => {
        const form = await original(...args); ready(); await released; return form;
      });
      const deleteSpy = vi.spyOn(forms, 'deleteOne');
      const binding = bind();
      const observedBinding = Promise.allSettled([binding]);
      try {
        await held;
        const deletion = formService.remove(context, target.id);
        const observedDeletion = Promise.allSettled([deletion]);
        await vi.waitFor(() => expect(deleteSpy).toHaveBeenCalled());
        release();
        expect((await observedBinding)[0].status).toBe('fulfilled');
        expect((await observedDeletion)[0]).toMatchObject({ status: 'rejected', reason: { status: 409 } });
        const remaining = await forms.findById(target.id).select('+referenceRevision').lean().exec();
        expect(remaining!.referenceRevision).toBe(1);
        expect(remaining!.updatedAt.getTime()).toBe(initialUpdatedAt);
        expect((remaining as unknown as { __v: number }).__v).toBe(0);
        expect(await workflows.countDocuments({ formDefinitionId: target._id })).toBe(1);
      } finally { release(); bindingSpy.mockRestore(); deleteSpy.mockRestore(); }
    } else {
      const original = forms.deleteOne.bind(forms);
      const deletionSpy = vi.spyOn(forms, 'deleteOne').mockImplementationOnce((...args) => {
        const query = original(...args);
        const exec = query.exec.bind(query);
        vi.spyOn(query, 'exec').mockImplementationOnce(async () => {
          const result = await exec(); ready(); await released; return result;
        });
        return query;
      });
      const formWriteSpy = vi.spyOn(forms, 'findOneAndUpdate');
      const deletion = formService.remove(context, target.id);
      const observedDeletion = Promise.allSettled([deletion]);
      try {
        await held;
        const binding = bind();
        const observedBinding = Promise.allSettled([binding]);
        await vi.waitFor(() => expect(formWriteSpy).toHaveBeenCalled());
        release();
        expect((await observedDeletion)[0].status).toBe('fulfilled');
        expect((await observedBinding)[0]).toMatchObject({ status: 'rejected', reason: { status: 404 } });
        expect(await forms.exists({ _id: target._id })).toBeNull();
        expect(await workflows.countDocuments({ formDefinitionId: target._id })).toBe(0);
      } finally { release(); deletionSpy.mockRestore(); formWriteSpy.mockRestore(); }
    }
  });

  it('given workflow persistence fails after acquiring its form, when the transaction aborts, then roll back the form write and workflow', async () => {
    const fixture = await seedPublishedFixture();
    const forms = model<FormDefinition>(FormDefinition.name);
    const workflows = model<WorkflowDefinition>(WorkflowDefinition.name);
    const source = await forms.findById(fixture.formId).lean().exec();
    const target = await forms.create({ code: 'REFERENCE_ROLLBACK', version: 1, name: 'Rollback', status: 'DRAFT',
      fields: source!.fields, settings: source!.settings, createdBy: fixture.requesterUserId });
    const audit = moduleRef.get(AuditLogService, { strict: false });
    const record = audit.record.bind(audit);
    const spy = vi.spyOn(audit, 'record').mockImplementation(async (...args) => {
      if (args[1].action === 'WORKFLOW.CREATED') throw new Error('Injected workflow audit failure');
      return record(...args);
    });
    try {
      await expect(moduleRef.get(WorkflowDefinitionsService, { strict: false }).create(
        requestContext(fixture.requester, [], 'POST', '/workflow-definitions'),
        { code: 'REFERENCE_ROLLBACK_WORKFLOW', name: 'Rollback', formDefinitionId: target.id, bpmnXml: validBpmnXml() },
      )).rejects.toThrow('Injected workflow audit failure');
      expect((await forms.findById(target.id).select('+referenceRevision').lean().exec())!.referenceRevision).toBe(0);
      expect(await workflows.countDocuments({ formDefinitionId: target._id })).toBe(0);
    } finally { spy.mockRestore(); }
  });

  it('given the group PATCH API, when fields are omitted, null, blank or descriptions change, then enforce the contract and retain description audit values', async () => {
    const fixture = await seedPublishedFixture();
    const service = moduleRef.get(FormGroupsService, { strict: false });
    const group = await service.create(requestContext(fixture.requester, [], 'POST', '/form-groups'), {
      code: 'PATCH_CONTRACT', name: 'Patch contract', description: 'Initial description',
    });
    const testModule = await Test.createTestingModule({ controllers: [FormGroupsController],
      providers: [{ provide: FormGroupsService, useValue: service }] })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate: (ctx: { switchToHttp(): { getRequest(): RequestWithContext } }) => {
        ctx.switchToHttp().getRequest().user = fixture.requester; return true;
      } })
      .overrideGuard(PermissionGuard).useValue({ canActivate: () => true }).compile();
    const app = testModule.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    try {
      const endpoint = `/api/form-groups/${group.id}`;
      for (const field of ['code', 'name', 'description', 'isActive', 'sortOrder']) {
        const response = await httpRequest(app.getHttpServer()).patch(endpoint).send({ [field]: null }).expect(400);
        expect(response.body.message).not.toMatch(/\b(?:must|should)\b/i);
      }
      for (const field of ['code', 'name']) {
        for (const value of ['', '   ']) await httpRequest(app.getHttpServer()).patch(endpoint).send({ [field]: value }).expect(400);
      }
      await httpRequest(app.getHttpServer()).patch(endpoint).send({}).expect(200);
      expect((await model<FormGroup>(FormGroup.name).findById(group.id).lean().exec())!.description).toBe('Initial description');
      await httpRequest(app.getHttpServer()).patch(endpoint).send({ description: 'Updated description' }).expect(200);
      let history = await httpRequest(app.getHttpServer()).get(`${endpoint}/activity`).expect(200);
      expect(history.body.data[0].changes).toMatchObject({ before: { description: 'Initial description' }, after: { description: 'Updated description' } });
      await httpRequest(app.getHttpServer()).patch(endpoint).send({ description: '' }).expect(200);
      history = await httpRequest(app.getHttpServer()).get(`${endpoint}/activity`).expect(200);
      expect(history.body.data[0].changes).toMatchObject({ before: { description: 'Updated description' }, after: { description: '' } });
      expect((await model<FormGroup>(FormGroup.name).findById(group.id).lean().exec())!.description).toBe('');
    } finally { await app.close(); }
  });

  it('given two concurrent manager assignments, when each employee would report to the other, then accept only one assignment and keep the hierarchy acyclic', async () => {
    const fixture = await seedPublishedFixture();
    await model<Role>(Role.name).updateOne({ key: 'REQUESTER' }, { $set: { permissionKeys: ['APPROVALS.HANDLE'] } });
    await model<Role>(Role.name).updateOne({ key: 'APPROVER' }, { $set: { permissionKeys: ['APPROVALS.HANDLE', 'EMPLOYEE.VIEW_ALL'] } });
    const users = model<User>(User.name);
    const firstId = (await users.findById(fixture.requesterUserId).lean().exec())!.employeeId!.toString();
    const secondId = (await users.findById(fixture.approverUserId).lean().exec())!.employeeId!.toString();
    const employees = model<Employee>(Employee.name);
    await employees.updateMany({ _id: { $in: [firstId, secondId] } }, { $unset: { managerId: 1 } });
    const service = moduleRef.get(EmployeesService, { strict: false });
    const access = service as unknown as { ensureEmployeeAccess: (actor: string, id: string) => Promise<void> };
    const original = access.ensureEmployeeAccess.bind(service);
    let entered = 0;
    let release!: () => void;
    const barrier = new Promise<void>((done) => { release = done; });
    const spy = vi.spyOn(access, 'ensureEmployeeAccess').mockImplementation(async (...args) => {
      await original(...args);
      entered += 1;
      if (entered === 2) release();
      await barrier;
    });
    try {
      const context = requestContext(fixture.approver, ['EMPLOYEE.VIEW_ALL'], 'PATCH', '/employees');
      const results = await Promise.allSettled([
        service.update(context, firstId, { managerId: secondId }),
        service.update(context, secondId, { managerId: firstId }),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const [first, second] = await Promise.all([employees.findById(firstId).lean().exec(), employees.findById(secondId).lean().exec()]);
      expect(first?.managerId?.toString() === secondId && second?.managerId?.toString() === firstId).toBe(false);
    } finally { release(); spy.mockRestore(); }
  });

  it('given an empty group being deleted, when another request creates its first form, then never persist a form pointing to a deleted group', async () => {
    const fixture = await seedPublishedFixture();
    const groups = model<FormGroup>(FormGroup.name);
    const group = await groups.create({ code: 'DELETE_RACE', name: 'Group', nameNormalized: 'group', createdBy: fixture.requesterUserId });
    const groupService = moduleRef.get(FormGroupsService, { strict: false });
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const checks = groupService as unknown as { ensureNoAssignedForms: (id: Parameters<typeof groupService.requireAssignable>[0] | { toString(): string }, session?: ClientSession) => Promise<void> };
    const original = checks.ensureNoAssignedForms.bind(groupService);
    let ready!: () => void;
    let release!: () => void;
    const checked = new Promise<void>((done) => { ready = done; });
    const barrier = new Promise<void>((done) => { release = done; });
    const spy = vi.spyOn(checks, 'ensureNoAssignedForms').mockImplementation(async (...args) => {
      await original(...args); ready(); await barrier;
    });
    const context = requestContext(fixture.requester, [], 'DELETE', '/form-groups');
    const deleting = groupService.remove(context, group.id);
    try {
      await checked;
      const creating = formService.create(context, {
        code: 'FIRST_IN_GROUP', name: 'First form', groupId: group.id,
        fields: [{ key: 'reason', label: 'Reason', type: 'TEXT', required: true, order: 1 }],
      });
      const results = Promise.allSettled([deleting, creating]);
      release();
      const settled = await results;
      expect(settled[0].status).toBe('fulfilled');
      expect(settled[1].status).toBe('rejected');
      expect(await groups.exists({ _id: group._id })).toBeNull();
      expect(await model<FormDefinition>(FormDefinition.name).countDocuments({ groupId: group._id })).toBe(0);
    } finally { release(); spy.mockRestore(); }
  });

  it('given multiple versions assigned to a group, when version synchronization fails during a move, then roll back the draft and its audit record', async () => {
    const fixture = await seedPublishedFixture();
    const [first, second] = await model<FormGroup>(FormGroup.name).create([
      { code: 'BEFORE', name: 'Before', nameNormalized: 'before', createdBy: fixture.requesterUserId },
      { code: 'AFTER', name: 'After', nameNormalized: 'after', createdBy: fixture.requesterUserId },
    ]);
    const draft = await createDraftDefinitionPair(fixture, validBpmnXml());
    const forms = model<FormDefinition>(FormDefinition.name);
    await forms.updateMany({ code: 'EQUIPMENT_REQUEST' }, { $set: { groupId: first._id } });
    const query = { session: () => query, exec: async () => { throw new Error('Injected group sync failure'); } };
    const spy = vi.spyOn(forms, 'updateMany').mockReturnValue(query as never);
    try {
      await expect(moduleRef.get(FormDefinitionsService, { strict: false }).update(
        requestContext(fixture.requester, [], 'PATCH', '/form-definitions'), draft.formId, { groupId: second.id },
      )).rejects.toThrow('Injected group sync failure');
      expect((await forms.findById(draft.formId).lean().exec())?.groupId?.toString()).toBe(first.id);
      expect((await forms.findById(fixture.formId).lean().exec())?.groupId?.toString()).toBe(first.id);
      expect(await model<AuditLog>(AuditLog.name).countDocuments({ action: 'FORM.UPDATED', 'resource.id': draft.formId })).toBe(0);
    } finally { spy.mockRestore(); }
  });

  it('given a batch module update, when persisting the second audit fails, then roll back every module and every audit in the batch', async () => {
    const fixture = await seedPublishedFixture();
    const modules = model<WorkspaceModule>(WorkspaceModule.name);
    await modules.create({ moduleKey: 'EMPLOYEES', name: 'Employees', path: '/employees', groupKey: WorkspaceModuleGroup.ADMIN, sortOrder: 2, isEnabled: true, isCore: false });
    const audit = moduleRef.get(AuditLogService, { strict: false });
    const original = audit.record.bind(audit);
    const spy = vi.spyOn(audit, 'record').mockImplementation(async (...args) => {
      if (args[1].resource?.id === 'EMPLOYEES') throw new Error('Injected batch audit failure');
      return original(...args);
    });
    const changes = [{ moduleKey: 'MY_REQUESTS', isEnabled: false }, { moduleKey: 'EMPLOYEES', isEnabled: false }];
    const service = moduleRef.get(WorkspaceModulesService, { strict: false });
    const context = requestContext(fixture.approver, ['WORKSPACE_MODULE.UPDATE'], 'PATCH', '/workspace-modules');
    try {
      await expect(service.updateBatch(context, changes)).rejects.toThrow('Injected batch audit failure');
      expect(await modules.countDocuments({ moduleKey: { $in: ['MY_REQUESTS', 'EMPLOYEES'] }, isEnabled: false })).toBe(0);
      expect(await model<AuditLog>(AuditLog.name).countDocuments({ action: 'WORKSPACE_MODULE.UPDATED' })).toBe(0);
    } finally { spy.mockRestore(); }
    expect(await service.updateBatch(context, changes)).toHaveLength(2);
    expect(await modules.countDocuments({ moduleKey: { $in: ['MY_REQUESTS', 'EMPLOYEES'] }, isEnabled: false })).toBe(2);
  });

  it('given resource histories and private audit context, when reading group and job-title histories, then return only the selected resource without private context', async () => {
    const fixture = await seedPublishedFixture();
    const groupService = moduleRef.get(FormGroupsService, { strict: false });
    const context = requestContext(fixture.requester, ['FORM_BUILDER.VIEW'], 'POST', '/form-groups');
    const group = await groupService.create(context, { code: 'HISTORY_A', name: 'History A' });
    await groupService.create(context, { code: 'HISTORY_B', name: 'History B' });
    const position = await model<Position>(Position.name).findOne({ code: 'STAFF' }).lean().exec();
    await model<AuditLog>(AuditLog.name).create({
      occurredAt: new Date(), action: 'POSITION.UPDATED', description: 'Update position', outcome: AuditOutcome.SUCCESS, requestId: 'scoped-history',
      actor: { userId: fixture.requesterUserId, fullName: 'Actor', email: 'private@example.test', rolesAtTime: ['REQUESTER'] },
      resource: { type: 'POSITION', id: position!._id.toString() }, context: { ipAddress: '127.0.0.1' }, metadata: { privateValue: 'hidden' },
    });
    const groupHistory = await groupService.activity(group.id, new DefinitionActivityQueryDto());
    expect(groupHistory.data).toHaveLength(1);
    expect(groupHistory.data[0].resource?.id).toBe(group.id);
    const jobHistory = await moduleRef.get(PositionsService, { strict: false }).activity(position!._id.toString(), new DefinitionActivityQueryDto());
    expect(jobHistory.data).toHaveLength(1);
    expect(jobHistory.data[0]).not.toHaveProperty('context');
    expect(jobHistory.data[0].actor).toMatchObject({ fullName: 'Actor', email: 'private@example.test' });
    expect(jobHistory.data[0].actor).not.toHaveProperty('rolesAtTime');
    expect(jobHistory.data[0]).not.toHaveProperty('metadata.privateValue');
  });

  it('given an active requester and a published Form-Workflow package, when creating and updating a draft, then the draft keeps its owner and stores the new title and form data', async () => {
    const fixture = await seedPublishedFixture();

    const created = await requestsService.create(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests'),
      fixture.requesterUserId,
      { formDefinitionId: fixture.formId },
      REQUEST_PERMISSIONS,
    );
    const updated = await requestsService.update(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'PATCH', `/requests/${created.id}`),
      fixture.requesterUserId,
      created.id,
      { title: 'Đề nghị mua thiết bị', formData: { reason: 'Thay thiết bị hỏng' } },
      REQUEST_PERMISSIONS,
    );

    expect(created.status).toBe('DRAFT');
    expect(updated.status).toBe('DRAFT');
    expect(updated.title).toBe('Đề nghị mua thiết bị');
    expect(updated.formData).toEqual({ reason: 'Thay thiết bị hỏng' });
    expect(updated.availableActions).toMatchObject({ canEdit: true, canSubmit: true, canDelete: true });
    const stored = await model<Request>(Request.name).findById(created.id).lean().exec();
    expect(stored?.requesterUserId.toString()).toBe(fixture.requesterUserId);
    expect(stored?.formData).toEqual({ reason: 'Thay thiết bị hỏng' });
  });

  it('given drafts owned by different users, when the requester lists drafts with search, status, sorting and pagination, then only matching owned requests and unchanged pagination metadata are returned', async () => {
    const fixture = await seedPublishedFixture();
    const first = await requestsService.create(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests'),
      fixture.requesterUserId,
      { formDefinitionId: fixture.formId },
      REQUEST_PERMISSIONS,
    );
    const second = await requestsService.create(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests'),
      fixture.requesterUserId,
      { formDefinitionId: fixture.formId },
      REQUEST_PERMISSIONS,
    );
    const outsider = await requestsService.create(
      requestContext(fixture.outsider, REQUEST_PERMISSIONS, 'POST', '/requests'),
      fixture.outsiderUserId,
      { formDefinitionId: fixture.formId },
      REQUEST_PERMISSIONS,
    );
    await Promise.all([
      requestsService.update(
        requestContext(fixture.requester, REQUEST_PERMISSIONS, 'PATCH', `/requests/${first.id}`),
        fixture.requesterUserId,
        first.id,
        { title: 'Mua laptop cho nhân viên' },
        REQUEST_PERMISSIONS,
      ),
      requestsService.update(
        requestContext(fixture.requester, REQUEST_PERMISSIONS, 'PATCH', `/requests/${second.id}`),
        fixture.requesterUserId,
        second.id,
        { title: 'Mua màn hình làm việc' },
        REQUEST_PERMISSIONS,
      ),
      requestsService.update(
        requestContext(fixture.outsider, REQUEST_PERMISSIONS, 'PATCH', `/requests/${outsider.id}`),
        fixture.outsiderUserId,
        outsider.id,
        { title: 'Mua laptop cho người khác' },
        REQUEST_PERMISSIONS,
      ),
    ]);

    const result = await requestsService.findOwn(fixture.requesterUserId, {
      search: 'laptop',
      status: 'DRAFT',
      sortBy: 'updatedAt',
      sortOrder: 'desc',
      page: 1,
      limit: 1,
    });

    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({ id: first.id, title: 'Mua laptop cho nhân viên', status: 'DRAFT' });
    expect(result.pagination).toMatchObject({ page: 1, limit: 1, total: 1, totalPages: 1 });
  });

  it('given an owned valid draft and an eligible manager, when the requester submits, then the request becomes IN_PROGRESS and one pending task plus SUBMITTED history are committed', async () => {
    const fixture = await seedPublishedFixture();
    const submitted = await createSubmittedRequest(fixture);

    const stored = await model<Request>(Request.name).findById(submitted.requestId).lean().exec();
    const tasks = await model<ApprovalTask>(ApprovalTask.name).find({ requestId: submitted.requestId }).lean().exec();
    const histories = await model<ApprovalHistory>(ApprovalHistory.name)
      .find({ requestId: submitted.requestId })
      .sort({ sequenceNo: 1 })
      .lean()
      .exec();

    expect(stored?.status).toBe('IN_PROGRESS');
    expect(stored?.currentStepKey).toBe('MANAGER_APPROVAL');
    expect(stored?.workflowSnapshot).toBeDefined();
    expect(tasks).toHaveLength(1);
    expect(tasks[0].status).toBe('PENDING');
    expect(tasks[0].assigneeUserId.toString()).toBe(fixture.approverUserId);
    expect(histories.map((item) => item.action)).toEqual(expect.arrayContaining(['CREATED', 'SUBMITTED', 'ASSIGNED']));
  });

  it('given a draft owned by another user, when a non-owner updates or submits it, then both actions return 404 and the draft remains unchanged', async () => {
    const fixture = await seedPublishedFixture();
    const created = await requestsService.create(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests'),
      fixture.requesterUserId,
      { formDefinitionId: fixture.formId },
      REQUEST_PERMISSIONS,
    );

    await expect(requestsService.update(
      requestContext(fixture.outsider, REQUEST_PERMISSIONS, 'PATCH', `/requests/${created.id}`),
      fixture.outsiderUserId,
      created.id,
      { title: 'Unauthorized change' },
      REQUEST_PERMISSIONS,
    )).rejects.toMatchObject({ status: 404 });
    await expect(requestsService.submit(
      requestContext(fixture.outsider, REQUEST_PERMISSIONS, 'POST', `/requests/${created.id}/submit`),
      fixture.outsiderUserId,
      created.id,
      REQUEST_PERMISSIONS,
    )).rejects.toMatchObject({ status: 404 });
    const stored = await model<Request>(Request.name).findById(created.id).lean().exec();
    expect(stored?.status).toBe('DRAFT');
    expect(stored?.title).toBe('Phiếu đề nghị thiết bị');
    expect(stored?.historySequence).toBe(1);
  });

  it.each([
    {
      label: 'approves',
      expectedTaskStatus: 'APPROVED',
      expectedRequestStatus: 'APPROVED',
      act: (fixture: BusinessFixture, taskId: string) => approvalsService.approve(
        requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', `/approvals/tasks/${taskId}/approve`),
        fixture.approverUserId,
        taskId,
        'Đồng ý',
        APPROVAL_PERMISSIONS,
      ),
    },
    {
      label: 'rejects',
      expectedTaskStatus: 'REJECTED',
      expectedRequestStatus: 'REJECTED',
      act: (fixture: BusinessFixture, taskId: string) => approvalsService.reject(
        requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', `/approvals/tasks/${taskId}/reject`),
        fixture.approverUserId,
        taskId,
        'Không đáp ứng yêu cầu',
        APPROVAL_PERMISSIONS,
      ),
    },
    {
      label: 'requests revision for',
      expectedTaskStatus: 'REVISION_REQUESTED',
      expectedRequestStatus: 'REVISION_REQUESTED',
      act: (fixture: BusinessFixture, taskId: string) => approvalsService.requestRevision(
        requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', `/approvals/tasks/${taskId}/request-revision`),
        fixture.approverUserId,
        taskId,
        'Vui lòng bổ sung báo giá',
        APPROVAL_PERMISSIONS,
      ),
    },
  ])('given a pending task assigned to an eligible approver, when the approver $label the request, then the task and request are committed with the matching terminal or revision state', async ({ expectedTaskStatus, expectedRequestStatus, act }) => {
    const fixture = await seedPublishedFixture();
    const submitted = await createSubmittedRequest(fixture);

    await act(fixture, submitted.taskId);

    const [task, request, histories] = await Promise.all([
      model<ApprovalTask>(ApprovalTask.name).findById(submitted.taskId).lean().exec(),
      model<Request>(Request.name).findById(submitted.requestId).lean().exec(),
      model<ApprovalHistory>(ApprovalHistory.name).find({ requestId: submitted.requestId }).lean().exec(),
    ]);
    expect(task?.status).toBe(expectedTaskStatus);
    expect(request?.status).toBe(expectedRequestStatus);
    expect(histories.some((item) => item.action === expectedTaskStatus)).toBe(true);
  });

  it('given one pending approval task, when two requests approve it concurrently, then exactly one succeeds and the other returns 409 TASK_ALREADY_PROCESSED without duplicate decision history', async () => {
    const fixture = await seedPublishedFixture();
    const submitted = await createSubmittedRequest(fixture);
    const action = () => approvalsService.approve(
      requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', `/approvals/tasks/${submitted.taskId}/approve`),
      fixture.approverUserId,
      submitted.taskId,
      undefined,
      APPROVAL_PERMISSIONS,
    );

    const results = await Promise.allSettled([action(), action()]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    expect(rejected).toBeDefined();
    expect(httpErrorDetails(rejected?.reason)).toMatchObject({ status: 409, code: 'TASK_ALREADY_PROCESSED' });
    const decisionCount = await model<ApprovalHistory>(ApprovalHistory.name).countDocuments({
      requestId: submitted.requestId,
      action: 'APPROVED',
    });
    expect(decisionCount).toBe(1);
  });

  it('clones each definition independently and returns the existing draft after a concurrent clone', async () => {
    const fixture = await seedPublishedFixture();
    const forms = model<FormDefinition>(FormDefinition.name);
    const workflows = model<WorkflowDefinition>(WorkflowDefinition.name);
    await Promise.all([forms.updateOne({ _id: fixture.formId }, { $set: { version: 2 } }),
      workflows.updateOne({ _id: fixture.workflowId }, { $set: { version: 4 } })]);
    const sourceForm = await forms.findById(fixture.formId).lean().orFail();
    const sourceWorkflow = await workflows.findById(fixture.workflowId).lean().orFail();
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const workflowService = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const ctx = requestContext(fixture.requester, [], 'POST', '/definition-versions');

    const formResults = await Promise.allSettled([formService.clone(ctx, fixture.formId, {}), formService.clone(ctx, fixture.formId, {})]);
    const formDraft = formResults.find((result) => result.status === 'fulfilled');
    expect(formDraft).toMatchObject({ value: { version: 3, status: 'DRAFT', previousVersionId: fixture.formId } });
    if (formDraft?.status !== 'fulfilled') throw new Error('Missing form draft');
    expect(formResults.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { response: { code: 'FORM_DRAFT_EXISTS', details: { id: formDraft.value.id, version: 3 } } },
    });
    expect(await workflows.countDocuments({})).toBe(1);

    const workflowResults = await Promise.allSettled([workflowService.clone(ctx, fixture.workflowId, {}), workflowService.clone(ctx, fixture.workflowId, {})]);
    const workflowDraft = workflowResults.find((result) => result.status === 'fulfilled');
    expect(workflowDraft).toMatchObject({ value: {
      version: 5, status: 'DRAFT', previousVersionId: fixture.workflowId, formDefinitionId: fixture.formId,
    } });
    if (workflowDraft?.status !== 'fulfilled') throw new Error('Missing workflow draft');
    expect(workflowResults.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { response: { code: 'WORKFLOW_DRAFT_EXISTS', details: { id: workflowDraft.value.id, version: 5 } } },
    });
    expect(await forms.countDocuments({})).toBe(2);
    expect(await workflows.countDocuments({})).toBe(2);
    expect(await forms.findById(fixture.formId).lean().orFail()).toEqual(sourceForm);
    expect(await workflows.findById(fixture.workflowId).lean().orFail()).toEqual(sourceWorkflow);

    const audits = model<AuditLog>(AuditLog.name);
    expect(await audits.countDocuments({ action: 'FORM.CLONED' })).toBe(1);
    expect(await audits.countDocuments({ action: 'WORKFLOW.CLONED' })).toBe(1);
    expect((await workflowService.formOptions(workflowDraft.value.id)).forms.map(({ id }) => id)).toEqual([formDraft.value.id, fixture.formId]);
    const updated = await workflowService.update(ctx, workflowDraft.value.id, {
      expectedRevision: workflowDraft.value.revision, formDefinitionId: formDraft.value.id,
    });
    expect(updated).toMatchObject({ version: 5, formDefinitionId: formDraft.value.id, name: workflowDraft.value.name, bpmnXml: workflowDraft.value.bpmnXml });
    await expect(formService.remove(ctx, formDraft.value.id)).rejects.toMatchObject({ response: { code: 'FORM_HAS_LINKED_WORKFLOW' } });
    const canView = requestContext(fixture.requester, ['WORKFLOW_BUILDER.VIEW'], 'DELETE', '/form-definitions');
    await expect(formService.remove(canView, formDraft.value.id)).rejects.toMatchObject({
      response: { code: 'FORM_HAS_LINKED_WORKFLOW', details: { id: updated.id, name: updated.name, version: 5 } },
    });
    await workflowService.remove(ctx, updated.id);
    expect(await forms.exists({ _id: formDraft.value.id })).toBeTruthy();
    await formService.remove(ctx, formDraft.value.id);
    expect(await forms.countDocuments({})).toBe(1);
    expect(await workflows.countDocuments({})).toBe(1);
  });

  it('keeps the published form and old request snapshots when publishing only a workflow', async () => {
    const fixture = await seedPublishedFixture();
    const form = model<FormDefinition>(FormDefinition.name);
    const workflow = model<WorkflowDefinition>(WorkflowDefinition.name);
    const requests = model<Request>(Request.name);
    const original = await createSubmittedRequest(fixture);
    const savedRequest = await requests.findById(original.requestId).lean().orFail();
    const revisionRequest = await createSubmittedRequest(fixture);
    await approvalsService.requestRevision(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/revision'),
      fixture.approverUserId, revisionRequest.taskId, 'Bổ sung lý do', APPROVAL_PERMISSIONS);
    const requestContextForOwner = requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests');
    const ownerDraft = await requestsService.create(requestContextForOwner, fixture.requesterUserId, {
      formDefinitionId: fixture.formId, formData: { reason: 'Giữ bản nháp gốc' },
    }, REQUEST_PERMISSIONS);
    const savedDraft = await requests.findById(ownerDraft.id).lean().orFail();
    const originalForm = await form.findById(fixture.formId).lean().orFail();
    const service = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const ctx = requestContext(fixture.requester, ['WORKFLOW_BUILDER.PUBLISH'], 'POST', '/definition-packages/publish');
    const draft = await service.clone(ctx, fixture.workflowId, {});
    const publish = () => publishingService.publish(ctx, {
      formDefinitionId: fixture.formId, workflowDefinitionId: draft.id, publishMode: 'WORKFLOW_ONLY',
    });
    await expect(publishingService.publish(ctx, {
      formDefinitionId: fixture.formId, workflowDefinitionId: draft.id, expectedWorkflowRevision: draft.revision + 1,
    })).rejects.toMatchObject({ response: { code: 'CONCURRENT_MODIFICATION' } });
    expect((await service.formOptions(draft.id)).published).toMatchObject({ workflowVersion: 1, hasDraftRequests: true });
    const attempts = await Promise.allSettled([publish(), publish()]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.find((attempt) => attempt.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    expect(await form.findById(fixture.formId).lean().orFail()).toEqual(originalForm);
    expect(await workflow.findById(fixture.workflowId).lean().orFail()).toMatchObject({ status: 'ARCHIVED', version: 1 });
    expect(await workflow.findById(draft.id).lean().orFail()).toMatchObject({ status: 'PUBLISHED', version: 2 });
    expect(await requests.findById(original.requestId).lean().orFail()).toEqual(savedRequest);
    await approvalsService.approve(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/approve'),
      fixture.approverUserId, original.taskId, undefined, APPROVAL_PERMISSIONS);
    expect(await requests.findById(original.requestId).lean().orFail()).toMatchObject({ status: 'APPROVED', workflowSnapshot: { version: 1 } });
    const next = await createSubmittedRequest(fixture);
    expect(await requests.findById(next.requestId).lean().orFail()).toMatchObject({ workflowSnapshot: { version: 2 }, formSnapshot: { version: 1 } });
    await requestsService.update(requestContextForOwner, fixture.requesterUserId, revisionRequest.requestId,
      { formData: { reason: 'Đã bổ sung lý do' } }, REQUEST_PERMISSIONS);
    await requestsService.resubmit(requestContextForOwner, fixture.requesterUserId, revisionRequest.requestId, REQUEST_PERMISSIONS);
    expect(await requests.findById(revisionRequest.requestId).lean().orFail()).toMatchObject({ status: 'IN_PROGRESS', workflowSnapshot: { version: 1 } });
    await expect(requestsService.submit(requestContextForOwner, fixture.requesterUserId, ownerDraft.id, REQUEST_PERMISSIONS))
      .rejects.toMatchObject({ response: { code: 'DEFINITION_VERSION_OUTDATED' } });
    const recreated = await requestsService.recreateFromDraft(requestContextForOwner, fixture.requesterUserId, ownerDraft.id, REQUEST_PERMISSIONS);
    const withCurrentVersions = await requests.findById(recreated.request.id).lean().orFail();
    expect(withCurrentVersions).toMatchObject({ workflowVersion: 2, formVersion: 1, formData: { reason: 'Giữ bản nháp gốc' } });
    expect(await requests.findById(ownerDraft.id).lean().orFail()).toEqual(savedDraft);
    const audit = model<AuditLog>(AuditLog.name);
    expect(await audit.countDocuments({ action: 'WORKFLOW.PUBLISHED' })).toBe(1);
    expect(await audit.countDocuments({ action: 'WORKFLOW.ARCHIVED' })).toBe(1);
    expect(await audit.countDocuments({ action: { $in: ['FORM.PUBLISHED', 'FORM.ARCHIVED'] } })).toBe(0);
  });

  it('reuses one published workflow for consecutive form versions and preserves BSON, old requests and audit', async () => {
    const fixture = await seedPublishedFixture();
    const forms = model<FormDefinition>(FormDefinition.name);
    const workflows = model<WorkflowDefinition>(WorkflowDefinition.name);
    const requests = model<Request>(Request.name);
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const workflowService = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const owner = requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests');
    const publisher = requestContext(fixture.requester, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.VIEW', 'WORKFLOW_BUILDER.PUBLISH'], 'POST', '/definition-packages/publish');
    const approver = requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/approve');
    const pending = await createSubmittedRequest(fixture);
    const revision = await createSubmittedRequest(fixture);
    await approvalsService.requestRevision(approver, fixture.approverUserId, revision.taskId, 'Bổ sung lý do', APPROVAL_PERMISSIONS);
    const draft = await requestsService.create(owner, fixture.requesterUserId, {
      formDefinitionId: fixture.formId, formData: { reason: 'Giữ nội dung nháp' },
    }, REQUEST_PERMISSIONS);
    const oldIds = [pending.requestId, revision.requestId, draft.id].map((id) => new Types.ObjectId(id));
    const digest = async (collection: string, ids: Types.ObjectId[]) => {
      const cursor = connection.db!.collection(collection).find({ _id: { $in: ids } }, { raw: true, sort: { _id: 1 } });
      const hashes: string[] = [];
      for await (const raw of cursor) hashes.push(createHash('sha256').update(raw as unknown as Buffer).digest('hex'));
      return hashes;
    };
    const baselineRequests = await digest('requests', oldIds);
    expect(baselineRequests).toHaveLength(3);
    const [baselineDraft] = await digest('requests', [new Types.ObjectId(draft.id)]);
    const baselineWorkflow = await digest('workflow_definitions', [new Types.ObjectId(fixture.workflowId)]);
    const initial = await formService.clone(publisher, fixture.formId, {});
    const input = await formReuseInput(initial.id);
    const attempts = await Promise.allSettled([publishingService.publish(publisher, input), publishingService.publish(publisher, input)]);
    expect(attempts.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.find((item) => item.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    const next = await formService.clone(publisher, initial.id, {});
    expect(await publishingService.publish(publisher, await formReuseInput(next.id))).toMatchObject({
      formDefinition: { version: 3 }, workflowDefinition: { version: 1 },
    });
    expect(await forms.findById(fixture.formId).lean().orFail()).toMatchObject({ status: 'ARCHIVED' });
    expect(await forms.findById(initial.id).lean().orFail()).toMatchObject({ status: 'ARCHIVED' });
    expect(await workflows.countDocuments()).toBe(1);
    expect(await digest('requests', oldIds)).toEqual(baselineRequests);
    expect(await digest('workflow_definitions', [new Types.ObjectId(fixture.workflowId)])).toEqual(baselineWorkflow);
    expect(await workflowService.findOne(fixture.workflowId)).toMatchObject({
      formDefinition: { id: fixture.formId, version: 1, status: 'ARCHIVED' },
      effectiveFormDefinition: { id: next.id, version: 3, status: 'PUBLISHED' },
    });
    await expect(workflowService.revertToDraft(publisher, fixture.workflowId)).rejects.toMatchObject({ response: { code: 'WORKFLOW_IN_EFFECTIVE_PAIR' } });
    await expect(formService.revertToDraft(publisher, next.id)).rejects.toMatchObject({ response: { code: 'FORM_IN_EFFECTIVE_PAIR' } });
    await expect(requestsService.submit(owner, fixture.requesterUserId, draft.id, REQUEST_PERMISSIONS))
      .rejects.toMatchObject({ response: { code: 'DEFINITION_VERSION_OUTDATED' } });
    const recreated = await requestsService.recreateFromDraft(owner, fixture.requesterUserId, draft.id, REQUEST_PERMISSIONS);
    expect(await requests.findById(recreated.request.id).lean().orFail()).toMatchObject({
      formVersion: 3, workflowVersion: 1, formData: { reason: 'Giữ nội dung nháp' },
    });
    expect((await requestsService.availableForms(fixture.requesterUserId)).find((item) => item.id === next.id))
      .toMatchObject({ workflow: { id: fixture.workflowId, version: 1 } });
    const dashboard = moduleRef.get(DashboardService, { strict: false });
    expect((await dashboard.getDashboard(fixture.requester, REQUEST_PERMISSIONS)).quickForms.map((item) => item.id))
      .toContain(next.id);
    const created = await createSubmittedRequest({ ...fixture, formId: next.id });
    expect(await requests.findById(created.requestId).lean().orFail()).toMatchObject({
      formDefinitionId: new Types.ObjectId(next.id), workflowDefinitionId: new Types.ObjectId(fixture.workflowId),
      formSnapshot: { version: 3 }, workflowSnapshot: { version: 1 },
    });
    await approvalsService.approve(approver, fixture.approverUserId, pending.taskId, undefined, APPROVAL_PERMISSIONS);
    await requestsService.update(owner, fixture.requesterUserId, revision.requestId, { formData: { reason: 'Đã bổ sung' } });
    await requestsService.resubmit(owner, fixture.requesterUserId, revision.requestId, REQUEST_PERMISSIONS);
    expect(await requests.findById(pending.requestId).lean().orFail()).toMatchObject({ status: 'APPROVED', formSnapshot: { version: 1 }, workflowSnapshot: { version: 1 } });
    expect(await requests.findById(revision.requestId).lean().orFail()).toMatchObject({ status: 'IN_PROGRESS', formSnapshot: { version: 1 }, workflowSnapshot: { version: 1 } });
    expect(await digest('requests', [new Types.ObjectId(draft.id)])).toEqual([baselineDraft]);
    expect(await model<AuditLog>(AuditLog.name).countDocuments({ action: 'WORKFLOW.REUSED' })).toBe(2);
    expect(await model<AuditLog>(AuditLog.name).countDocuments({ action: 'WORKFLOW.PUBLISHED' })).toBe(0);
    const activity = Object.assign(new DefinitionActivityQueryDto(), { limit: 10 });
    expect((await formService.activity(next.id, activity)).data).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'FORM.PUBLISHED', metadata: expect.objectContaining({
        publishMode: 'FORM_ONLY', formName: next.name, formVersion: 3, workflowVersion: 1,
        workflowName: 'Quy trình duyệt thiết bị',
      }) }),
      expect.objectContaining({ action: 'FORM.CLONED', metadata: expect.objectContaining({ sourceName: initial.name, sourceVersion: 2 }) }),
    ]));
    expect((await workflowService.activity(fixture.workflowId, activity)).data).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'WORKFLOW.REUSED', metadata: expect.objectContaining({
        previousFormName: initial.name, previousFormVersion: 2, formName: next.name, formVersion: 3,
      }) }),
    ]));

    const workflowDraft = await workflowService.clone(publisher, fixture.workflowId, {});
    expect(workflowDraft.formDefinitionId).toBe(next.id);
    await publishingService.publish(publisher, {
      formDefinitionId: next.id, workflowDefinitionId: workflowDraft.id, publishMode: 'WORKFLOW_ONLY',
    });
    expect(await requests.findById((await createSubmittedRequest({ ...fixture, formId: next.id })).requestId).lean().orFail())
      .toMatchObject({ formVersion: 3, workflowVersion: 2 });
    const finalForm = await formService.clone(publisher, next.id, {});
    const finalWorkflow = await workflowService.clone(publisher, workflowDraft.id, { formDefinitionId: finalForm.id });
    await publishingService.publish(publisher, {
      formDefinitionId: finalForm.id, workflowDefinitionId: finalWorkflow.id, publishMode: 'FULL_PACKAGE',
    });
    expect(await workflows.countDocuments({ status: 'PUBLISHED' })).toBe(1);
    expect(await forms.countDocuments({ status: 'PUBLISHED' })).toBe(1);
    expect(await requests.findById((await createSubmittedRequest({ ...fixture, formId: finalForm.id })).requestId).lean().orFail())
      .toMatchObject({ formVersion: 4, workflowVersion: 3 });
    const publishedAudit = await workflowService.activity(finalWorkflow.id, activity);
    expect(publishedAudit.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'WORKFLOW.PUBLISHED', metadata: expect.objectContaining({
        publishMode: 'FULL_PACKAGE', formName: finalForm.name, workflowName: finalWorkflow.name, formVersion: 4, workflowVersion: 3,
      }) }),
    ]));
    expect(publishedAudit.data.every((entry) => !Object.hasOwn(entry, 'context'))).toBe(true);
  });

  it('guards form-only publication against stale confirmations, permission errors and transaction rollback', async () => {
    const fixture = await seedPublishedFixture();
    const forms = model<FormDefinition>(FormDefinition.name);
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const publisher = requestContext(fixture.requester, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.VIEW'], 'POST', '/definition-packages/publish');
    const draft = await formService.clone(publisher, fixture.formId, {});
    const initial = await formReuseInput(draft.id);
    await expect(publishingService.publish(requestContext(fixture.requester, [], 'POST', '/publish'), initial))
      .rejects.toMatchObject({ status: 403 });
    await formService.update(publisher, draft.id, { name: 'Biểu mẫu cập nhật sau xem trước' });
    await expect(publishingService.publish(publisher, initial))
      .rejects.toMatchObject({ response: { code: 'FORM_PUBLICATION_CHANGED' } });
    const input = await formReuseInput(draft.id);
    const audits = moduleRef.get(AuditLogService, { strict: false });
    const record = audits.record.bind(audits);
    const spy = vi.spyOn(audits, 'record').mockImplementation(async (...args) => {
      if (args[1].action === 'WORKFLOW.REUSED') throw new Error('Injected form-only publication failure');
      return record(...args);
    });
    try {
      await expect(publishingService.publish(publisher, input)).rejects.toThrow('Injected form-only publication failure');
    } finally {
      spy.mockRestore();
    }
    expect(await forms.findById(fixture.formId).lean().orFail()).toMatchObject({ status: 'PUBLISHED' });
    expect(await forms.findById(draft.id).lean().orFail()).toMatchObject({ status: 'DRAFT' });
    expect(await connection.db!.collection('definition_bindings').findOne({ _id: new Types.ObjectId(draft.id) })).toBeNull();
    expect(await model<AuditLog>(AuditLog.name).countDocuments({ action: { $in: ['FORM.PUBLISHED', 'FORM.ARCHIVED'] } })).toBe(0);
    const deleted = await formService.remove(publisher, draft.id);
    expect(deleted.id).toBe(draft.id);
    await expect(publishingService.publish(publisher, input)).rejects.toMatchObject({ status: 404 });
  });

  it('rejects form-only publication when a stored gateway input is removed and leaves the active pair in place', async () => {
    const fixture = await seedPublishedFixture();
    const forms = model<FormDefinition>(FormDefinition.name);
    const workflows = model<WorkflowDefinition>(WorkflowDefinition.name);
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const publisher = requestContext(fixture.requester, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.VIEW'], 'POST', '/definition-packages/publish');
    const amount = { key: 'total', label: 'Tổng tiền', type: 'CURRENCY', required: true, order: 5 };
    await forms.updateOne({ _id: fixture.formId }, { $push: { fields: amount } });
    const runtime = runtimeSteps();
    runtime[0].onApproveStepKey = 'LIMIT';
    await workflows.collection.updateOne({ _id: new Types.ObjectId(fixture.workflowId) }, { $set: { steps: [...runtime, {
      stepKey: 'LIMIT', type: 'CONDITION', name: 'Hạn mức',
      condition: { source: 'FORM_FIELD', fieldKey: 'total', operator: 'GREATER_THAN', value: 20_000_000 },
      onTrueStepKey: 'APPROVED_END', onFalseStepKey: 'REJECTED_END',
    }] } });
    const cloned = await formService.clone(publisher, fixture.formId, {});
    const confirm = await formReuseInput(cloned.id);
    await forms.updateOne({ _id: cloned.id }, { $pull: { fields: { key: 'total' } } });
    expect(await publishingService.previewFormPublication(cloned.id)).toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ stepKey: 'LIMIT', path: 'fields.total' })]),
    });
    await expect(publishingService.publish(publisher, confirm)).rejects.toMatchObject({
      response: { code: 'FORM_WORKFLOW_INCOMPATIBLE' },
    });
    expect(await forms.findById(fixture.formId).lean().orFail()).toMatchObject({ status: 'PUBLISHED' });
    expect(await workflows.findById(fixture.workflowId).lean().orFail()).toMatchObject({ status: 'PUBLISHED' });
    expect(await forms.findById(cloned.id).lean().orFail()).toMatchObject({ status: 'DRAFT' });
  });

  it('serializes a form publication and first submit without persisting a mixed version pair', async () => {
    const fixture = await seedPublishedFixture();
    const owner = requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests');
    const publisher = requestContext(fixture.requester, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.VIEW'], 'POST', '/publish');
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const form = await formService.clone(publisher, fixture.formId, {});
    const input = await formReuseInput(form.id);
    const old = await requestsService.create(owner, fixture.requesterUserId, {
      formDefinitionId: fixture.formId, formData: { reason: 'Gửi cùng lúc phát hành' },
    }, REQUEST_PERMISSIONS);
    const [publication, submit] = await Promise.allSettled([
      publishingService.publish(publisher, input),
      requestsService.submit(owner, fixture.requesterUserId, old.id, REQUEST_PERMISSIONS),
    ]);
    expect(publication.status).toBe('fulfilled');
    const stored = await model<Request>(Request.name).findById(old.id).lean().orFail();
    expect(stored).toMatchObject({ formVersion: 1, workflowVersion: 1, formSnapshot: { version: 1 } });
    if (submit.status === 'fulfilled') {
      expect(stored).toMatchObject({ status: 'IN_PROGRESS', workflowSnapshot: { version: 1 } });
    } else {
      expect(submit.reason).toMatchObject({ response: { code: 'DEFINITION_VERSION_OUTDATED' } });
      expect(stored).toMatchObject({ status: 'DRAFT' });
      expect(stored.workflowSnapshot).toBeUndefined();
    }
  });

  it('keeps a valid pair during concurrent publish, workflow clone, withdrawal and draft deletion', async () => {
    const fixture = await seedPublishedFixture();
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const workflowService = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const publisher = requestContext(fixture.requester, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.VIEW'], 'POST', '/publish');
    const draft = await formService.clone(publisher, fixture.formId, {});
    const input = await formReuseInput(draft.id);
    await createSubmittedRequest(fixture);
    const [publish, clone, withdrawal, deletion] = await Promise.allSettled([
      publishingService.publish(publisher, input),
      workflowService.clone(publisher, fixture.workflowId, {}),
      workflowService.revertToDraft(publisher, fixture.workflowId),
      formService.remove(publisher, draft.id),
    ]);
    expect(clone.status).toBe('fulfilled');
    expect(withdrawal.status).toBe('rejected');
    expect([publish.status, deletion.status].sort()).toEqual(['fulfilled', 'rejected']);
    const active = publish.status === 'fulfilled' ? draft.id : fixture.formId;
    const catalog = await requestsService.availableForms(fixture.requesterUserId);
    expect(catalog).toEqual([expect.objectContaining({ id: active, workflow: expect.objectContaining({ id: fixture.workflowId }) })]);
    const activeForm = await model<FormDefinition>(FormDefinition.name).findOne({ status: 'PUBLISHED' }).lean().orFail();
    expect(String(activeForm._id)).toBe(active);
  });

  async function formReuseInput(formId: string) {
    const preview = await publishingService.previewFormPublication(formId);
    expect(preview).not.toBeNull();
    expect(preview!.issues).toEqual([]);
    return {
      formDefinitionId: formId, workflowDefinitionId: preview!.workflow.id, publishMode: 'FORM_ONLY' as const,
      expectedFormRevision: preview!.form.revision, expectedWorkflowRevision: preview!.workflow.revision,
      expectedCurrentFormId: preview!.currentForm.id,
    };
  }

  it('rejects missing gateway fields on relink and rejects a changed comparison type at publish time without overwriting BPMN', async () => {
    const fixture = await seedPublishedFixture();
    const forms = model<FormDefinition>(FormDefinition.name);
    const workflows = model<WorkflowDefinition>(WorkflowDefinition.name);
    const defs = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const ctx = requestContext(fixture.requester, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.PUBLISH'], 'POST', '/definition-packages/publish');
    const amountField = { key: 'amount', label: 'Tổng tiền', type: 'CURRENCY', required: false, order: 3 };
    await forms.updateOne({ _id: fixture.formId }, { $push: { fields: amountField } });

    const xml = validBpmnXml()
      .replace('<bpmn:endEvent id="End_Approved"', `<bpmn:exclusiveGateway id="Limit" name="Kiểm tra hạn mức">
        <bpmn:extensionElements><wf:condition stepKey="LIMIT" source="FORM_FIELD" fieldKey="amount" operator="EQUALS" valueJson="20000000" trueFlow="Flow_Limit_Yes" falseFlow="Flow_Limit_No" /></bpmn:extensionElements>
      </bpmn:exclusiveGateway><bpmn:endEvent id="End_Approved"`)
      .replace('sourceRef="Task_Manager" targetRef="End_Approved" />',
        'sourceRef="Task_Manager" targetRef="Limit" /><bpmn:sequenceFlow id="Flow_Limit_Yes" sourceRef="Limit" targetRef="End_Approved" /><bpmn:sequenceFlow id="Flow_Limit_No" sourceRef="Limit" targetRef="End_Rejected" />');
    const fork = await defs.clone(ctx, fixture.workflowId, {});
    const draft = await defs.update(ctx, fork.id, { expectedRevision: fork.revision, bpmnXml: xml });
    const formDraft = await formService.clone(ctx, fixture.formId, {});
    await forms.updateOne({ _id: formDraft.id }, { $pull: { fields: { key: 'amount' } } });
    const error = { code: 'FORM_FIELD_NOT_FOUND', stepKey: 'LIMIT', elementId: 'Limit' };
    expect(await defs.validate(draft.id, { bpmnXml: xml, formDefinitionId: formDraft.id }))
      .toMatchObject({ valid: false, errors: expect.arrayContaining([expect.objectContaining(error)]) });
    await expect(defs.update(ctx, draft.id, { expectedRevision: draft.revision, formDefinitionId: formDraft.id }))
      .rejects.toMatchObject({ response: { errors: expect.arrayContaining([expect.objectContaining(error)]) } });
    expect(await workflows.findById(draft.id).lean().orFail()).toMatchObject({ formDefinitionId: new Types.ObjectId(fixture.formId), bpmnXml: draft.bpmnXml });
    await forms.updateOne({ _id: formDraft.id }, { $push: { fields: { ...amountField, type: 'TEXT' } } });
    const relinked = await defs.update(ctx, draft.id, { expectedRevision: draft.revision, formDefinitionId: formDraft.id });
    await expect(publishingService.publish(ctx, { formDefinitionId: formDraft.id, workflowDefinitionId: draft.id }))
      .rejects.toMatchObject({ response: { errors: expect.arrayContaining([expect.objectContaining({ code: 'CONDITION_VALUE_TYPE_MISMATCH', elementId: 'Limit' })]) } });
    expect(await workflows.findById(draft.id).lean().orFail()).toMatchObject({ status: 'DRAFT', bpmnXml: relinked.bpmnXml });
    expect(await forms.findById(formDraft.id).lean().orFail()).toMatchObject({ status: 'DRAFT' });
    expect(await forms.findById(fixture.formId).lean().orFail()).toMatchObject({ status: 'PUBLISHED' });
  });

  it('given valid DRAFT Form and Workflow definitions, when an authorized admin publishes the package, then both definitions are published atomically with compiled steps', async () => {
    const fixture = await seedPublishedFixture();
    const draftPair = await createDraftDefinitionPair(fixture, validBpmnXml());
    const context = requestContext(
      fixture.requester,
      ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.PUBLISH'],
      'POST',
      '/definition-packages/publish',
    );

    const publishInput = { formDefinitionId: draftPair.formId, workflowDefinitionId: draftPair.workflowId };
    await expect(publishingService.publish(
      requestContext(fixture.requester, ['WORKFLOW_BUILDER.PUBLISH'], 'POST', '/definition-packages/publish'), publishInput,
    )).rejects.toMatchObject({ status: 403 });
    const result = await publishingService.publish(context, publishInput);

    const [form, workflow] = await Promise.all([
      model<FormDefinition>(FormDefinition.name).findById(draftPair.formId).lean().exec(),
      model<WorkflowDefinition>(WorkflowDefinition.name).findById(draftPair.workflowId).lean().exec(),
    ]);
    expect(result.status).toBe('PUBLISHED');
    expect(form?.status).toBe('PUBLISHED');
    expect(workflow?.status).toBe('PUBLISHED');
    expect(workflow?.startStepKey).toBe('MANAGER_APPROVAL');
    expect(workflow?.steps.map((step) => step.stepKey)).toEqual([
      'MANAGER_APPROVAL',
      'APPROVED_END',
      'REJECTED_END',
    ]);
    expect(await model<FormDefinition>(FormDefinition.name).findById(fixture.formId).lean().orFail()).toMatchObject({ status: 'ARCHIVED' });
    expect(await model<WorkflowDefinition>(WorkflowDefinition.name).findById(fixture.workflowId).lean().orFail()).toMatchObject({ status: 'ARCHIVED' });
    expect(await model<AuditLog>(AuditLog.name).countDocuments({
      action: { $in: ['FORM.PUBLISHED', 'FORM.ARCHIVED', 'WORKFLOW.PUBLISHED', 'WORKFLOW.ARCHIVED'] },
    })).toBe(4);
  });

  it('rolls back both published and archived versions when auditing publication fails', async () => {
    const fixture = await seedPublishedFixture();
    const draft = await createDraftDefinitionPair(fixture, validBpmnXml());
    const ctx = requestContext(fixture.requester, ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.PUBLISH'], 'POST', '/definition-packages/publish');
    const audits = moduleRef.get(AuditLogService, { strict: false });
    const record = audits.record.bind(audits);
    const spy = vi.spyOn(audits, 'record').mockImplementation(async (...args) => {
      if (args[1].action === 'WORKFLOW.PUBLISHED') throw new Error('Injected publication audit failure');
      return record(...args);
    });
    try {
      await expect(publishingService.publish(ctx, { formDefinitionId: draft.formId, workflowDefinitionId: draft.workflowId }))
        .rejects.toThrow('Injected publication audit failure');
      const forms = model<FormDefinition>(FormDefinition.name);
      const workflows = model<WorkflowDefinition>(WorkflowDefinition.name);
      expect(await forms.findById(fixture.formId).lean().orFail()).toMatchObject({ status: 'PUBLISHED' });
      expect(await workflows.findById(fixture.workflowId).lean().orFail()).toMatchObject({ status: 'PUBLISHED' });
      expect(await forms.findById(draft.formId).lean().orFail()).toMatchObject({ status: 'DRAFT' });
      expect(await workflows.findById(draft.workflowId).lean().orFail()).toMatchObject({ status: 'DRAFT' });
      expect(await model<AuditLog>(AuditLog.name).countDocuments({})).toBe(0);
    } finally { spy.mockRestore(); }
  });

  it('given an invalid BPMN Workflow in a DRAFT package, when an authorized admin publishes it, then publication is rejected and both definitions remain DRAFT', async () => {
    const fixture = await seedPublishedFixture();
    const draftPair = await createDraftDefinitionPair(fixture, '<invalid-bpmn />');
    const context = requestContext(
      fixture.requester,
      ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.PUBLISH'],
      'POST',
      '/definition-packages/publish',
    );

    const attempt = publishingService.publish(context, {
      formDefinitionId: draftPair.formId,
      workflowDefinitionId: draftPair.workflowId,
    });

    await expect(attempt).rejects.toBeInstanceOf(HttpException);
    await expect(attempt).rejects.toMatchObject({ status: 400 });
    const [form, workflow] = await Promise.all([
      model<FormDefinition>(FormDefinition.name).findById(draftPair.formId).lean().exec(),
      model<WorkflowDefinition>(WorkflowDefinition.name).findById(draftPair.workflowId).lean().exec(),
    ]);
    expect(form?.status).toBe('DRAFT');
    expect(workflow?.status).toBe('DRAFT');
  });

  it('given an attached private request file, when its owner views and downloads it but an unrelated user tries the same actions, then only the owner receives metadata and bytes', async () => {
    const fixture = await seedPublishedFixture();
    const draft = await requestsService.create(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests'),
      fixture.requesterUserId,
      { formDefinitionId: fixture.formId },
      REQUEST_PERMISSIONS,
    );
    const contents = Buffer.from('%PDF-1.4 integration file');
    const storedBlob = await storage.store({ buffer: contents, extension: 'pdf' });
    storedKeys.push(storedBlob.storageKey);
    const file = await model<StoredFile>(StoredFile.name).create({
      storageProvider: storedBlob.storageProvider,
      storageKey: storedBlob.storageKey,
      originalName: 'quotation.pdf',
      detectedMimeType: 'application/pdf',
      extension: '.pdf',
      sizeBytes: contents.length,
      sha256: createHash('sha256').update(contents).digest('hex'),
      uploadedByUserId: fixture.requesterUserId,
      ownerType: 'REQUEST',
      ownerId: draft.id,
      fieldKey: 'attachment',
      status: 'ATTACHED',
      scanStatus: 'SKIPPED',
      attachedAt: new Date(),
    });

    const metadata = await filesService.getMetadata(file._id.toString(), fixture.requester, REQUEST_PERMISSIONS);
    const binary = await filesService.open(file._id.toString(), fixture.requester, REQUEST_PERMISSIONS, false);
    const downloaded = await readStream(binary.stream);

    expect(metadata.originalName).toBe('quotation.pdf');
    expect(downloaded.equals(contents)).toBe(true);
    await expect(filesService.getMetadata(file._id.toString(), fixture.outsider, []))
      .rejects.toMatchObject({ status: 403 });
    await expect(filesService.open(file._id.toString(), fixture.outsider, [], false))
      .rejects.toMatchObject({ status: 403 });
  });

  it.each([false, true])('given unpaid leave and revision data missing=%s, when changing to annual leave after a later approval, then reroute and deduct exactly once', async (legacy) => {
    const fixture = await seedPublishedFixture();
    const requester = await model<User>(User.name).findById(fixture.requesterUserId).lean().exec();
    await model<Employee>(Employee.name).updateOne({ _id: requester!.employeeId }, { $set: { annualLeaveDays: 10 } });
    await model<FormDefinition>(FormDefinition.name).updateOne({ _id: fixture.formId }, { $set: { fields: [
      { key: 'kind', label: 'Loại nghỉ', type: 'SELECT', required: true, order: 1, options: [
        { value: 'UNPAID', label: 'Không hưởng lương', order: 1, isActive: true },
        { value: 'ANNUAL', label: 'Phép năm', order: 2, isActive: true },
      ] },
      { key: 'days', label: 'Số ngày', type: 'NUMBER', required: true, order: 2 },
    ] } });
    await model<WorkflowDefinition>(WorkflowDefinition.name).updateOne({ _id: fixture.workflowId }, { $set: {
      startStepKey: 'KIND', steps: [
        { stepKey: 'KIND', name: 'Loại nghỉ', type: 'CONDITION', condition: { source: 'FORM_FIELD', fieldKey: 'kind', operator: 'EQUALS', value: 'ANNUAL' }, onTrueStepKey: 'DEDUCT', onFalseStepKey: 'REVIEW' },
        { stepKey: 'DEDUCT', name: 'Trừ phép', type: 'ACTION', actionConfig: { actionType: 'BALANCE_DEDUCT', fieldKey: 'days' }, onNextStepKey: 'REVIEW' },
        { stepKey: 'REVIEW', name: 'Duyệt', type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false }, onNextStepKey: 'END' },
        { stepKey: 'END', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' },
      ],
    } });
    const context = requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests');
    const request = await requestsService.create(context, fixture.requesterUserId, { formDefinitionId: fixture.formId, formData: { kind: 'UNPAID', days: 3 }, submit: true }, REQUEST_PERMISSIONS);
    const firstTask = await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: request.id, status: 'PENDING' });
    await approvalsService.requestRevision(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/request-revision'), fixture.approverUserId, firstTask!.id, 'Bổ sung loại nghỉ', APPROVAL_PERMISSIONS);
    if (legacy) await model<Request>(Request.name).updateOne({ _id: request.id }, { $unset: { revisionRoutingData: 1 } });
    await requestsService.update(context, fixture.requesterUserId, request.id, { formData: { kind: 'ANNUAL', days: 3 } }, REQUEST_PERMISSIONS);
    await requestsService.resubmit(context, fixture.requesterUserId, request.id, REQUEST_PERMISSIONS);
    expect((await model<Employee>(Employee.name).findById(requester!.employeeId))!.annualLeaveDays).toBe(7);
    const nextTask = await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: request.id, status: 'PENDING' });
    await approvalsService.approve(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/approve'), fixture.approverUserId, nextTask!.id, undefined, APPROVAL_PERMISSIONS);
    const completed = await model<Request>(Request.name).findById(request.id);
    expect(completed!.status).toBe('APPROVED');
    expect(completed!.leaveDeductionApplied?.days).toBe(3);
    expect((await model<Employee>(Employee.name).findById(requester!.employeeId))!.annualLeaveDays).toBe(7);
  });

  it('given pending approval work and management duties, when disabling the assignee, then require task and management handoff before deactivation', async () => {
    const fixture = await seedPublishedFixture();
    // The backup needs real authority for this direct-manager step, not only APPROVALS.HANDLE.
    const backup = await model<User>(User.name).findById(fixture.outsiderUserId).lean();
    const owner = await model<User>(User.name).findById(fixture.requesterUserId).lean();
    const ownerEmployee = await model<Employee>(Employee.name).findById(owner!.employeeId).lean();
    await model<Department>(Department.name).updateOne({ _id: ownerEmployee!.departmentId }, { $set: { managerEmployeeId: backup!.employeeId } });
    const submitted = await createSubmittedRequest(fixture);
    const users = moduleRef.get(UsersService, { strict: false });
    const context = requestContext(fixture.requester, ['USER.UPDATE'], 'PATCH', '/users');
    await expect(users.updateManagedAccount(context, fixture.approverUserId, { isActive: false })).rejects.toMatchObject({ status: 409, response: { code: 'USER_HAS_PENDING_APPROVALS' } });
    expect((await model<User>(User.name).findById(fixture.approverUserId))!.isActive).toBe(true);
    const approver = await model<User>(User.name).findById(fixture.approverUserId);
    await model<User>(User.name).updateOne({ _id: fixture.outsiderUserId }, { $set: { roleIds: approver!.roleIds } });
    const replacement = await approvalsService.reassign(requestContext(fixture.approver, APPROVAL_PERMISSIONS, 'POST', '/reassign'), fixture.approverUserId, submitted.taskId, fixture.outsiderUserId, 'Chuyển giao trước khi khóa', APPROVAL_PERMISSIONS);
    await expect(users.updateManagedAccount(context, fixture.approverUserId, { isActive: false })).rejects.toMatchObject({ status: 409, response: { code: 'EMPLOYEE_HAS_MANAGEMENT_REFERENCES' } });
    await moduleRef.get(EmployeesService, { strict: false }).update(context, ownerEmployee!._id.toString(), { managerId: backup!.employeeId!.toString() });
    await users.updateManagedAccount(context, fixture.approverUserId, { isActive: false });
    expect((await model<User>(User.name).findById(fixture.approverUserId))!.isActive).toBe(false);
    await approvalsService.approve(requestContext(fixture.outsider, [...APPROVAL_PERMISSIONS], 'POST', '/approve'), fixture.outsiderUserId, replacement.newTaskId, undefined, APPROVAL_PERMISSIONS);
    expect((await model<Request>(Request.name).findById(submitted.requestId))!.status).toBe('APPROVED');
  });

  it('given simultaneous assignment and account deactivation, when both transactions finish, then never leave pending work assigned to an inactive account', async () => {
    const fixture = await seedPublishedFixture();
    await useUnreferencedApprover(fixture);
    const users = moduleRef.get(UsersService, { strict: false });
    const context = requestContext(fixture.requester, ['USER.UPDATE'], 'POST', '/requests');
    const request = await requestsService.create(context, fixture.requesterUserId, { formDefinitionId: fixture.formId, formData: { reason: 'Thiết bị làm việc' } }, REQUEST_PERMISSIONS);
    const results = await Promise.allSettled([
      requestsService.submit(context, fixture.requesterUserId, request.id, REQUEST_PERMISSIONS),
      users.updateManagedAccount(context, fixture.approverUserId, { isActive: false }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const account = await model<User>(User.name).findById(fixture.approverUserId);
    const pending = await model<ApprovalTask>(ApprovalTask.name).exists({ assigneeUserId: fixture.approverUserId, status: 'PENDING' });
    expect(Boolean(account!.isActive) || !pending).toBe(true);
  });

  it('given more than five pending approvals including undated work, when loading the dashboard, then choose oldest deadlines before undated work before limiting the queue', async () => {
    const fixture = await seedPublishedFixture();
    const now = Date.now();
    const day = 86_400_000;
    const deadlines = [undefined, 2, -1, 1, -3, 3, 4];
    const tasks: string[] = [];
    for (const [index, deadline] of deadlines.entries()) {
      const submitted = await createSubmittedRequest(fixture);
      tasks.push(submitted.taskId);
      await model<ApprovalTask>(ApprovalTask.name).updateOne({ _id: submitted.taskId }, {
        $set: { assignedAt: new Date(now - 10 * day + index * 1000), ...(deadline === undefined ? {} : { dueAt: new Date(now + deadline * day) }) },
      });
    }
    const dashboard = moduleRef.get(DashboardService, { strict: false });
    const first = await dashboard.getDashboard(fixture.approver, APPROVAL_PERMISSIONS);
    expect(first.approvalQueue.map((task) => task.id)).toEqual([tasks[4], tasks[2], tasks[3], tasks[1], tasks[5]]);
    expect(first.metrics.find((metric) => metric.key === 'pending-approvals')?.value).toBe(7);
    expect(first.metrics.find((metric) => metric.key === 'overdue-approvals')?.value).toBe(2);
    await model<ApprovalTask>(ApprovalTask.name).updateMany({ _id: { $in: [tasks[1], tasks[3], tasks[5], tasks[6]] } }, { $unset: { dueAt: 1 } });
    const second = await dashboard.getDashboard(fixture.approver, APPROVAL_PERMISSIONS);
    expect(second.approvalQueue.map((task) => task.id)).toEqual([tasks[4], tasks[2], tasks[0], tasks[1], tasks[3]]);
  });

  it('given older actionable own requests and newer completed or notified requests, when loading the employee dashboard, then prioritize own work before the limit and retain recent results and real form groups', async () => {
    const fixture = await seedPublishedFixture();
    const group = await model<FormGroup>(FormGroup.name).create({
      code: 'PURCHASING', name: 'Mua hàng', nameNormalized: 'mua hang', createdBy: fixture.requesterUserId,
    });
    await model<FormDefinition>(FormDefinition.name).updateOne({ _id: fixture.formId }, { $set: { groupId: group._id } });
    const statuses = ['REVISION_REQUESTED', 'DRAFT', 'IN_PROGRESS', 'APPROVED', 'REJECTED', 'CANCELLED', 'APPROVED', 'REJECTED'] as const;
    const ids: string[] = [];
    for (const [index, status] of statuses.entries()) {
      const request = status === 'DRAFT'
        ? await requestsService.create(
          requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests'),
          fixture.requesterUserId, { formDefinitionId: fixture.formId }, REQUEST_PERMISSIONS,
        )
        : await createSubmittedRequest(fixture).then((submitted) => ({ id: submitted.requestId }));
      ids.push(request.id);
      await model<Request>(Request.name).updateOne({ _id: request.id }, {
        $set: { status, updatedAt: new Date(Date.now() - (statuses.length - index) * 86_400_000) },
      }, { timestamps: false });
    }
    const notified = await requestsService.create(
      requestContext(fixture.outsider, REQUEST_PERMISSIONS, 'POST', '/requests'),
      fixture.outsiderUserId, { formDefinitionId: fixture.formId }, REQUEST_PERMISSIONS,
    );
    await model<Request>(Request.name).updateOne({ _id: notified.id }, {
      $set: { status: 'APPROVED', notifiedUserIds: [fixture.requesterUserId, fixture.approverUserId] },
    });
    const dashboard = moduleRef.get(DashboardService, { strict: false });
    const result = await dashboard.getDashboard(fixture.requester, REQUEST_PERMISSIONS);
    expect(result.recentRequests.map((request) => request.id)).toEqual([ids[0], ids[1], ids[2], ids[7], ids[6]]);
    expect(result.recentRequests[2].currentStepName).toBe('Quản lý phê duyệt');
    expect(result.metrics.map((metric) => [metric.label, metric.value, metric.filter?.status])).toEqual([
      ['Cần bổ sung', 1, 'REVISION_REQUESTED'], ['Đang xử lý', 1, 'IN_PROGRESS'],
      ['Bản nháp', 1, 'DRAFT'], ['Đã phê duyệt', 2, 'APPROVED'],
    ]);
    expect(result.quickForms.find((form) => form.id === fixture.formId)?.groupName).toBe('Mua hàng');
    expect(result.workflowGovernance).toBeUndefined();
    expect(result.hrSummary).toBeUndefined();
    const approvedOnly = await dashboard.getDashboard(fixture.requester, REQUEST_PERMISSIONS, undefined, 'APPROVED');
    expect(approvedOnly.recentRequests.map((request) => request.id)).toEqual([ids[6], ids[3]]);
    expect(approvedOnly.recentRequests.every((request) => request.status === 'APPROVED')).toBe(true);
    const manager = await dashboard.getDashboard(fixture.approver, APPROVAL_PERMISSIONS);
    expect(manager.recentRequests).toEqual([]);
    await model<FormDefinition>(FormDefinition.name).updateOne({ _id: fixture.formId }, { $unset: { groupId: 1 } });
    const withoutGroup = await dashboard.getDashboard(fixture.requester, REQUEST_PERMISSIONS);
    expect(withoutGroup.quickForms.find((form) => form.id === fixture.formId)?.groupName).toBeUndefined();
  });

  it('given mixed definition and package events, when reading paginated change history, then include only successful events for that exact definition and omit audit context', async () => {
    const fixture = await seedPublishedFixture();
    const audits = model<AuditLog>(AuditLog.name);
    await audits.deleteMany({});
    const resource = (type: string, id: string) => ({ type, id, name: 'Đề nghị mua thiết bị' });
    const events = [
      { resource: resource('FORM_DEFINITION', fixture.formId), action: 'FORM.UPDATED' },
      { resource: resource('WORKFLOW_DEFINITION', fixture.workflowId), action: 'WORKFLOW.UPDATED' },
      { resource: resource('DEFINITION_PACKAGE', fixture.formId), action: 'DEFINITION_PACKAGE.PUBLISHED', metadata: { formDefinitionId: fixture.formId, workflowDefinitionId: fixture.workflowId } },
      { resource: resource('DEFINITION_PACKAGE', fixture.formId), action: 'DEFINITION_PACKAGE.ARCHIVED', metadata: { formDefinitionId: fixture.formId, workflowDefinitionId: fixture.outsiderUserId } },
      { resource: resource('FORM_DEFINITION', fixture.outsiderUserId), action: 'FORM.UPDATED' },
      { resource: resource('USER', fixture.formId), action: 'USER.UPDATED' },
    ];
    const stored = await audits.create(events.map((event, index) => ({
      ...event, occurredAt: new Date(1_790_000_000_000 + index * 1000),
      actor: { userId: fixture.requesterUserId, fullName: 'Người thiết kế', email: 'designer@example.test', rolesAtTime: ['ADMIN'] },
      description: 'Đã cập nhật', requestId: `definition-history-${index}`, outcome: AuditOutcome.SUCCESS,
      context: { ipAddress: '127.0.0.1', userAgent: 'integration-test' },
    })));
    await audits.create({
      resource: resource('FORM_DEFINITION', fixture.formId), action: 'FORM.UPDATED', outcome: AuditOutcome.FAILED,
      actor: { rolesAtTime: [] }, requestId: 'failed-change', description: 'Thao tác không thành công',
    });
    const formService = moduleRef.get(FormDefinitionsService, { strict: false });
    const workflowService = moduleRef.get(WorkflowDefinitionsService, { strict: false });
    const query = Object.assign(new DefinitionActivityQueryDto(), { limit: 2 });
    const first = await formService.activity(fixture.formId, query);
    expect(first.data.map((event) => event._id.toString())).toEqual([stored[3].id, stored[2].id]);
    expect(first.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    const next = await formService.activity(fixture.formId, { page: 2, limit: 2 });
    expect(next.data.map((event) => event._id.toString())).toEqual([stored[0].id]);
    const workflow = await workflowService.activity(fixture.workflowId, new DefinitionActivityQueryDto());
    expect(workflow.data.map((event) => event._id.toString())).toEqual([stored[2].id, stored[1].id]);
    for (const event of [...first.data, ...next.data, ...workflow.data]) {
      expect(event).not.toHaveProperty('context');
      expect(event).not.toHaveProperty('requestId');
      expect(event.actor).toMatchObject({ fullName: 'Người thiết kế', email: 'designer@example.test' });
      expect(event.actor).not.toHaveProperty('rolesAtTime');
    }
  });

  it('given existing unique name indexes, when the migration is previewed then applied twice, then permit duplicate names while preserving code indexes and all documents', async () => {
    await seedPublishedFixture();
    const targets = ['departments', 'positions', 'roles', 'form_groups'];
    const before = new Map<string, unknown[]>();
    for (const target of targets) {
      const collection = connection.collection(target);
      before.set(target, await collection.find({}).sort({ _id: 1 }).toArray());
      await collection.dropIndex('nameNormalized_1');
      await collection.createIndex({ nameNormalized: 1 }, { unique: true, name: 'nameNormalized_1' });
    }
    const runMigration = (apply: boolean) => promisify(execFile)(process.execPath,
      ['scripts/migrate-master-data-names.mjs', ...(apply ? ['--apply'] : [])],
      { env: { ...process.env, MONGODB_URI: TEST_MONGODB_URI }, windowsHide: true },
    );
    await runMigration(false);
    for (const target of targets) {
      expect((await connection.collection(target).indexes()).find((index) => index.name === 'nameNormalized_1')?.unique).toBe(true);
    }
    await runMigration(true);
    await runMigration(true);
    for (const target of targets) {
      const indexes = await connection.collection(target).indexes();
      expect(indexes.find((index) => index.name === 'nameNormalized_1')?.unique).not.toBe(true);
      expect(indexes.find((index) => index.name === (target === 'roles' ? 'key_1' : 'code_1'))?.unique).toBe(true);
      expect(await connection.collection(target).find({}).sort({ _id: 1 }).toArray()).toEqual(before.get(target));
    }
  });

  it('given a group with multiple versions and repeated form names, when listing its forms, then count each code once and paginate the newest versions within that group', async () => {
    const fixture = await seedPublishedFixture();
    const groups = moduleRef.get(FormGroupsService, { strict: false });
    const group = await model<FormGroup>(FormGroup.name).create({
      code: 'GROUP_FORMS', name: 'Group forms', nameNormalized: 'group forms', createdBy: fixture.requesterUserId,
    });
    const emptyGroup = await model<FormGroup>(FormGroup.name).create({
      code: 'EMPTY', name: 'Empty group', nameNormalized: 'empty group', createdBy: fixture.requesterUserId,
    });
    const forms = model<FormDefinition>(FormDefinition.name);
    const create = (code: string, version: number, status: FormDefinition['status'], groupId = group._id) => forms.create({
      code, version, status, groupId, name: 'Same form name',
      fields: [{ key: 'reason', label: 'Reason', type: 'TEXT', required: true, order: 0 }], settings: {},
      createdBy: fixture.requesterUserId, updatedBy: fixture.requesterUserId,
      ...(status === 'PUBLISHED' ? { publishedBy: fixture.requesterUserId, publishedAt: new Date() } : {}),
    });
    await create('ALPHA', 1, 'ARCHIVED');
    await create('ALPHA', 2, 'PUBLISHED');
    const newest = await create('ALPHA', 3, 'DRAFT');
    const inactive = await create('BETA', 1, 'INACTIVE');
    const archived = await create('GAMMA', 1, 'ARCHIVED');
    const outside = await create('OTHER_GROUP', 1, 'DRAFT', emptyGroup._id);

    const first = await groups.findForms(group.id, { page: 1, limit: 2 });
    const second = await groups.findForms(group.id, { page: 2, limit: 2 });
    expect(first.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(first.data).toEqual([
      { id: newest.id, code: 'ALPHA', name: 'Same form name', version: 3, status: 'DRAFT' },
      { id: inactive.id, code: 'BETA', name: 'Same form name', version: 1, status: 'INACTIVE' },
    ]);
    expect(second.data).toEqual([{ id: archived.id, code: 'GAMMA', name: 'Same form name', version: 1, status: 'ARCHIVED' }]);
    expect((await groups.findOne(group.id)).formCount).toBe(first.pagination.total);
    expect((await groups.findAll()).find((item) => item.id === group.id)?.formCount).toBe(first.pagination.total);
    expect((await groups.findForms(group.id, { page: 10, limit: 2 })).data).toEqual([]);

    await forms.deleteOne({ _id: outside._id });
    expect(await groups.findForms(emptyGroup.id, { page: 1, limit: 10 })).toEqual({
      data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
    });
    await model<FormGroup>(FormGroup.name).deleteOne({ _id: emptyGroup._id });
    await expect(groups.findForms(emptyGroup.id, { page: 1, limit: 10 })).rejects.toMatchObject({ status: 404 });
  });

  it('given different codes with repeated names, when creating and editing master data, then allow the names and reject repeated codes with field-specific conflicts', async () => {
    const fixture = await seedPublishedFixture();
    await model<Role>(Role.name).updateOne({ key: 'APPROVER' }, { $set: { permissionKeys: ['DEPARTMENT.VIEW_ALL'] } });
    const context = requestContext(fixture.approver, ['DEPARTMENT.VIEW_ALL'], 'POST', '/catalogs');
    const departments = moduleRef.get(DepartmentsService, { strict: false });
    const positions = moduleRef.get(PositionsService, { strict: false });
    const roles = moduleRef.get(RolesService, { strict: false });
    const groups = moduleRef.get(FormGroupsService, { strict: false });
    const catalogs = [
      { prefix: 'DUP_DEPT', field: 'code',
        create: async (code: string, name: string) => {
          const item = await departments.create(context, { code, name });
          return { id: item._id, name: item.name };
        },
        update: (id: string, code: string, name: string) => departments.update(context, id, { code, name }) },
      { prefix: 'DUP_POSITION', field: 'code',
        create: async (code: string, name: string) => {
          const item = await positions.create(context, { code, name });
          return { id: item._id.toString(), name: item.name };
        },
        update: (id: string, code: string, name: string) => positions.update(context, id, { code, name }) },
      { prefix: 'DUP_ROLE', field: 'key',
        create: (key: string, name: string) => roles.create(context, { key, name }),
        update: (id: string, key: string, name: string) => roles.update(context, id, { key, name }) },
      { prefix: 'DUP_GROUP', field: 'code',
        create: (code: string, name: string) => groups.create(context, { code, name }),
        update: (id: string, code: string, name: string) => groups.update(context, id, { code, name }) },
    ];
    for (const catalog of catalogs) {
      const first = await catalog.create(`${catalog.prefix}_A`, 'Tên dùng chung');
      const second = await catalog.create(`${catalog.prefix}_B`, 'Tên dùng chung');
      expect(second.name).toBe(first.name);
      const renamed = await catalog.update(String(second.id), `${catalog.prefix}_B`, '  TÊN DÙNG CHUNG  ');
      expect(renamed.name).toBe('TÊN DÙNG CHUNG');
      await expect(catalog.create(`${catalog.prefix}_A`, 'Tên khác')).rejects.toMatchObject({
        status: 409, response: expect.objectContaining({ field: catalog.field }),
      });
      await expect(catalog.update(String(second.id), `${catalog.prefix}_A`, 'Tên khác')).rejects.toMatchObject({
        status: 409, response: expect.objectContaining({ field: catalog.field }),
      });
    }
    const concurrent = await Promise.allSettled([
      roles.create(context, { key: 'DUP_ROLE_RACE', name: 'Tên dùng chung' }),
      roles.create(context, { key: 'DUP_ROLE_RACE', name: 'Tên dùng chung' }),
    ]);
    expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = concurrent.find((result) => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ status: 409, response: expect.objectContaining({ field: 'key' }) });
  });

  it('given important audit events followed by many normal logins and logouts, when loading the admin dashboard, then select the newest five attention events before limiting and retain the full audit log', async () => {
    const fixture = await seedPublishedFixture();
    const audits = model<AuditLog>(AuditLog.name);
    await audits.deleteMany({});
    const baseTime = Date.now() - 60_000;
    const important = [
      { action: 'ROLE.PERMISSIONS_UPDATED', outcome: AuditOutcome.SUCCESS },
      { action: 'USER.ROLES_ADDED', outcome: AuditOutcome.SUCCESS },
      { action: 'DEFINITION_PACKAGE.PUBLISHED', outcome: AuditOutcome.SUCCESS },
      { action: 'USER.LOGIN_LOCKED', outcome: AuditOutcome.FAILED },
      { action: 'USER.STATUS_CHANGED', outcome: AuditOutcome.SUCCESS, changes: { before: { isActive: true }, after: { isActive: false } } },
      { action: 'USER.LOGIN_FAILED', outcome: AuditOutcome.FAILED },
      { action: 'USER.UPDATED', outcome: AuditOutcome.SUCCESS, changes: { before: { roleIds: ['old-role'] }, after: { roleIds: ['new-role'] } } },
    ];
    const addEvent = (event: Record<string, unknown>, index: number) => audits.create({
      ...event, occurredAt: new Date(baseTime + index * 1000),
      actor: { userId: fixture.approverUserId, fullName: 'Người quản trị', rolesAtTime: ['ADMIN'] },
      resource: { type: 'USER', id: fixture.requesterUserId, code: 'requester@nexasport.test' },
      description: 'Sự kiện hệ thống', requestId: `attention-${index}`,
    });
    const stored = [];
    for (const [index, event] of important.entries()) stored.push(await addEvent(event, index));
    for (let index = 0; index < 8; index++) {
      await addEvent({ action: index % 2 ? 'USER.LOGOUT' : 'USER.LOGIN_SUCCEEDED', outcome: AuditOutcome.SUCCESS }, index + 10);
    }
    await addEvent({ action: 'USER.UPDATED', outcome: AuditOutcome.SUCCESS, changes: { before: { fullName: 'Tên cũ', roleIds: ['same-role'] }, after: { fullName: 'Tên mới', roleIds: ['same-role'] } } }, 20);
    const dashboard = moduleRef.get(DashboardService, { strict: false });
    const result = await dashboard.getDashboard(fixture.approver, ['AUDIT_LOG.VIEW']);
    expect(result.recentAuditEvents.map((event) => event.id)).toEqual(stored.slice(-5).reverse().map((event) => event._id.toString()));
    expect(result.systemSummary?.failedLogins24h).toBe(1);
    expect(await audits.countDocuments()).toBe(16);
    await audits.deleteMany({ action: { $nin: ['USER.LOGIN_SUCCEEDED', 'USER.LOGOUT'] } });
    const routineOnly = await dashboard.getDashboard(fixture.approver, ['AUDIT_LOG.VIEW']);
    expect(routineOnly.recentAuditEvents).toEqual([]);
    expect(await audits.countDocuments()).toBe(8);
    const withoutAuditPermission = await dashboard.getDashboard(fixture.approver, []);
    expect(withoutAuditPermission.recentAuditEvents).toEqual([]);
  });

  it('given a manager with a restricted employee scope, when opening the active employee list linked from the dashboard, then list totals match the summary and exclude employees outside that scope', async () => {
    const fixture = await seedPublishedFixture();
    const dashboard = moduleRef.get(DashboardService, { strict: false });
    const employees = moduleRef.get(EmployeesService, { strict: false });
    const overview = await dashboard.getDashboard(fixture.approver, ['EMPLOYEE.VIEW']);
    const list = await employees.findAll(fixture.approverUserId, Object.assign(new ListEmployeesDto(), { isActive: true }));
    expect(list.pagination.total).toBe(overview.hrSummary?.activeEmployees);
    expect(list.pagination.total).toBeGreaterThan(0);
    expect(list.data.map((employee) => String(employee._id))).not.toContain(fixture.outsider.employeeId);
  });

  async function seedPublishedFixture(): Promise<BusinessFixture> {
    const roles = model<Role>(Role.name);
    const departments = model<Department>(Department.name);
    const positions = model<Position>(Position.name);
    const employees = model<Employee>(Employee.name);
    const users = model<User>(User.name);

    const [requesterRole, approverRole] = await roles.create([
      {
        key: 'REQUESTER',
        name: 'Người gửi phiếu',
        nameNormalized: 'nguoi gui phieu',
        permissionKeys: [...REQUEST_PERMISSIONS],
        isSystem: false,
        isActive: true,
      },
      {
        key: 'APPROVER',
        name: 'Người phê duyệt',
        nameNormalized: 'nguoi phe duyet',
        permissionKeys: [...APPROVAL_PERMISSIONS],
        isSystem: false,
        isActive: true,
      },
    ]);
    const department = await departments.create({
      code: 'OPERATIONS',
      name: 'Vận hành',
      nameNormalized: 'van hanh',
      isActive: true,
      sortOrder: 1,
    });
    const [staffPosition, managerPosition] = await positions.create([
      { code: 'STAFF', name: 'Nhân viên', nameNormalized: 'nhan vien', isActive: true, sortOrder: 1 },
      { code: 'MANAGER', name: 'Quản lý', nameNormalized: 'quan ly', isActive: true, sortOrder: 2 },
    ]);
    const approverEmployee = await employees.create({
      employeeCode: 'EMP-MANAGER',
      fullName: 'Nguyễn Quản Lý',
      fullNameNormalized: 'nguyen quan ly',
      workEmail: 'manager@nexasport.test',
      departmentId: department._id,
      positionId: managerPosition._id,
      employmentType: EmploymentType.FULL_TIME,
      isActive: true,
    });
    const requesterEmployee = await employees.create({
      employeeCode: 'EMP-REQUESTER',
      fullName: 'Trần Nhân Viên',
      fullNameNormalized: 'tran nhan vien',
      workEmail: 'requester@nexasport.test',
      departmentId: department._id,
      positionId: staffPosition._id,
      managerId: approverEmployee._id,
      employmentType: EmploymentType.FULL_TIME,
      isActive: true,
    });
    const outsiderEmployee = await employees.create({
      employeeCode: 'EMP-OUTSIDER',
      fullName: 'Lê Người Ngoài',
      fullNameNormalized: 'le nguoi ngoai',
      workEmail: 'outsider@nexasport.test',
      departmentId: department._id,
      positionId: staffPosition._id,
      employmentType: EmploymentType.FULL_TIME,
      isActive: true,
    });
    const [requesterUser, approverUser, outsiderUser] = await users.create([
      {
        displayName: requesterEmployee.fullName,
        email: requesterEmployee.workEmail,
        passwordHash: 'integration-test-hash',
        roleIds: [requesterRole._id],
        employeeId: requesterEmployee._id,
        isActive: true,
        failedLoginCount: 0,
        passwordChangedAt: new Date(),
      },
      {
        displayName: approverEmployee.fullName,
        email: approverEmployee.workEmail,
        passwordHash: 'integration-test-hash',
        roleIds: [approverRole._id],
        employeeId: approverEmployee._id,
        isActive: true,
        failedLoginCount: 0,
        passwordChangedAt: new Date(),
      },
      {
        displayName: outsiderEmployee.fullName,
        email: outsiderEmployee.workEmail,
        passwordHash: 'integration-test-hash',
        roleIds: [requesterRole._id],
        employeeId: outsiderEmployee._id,
        isActive: true,
        failedLoginCount: 0,
        passwordChangedAt: new Date(),
      },
    ]);
    await model<WorkspaceModule>(WorkspaceModule.name).create({
      moduleKey: 'MY_REQUESTS',
      name: 'Phiếu của tôi',
      path: '/my-requests',
      groupKey: WorkspaceModuleGroup.WORKSPACE,
      sortOrder: 1,
      isEnabled: true,
      isCore: false,
    });
    const form = await model<FormDefinition>(FormDefinition.name).create({
      code: 'EQUIPMENT_REQUEST',
      version: 1,
      name: 'Phiếu đề nghị thiết bị',
      status: 'PUBLISHED',
      fields: [
        {
          key: 'reason',
          label: 'Lý do',
          type: 'TEXT',
          required: true,
          order: 1,
          validation: { minLength: 2, maxLength: 300 },
        },
        {
          key: 'attachment',
          label: 'Chứng từ',
          type: 'FILE',
          required: false,
          order: 2,
          fileConfig: {
            multiple: true,
            allowedMimeTypes: ['application/pdf'],
            maxFileSizeBytes: 1_048_576,
            maxFiles: 3,
          },
        },
      ],
      settings: { allowSaveDraft: true, allowCancelAfterSubmit: true },
      createdBy: requesterUser._id,
      publishedBy: requesterUser._id,
      publishedAt: new Date(),
    });
    const workflow = await model<WorkflowDefinition>(WorkflowDefinition.name).create({
      code: 'EQUIPMENT_APPROVAL',
      version: 1,
      name: 'Quy trình duyệt thiết bị',
      formDefinitionId: form._id,
      status: 'PUBLISHED',
      bpmnXml: validBpmnXml(),
      startStepKey: 'MANAGER_APPROVAL',
      steps: runtimeSteps(),
      createdBy: requesterUser._id,
      publishedBy: requesterUser._id,
      publishedAt: new Date(),
    });

    return {
      requesterUserId: requesterUser._id.toString(),
      approverUserId: approverUser._id.toString(),
      outsiderUserId: outsiderUser._id.toString(),
      requester: safeUser(requesterUser._id.toString(), requesterEmployee, REQUEST_PERMISSIONS),
      approver: safeUser(approverUser._id.toString(), approverEmployee, APPROVAL_PERMISSIONS),
      outsider: safeUser(outsiderUser._id.toString(), outsiderEmployee, REQUEST_PERMISSIONS),
      formId: form._id.toString(),
      workflowId: workflow._id.toString(),
    };
  }

  async function useUnreferencedApprover(fixture: BusinessFixture): Promise<void> {
    // These races test pending assignment versus credential/permission changes.
    // A live management relationship must be handed off first under the new guard.
    const owner = await model<User>(User.name).findById(fixture.requesterUserId).lean();
    await model<Employee>(Employee.name).updateOne({ _id: owner!.employeeId }, { $unset: { managerId: 1 } });
    await model<WorkflowDefinition>(WorkflowDefinition.name).updateOne({ _id: fixture.workflowId }, { $set: {
      'steps.0.assigneeRule': { type: 'SPECIFIC_USER', userIds: [fixture.approverUserId], includeInactive: false },
    } });
  }

  async function createSubmittedRequest(fixture: BusinessFixture): Promise<{ requestId: string; taskId: string }> {
    const created = await requestsService.create(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', '/requests'),
      fixture.requesterUserId,
      { formDefinitionId: fixture.formId },
      REQUEST_PERMISSIONS,
    );
    await requestsService.update(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'PATCH', `/requests/${created.id}`),
      fixture.requesterUserId,
      created.id,
      { formData: { reason: 'Cần thay thiết bị làm việc' } },
      REQUEST_PERMISSIONS,
    );
    await requestsService.submit(
      requestContext(fixture.requester, REQUEST_PERMISSIONS, 'POST', `/requests/${created.id}/submit`),
      fixture.requesterUserId,
      created.id,
      REQUEST_PERMISSIONS,
    );
    const task = await model<ApprovalTask>(ApprovalTask.name).findOne({ requestId: created.id }).lean().exec();
    if (!task) throw new Error('Expected submit to create an approval task.');
    return { requestId: created.id, taskId: task._id.toString() };
  }

  async function createDraftDefinitionPair(
    fixture: BusinessFixture,
    bpmnXml: string,
  ): Promise<{ formId: string; workflowId: string }> {
    const sourceForm = await model<FormDefinition>(FormDefinition.name).findById(fixture.formId).lean().exec();
    if (!sourceForm) throw new Error('Published source form was not found.');
    const form = await model<FormDefinition>(FormDefinition.name).create({
      code: sourceForm.code,
      version: 2,
      previousVersionId: sourceForm._id,
      name: sourceForm.name,
      status: 'DRAFT',
      fields: sourceForm.fields,
      settings: sourceForm.settings,
      createdBy: fixture.requesterUserId,
    });
    const workflow = await model<WorkflowDefinition>(WorkflowDefinition.name).create({
      code: 'EQUIPMENT_APPROVAL',
      version: 2,
      previousVersionId: fixture.workflowId,
      name: 'Quy trình duyệt thiết bị v2',
      formDefinitionId: form._id,
      status: 'DRAFT',
      bpmnXml,
      startStepKey: 'MANAGER_APPROVAL',
      steps: runtimeSteps(),
      createdBy: fixture.requesterUserId,
    });
    return { formId: form._id.toString(), workflowId: workflow._id.toString() };
  }
});

function runtimeSteps() {
  return [
    {
      stepKey: 'MANAGER_APPROVAL',
      name: 'Quản lý phê duyệt',
      type: 'APPROVAL' as const,
      approvalMode: 'ANY' as const,
      allowSelfApproval: false,
      assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER' as const, includeInactive: false },
      onApproveStepKey: 'APPROVED_END',
      onRejectStepKey: 'REJECTED_END',
    },
    { stepKey: 'APPROVED_END', name: 'Đã duyệt', type: 'END' as const, endResult: 'APPROVED' as const },
    { stepKey: 'REJECTED_END', name: 'Từ chối', type: 'END' as const, endResult: 'REJECTED' as const },
  ];
}

function validBpmnXml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_1" targetNamespace="https://workflow-erp.local/bpmn">
  <bpmn:process id="Process_1" isExecutable="true">
    <bpmn:startEvent id="Start_1"><bpmn:outgoing>Flow_Start</bpmn:outgoing></bpmn:startEvent>
    <bpmn:userTask id="Task_Manager" name="Quản lý phê duyệt">
      <bpmn:extensionElements><wf:approval stepKey="MANAGER_APPROVAL" approvalMode="ANY" allowSelfApproval="false" assigneeRuleType="REQUESTER_DIRECT_MANAGER" includeInactive="false" approveFlow="Flow_Approve" rejectFlow="Flow_Reject" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_Start</bpmn:incoming><bpmn:outgoing>Flow_Approve</bpmn:outgoing><bpmn:outgoing>Flow_Reject</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="End_Approved" name="Đã duyệt">
      <bpmn:extensionElements><wf:end stepKey="APPROVED_END" endResult="APPROVED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_Approve</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:endEvent id="End_Rejected" name="Từ chối">
      <bpmn:extensionElements><wf:end stepKey="REJECTED_END" endResult="REJECTED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_Reject</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="Start_1" targetRef="Task_Manager" />
    <bpmn:sequenceFlow id="Flow_Approve" sourceRef="Task_Manager" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_Reject" sourceRef="Task_Manager" targetRef="End_Rejected" />
  </bpmn:process>
</bpmn:definitions>`;
}

function safeUser(
  id: string,
  employee: Employee & { _id: { toString(): string } },
  permissions: readonly string[],
): SafeUser {
  const now = new Date();
  return {
    id,
    fullName: employee.fullName,
    email: employee.workEmail,
    role: 'USER',
    roles: ['USER'],
    department: 'Vận hành',
    isActive: true,
    employeeId: employee._id.toString(),
    employeeCode: employee.employeeCode,
    position: 'Nhân viên',
    permissionKeys: [...permissions],
    createdAt: now,
    updatedAt: now,
  };
}

function requestContext(
  user: SafeUser,
  permissions: readonly string[],
  method: string,
  originalUrl: string,
): RequestWithContext {
  return {
    user,
    effectivePermissionKeys: [...permissions],
    requestId: `integration-${Date.now()}-${Math.random()}`,
    method,
    originalUrl,
    ip: '127.0.0.1',
    headers: { 'user-agent': 'vitest-integration' },
  } as RequestWithContext;
}

function httpErrorDetails(error: unknown): { status?: number; code?: unknown } {
  if (!(error instanceof HttpException)) return {};
  const response = error.getResponse();
  return {
    status: error.getStatus(),
    code: typeof response === 'object' && response !== null && 'code' in response
      ? response.code
      : undefined,
  };
}

async function readStream(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks);
}
