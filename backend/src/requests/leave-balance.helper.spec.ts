import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import {
  buildEmployeeAnnualLeaveSummary,
  buildEmployeeDepartmentHierarchy,
} from './leave-balance.helper.js';

function selectLeanExec<T>(value: T) {
  return {
    select: vi.fn().mockReturnValue({
      lean: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue(value),
      }),
    }),
  };
}

describe('leave-balance.helper', () => {
  it('given work unit hierarchy and functional department, when tracing hierarchy, then builds top-down chain without duplicates or cycles', async () => {
    const companyId = new Types.ObjectId();
    const regionId = new Types.ObjectId();
    const departmentId = new Types.ObjectId();

    const units = new Map([
      [companyId.toString(), { _id: companyId, code: 'CMP', name: 'NexaSport', unitType: 'COMPANY' }],
      [regionId.toString(), { _id: regionId, code: 'REG', name: 'Miền Nam', unitType: 'REGION', parentId: companyId }],
      [departmentId.toString(), { _id: departmentId, code: 'DEPT', name: 'Kỹ thuật', unitType: 'DEPARTMENT' }],
    ]);
    const departmentModel = {
      findById: vi.fn((id: string) => selectLeanExec(units.get(id) ?? null)),
    };

    const chain = await buildEmployeeDepartmentHierarchy(
      departmentModel as never,
      departmentId,
      regionId,
    );

    expect(chain.map((item) => item.name)).toEqual(['NexaSport', 'Miền Nam', 'Kỹ thuật']);
  });

  it('given used, refunded, and pending leave requests, when summarizing annual leave balance, then computes total, used, pending, remaining, and history', async () => {
    const empId = new Types.ObjectId();
    const requests = [
      {
        _id: new Types.ObjectId(),
        requestNo: 'NP-000003',
        title: 'Nghỉ phép tháng 12',
        status: 'IN_PROGRESS',
        formData: { so_ngay_nghi: 1.5, tu_ngay: '2026-12-10', den_ngay: '2026-12-11' },
        formSnapshot: { settings: { leaveDeduction: { enabled: true, fieldKey: 'so_ngay_nghi' } } },
        submittedAt: new Date('2026-12-01T08:00:00.000Z'),
      },
      {
        _id: new Types.ObjectId(),
        requestNo: 'NP-000002',
        title: 'Nghỉ phép bị từ chối hoàn phép',
        status: 'REJECTED',
        formData: { so_ngay_nghi: 1 },
        leaveDeductionApplied: {
          fieldKey: 'so_ngay_nghi',
          days: 1,
          deductedAt: new Date('2026-11-10T08:00:00.000Z'),
          refundedAt: new Date('2026-11-11T08:00:00.000Z'),
        },
        submittedAt: new Date('2026-11-10T07:00:00.000Z'),
      },
      {
        _id: new Types.ObjectId(),
        requestNo: 'NP-000001',
        title: 'Nghỉ phép tháng 10',
        status: 'APPROVED',
        formData: { so_ngay_nghi: 2 },
        leaveDeductionApplied: {
          fieldKey: 'so_ngay_nghi',
          days: 2,
          deductedAt: new Date('2026-10-05T08:00:00.000Z'),
        },
        submittedAt: new Date('2026-10-04T08:00:00.000Z'),
      },
    ];
    const sortChain = {
      sort: vi.fn().mockReturnValue({
        lean: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue(requests),
        }),
      }),
    };
    const requestModel = {
      find: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue(sortChain),
      }),
    };

    const summary = await buildEmployeeAnnualLeaveSummary(requestModel as never, empId, 10);

    expect(summary).toBeDefined();
    expect(summary?.totalDays).toBe(12);
    expect(summary?.usedDays).toBe(2);
    expect(summary?.pendingDays).toBe(1.5);
    expect(summary?.remainingDays).toBe(10);
    expect(summary?.availableDays).toBe(8.5);
    expect(summary?.history).toHaveLength(3);
    expect(summary?.history[0]?.leaveState).toBe('PENDING');
    expect(summary?.history[0]?.fromDate).toBe('2026-12-10');
    expect(summary?.history[1]?.leaveState).toBe('REFUNDED');
    expect(summary?.history[2]?.leaveState).toBe('USED');
  });
});
