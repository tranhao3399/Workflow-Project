import { Types, type ClientSession } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { DynamicFormValidatorService } from '../form-definitions/dynamic-form-validator.service.js';
import { RequestSnapshotFactory } from './request-snapshot.factory.js';
import { RequestsService } from './requests.service.js';
import { WorkflowRuntimeService } from '../workflow-runtime/workflow-runtime.service.js';
import { ConditionEvaluatorService } from '../workflow-runtime/condition-evaluator.service.js';
import type { RequestDocument } from './schemas/request.schema.js';
import type { ResubmissionNotificationContext } from '../workflow-runtime/workflow-runtime.types.js';
import type { CreatePersonalNotificationInput } from '../notifications/notifications.service.js';

function setup(kind: string, oldDays: number, nextDays: number, balance: number) {
  const userId = new Types.ObjectId();
  const request = {
    _id: new Types.ObjectId(), formDefinitionId: new Types.ObjectId(), workflowDefinitionId: new Types.ObjectId(),
    requesterUserId: userId, requesterEmployeeId: new Types.ObjectId(), requesterSnapshot: { fullName: 'Nhân viên' },
    requestNo: 'LEAVE-0001', title: 'Nghỉ phép', status: 'REVISION_REQUESTED', revisionRound: 0,
    currentStepKey: 'KIND', currentStepRunNo: 1, formData: { kind, days: nextDays },
    revisionRoutingData: { kind },
    formSnapshot: {
      fields: [
        { key: 'kind', label: 'Loại nghỉ', type: 'SELECT', required: true, order: 1, options: [
          { value: 'ANNUAL', label: 'Phép năm', order: 1, isActive: true },
          { value: 'UNPAID', label: 'Không hưởng lương', order: 2, isActive: true },
        ] },
        { key: 'days', label: 'Số ngày', type: 'NUMBER', required: true, order: 2 },
      ], settings: {},
    },
    workflowSnapshot: { startStepKey: 'KIND', steps: [
      { stepKey: 'KIND', type: 'CONDITION', condition: { source: 'FORM_FIELD', fieldKey: 'kind', operator: 'EQUALS', value: 'ANNUAL' }, onTrueStepKey: 'DEDUCT', onFalseStepKey: 'REVIEW' },
      { stepKey: 'DEDUCT', type: 'ACTION', actionConfig: { actionType: 'BALANCE_DEDUCT', fieldKey: 'days' }, onNextStepKey: 'REVIEW' },
      { stepKey: 'REVIEW', type: 'APPROVAL', onNextStepKey: 'END', onRevisionStepKey: 'KIND' },
      { stepKey: 'END', type: 'END', endResult: 'APPROVED' },
    ] },
    leaveDeductionApplied: { fieldKey: 'days', days: oldDays, deductedAt: new Date(), refundedAt: undefined as Date | undefined },
    markModified: vi.fn(), save: vi.fn().mockResolvedValue(undefined),
  };
  const session = { withTransaction: vi.fn(async (work) => work()), endSession: vi.fn() };
  const query = { select: vi.fn().mockReturnThis(), session: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue([]) };
  const employees = { findOneAndUpdate: vi.fn().mockReturnValue({ select: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue({ annualLeaveDays: balance }) }) };
  const runtime = { advance: vi.fn().mockResolvedValue({ currentStepKey: 'REVIEW', stepRunNo: 2 }) };
  const tasks = { find: vi.fn().mockReturnValue(query) };
  const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
  const validator = new DynamicFormValidatorService();
  const service = new RequestsService(
    { startSession: vi.fn().mockResolvedValue(session) } as never, {} as never, {} as never, {} as never,
    tasks as never, employees as never, validator,
    { assertRequestFileReferencesValid: vi.fn() } as never, runtime as never,
    { record: vi.fn() } as never, { record: vi.fn() } as never, notifications as never,
    { findOne: vi.fn().mockResolvedValue({ id: request._id.toString(), status: 'IN_PROGRESS' }) } as never,
    { ownedRequest: vi.fn().mockResolvedValue(request) } as never,
    { resolve: vi.fn().mockResolvedValue({ employeeId: request.requesterEmployeeId, requesterSnapshot: request.requesterSnapshot, autoFillProfile: { annualLeaveDays: balance, availableAnnualLeaveDays: balance } }) } as never,
    new RequestSnapshotFactory(validator), {} as never, {} as never,
    {} as never,
  );
  return { service, request, userId, employees, runtime, session, tasks, notifications };
}

