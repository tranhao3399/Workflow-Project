import { ConflictException } from '@nestjs/common';
import { Types, type ClientSession } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { RequestsService } from './requests.service.js';

describe('RequestsService leave balance guard and void refund', () => {
  function createServiceWithTransaction({
    requestDoc,
    actorProfile,
    formDoc,
    employeeUpdateResult,
  }: {
    requestDoc?: Record<string, unknown>;
    actorProfile?: Record<string, unknown>;
    formDoc?: Record<string, unknown>;
    employeeUpdateResult?: Record<string, unknown> | null;
  }) {
    const session = {
      withTransaction: vi.fn(async (work: () => Promise<void>) => {
        await work();
      }),
      endSession: vi.fn().mockResolvedValue(undefined),
    };
    const connection = { startSession: vi.fn().mockResolvedValue(session) };
    const requests = {
      findById: vi.fn().mockReturnValue({
        session: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue(requestDoc ?? null),
        }),
      }),
    };
    const forms = {
      findOne: vi.fn().mockReturnValue({
        session: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue(formDoc ?? null),
        }),
      }),
    };
    const workflows = {
      findOne: vi.fn().mockReturnValue({
        session: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ _id: new Types.ObjectId(), status: 'PUBLISHED', version: 1 }),
        }),
      }),
    };
    const tasks = {
      updateMany: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ modifiedCount: 0 }),
      }),
      find: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          session: vi.fn().mockReturnValue({
            lean: vi.fn().mockReturnValue({
              exec: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      }),
    };
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue(employeeUpdateResult ?? { annualLeaveDays: 12 }),
        }),
      }),
    };
    const actorContext = {
      resolve: vi.fn().mockResolvedValue({
        userId: new Types.ObjectId(),
        employeeId: new Types.ObjectId(),
        requesterSnapshot: { employeeCode: 'NV001', fullName: 'Nguyễn A' },
        autoFillProfile: actorProfile ?? {},
      }),
    };
    const accessPolicy = {
      ownedRequest: vi.fn().mockResolvedValue(requestDoc),
      isVoidable: vi.fn().mockReturnValue(true),
    };
    const dynamicFormValidator = {
      assertFormDataValid: vi.fn(),
    };
    const files = {
      assertRequestFileReferencesValid: vi.fn().mockResolvedValue(undefined),
    };
    const workflowHistory = { record: vi.fn().mockResolvedValue(undefined) };
    const auditLogs = { record: vi.fn().mockResolvedValue(undefined) };
    const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
    const queryService = {
      findOne: vi.fn().mockResolvedValue({ id: 'req-id', status: 'VOIDED' }),
      listApprovalParticipants: vi.fn(),
      assertActorCanAccessForm: vi.fn().mockResolvedValue(undefined),
    };

    const service = new RequestsService(
      connection as never,
      requests as never,
      forms as never,
      workflows as never,
      tasks as never,
      employees as never,
      dynamicFormValidator as never,
      files as never,
      {} as never,
      workflowHistory as never,
      auditLogs as never,
      notifications as never,
      queryService as never,
      accessPolicy as never,
      actorContext as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, employees, workflowHistory, session: session as unknown as ClientSession };
  }

  it('given availableAnnualLeaveDays smaller than requested days, when submitting request, then INSUFFICIENT_ANNUAL_LEAVE conflict is thrown', async () => {
    const requestDoc = {
      _id: new Types.ObjectId(),
      requestNo: 'LEAVE-0002',
      status: 'DRAFT',
      formDefinitionId: new Types.ObjectId(),
      workflowDefinitionId: new Types.ObjectId(),
      formData: { so_ngay_nghi: 5 },
      markModified: vi.fn(),
    };
    const formDoc = {
      _id: requestDoc.formDefinitionId,
      status: 'PUBLISHED',
      fields: [{ key: 'so_ngay_nghi', label: 'Số ngày nghỉ', type: 'NUMBER', required: true, order: 10 }],
      settings: { leaveDeduction: { enabled: true, fieldKey: 'so_ngay_nghi', allowNegative: false } },
    };
    const { service } = createServiceWithTransaction({
      requestDoc,
      formDoc,
      actorProfile: {
        annualLeaveDays: 10,
        pendingHeldLeaveDays: 6,
        availableAnnualLeaveDays: 4,
      },
    });
    vi.spyOn(service as unknown as { publishedPackage(): Promise<unknown> }, 'publishedPackage').mockResolvedValue({
      form: formDoc,
      workflow: { _id: requestDoc.workflowDefinitionId, status: 'PUBLISHED', version: 1 },
    } as never);

    await expect(
      service.submit({} as never, new Types.ObjectId().toString(), requestDoc._id.toString()),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('given availableAnnualLeaveDays smaller than requested days configured via BPMN BALANCE_DEDUCT action, when submitting request, then INSUFFICIENT_ANNUAL_LEAVE conflict with remaining balance is thrown', async () => {
    const requestDoc = {
      _id: new Types.ObjectId(),
      requestNo: 'LEAVE-0002B',
      status: 'DRAFT',
      formDefinitionId: new Types.ObjectId(),
      workflowDefinitionId: new Types.ObjectId(),
      formData: { so_ngay_nghi: 5 },
      markModified: vi.fn(),
    };
    const formDoc = {
      _id: requestDoc.formDefinitionId,
      status: 'PUBLISHED',
      fields: [{ key: 'so_ngay_nghi', label: 'Số ngày nghỉ', type: 'NUMBER', required: true, order: 10 }],
      settings: {},
    };
    const { service } = createServiceWithTransaction({
      requestDoc,
      formDoc,
      actorProfile: {
        annualLeaveDays: 10,
        pendingHeldLeaveDays: 7,
        availableAnnualLeaveDays: 3,
      },
    });
    vi.spyOn(service as unknown as { publishedPackage(): Promise<unknown> }, 'publishedPackage').mockResolvedValue({
      form: formDoc,
      workflow: {
        _id: requestDoc.workflowDefinitionId,
        status: 'PUBLISHED',
        version: 1,
        steps: [
          {
            stepKey: 'ACTION_1',
            name: 'Trừ quỹ ngày phép năm',
            type: 'ACTION',
            actionConfig: { actionType: 'BALANCE_DEDUCT', fieldKey: 'so_ngay_nghi' },
            onNextStepKey: 'END_APPROVED',
          },
        ],
      },
    } as never);

    await expect(
      service.submit({} as never, new Types.ObjectId().toString(), requestDoc._id.toString()),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'INSUFFICIENT_ANNUAL_LEAVE',
        message: 'Quỹ phép năm còn lại không đủ để trừ (còn 3 ngày).',
      });
      return true;
    });
  });

  it('given create with submit=true and empty permissionKeys, when created, then draft creation and runtime start run inside a single transaction without requiring REQUESTS.MANAGE_OWN', async () => {
    const formId = new Types.ObjectId();
    const workflowId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const formDoc = {
      _id: formId,
      code: 'LEAVE',
      name: 'Đơn xin nghỉ phép',
      version: 1,
      status: 'PUBLISHED',
      fields: [],
      settings: {},
    };
    const session = {
      withTransaction: vi.fn(async (work: () => Promise<void>) => {
        await work();
      }),
      endSession: vi.fn().mockResolvedValue(undefined),
    };
    const createdDoc = {
      _id: requestId,
      requestNo: 'LEAVE-0009',
      title: 'Nghỉ phép',
      formDefinitionId: formId,
      workflowDefinitionId: workflowId,
      status: 'DRAFT',
      formData: {},
      markModified: vi.fn(),
    };
    const runtime = { start: vi.fn().mockResolvedValue(undefined) };
    const workflowHistory = { record: vi.fn().mockResolvedValue(undefined) };
    const queryService = {
      isMyRequestsModuleEnabled: vi.fn().mockResolvedValue(true),
      assertActorCanAccessForm: vi.fn().mockResolvedValue(undefined),
      findOne: vi.fn().mockResolvedValue({ id: requestId.toString(), status: 'IN_PROGRESS' }),
    };
    const service = new RequestsService(
      { startSession: vi.fn().mockResolvedValue(session) } as never,
      { create: vi.fn().mockResolvedValue([createdDoc]) } as never,
      { findOne: vi.fn().mockReturnValue({ session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(formDoc) }) }) } as never,
      { findOne: vi.fn().mockReturnValue({ session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ _id: workflowId, version: 1, status: 'PUBLISHED', startStepKey: 'A1', steps: [] }) }) }) } as never,
      {} as never,
      {} as never,
      { assertFormDataValid: vi.fn() } as never,
      { assertRequestFileReferencesValid: vi.fn().mockResolvedValue(undefined) } as never,
      runtime as never,
      workflowHistory as never,
      { record: vi.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      queryService as never,
      {} as never,
      { resolve: vi.fn().mockResolvedValue({ userId: new Types.ObjectId(), employeeId: new Types.ObjectId(), requesterSnapshot: { fullName: 'NV A' }, autoFillProfile: {} }) } as never,
      { createFormSnapshot: vi.fn().mockReturnValue({ fields: [] }), createWorkflowSnapshot: vi.fn().mockReturnValue({ steps: [] }) } as never,
      {} as never,
      { next: vi.fn().mockResolvedValue('LEAVE-0009') } as never,
      {} as never,
    );
    vi.spyOn(service as unknown as { lockPublishedPackage(): Promise<unknown> }, 'lockPublishedPackage').mockResolvedValue(undefined as never);

    const result = await service.create(
      {} as never,
      new Types.ObjectId().toString(),
      { formDefinitionId: formId.toString(), title: 'Nghỉ phép', submit: true },
      [],
    );

    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(runtime.start).toHaveBeenCalledWith(createdDoc, session);
    expect(workflowHistory.record).toHaveBeenCalledTimes(1);
    expect(workflowHistory.record).toHaveBeenCalledWith(
      createdDoc,
      expect.objectContaining({ action: 'SUBMITTED', metadata: { createdOnSubmit: true } }),
      session,
    );
    expect(result).toEqual({ id: requestId.toString(), status: 'IN_PROGRESS' });
  });

  it('given zero annual leave and gateway branching before BALANCE_DEDUCT, when submitting non-annual leave vs annual leave, then non-annual succeeds while annual leave throws INSUFFICIENT_ANNUAL_LEAVE', async () => {
    const workflow = {
      _id: new Types.ObjectId(),
      status: 'PUBLISHED',
      version: 1,
      startStepKey: 'APPROVAL_1',
      steps: [
        {
          stepKey: 'APPROVAL_1',
          name: 'Quản lý phê duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false },
          onNextStepKey: 'CONDITION_LEAVE_TYPE',
        },
        {
          stepKey: 'CONDITION_LEAVE_TYPE',
          name: 'Loại nghỉ phép năm?',
          type: 'CONDITION',
          condition: {
            source: 'FORM_FIELD',
            fieldKey: 'loai_nghi_phep',
            operator: 'EQUALS',
            value: 'PHEP_NAM',
          },
          onTrueStepKey: 'ACTION_DEDUCT',
          onFalseStepKey: 'END_APPROVED',
        },
        {
          stepKey: 'ACTION_DEDUCT',
          name: 'Trừ quỹ ngày phép năm',
          type: 'ACTION',
          actionConfig: { actionType: 'BALANCE_DEDUCT', fieldKey: 'so_ngay_nghi' },
          onNextStepKey: 'END_APPROVED',
        },
        { stepKey: 'END_APPROVED', name: 'Kết thúc', type: 'END', endResult: 'APPROVED' },
      ],
    };

    const formId = new Types.ObjectId();
    const formDoc = {
      _id: formId,
      status: 'PUBLISHED',
      fields: [
        { key: 'loai_nghi_phep', label: 'Loại hình nghỉ', type: 'SELECT', required: true, order: 10 },
        { key: 'so_ngay_nghi', label: 'Số ngày nghỉ', type: 'NUMBER', required: true, order: 20 },
      ],
      settings: { leaveDeduction: { enabled: true, fieldKey: 'so_ngay_nghi', allowNegative: false } },
    };

    const session = {
      withTransaction: vi.fn(async (work: () => Promise<void>) => {
        await work();
      }),
      endSession: vi.fn().mockResolvedValue(undefined),
    };
    const unpaidRequestDoc = {
      _id: new Types.ObjectId(),
      requestNo: 'LEAVE-0010',
      title: 'Nghỉ việc riêng',
      status: 'DRAFT',
      formDefinitionId: formId,
      workflowDefinitionId: workflow._id,
      formData: { loai_nghi_phep: 'VIEC_RIENG', so_ngay_nghi: 2 },
      markModified: vi.fn(),
    };
    const runtime = { start: vi.fn().mockResolvedValue(undefined) };
    const queryService = {
      findOne: vi.fn().mockResolvedValue({ id: unpaidRequestDoc._id.toString(), status: 'IN_PROGRESS' }),
      listApprovalParticipants: vi.fn(),
      assertActorCanAccessForm: vi.fn().mockResolvedValue(undefined),
    };
    const service = new RequestsService(
      { startSession: vi.fn().mockResolvedValue(session) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { assertFormDataValid: vi.fn() } as never,
      { assertRequestFileReferencesValid: vi.fn().mockResolvedValue(undefined) } as never,
      runtime as never,
      { record: vi.fn().mockResolvedValue(undefined) } as never,
      { record: vi.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      queryService as never,
      { ownedRequest: vi.fn().mockResolvedValue(unpaidRequestDoc) } as never,
      {
        resolve: vi.fn().mockResolvedValue({
          userId: new Types.ObjectId(),
          employeeId: new Types.ObjectId(),
          requesterSnapshot: { employeeCode: 'NV001', fullName: 'Nguyễn A' },
          autoFillProfile: {
            annualLeaveDays: 0,
            pendingHeldLeaveDays: 0,
            availableAnnualLeaveDays: 0,
          },
        }),
      } as never,
      {
        createFormSnapshot: vi.fn().mockReturnValue(formDoc),
        createWorkflowSnapshot: vi.fn().mockReturnValue(workflow),
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    vi.spyOn(service as unknown as { publishedPackage(): Promise<unknown> }, 'publishedPackage').mockResolvedValue({
      form: formDoc,
      workflow,
    } as never);

    const submitResult = await service.submit(
      {} as never,
      new Types.ObjectId().toString(),
      unpaidRequestDoc._id.toString(),
    );
    expect(submitResult).toEqual({ id: unpaidRequestDoc._id.toString(), status: 'IN_PROGRESS' });
    expect(runtime.start).toHaveBeenCalledWith(unpaidRequestDoc, session);

    unpaidRequestDoc.status = 'DRAFT';
    unpaidRequestDoc.formData = { loai_nghi_phep: 'PHEP_NAM', so_ngay_nghi: 2 };
    await expect(
      service.submit({} as never, new Types.ObjectId().toString(), unpaidRequestDoc._id.toString()),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'INSUFFICIENT_ANNUAL_LEAVE',
        message: 'Quỹ phép năm còn lại không đủ để trừ (còn 0 ngày).',
      });
      return true;
    });
  });
});
