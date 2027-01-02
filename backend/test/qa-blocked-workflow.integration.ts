import { ApprovalReassignmentPolicy } from '../src/approvals/approval-reassignment.policy.js';
import { OrganizationScopeService } from '../src/common/organization/organization-scope.service.js';
import { createConnection, type ClientSession, type Connection, type SaveOptions, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { ApprovalHistorySchema, type ApprovalHistory } from '../src/approvals/schemas/approval-history.schema.js';
import { ApprovalTaskSchema, type ApprovalTask } from '../src/approvals/schemas/approval-task.schema.js';
import { AuditLogService } from '../src/audit-logs/audit-log.service.js';
import { AuditLogSchema, type AuditLog } from '../src/audit-logs/schemas/audit-log.schema.js';
import type { RequestWithContext } from '../src/common/http/request-context.interface.js';
import { DefinitionPublishingService } from '../src/definition-packages/definition-publishing.service.js';
import { OrganizationUnitType } from '../src/departments/enums/organization-unit-type.enum.js';
import { DepartmentSchema, type Department } from '../src/departments/schemas/department.schema.js';
import { DepartmentPosition, DepartmentPositionSchema } from '../src/departments/schemas/department-position.schema.js';
import { EmployeeSchema, type Employee } from '../src/employees/schemas/employee.schema.js';
import { DynamicFormValidatorService } from '../src/form-definitions/dynamic-form-validator.service.js';
import { FormDefinitionSchema, type FormDefinition, type FormField } from '../src/form-definitions/schemas/form-definition.schema.js';
import type { MailService } from '../src/mail/mail.service.js';
import { NotificationsService } from '../src/notifications/notifications.service.js';
import { NotificationReadSchema, type NotificationRead } from '../src/notifications/schemas/notification-read.schema.js';
import { NotificationSchema, type Notification } from '../src/notifications/schemas/notification.schema.js';
import { PositionSchema, type Position } from '../src/positions/schemas/position.schema.js';
import { RequestSchema, type Request, type RequestDocument } from '../src/requests/schemas/request.schema.js';
import { RoleSchema, type Role } from '../src/roles/schemas/role.schema.js';
import { UserSchema, type User } from '../src/users/schemas/user.schema.js';
import { BpmnWorkflowCompilerService } from '../src/workflow-definitions/bpmn-workflow-compiler.service.js';
import { WorkflowDefinitionSchema, type WorkflowDefinition, type WorkflowDefinitionDocument, WORKFLOW_BPMN_EXTENSION_NAMESPACE } from '../src/workflow-definitions/schemas/workflow-definition.schema.js';
import { WorkflowGraphValidatorService } from '../src/workflow-definitions/workflow-graph-validator.service.js';
import { AssigneeResolverService } from '../src/workflow-runtime/assignee-resolver.service.js';
import { ConditionEvaluatorService } from '../src/workflow-runtime/condition-evaluator.service.js';
import { WorkflowHistoryService } from '../src/workflow-runtime/workflow-history.service.js';
import { WorkflowRuntimeService } from '../src/workflow-runtime/workflow-runtime.service.js';
import type { RuntimeWorkflowSnapshot } from '../src/workflow-runtime/workflow-runtime.types.js';

const dbName = `workflow_blocked_engine_${process.pid}_${Date.now()}_test`;
const mongoUri = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0';
const endStep = { stepKey: 'END', name: 'Complete', type: 'END' as const, endResult: 'APPROVED' as const };
const xml = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}" id="Definitions"><bpmn:process id="Process"><bpmn:startEvent id="Start"/><bpmn:endEvent id="End" name="Complete"><bpmn:extensionElements><wf:end stepKey="END" endResult="APPROVED"/></bpmn:extensionElements></bpmn:endEvent><bpmn:sequenceFlow id="Flow" sourceRef="Start" targetRef="End"/></bpmn:process></bpmn:definitions>`;

