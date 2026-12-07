import { ConflictException } from '@nestjs/common';
import { Types, type ClientSession } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import type { RequestDocument } from '../requests/schemas/request.schema.js';
import { ConditionEvaluatorService } from './condition-evaluator.service.js';
import { WorkflowRuntimeService } from './workflow-runtime.service.js';

describe('WorkflowRuntimeService annual leave deduction on completion', () => {
  function createRuntime(
    employeesModel: Record<string, unknown>,
    assigneeResolver: Record<string, unknown> = {},
    requestsModel?: Record<string, unknown>,
  ) {
    const history = { record: vi.fn().mockResolvedValue(undefined) };
    const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
    const service = new WorkflowRuntimeService(
      {} as never,
      employeesModel as never,
      assigneeResolver as never,
      new ConditionEvaluatorService(),
      history as never,
      notifications as never,
      requestsModel as never,
    );
    return { service, history, notifications };
  }

  function makeRequest(overrides: Partial<RequestDocument> = {}): RequestDocument {
    return {
      _id: new Types.ObjectId(),
      requestNo: 'LEAVE-0001',
      status: 'IN_PROGRESS',
      currentStepRunNo: 1,
      requesterUserId: new Types.ObjectId(),
      requesterEmployeeId: new Types.ObjectId(),
      formData: { so_ngay_nghi: 2.5 },
      formSnapshot: {
        settings: {
          leaveDeduction: {
            enabled: true,
            fieldKey: 'so_ngay_nghi',
            allowNegative: false,
          },
        },
      },
      save: vi.fn().mockResolvedValue(undefined),
      markModified: vi.fn(),
      ...overrides,
    } as unknown as RequestDocument;
  }

  it('given an APPROVED end step with leaveDeduction enabled, when balance is sufficient, then employee annualLeaveDays is atomically decremented and recorded', async () => {
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ annualLeaveDays: 9.5 }),
        }),
      }),
    };
    const { service, history } = createRuntime(employees);
    const request = makeRequest();
    const session = {} as ClientSession;

    const outcome = await service.complete(
      request,
      { stepKey: 'END_APPROVED', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' } as never,
      session,
    );

    expect(outcome).toEqual({ state: 'COMPLETED', requestStatus: 'APPROVED' });
    expect(employees.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: request.requesterEmployeeId, annualLeaveDays: { $gte: 2.5 } },
      { $inc: { annualLeaveDays: -2.5 } },
      { session, returnDocument: 'after' },
    );
    expect(request.leaveDeductionApplied).toEqual(expect.objectContaining({
      fieldKey: 'so_ngay_nghi',
      days: 2.5,
    }));
    expect(history.record).toHaveBeenCalledWith(
      request,
      expect.objectContaining({
        metadata: expect.objectContaining({
          endResult: 'APPROVED',
          leaveDeductedDays: 2.5,
          remainingAnnualLeaveDays: 9.5,
        }),
      }),
      session,
    );
  });

  it('given insufficient employee balance when allowNegative is false, when APPROVED step completes, then ConflictException is thrown to roll back transaction', async () => {
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue(null),
        }),
      }),
    };
    const { service } = createRuntime(employees);
    const request = makeRequest();

    await expect(
      service.complete(
        request,
        { stepKey: 'END_APPROVED', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' } as never,
        {} as ClientSession,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(request.save).not.toHaveBeenCalled();
  });

  it('given insufficient employee balance when ACTION BALANCE_DEDUCT executes, then ConflictException with exact remaining days is thrown to roll back transaction', async () => {
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue(null),
        }),
      }),
      findById: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          session: vi.fn().mockReturnValue({
            lean: vi.fn().mockReturnValue({
              exec: vi.fn().mockResolvedValue({ annualLeaveDays: 1.5 }),
            }),
          }),
        }),
      }),
    };
    const { service } = createRuntime(employees);
    const request = makeRequest({
      formData: { so_ngay_nghi: 2.5 },
      workflowSnapshot: {
        startStepKey: 'ACTION_DEDUCT',
        steps: [
          {
            stepKey: 'ACTION_DEDUCT',
            name: 'Trừ quỹ ngày phép năm',
            type: 'ACTION',
            actionConfig: {
              actionType: 'BALANCE_DEDUCT',
              fieldKey: 'so_ngay_nghi',
            },
            onNextStepKey: 'END_APPROVED',
          },
          {
            stepKey: 'END_APPROVED',
            name: 'Đã phê duyệt',
            type: 'END',
            endResult: 'APPROVED',
          },
        ],
      },
    } as Partial<RequestDocument>);

    await expect(
      service.advance(request, 'ACTION_DEDUCT', {} as ClientSession),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'INSUFFICIENT_ANNUAL_LEAVE',
        message: 'Quỹ phép năm còn lại không đủ để trừ (còn 1.5 ngày).',
      });
      return true;
    });
    expect(request.save).not.toHaveBeenCalled();
  });

  it('given a workflow with BALANCE_DEDUCT and SEND_NOTIFICATION ACTION steps, when advanced to END_APPROVED, then leave is deducted once and notifications are dispatched', async () => {
    const recipientUserId = new Types.ObjectId();
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ annualLeaveDays: 7.5 }),
        }),
      }),
    };
    const assigneeResolver = {
      resolveNotificationRecipients: vi.fn().mockResolvedValue([
        { userId: recipientUserId, snapshot: { fullName: 'HR Admin' } },
      ]),
    };
    const { service, notifications } = createRuntime(employees, assigneeResolver);
    const request = makeRequest({
      requesterSnapshot: {
        employeeCode: 'EMP0001',
        fullName: 'Nguyen Van A',
        departmentId: new Types.ObjectId(),
        departmentName: 'Vận hành',
        positionId: new Types.ObjectId(),
        positionName: 'Nhân viên',
      },
      workflowSnapshot: {
        startStepKey: 'ACTION_DEDUCT',
        steps: [
          {
            stepKey: 'ACTION_DEDUCT',
            name: 'Trừ quỹ phép năm',
            type: 'ACTION',
            actionConfig: {
              actionType: 'BALANCE_DEDUCT',
              fieldKey: 'so_ngay_nghi',
              allowNegative: false,
            },
            onNextStepKey: 'ACTION_NOTIFY',
          },
          {
            stepKey: 'ACTION_NOTIFY',
            name: 'Thông báo HR',
            type: 'ACTION',
            actionConfig: {
              actionType: 'SEND_NOTIFICATION',
              assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false },
              notificationTitle: 'Có đơn nghỉ phép được duyệt',
            },
            onNextStepKey: 'END_APPROVED',
          },
          {
            stepKey: 'END_APPROVED',
            name: 'Đã duyệt',
            type: 'END',
            endResult: 'APPROVED',
          },
        ],
      },
    } as Partial<RequestDocument>);

    const result = await service.advance(request, 'ACTION_DEDUCT', {} as ClientSession);

    expect(result).toEqual({ state: 'COMPLETED', requestStatus: 'APPROVED' });
    // Even though formSnapshot.settings.leaveDeduction.enabled is true AND ACTION_DEDUCT ran,
    // findOneAndUpdate must only be called ONCE (preventing double deduction).
    expect(employees.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId,
        type: 'WORKFLOW',
        title: 'Có đơn nghỉ phép được duyệt',
      }),
      expect.anything(),
    );
  });

  it('given a request with leaveDeductionApplied from an earlier ACTION step, when workflow ends at REJECTED, then deducted leave is refunded', async () => {
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ annualLeaveDays: 12 }),
        }),
      }),
    };
    const { service } = createRuntime(employees);
    const request = makeRequest({
      leaveDeductionApplied: {
        fieldKey: 'so_ngay_nghi',
        days: 2.5,
        deductedAt: new Date(),
      },
    });
    const session = {} as ClientSession;

    const outcome = await service.complete(
      request,
      { stepKey: 'END_REJECTED', name: 'Từ chối', type: 'END', endResult: 'REJECTED' } as never,
      session,
    );

    expect(outcome).toEqual({ state: 'COMPLETED', requestStatus: 'REJECTED' });
    expect(employees.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: request.requesterEmployeeId },
      { $inc: { annualLeaveDays: 2.5 } },
      { session, returnDocument: 'after' },
    );
    expect(request.leaveDeductionApplied?.refundedAt).toBeInstanceOf(Date);
  });

  it('given an APPROVAL step routing via onNextStepKey to an APPROVAL_OUTCOME gateway, when approved or rejected, then request routes to matching END step', async () => {
    const history = { record: vi.fn().mockResolvedValue(undefined) };
    const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
    const service = new WorkflowRuntimeService(
      {} as never,
      {} as never,
      {} as never,
      new ConditionEvaluatorService(),
      history as never,
      notifications as never,
    );
    const snapshot = {
      startStepKey: 'APPROVAL_1',
      steps: [
        {
          stepKey: 'APPROVAL_1',
          name: 'Phê duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          allowSelfApproval: false,
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false },
          onNextStepKey: 'CONDITION_1',
        },
        {
          stepKey: 'CONDITION_1',
          name: 'Kết quả duyệt?',
          type: 'CONDITION',
          condition: { source: 'APPROVAL_OUTCOME', fieldKey: 'decision', operator: 'EQUALS', value: 'APPROVED' },
          onTrueStepKey: 'END_APPROVED',
          onFalseStepKey: 'END_REJECTED',
        },
        { stepKey: 'END_APPROVED', name: 'Đã phê duyệt', type: 'END', endResult: 'APPROVED' },
        { stepKey: 'END_REJECTED', name: 'Đã từ chối', type: 'END', endResult: 'REJECTED' },
      ],
    };
    const session = {} as ClientSession;

    const approvedReq = makeRequest({
      currentStepKey: 'APPROVAL_1',
      formSnapshot: {},
      workflowSnapshot: snapshot as never,
    });
    const approvedResult = await service.continueTransition(approvedReq, 'APPROVED', session);
    expect(approvedResult).toEqual({ state: 'COMPLETED', requestStatus: 'APPROVED' });

    const rejectedReq = makeRequest({
      currentStepKey: 'APPROVAL_1',
      formSnapshot: {},
      workflowSnapshot: snapshot as never,
    });
    const rejectedResult = await service.continueTransition(rejectedReq, 'REJECTED', session, {
      comment: 'Chưa đủ điều kiện duyệt',
      actorName: 'Quản lý A',
      decisionStepKey: 'APPROVAL_1',
    });
    expect(rejectedResult).toEqual({ state: 'COMPLETED', requestStatus: 'REJECTED' });
    expect(notifications.createPersonal).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'DECISION',
        data: expect.objectContaining({
          result: 'REJECTED',
          comment: 'Chưa đủ điều kiện duyệt',
          actorName: 'Quản lý A',
          decisionStepKey: 'APPROVAL_1',
        }),
      }),
      session,
    );
  });

  it('given SEND_NOTIFICATION with custom notificationMessage, when executed, then prepends [requestNo] if missing and records recipients via $addToSet', async () => {
    const recipientA = new Types.ObjectId();
    const recipientB = new Types.ObjectId();
    const requestsModel = {
      updateOne: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const assigneeResolver = {
      resolveNotificationRecipients: vi.fn().mockResolvedValue([
        { userId: recipientA, snapshot: { fullName: 'Kế toán A' } },
        { userId: recipientB, snapshot: { fullName: 'Kế toán B' } },
      ]),
    };
    const { service, notifications } = createRuntime({}, assigneeResolver, requestsModel);
    const session = {} as ClientSession;

    const reqWithoutCode = makeRequest({
      requestNo: 'MUA_SAM-000010',
      formSnapshot: {},
      requesterSnapshot: {
        employeeCode: 'EMP0001',
        fullName: 'Nguyen Van A',
        departmentId: new Types.ObjectId(),
        departmentName: 'Vận hành',
        positionId: new Types.ObjectId(),
        positionName: 'Nhân viên',
      } as never,
      workflowSnapshot: {
        startStepKey: 'ACTION_NOTIFY',
        steps: [
          {
            stepKey: 'ACTION_NOTIFY',
            name: 'Thông báo Kế toán',
            type: 'ACTION',
            actionConfig: {
              actionType: 'SEND_NOTIFICATION',
              assigneeRule: { type: 'ROLE', includeInactive: false, roleIds: [new Types.ObjectId()] },
              notificationTitle: 'Thanh toán đơn hàng',
              notificationMessage: 'Vui lòng kiểm tra chứng từ thanh toán.',
            },
            onNextStepKey: 'END_APPROVED',
          },
          { stepKey: 'END_APPROVED', name: 'Đã duyệt', type: 'END', endResult: 'APPROVED' },
        ],
      } as never,
    });

    await service.advance(reqWithoutCode, 'ACTION_NOTIFY', session);

    expect(requestsModel.updateOne).toHaveBeenCalledWith(
      { _id: reqWithoutCode._id },
      { $addToSet: { notifiedUserIds: { $each: [recipientA, recipientB] } } },
      { session },
    );
    expect(reqWithoutCode.notifiedUserIds).toEqual([recipientA, recipientB]);
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: recipientA,
        type: 'WORKFLOW',
        message: '[MUA_SAM-000010] Vui lòng kiểm tra chứng từ thanh toán.',
      }),
      session,
    );

    const reqWithCode = makeRequest({
      requestNo: 'MUA_SAM-000011',
      formSnapshot: {},
      requesterSnapshot: reqWithoutCode.requesterSnapshot,
      workflowSnapshot: {
        startStepKey: 'ACTION_NOTIFY',
        steps: [
          {
            stepKey: 'ACTION_NOTIFY',
            name: 'Thông báo Kế toán',
            type: 'ACTION',
            actionConfig: {
              actionType: 'SEND_NOTIFICATION',
              assigneeRule: { type: 'ROLE', includeInactive: false, roleIds: [new Types.ObjectId()] },
              notificationMessage: 'Phiếu mua_sam-000011 đã hoàn tất duyệt.',
            },
            onNextStepKey: 'END_APPROVED',
          },
          { stepKey: 'END_APPROVED', name: 'Đã duyệt', type: 'END', endResult: 'APPROVED' },
        ],
      } as never,
    });

    notifications.createPersonal.mockClear();
    await service.advance(reqWithCode, 'ACTION_NOTIFY', session);
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'WORKFLOW',
        message: 'Phiếu mua_sam-000011 đã hoàn tất duyệt.',
      }),
      session,
    );

    const defaultNotifyReq = makeRequest({
      requestNo: 'MUONTHIETBI-000006',
      title: 'Mượn thiết bị',
      formSnapshot: {},
      requesterSnapshot: {
        ...reqWithoutCode.requesterSnapshot,
        fullName: 'Trần Thanh Hải',
      } as never,
      workflowSnapshot: {
        startStepKey: 'ACTION_NOTIFY_DEFAULT',
        steps: [
          {
            stepKey: 'ACTION_NOTIFY_DEFAULT',
            name: 'Gửi thông báo tự động',
            type: 'ACTION',
            actionConfig: {
              actionType: 'SEND_NOTIFICATION',
              assigneeRule: { type: 'ROLE', includeInactive: false, roleIds: [new Types.ObjectId()] },
            },
            onNextStepKey: 'ACTION_NOTIFY_NAMED',
          },
          {
            stepKey: 'ACTION_NOTIFY_NAMED',
            name: 'Kế toán kiểm tra',
            type: 'ACTION',
            actionConfig: {
              actionType: 'SEND_NOTIFICATION',
              assigneeRule: { type: 'ROLE', includeInactive: false, roleIds: [new Types.ObjectId()] },
            },
            onNextStepKey: 'END_APPROVED',
          },
          { stepKey: 'END_APPROVED', name: 'Đã duyệt', type: 'END', endResult: 'APPROVED' },
        ],
      } as never,
    });

    notifications.createPersonal.mockClear();
    await service.advance(defaultNotifyReq, 'ACTION_NOTIFY_DEFAULT', session);
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'WORKFLOW',
        title: 'Thông báo theo dõi phiếu',
        message: 'Phiếu Mượn thiết bị (MUONTHIETBI-000006) của Trần Thanh Hải vừa được gửi thông tin đến bạn.',
      }),
      session,
    );
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'WORKFLOW',
        title: 'Thông báo theo dõi phiếu',
        message: 'Phiếu Mượn thiết bị (MUONTHIETBI-000006) của Trần Thanh Hải đã qua bước "Kế toán kiểm tra".',
      }),
      session,
    );
  });

  it('given linear Start -> Approval -> End(APPROVED) without rejection branch, when REJECTED, then completes directly as REJECTED without leave deduction and notifies rejection', async () => {
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ annualLeaveDays: 9.5 }),
        }),
      }),
    };
    const history = { record: vi.fn().mockResolvedValue(undefined) };
    const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
    const service = new WorkflowRuntimeService(
      {} as never,
      employees as never,
      {} as never,
      new ConditionEvaluatorService(),
      history as never,
      notifications as never,
    );
    const snapshot = {
      startStepKey: 'APPROVAL_1',
      steps: [
        {
          stepKey: 'APPROVAL_1',
          name: 'Quản lý duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false },
          onNextStepKey: 'END_APPROVED',
        },
        { stepKey: 'END_APPROVED', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' },
      ],
    };
    const session = {} as ClientSession;
    const request = makeRequest({
      title: 'Đơn xin nghỉ phép',
      requestNo: 'NGHI_PHEP-000001',
      currentStepKey: 'APPROVAL_1',
      workflowSnapshot: snapshot as never,
    });

    const outcome = await service.continueTransition(request, 'REJECTED', session, {
      comment: 'Không sắp xếp được nhân sự thay thế',
      actorName: 'Quản lý A',
      decisionStepKey: 'APPROVAL_1',
    });

    expect(outcome).toEqual({ state: 'COMPLETED', requestStatus: 'REJECTED' });
    expect(request.status).toBe('REJECTED');
    expect(employees.findOneAndUpdate).not.toHaveBeenCalled();
    expect(notifications.createPersonal).toHaveBeenCalledTimes(1);
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: request.requesterUserId,
        type: 'DECISION',
        title: 'Phiếu đã bị từ chối',
        message: 'Đơn xin nghỉ phép (NGHI_PHEP-000001) đã bị từ chối. Lý do: Không sắp xếp được nhân sự thay thế',
        data: expect.objectContaining({
          result: 'REJECTED',
          comment: 'Không sắp xếp được nhân sự thay thế',
          actorName: 'Quản lý A',
          decisionStepKey: 'APPROVAL_1',
        }),
      }),
      session,
    );
  });

  it('given linear Start -> Approval -> End(APPROVED), when APPROVED, then completes normally as APPROVED and deducts leave', async () => {
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ annualLeaveDays: 9.5 }),
        }),
      }),
    };
    const history = { record: vi.fn().mockResolvedValue(undefined) };
    const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
    const service = new WorkflowRuntimeService(
      {} as never,
      employees as never,
      {} as never,
      new ConditionEvaluatorService(),
      history as never,
      notifications as never,
    );
    const snapshot = {
      startStepKey: 'APPROVAL_1',
      steps: [
        {
          stepKey: 'APPROVAL_1',
          name: 'Quản lý duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false },
          onNextStepKey: 'END_APPROVED',
        },
        { stepKey: 'END_APPROVED', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' },
      ],
    };
    const session = {} as ClientSession;
    const request = makeRequest({
      title: 'Đơn xin nghỉ phép',
      requestNo: 'NGHI_PHEP-000002',
      currentStepKey: 'APPROVAL_1',
      workflowSnapshot: snapshot as never,
    });

    const outcome = await service.continueTransition(request, 'APPROVED', session);

    expect(outcome).toEqual({ state: 'COMPLETED', requestStatus: 'APPROVED' });
    expect(request.status).toBe('APPROVED');
    expect(employees.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'DECISION',
        title: 'Phiếu đã được phê duyệt',
        data: expect.objectContaining({ result: 'APPROVED' }),
      }),
      session,
    );
  });

  it('given Approval -> FORM_FIELD gateway -> next step, when REJECTED, then terminates immediately as REJECTED without evaluating form-field gateway', async () => {
    const tasks = { insertMany: vi.fn() };
    const employees = { findOneAndUpdate: vi.fn() };
    const history = { record: vi.fn().mockResolvedValue(undefined) };
    const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
    const service = new WorkflowRuntimeService(
      tasks as never,
      employees as never,
      {} as never,
      new ConditionEvaluatorService(),
      history as never,
      notifications as never,
    );
    const snapshot = {
      startStepKey: 'APPROVAL_1',
      steps: [
        {
          stepKey: 'APPROVAL_1',
          name: 'Trưởng phòng duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false },
          onNextStepKey: 'CONDITION_DAYS',
        },
        {
          stepKey: 'CONDITION_DAYS',
          name: 'Số ngày >= 3?',
          type: 'CONDITION',
          condition: { source: 'FORM_FIELD', fieldKey: 'so_ngay_nghi', operator: 'GREATER_THAN_OR_EQUALS', value: 3 },
          onTrueStepKey: 'APPROVAL_DIRECTOR',
          onFalseStepKey: 'END_APPROVED',
        },
        {
          stepKey: 'APPROVAL_DIRECTOR',
          name: 'Giám đốc duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'COMPANY_MANAGER', includeInactive: false },
          onNextStepKey: 'END_APPROVED',
        },
        { stepKey: 'END_APPROVED', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' },
      ],
    };
    const session = {} as ClientSession;
    const request = makeRequest({
      formData: { so_ngay_nghi: 4 },
      currentStepKey: 'APPROVAL_1',
      workflowSnapshot: snapshot as never,
    });

    const outcome = await service.continueTransition(request, 'REJECTED', session, {
      comment: 'Lý do chưa rõ ràng',
      actorName: 'Trưởng phòng B',
      decisionStepKey: 'APPROVAL_1',
    });

    expect(outcome).toEqual({ state: 'COMPLETED', requestStatus: 'REJECTED' });
    expect(request.status).toBe('REJECTED');
    expect(history.record).not.toHaveBeenCalledWith(
      request,
      expect.objectContaining({ action: 'CONDITION_EVALUATED' }),
      session,
    );
    expect(tasks.insertMany).not.toHaveBeenCalled();
    expect(employees.findOneAndUpdate).not.toHaveBeenCalled();
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'DECISION',
        title: 'Phiếu đã bị từ chối',
        message: 'Phiếu LEAVE-0001 đã bị từ chối. Lý do: Lý do chưa rõ ràng',
        data: expect.objectContaining({ result: 'REJECTED' }),
      }),
      session,
    );
  });

  it('given Approval -> APPROVAL_OUTCOME gateway with custom rejection branch, when REJECTED, then evaluates gateway and follows rejection branch on diagram', async () => {
    const recipientId = new Types.ObjectId();
    const requestsModel = {
      updateOne: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const assigneeResolver = {
      resolveNotificationRecipients: vi.fn().mockResolvedValue([
        { userId: recipientId, snapshot: { fullName: 'HR' } },
      ]),
    };
    const history = { record: vi.fn().mockResolvedValue(undefined) };
    const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
    const service = new WorkflowRuntimeService(
      {} as never,
      {} as never,
      assigneeResolver as never,
      new ConditionEvaluatorService(),
      history as never,
      notifications as never,
      requestsModel as never,
    );
    const snapshot = {
      startStepKey: 'APPROVAL_1',
      steps: [
        {
          stepKey: 'APPROVAL_1',
          name: 'Quản lý duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false },
          onNextStepKey: 'CONDITION_OUTCOME',
        },
        {
          stepKey: 'CONDITION_OUTCOME',
          name: 'Kết quả duyệt?',
          type: 'CONDITION',
          condition: { source: 'APPROVAL_OUTCOME', fieldKey: 'decision', operator: 'EQUALS', value: 'APPROVED' },
          onTrueStepKey: 'END_APPROVED',
          onFalseStepKey: 'ACTION_NOTIFY_REJECT',
        },
        {
          stepKey: 'ACTION_NOTIFY_REJECT',
          name: 'Báo HR phiếu bị từ chối',
          type: 'ACTION',
          actionConfig: {
            actionType: 'SEND_NOTIFICATION',
            assigneeRule: { type: 'ROLE', includeInactive: false, roleIds: [new Types.ObjectId()] },
            notificationMessage: 'Phiếu đã bị từ chối ở bước quản lý.',
          },
          onNextStepKey: 'END_REJECTED',
        },
        { stepKey: 'END_APPROVED', name: 'Đã phê duyệt', type: 'END', endResult: 'APPROVED' },
        { stepKey: 'END_REJECTED', name: 'Đã từ chối', type: 'END', endResult: 'REJECTED' },
      ],
    };
    const session = {} as ClientSession;
    const request = makeRequest({
      currentStepKey: 'APPROVAL_1',
      formSnapshot: {},
      workflowSnapshot: snapshot as never,
    });

    const outcome = await service.continueTransition(request, 'REJECTED', session, {
      comment: 'Không đạt yêu cầu',
      actorName: 'Quản lý A',
      decisionStepKey: 'APPROVAL_1',
    });

    expect(outcome).toEqual({ state: 'COMPLETED', requestStatus: 'REJECTED' });
    expect(history.record).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ stepKey: 'CONDITION_OUTCOME', action: 'CONDITION_EVALUATED' }),
      session,
    );
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({ recipientUserId: recipientId, type: 'WORKFLOW' }),
      session,
    );
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: request.requesterUserId,
        type: 'DECISION',
        title: 'Phiếu đã bị từ chối',
        data: expect.objectContaining({ result: 'REJECTED' }),
      }),
      session,
    );
  });

  it('given approval outcome gateway routing REJECTED to an END step whose endResult defaults to APPROVED, when continuing transition, then completes as REJECTED', async () => {
    const requestsModel = {
      updateOne: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const history = { record: vi.fn().mockResolvedValue(undefined) };
    const notifications = { createPersonal: vi.fn().mockResolvedValue(undefined) };
    const service = new WorkflowRuntimeService(
      {} as never,
      {} as never,
      {} as never,
      new ConditionEvaluatorService(),
      history as never,
      notifications as never,
      requestsModel as never,
    );
    const snapshot = {
      startStepKey: 'APPROVAL_1',
      steps: [
        {
          stepKey: 'APPROVAL_1',
          name: 'Quản lý duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER', includeInactive: false },
          onNextStepKey: 'CONDITION_OUTCOME',
        },
        {
          stepKey: 'CONDITION_OUTCOME',
          name: 'Kết quả duyệt?',
          type: 'CONDITION',
          condition: { source: 'APPROVAL_OUTCOME', fieldKey: 'decision', operator: 'EQUALS', value: 'APPROVED' },
          onTrueStepKey: 'END_APPROVED',
          onFalseStepKey: 'END_DEFAULT',
        },
        { stepKey: 'END_APPROVED', name: 'Kết thúc', type: 'END', endResult: 'APPROVED' },
        { stepKey: 'END_DEFAULT', name: 'Kết thúc 2', type: 'END', endResult: 'APPROVED' },
      ],
    };
    const session = {} as ClientSession;
    const request = makeRequest({
      currentStepKey: 'APPROVAL_1',
      formSnapshot: {},
      workflowSnapshot: snapshot as never,
    });

    const outcome = await service.continueTransition(request, 'REJECTED', session, {
      comment: 'Chưa đủ chứng từ',
      actorName: 'Quản lý A',
      decisionStepKey: 'APPROVAL_1',
    });

    expect(outcome).toEqual({ state: 'COMPLETED', requestStatus: 'REJECTED' });
    expect(history.record).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ stepKey: 'CONDITION_OUTCOME', action: 'CONDITION_EVALUATED' }),
      session,
    );
    expect(notifications.createPersonal).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: request.requesterUserId,
        type: 'DECISION',
        title: 'Phiếu đã bị từ chối',
      }),
      session,
    );
  });

  it('given a workflow containing BALANCE_DEDUCT behind a condition gateway and form leaveDeduction enabled, when non-annual leave bypasses BALANCE_DEDUCT to END_APPROVED, then END_APPROVED does not fall back to deducting annualLeaveDays', async () => {
    const employees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ annualLeaveDays: 0 }),
        }),
      }),
    };
    const { service } = createRuntime(employees);
    const snapshot = {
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
          name: 'Nghỉ phép năm?',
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
          actionConfig: {
            actionType: 'BALANCE_DEDUCT',
            fieldKey: 'so_ngay_nghi',
            allowNegative: false,
          },
          onNextStepKey: 'END_APPROVED',
        },
        { stepKey: 'END_APPROVED', name: 'Kết thúc', type: 'END', endResult: 'APPROVED' },
      ],
    };
    const unpaidRequest = makeRequest({
      currentStepKey: 'CONDITION_LEAVE_TYPE',
      formData: { loai_nghi_phep: 'KHONG_LUONG', so_ngay_nghi: 2 },
      workflowSnapshot: snapshot as never,
    });

    const unpaidOutcome = await service.advance(unpaidRequest, 'CONDITION_LEAVE_TYPE', {} as ClientSession);

    expect(unpaidOutcome).toEqual({ state: 'COMPLETED', requestStatus: 'APPROVED' });
    expect(employees.findOneAndUpdate).not.toHaveBeenCalled();
    expect(unpaidRequest.leaveDeductionApplied).toBeUndefined();

    const paidEmployees = {
      findOneAndUpdate: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ annualLeaveDays: 10 }),
        }),
      }),
    };
    const { service: paidRuntime } = createRuntime(paidEmployees);
    const paidRequest = makeRequest({
      currentStepKey: 'CONDITION_LEAVE_TYPE',
      formData: { loai_nghi_phep: 'PHEP_NAM', so_ngay_nghi: 2 },
      workflowSnapshot: snapshot as never,
    });

    const paidOutcome = await paidRuntime.advance(paidRequest, 'CONDITION_LEAVE_TYPE', {} as ClientSession);

    expect(paidOutcome).toEqual({ state: 'COMPLETED', requestStatus: 'APPROVED' });
    expect(paidEmployees.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(paidRequest.leaveDeductionApplied).toEqual(expect.objectContaining({
      fieldKey: 'so_ngay_nghi',
      days: 2,
    }));
  });
});
