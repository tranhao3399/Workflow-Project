import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { DynamicFormValidatorService } from '../form-definitions/dynamic-form-validator.service.js';
import { RequestSnapshotFactory } from './request-snapshot.factory.js';
import { RequestsService } from './requests.service.js';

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
    markModified: vi.fn(),
  };
  const session = { withTransaction: vi.fn(async (work) => work()), endSession: vi.fn() };
  const query = { select: vi.fn().mockReturnThis(), session: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue([]) };
  const employees = { findOneAndUpdate: vi.fn().mockReturnValue({ select: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue({ annualLeaveDays: balance }) }) };
  const runtime = { advance: vi.fn().mockResolvedValue({ currentStepKey: 'REVIEW', stepRunNo: 2 }) };
  const validator = new DynamicFormValidatorService();
  const service = new RequestsService(
    { startSession: vi.fn().mockResolvedValue(session) } as never, {} as never, {} as never, {} as never,
    { find: vi.fn().mockReturnValue(query) } as never, employees as never, validator,
    { assertRequestFileReferencesValid: vi.fn() } as never, runtime as never,
    { record: vi.fn() } as never, { record: vi.fn() } as never, { createPersonal: vi.fn() } as never,
    { findOne: vi.fn().mockResolvedValue({ id: request._id.toString(), status: 'IN_PROGRESS' }) } as never,
    { ownedRequest: vi.fn().mockResolvedValue(request) } as never,
    { resolve: vi.fn().mockResolvedValue({ requesterSnapshot: request.requesterSnapshot, autoFillProfile: { annualLeaveDays: balance, availableAnnualLeaveDays: balance } }) } as never,
    new RequestSnapshotFactory(validator), {} as never, {} as never,
  );
  return { service, request, userId, employees, runtime, session };
}

describe('RequestsService resubmission after leave deduction', () => {
  it('given unchanged routing data and a configured approval resume step, when resubmitting, then preserve that step', async () => {
    const { service, request, userId, runtime, session } = setup('ANNUAL', 3, 3, 7);
    request.currentStepKey = 'REVIEW';
    await service.resubmit({} as never, userId.toString(), request._id.toString());
    expect(runtime.advance).toHaveBeenCalledWith(request, 'REVIEW', session);
  });

  it('given a change from unpaid to annual leave at a later approval, when resubmitting, then restart at the condition before deduction', async () => {
    const { service, request, userId, runtime, session } = setup('ANNUAL', 0, 3, 10);
    request.currentStepKey = 'REVIEW';
    request.revisionRoutingData = { kind: 'UNPAID' };
    await service.resubmit({} as never, userId.toString(), request._id.toString());
    expect(runtime.advance).toHaveBeenCalledWith(request, 'KIND', session);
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
    expect(runtime.advance).toHaveBeenCalledWith(request, 'KIND', session);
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