describe('Resubmission notification orchestration with the real workflow runtime', () => {
  function fixture(mode: 'same' | 'restart' | 'new-assignee' | 'multiple') {
    const base = setup('UNPAID', 0, 3, 7);
    const first = new Types.ObjectId();
    const second = new Types.ObjectId();
    const key = mode === 'restart' ? 'FIRST' : 'REVIEW';
    const oldActors = mode === 'restart' ? [second] : [first];
    const assignees = mode === 'multiple' ? [first, second] : mode === 'new-assignee' ? [second] : [first];
    Object.assign(base.request, { currentStepKey: key, revisionRoutingData: undefined, workflowSnapshot: {
      startStepKey: key,
      steps: [
        { stepKey: key, name: 'Bước xử lý tiếp theo', type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'SPECIFIC_USER', userIds: assignees, includeInactive: false }, onNextStepKey: 'END' },
        { stepKey: 'END', name: 'End', type: 'END', endResult: 'APPROVED' },
      ],
    } });
    const tasks: Array<{ _id: Types.ObjectId; assigneeUserId: Types.ObjectId; stepKey: string; status: string }> = [];
    const writes = { insertMany: vi.fn(async (documents: Array<{ assigneeUserId: Types.ObjectId; stepKey: string; status: string }>) => {
      const inserted = documents.map(document => ({ ...document, _id: new Types.ObjectId() }));
      tasks.push(...inserted);
      return inserted;
    }) };
    base.tasks.find.mockImplementation(filter => ({
      select: vi.fn().mockReturnThis(), session: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(filter.status === 'REVISION_REQUESTED' ? [...oldActors, ...oldActors].map(assigneeUserId => ({ assigneeUserId })) : tasks.filter(task => filter._id.$in.includes(task._id.toString()))),
    }));
    const realRuntime = new WorkflowRuntimeService(writes as never, {} as never, {
      resolve: vi.fn().mockResolvedValue(assignees.map(userId => ({ userId, employeeId: new Types.ObjectId(), snapshot: { fullName: 'Reviewer' } }))),
    } as never, new ConditionEvaluatorService(), { record: vi.fn() } as never, base.notifications as never);
    base.runtime.advance.mockImplementation((request: RequestDocument, stepKey: string, session: ClientSession, context?: ResubmissionNotificationContext) => realRuntime.advance(request, stepKey, session, context));
    const events = () => base.notifications.createPersonal.mock.calls.map(call => call[0] as CreatePersonalNotificationInput);
    return { ...base, first, second, key, events };
  }

  it.each(['same', 'restart', 'new-assignee', 'multiple'] as const)('given %s routing, when resubmitting, then emits exactly one appropriate event per recipient', async mode => {
    const context = fixture(mode);
    await context.service.resubmit({} as never, context.userId.toString(), context.request._id.toString());
    const events = context.events();
    expect(events).toHaveLength(mode === 'same' ? 1 : 2);
    expect(new Set(events.map(event => event.recipientUserId.toString())).size).toBe(events.length);
    for (const event of events) {
      if (event.recipientUserId.toString() === context.first.toString() && (mode === 'same' || mode === 'multiple')) {
        expect(event).toMatchObject({ type: 'APPROVAL', title: 'Phiếu đã được bổ sung và gửi lại', data: { action: 'RESUBMITTED_FOR_APPROVAL', revisionRound: 1 } });
        expect(event.message).toContain('Nhân viên');
        expect(event.message).toContain('Bước xử lý tiếp theo');
        expect(event.link).toContain(`taskId=${event.resource!.id}`);
      } else if (event.type === 'REVISION') {
        expect(event).toMatchObject({ title: 'Phiếu đã được gửi lại', resource: { type: 'REQUEST' }, data: { action: 'RESUBMITTED', revisionRound: 1 } });
        expect(event.message).toContain('Phiếu đang chờ xử lý tại bước Bước xử lý tiếp theo.');
        expect(event.message).toContain('không cần phê duyệt ở lượt này');
        expect(event.link).not.toContain('taskId');
      } else {
        expect(event).toMatchObject({ type: 'APPROVAL', title: 'Bạn có phiếu cần phê duyệt', resource: { type: 'APPROVAL_TASK' } });
      }
    }
    expect(context.request.currentStepKey).toBe(context.key);
    expect(context.tasks.find).toHaveBeenCalledWith(expect.objectContaining({ revisionRound: 0, status: 'REVISION_REQUESTED' }));
  });

  it('given repeated revisions, when resubmitting again, then preserves prior events and uses different task and dedupe identities', async () => {
    const context = fixture('same');
    await context.service.resubmit({} as never, context.userId.toString(), context.request._id.toString());
    const first = context.events()[0];
    const snapshot = JSON.stringify(first);
    context.request.status = 'REVISION_REQUESTED';
    await context.service.resubmit({} as never, context.userId.toString(), context.request._id.toString());
    const second = context.events()[1];
    expect(second.data?.revisionRound).toBe(2);
    expect(second.dedupeKey).not.toBe(first.dedupeKey);
    expect(second.resource?.id.toString()).not.toBe(first.resource?.id.toString());
    expect(JSON.stringify(first)).toBe(snapshot);
    expect(context.events()).toHaveLength(2);
  });
});

