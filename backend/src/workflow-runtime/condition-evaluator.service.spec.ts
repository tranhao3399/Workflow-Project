import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { buildInitialRequestFormData } from '../requests/request-data.helpers.js';
import type { RequestDocument } from '../requests/schemas/request.schema.js';
import { ConditionEvaluatorService } from './condition-evaluator.service.js';

describe('ConditionEvaluatorService', () => {
  const evaluator = new ConditionEvaluatorService();
  const workUnitId = new Types.ObjectId();
  const departmentId = new Types.ObjectId();
  const positionId = new Types.ObjectId();

  function makeRequest(formData: Record<string, unknown> = {}): RequestDocument {
    return {
      formData,
      requesterSnapshot: {
        employeeCode: 'EMP0010',
        fullName: 'Nguyen Van A',
        departmentId,
        departmentName: 'Khối Vận hành',
        workUnitId,
        workUnitName: 'Cửa hàng Quận 1',
        positionId,
        positionName: 'Nhân viên bán hàng',
      },
    } as unknown as RequestDocument;
  }

  it('evaluates requester workUnitId attribute with EQUALS and IN', () => {
    const request = makeRequest();

    expect(
      evaluator.evaluate(request, {
        source: 'REQUESTER_ATTRIBUTE',
        fieldKey: 'workUnitId',
        operator: 'EQUALS',
        value: workUnitId.toHexString(),
      }),
    ).toBe(true);

    expect(
      evaluator.evaluate(request, {
        source: 'REQUESTER_ATTRIBUTE',
        fieldKey: 'workUnitId',
        operator: 'IN',
        value: [new Types.ObjectId().toHexString(), workUnitId.toHexString()],
      }),
    ).toBe(true);
  });

  it('evaluates BOOLEAN and NUMBER IN conditions with matching primitive types', () => {
    const request = makeRequest({ is_urgent: true, leave_days: 2 });

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'is_urgent',
        operator: 'EQUALS',
        value: true,
      }),
    ).toBe(true);

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'is_urgent',
        operator: 'IN',
        value: [false],
      }),
    ).toBe(false);

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'leave_days',
        operator: 'IN',
        value: [1, 2, 3],
      }),
    ).toBe(true);
  });

  it('evaluates GREATER_THAN_OR_EQUALS and LESS_THAN_OR_EQUALS for numbers and ISO date strings', () => {
    const request = makeRequest({ amount: 10000000, leave_date: '2026-11-27' });

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'amount',
        operator: 'GREATER_THAN_OR_EQUALS',
        value: 10000000,
      }),
    ).toBe(true);

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'amount',
        operator: 'LESS_THAN_OR_EQUALS',
        value: 9999999,
      }),
    ).toBe(false);

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'leave_date',
        operator: 'GREATER_THAN_OR_EQUALS',
        value: '2026-11-27',
      }),
    ).toBe(true);

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'leave_date',
        operator: 'LESS_THAN_OR_EQUALS',
        value: '2026-11-27',
      }),
    ).toBe(true);
  });

  it('given auto-fill department and position fields populated via buildInitialRequestFormData, when evaluating FORM_FIELD EQUALS and IN with display names, then matches accurately', () => {
    const formData = buildInitialRequestFormData(
      [
        { key: 'department_name', type: 'TEXT', autoFill: { source: 'REQUESTER_DEPARTMENT_NAME', readOnly: true } },
        { key: 'position_name', type: 'TEXT', autoFill: { source: 'REQUESTER_POSITION_NAME', readOnly: true } },
      ],
      {
        employeeCode: 'NV086',
        fullName: 'Trần Thanh Hải',
        email: 'hai.tt@nexasport.vn',
        departmentName: 'Cửa hàng HCM 01',
        workUnitName: 'Cửa hàng HCM 01',
        positionName: 'Ca trưởng',
      },
    );
    const request = makeRequest(formData);

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'department_name',
        operator: 'EQUALS',
        value: 'Cửa hàng HCM 01',
      }),
    ).toBe(true);

    expect(
      evaluator.evaluate(request, {
        source: 'FORM_FIELD',
        fieldKey: 'position_name',
        operator: 'IN',
        value: ['Trưởng phòng', 'Ca trưởng'],
      }),
    ).toBe(true);
  });
});