describe('Previously blocked publication, legacy assignment and purchase cases', () => {
  let connection: Connection;
  let runtime: WorkflowRuntimeService;
  let history: WorkflowHistoryService;
  let approvals: ApprovalsService;
  let publishing: DefinitionPublishingService;
  let roleId: Types.ObjectId;
  let positionId: Types.ObjectId;
  const actorId = new Types.ObjectId();
  const context = { headers: {}, ip: '127.0.0.1', user: { id: actorId.toString(), fullName: 'QA publisher', email: 'qa@blocked.example', roles: [] }, effectivePermissionKeys: ['FORM_BUILDER.PUBLISH', 'WORKFLOW_BUILDER.PUBLISH'] } as unknown as RequestWithContext;
  const sentMail: Parameters<MailService['sendRequestNotification']>[0][] = [];

  beforeAll(async () => {
    connection = await createConnection(mongoUri, { dbName, serverSelectionTimeoutMS: 5000 }).asPromise();
    const users = connection.model<User>('User', UserSchema);
    const employees = connection.model<Employee>('Employee', EmployeeSchema);
    const departments = connection.model<Department>('Department', DepartmentSchema);
    const departmentPositions = connection.model<DepartmentPosition>(DepartmentPosition.name, DepartmentPositionSchema);
    const positions = connection.model<Position>('Position', PositionSchema);
    const roles = connection.model<Role>('Role', RoleSchema);
    const tasks = connection.model<ApprovalTask>('ApprovalTask', ApprovalTaskSchema);
    const histories = connection.model<ApprovalHistory>('ApprovalHistory', ApprovalHistorySchema);
    const requests = connection.model<Request>('Request', RequestSchema);
    const forms = connection.model<FormDefinition>('FormDefinition', FormDefinitionSchema);
    const workflows = connection.model<WorkflowDefinition>('WorkflowDefinition', WorkflowDefinitionSchema);
    const audits = connection.model<AuditLog>('AuditLog', AuditLogSchema);
    const notifications = connection.model<Notification>('Notification', NotificationSchema);
    const reads = connection.model<NotificationRead>('NotificationRead', NotificationReadSchema);
    await Promise.all(Object.values(connection.models).map((model) => model.init()));
    const audit = new AuditLogService(audits, requests);
    const mail = { isRequestNotificationEmailEnabled: () => true, sendRequestNotification: async (input: Parameters<MailService['sendRequestNotification']>[0]) => { sentMail.push(input); return true; } };
    const notifier = new NotificationsService(notifications, reads, audit, undefined, mail as never, users, employees, requests, departments, undefined, connection, tasks);
    history = new WorkflowHistoryService(requests, histories);
    const resolver = new AssigneeResolverService(users, employees, roles, departments, positions, departmentPositions);
    runtime = new WorkflowRuntimeService(tasks, employees, resolver, new ConditionEvaluatorService(), history, notifier, requests);
    approvals = new ApprovalsService(connection, tasks, histories, requests, users, roles, employees, departments, positions, runtime, history, audit, notifier, new ApprovalReassignmentPolicy(resolver, runtime, new OrganizationScopeService(users, roles, employees, departments), tasks, users, employees, departments));
    const validator = new WorkflowGraphValidatorService();
    publishing = new DefinitionPublishingService(connection, forms, workflows, new DynamicFormValidatorService(), new BpmnWorkflowCompilerService(validator), validator, audit);
    const role = await roles.create({ key: 'QA_APPROVER', name: 'QA approver', nameNormalized: 'qa approver', isActive: true, permissionKeys: ['APPROVALS.HANDLE'] });
    roleId = role._id;
    const position = await positions.create({ code: 'QA_POSITION', name: 'QA position', nameNormalized: 'qa position', isActive: true });
    positionId = position._id;
  });

  afterAll(async () => {
    if (connection?.readyState === 1) {
      if (connection.name !== dbName || !dbName.endsWith('_test')) throw new Error('Refusing unsafe test cleanup');
      await connection.dropDatabase();
      await connection.close();
    }
  });

  async function inTransaction<T>(work: (session: ClientSession) => Promise<T>) {
    const session = await connection.startSession();
    try { return await session.withTransaction(() => work(session)); }
    finally { await session.endSession(); }
  }

  async function person(departmentId: Types.ObjectId, name: string, assignedRole = roleId) {
    const suffix = new Types.ObjectId().toString();
    const employee = await connection.model('Employee').create({ employeeCode: `QA-${suffix}`, fullName: name, fullNameNormalized: name.toLowerCase(), workEmail: `${suffix}@blocked.example`, departmentId, positionId, isActive: true });
    const user = await connection.model('User').create({ email: employee.workEmail, employeeId: employee._id, displayName: name, roleIds: [assignedRole], passwordHash: 'unused-test-hash', isActive: true });
    return { employee, user };
  }

  async function organization() {
    const suffix = new Types.ObjectId().toString();
    const parent = await connection.model('Department').create({ code: `P_${suffix}`, name: 'QA parent', nameNormalized: 'qa parent', unitType: OrganizationUnitType.COMPANY });
    const child = await connection.model('Department').create({ code: `C_${suffix}`, name: 'QA child', nameNormalized: 'qa child', unitType: OrganizationUnitType.FUNCTIONAL, parentId: parent._id });
    const parentManager = await person(parent._id, 'QA parent manager');
    const childManager = await person(child._id, 'QA child manager');
    const requester = await person(child._id, 'QA requester');
    await connection.model('Department').updateOne({ _id: parent._id }, { $set: { managerEmployeeId: parentManager.employee._id } });
    await connection.model('Department').updateOne({ _id: child._id }, { $set: { managerEmployeeId: childManager.employee._id } });
    return { parent, child, parentManager, childManager, requester };
  }

  async function draft(org: Awaited<ReturnType<typeof organization>>, snapshot: RuntimeWorkflowSnapshot, modern = false) {
    return connection.model('Request').create({
      requestNo: `QA-${new Types.ObjectId()}`, title: 'QA workflow request', formDefinitionId: new Types.ObjectId(), workflowDefinitionId: new Types.ObjectId(), formVersion: 1, workflowVersion: 1,
      requesterUserId: org.requester.user._id, requesterEmployeeId: org.requester.employee._id,
      requesterSnapshot: { employeeCode: org.requester.employee.employeeCode, fullName: org.requester.employee.fullName, departmentId: org.child._id, departmentName: org.child.name, positionId, positionName: 'QA position', ...(modern ? { workUnitId: org.parent._id, workUnitName: org.parent.name } : {}) },
      formData: {}, formSnapshot: { name: 'QA form', version: 1, fields: [{ key: 'amount', label: 'Amount', type: 'CURRENCY', order: 1, required: false }], settings: {} }, workflowSnapshot: snapshot, status: 'DRAFT',
    }) as Promise<RequestDocument>;
  }

  async function start(id: string) {
    return inTransaction(async (session) => {
      const request = await connection.model('Request').findById(id).session(session);
      request!.submittedAt = new Date();
      await history.record(request!, { action: 'SUBMITTED' }, session);
      return runtime.start(request!, session);
    });
  }

  it('TC-PUB-101: given a replacement draft package, when a controlled error occurs after the form write and before the workflow write, then roll back both versions and audit', async () => {
    const forms = connection.model<FormDefinition>('FormDefinition');
    const workflows = connection.model<WorkflowDefinition>('WorkflowDefinition');
    const suffix = new Types.ObjectId().toString().toUpperCase();
    const fields: FormField[] = [{ key: 'reason', label: 'Reason', type: 'TEXT', required: false, order: 1 }];
    const oldForm = await forms.create({ code: `F_${suffix}`, name: 'QA form', version: 1, status: 'PUBLISHED', fields, createdBy: actorId, publishedBy: actorId, publishedAt: new Date() });
    const newForm = await forms.create({ code: oldForm.code, name: oldForm.name, version: 2, previousVersionId: oldForm._id, status: 'DRAFT', fields, createdBy: actorId });
    const oldWorkflow = await workflows.create({ code: `W_${suffix}`, name: 'QA workflow', version: 1, formDefinitionId: oldForm._id, status: 'PUBLISHED', startStepKey: 'END', steps: [endStep], bpmnXml: xml, createdBy: actorId, publishedBy: actorId, publishedAt: new Date() });
    const newWorkflow = await workflows.create({ code: oldWorkflow.code, name: oldWorkflow.name, version: 2, previousVersionId: oldWorkflow._id, formDefinitionId: newForm._id, status: 'DRAFT', startStepKey: 'END', steps: [endStep], bpmnXml: xml, createdBy: actorId });
    const prototype = workflows.prototype as { save(options?: SaveOptions): Promise<WorkflowDefinitionDocument> };
    const save = prototype.save;
    let observedIntermediateWrite = false;
    const spy = vi.spyOn(prototype, 'save').mockImplementation(async function (this: WorkflowDefinitionDocument, options?: SaveOptions) {
      if (this.id === newWorkflow.id && this.status === 'PUBLISHED') {
        if (!options?.session) throw new Error('Expected the publication transaction session');
        const formInTransaction = await forms.findById(newForm._id).session(options.session).lean();
        const oldInTransaction = await forms.findById(oldForm._id).session(options.session).lean();
        observedIntermediateWrite = formInTransaction!.status === 'PUBLISHED' && oldInTransaction!.status === 'ARCHIVED';
        throw new Error('QA injected failure between package writes');
      }
      return save.call(this, options);
    });
    try {
      await expect(publishing.publish(context, { formDefinitionId: newForm.id, workflowDefinitionId: newWorkflow.id, publishMode: 'FULL_PACKAGE' })).rejects.toThrow('QA injected failure between package writes');
    } finally { spy.mockRestore(); }
    expect(observedIntermediateWrite).toBe(true);
    expect((await forms.findById(oldForm._id))!.status).toBe('PUBLISHED');
    expect((await workflows.findById(oldWorkflow._id))!.status).toBe('PUBLISHED');
    expect((await forms.findById(newForm._id))!.status).toBe('DRAFT');
    expect((await workflows.findById(newWorkflow._id))!.status).toBe('DRAFT');
    expect(await connection.model('AuditLog').countDocuments({ action: 'DEFINITION_PACKAGE.PUBLISHED' })).toBe(0);
    await publishing.publish(context, { formDefinitionId: newForm.id, workflowDefinitionId: newWorkflow.id, publishMode: 'FULL_PACKAGE' });
    expect((await forms.findById(newForm._id))!.status).toBe('PUBLISHED');
    expect((await workflows.findById(newWorkflow._id))!.status).toBe('PUBLISHED');
    expect(await connection.model('AuditLog').countDocuments({ action: 'DEFINITION_PACKAGE.PUBLISHED' })).toBe(1);
  });

  it.each([
    { id: 'TC-ENG-119', type: 'REQUESTER_DEPARTMENT_MANAGER' as const, available: true },
    { id: 'TC-ENG-120', type: 'REQUESTER_DEPARTMENT_MANAGER' as const, available: false },
    { id: 'TC-ENG-121', type: 'REQUESTER_PARENT_DEPARTMENT_MANAGER' as const, available: true },
    { id: 'TC-ENG-122', type: 'REQUESTER_PARENT_DEPARTMENT_MANAGER' as const, available: false },
  ])('$id: given a legacy snapshot without workUnitId and manager availability $available, then assign the historical manager or atomically reject startup', async ({ type, available }) => {
    const org = await organization();
    const manager = type === 'REQUESTER_DEPARTMENT_MANAGER' ? org.childManager : org.parentManager;
    if (!available) await connection.model('User').updateOne({ _id: manager.user._id }, { $set: { isActive: false } });
    const request = await draft(org, { startStepKey: 'REVIEW', steps: [{ stepKey: 'REVIEW', name: 'Historical manager approval', type: 'APPROVAL', assigneeRule: { type }, approvalMode: 'ANY', onNextStepKey: 'END' }, endStep] });
    expect(request.requesterSnapshot.workUnitId).toBeUndefined();
    if (available) {
      await expect(start(request.id)).resolves.toMatchObject({ state: 'AWAITING_APPROVAL', requestStatus: 'IN_PROGRESS' });
      const tasks = await connection.model('ApprovalTask').find({ requestId: request._id });
      expect(tasks).toHaveLength(1);
      expect(tasks[0].assigneeUserId.toString()).toBe(manager.user.id);
      expect(await connection.model('ApprovalHistory').countDocuments({ requestId: request._id, action: 'ASSIGNED' })).toBe(1);
    } else {
      await expect(start(request.id)).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'NO_APPROVER_FOUND' }) });
      expect(await connection.model('ApprovalTask').countDocuments({ requestId: request._id })).toBe(0);
      expect(await connection.model('ApprovalHistory').countDocuments({ requestId: request._id })).toBe(0);
      expect(await connection.model('Notification').countDocuments({ 'data.requestId': request.id })).toBe(0);
      expect(await connection.model('Request').findById(request._id)).toMatchObject({ status: 'DRAFT', historySequence: 0 });
    }
  });

  it('given a modern snapshot with workUnitId, then preserve the existing work-unit semantics of the legacy alias', async () => {
    const org = await organization();
    const request = await draft(org, { startStepKey: 'REVIEW', steps: [{ stepKey: 'REVIEW', name: 'Existing work-unit routing', type: 'APPROVAL', assigneeRule: { type: 'REQUESTER_DEPARTMENT_MANAGER' }, approvalMode: 'ANY', onNextStepKey: 'END' }, endStep] }, true);
    await start(request.id);
    const task = await connection.model('ApprovalTask').findOne({ requestId: request._id });
    expect(task!.assigneeUserId.toString()).toBe(org.parentManager.user.id);
  });

  it.each([10_000_000, 50_000_000])('TC-BUY-001: given purchase amount %i within the limit and an explicitly configured accountant notification step, then skip director approval, notify accounting and complete', async (amount) => {
    const org = await organization();
    const accountantRole = await connection.model('Role').create({ key: `ACCOUNTANT_${new Types.ObjectId()}`, name: 'QA accountant', nameNormalized: 'qa accountant', isActive: true, permissionKeys: [] });
    const accountant = await person(org.child._id, 'QA accountant', accountantRole._id);
    const request = await draft(org, { startStepKey: 'REGION', steps: [
      { stepKey: 'REGION', name: 'Regional manager approval', type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'SPECIFIC_USER', userIds: [org.childManager.user._id] }, onNextStepKey: 'LIMIT' },
      { stepKey: 'LIMIT', name: 'Purchase limit', type: 'CONDITION', condition: { source: 'FORM_FIELD', fieldKey: 'amount', operator: 'LESS_THAN_OR_EQUALS', value: 50_000_000 }, onTrueStepKey: 'ACCOUNTING', onFalseStepKey: 'DIRECTOR' },
      { stepKey: 'DIRECTOR', name: 'Director approval', type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'SPECIFIC_USER', userIds: [org.parentManager.user._id] }, onNextStepKey: 'ACCOUNTING' },
      { stepKey: 'ACCOUNTING', name: 'Notify accounting', type: 'ACTION', actionConfig: { actionType: 'SEND_NOTIFICATION', assigneeRule: { type: 'ROLE', roleIds: [accountantRole._id] } }, onNextStepKey: 'END' },
      endStep,
    ] });
    await connection.model('Request').updateOne({ _id: request._id }, { $set: { formData: { amount } } });
    await start(request.id);
    const task = await connection.model('ApprovalTask').findOne({ requestId: request._id, status: 'PENDING' });
    await approvals.approve(context, org.childManager.user.id, task!.id, undefined, ['APPROVALS.HANDLE']);
    expect(await connection.model('ApprovalTask').countDocuments({ requestId: request._id, stepKey: 'DIRECTOR' })).toBe(0);
    expect(await connection.model('Request').findById(request._id)).toMatchObject({ status: 'APPROVED' });
    expect(await connection.model('ApprovalHistory').findOne({ requestId: request._id, stepKey: 'ACCOUNTING', action: 'ACTION_EXECUTED' })).toMatchObject({ metadata: expect.objectContaining({ recipientCount: 1, actionType: 'SEND_NOTIFICATION' }) });
    expect(await connection.model('Notification').countDocuments({ recipientUserId: accountant.user._id, type: 'WORKFLOW', 'data.requestId': request.id })).toBe(1);
    await vi.waitFor(() => {
      expect(sentMail.filter((mail) => mail.toEmail === accountant.user.email && mail.type === 'WORKFLOW' && mail.requestNo === request.requestNo)).toHaveLength(1);
    }, { timeout: 3000 });
  });
});