describe('RequestsService resubmission after leave deduction', () => {
  it('given unchanged routing data and a configured approval resume step, when resubmitting, then preserve that step', async () => {
    const { service, request, userId, runtime, session } = setup('ANNUAL', 3, 3, 7);
    request.currentStepKey = 'REVIEW';
    await service.resubmit({} as never, userId.toString(), request._id.toString());
    expect(runtime.advance).toHaveBeenCalledWith(request, 'REVIEW', session, expect.objectContaining({ revisionRound: 1, resubmittedAt: expect.any(Date), revisionActorUserIds: expect.any(Set) }));
  });

  it('given a change from unpaid to annual leave at a later approval, when resubmitting, then restart at the condition before deduction', async () => {
    const { service, request, userId, runtime, session } = setup('ANNUAL', 0, 3, 10);
    request.currentStepKey = 'REVIEW';
    request.revisionRoutingData = { kind: 'UNPAID' };
    await service.resubmit({} as never, userId.toString(), request._id.toString());
    expect(runtime.advance).toHaveBeenCalledWith(request, 'KIND', session, expect.objectContaining({ revisionRound: 1, resubmittedAt: expect.any(Date), revisionActorUserIds: expect.any(Set) }));
  });
  it.each([
    { nextDays: 8, balance: 2, adjustment: 0 },
    { nextDays: 9, balance: 2, adjustment: -1 },
    { nextDays: 3, balance: 2, adjustment: 5 },
  ])('given 8 days already deducted and balance $balance, when resubmitting $nextDays days, then adjust the balance by $adjustment', async ({ nextDays, balance, adjustment }) => {
    const { service, request, userId, employees, runtime, session } = setup('ANNUAL', 8, nextDays, balance);
    await service.resubmit({} as never, userId.toString(), request._id.toString());
    if (adjustment === 0) expect(employees.findOneAndUpdate).not.toHaveBeenCalled();
    else expect(employees.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: request.requesterEmployeeId }),
      { $inc: { annualLeaveDays: adjustment } }, expect.objectContaining({ session }),
    );
    expect(request.leaveDeductionApplied.days).toBe(nextDays);
    expect(runtime.advance).toHaveBeenCalledWith(request, 'KIND', session, expect.objectContaining({ revisionRound: 1, resubmittedAt: expect.any(Date), revisionActorUserIds: expect.any(Set) }));
  });

  it('given 8 days deducted and 2 remaining, when increasing to 11 days, then reject before adjusting balance or advancing workflow', async () => {
    const { service, request, userId, employees, runtime } = setup('ANNUAL', 8, 11, 2);
    await expect(service.resubmit({} as never, userId.toString(), request._id.toString())).rejects.toMatchObject({ status: 409 });
    expect(employees.findOneAndUpdate).not.toHaveBeenCalled();
    expect(runtime.advance).not.toHaveBeenCalled();
  });

  it('given 3 days already deducted, when changing to 5 unpaid days, then refund exactly 3 days and mark the deduction as refunded', async () => {
    const { service, request, userId, employees, session } = setup('UNPAID', 3, 5, 7);
    await service.resubmit({} as never, userId.toString(), request._id.toString());
    expect(employees.findOneAndUpdate).toHaveBeenCalledExactlyOnceWith(
      { _id: request.requesterEmployeeId }, { $inc: { annualLeaveDays: 3 } }, expect.objectContaining({ session }),
    );
    expect(request.leaveDeductionApplied.days).toBe(3);
    expect(request.leaveDeductionApplied.refundedAt).toBeInstanceOf(Date);
  });

  it('given a previous refund, when resubmitting unpaid leave again, then never refund twice', async () => {
    const { service, request, userId, employees } = setup('UNPAID', 3, 5, 10);
    request.leaveDeductionApplied.refundedAt = new Date();
    await service.resubmit({} as never, userId.toString(), request._id.toString());
    expect(employees.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
