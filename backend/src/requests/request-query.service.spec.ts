import { ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { RequestQueryService } from './request-query.service.js';
import { RequestAccessPolicy } from './request-access.policy.js';

describe('RequestQueryService draft history privacy', () => {
  function setup(status: 'DRAFT' | 'IN_PROGRESS' = 'DRAFT') {
    const owner = new Types.ObjectId();
    const record = { _id: new Types.ObjectId(), requesterUserId: owner, requesterSnapshot: { departmentId: new Types.ObjectId() }, status };
    const read = {
      select: vi.fn().mockImplementation((projection: Record<string, number>) => ({
        lean: () => ({ exec: async () => Object.fromEntries(Object.entries(record).filter(([key]) => key === '_id' || projection[key])) }),
      })),
    };
    const requests = { findById: vi.fn().mockReturnValue(read) };
    const history = [{ action: 'CREATED', comment: 'Draft history' }];
    const histories = { find: vi.fn().mockReturnValue({ sort: () => ({ lean: () => ({ exec: async () => history }) }) }) };
    const scope = { canAccessRequest: vi.fn().mockResolvedValue(true) };
    const policy = new RequestAccessPolicy(requests as never, {} as never, scope as never);
    const service = new RequestQueryService(requests as never, {} as never, {} as never, {} as never, {} as never, histories as never, policy, {} as never, scope as never);
    return { service, owner, record, histories, scope, history };
  }

  it.each<[string[]]>([[[]], [['REQUESTS.VIEW_ALL']]])('given a manager/global reader %j, when reading another user draft history, then return 403 before reading history', async (permissions) => {
    const { service, record, histories, scope } = setup();
    await expect(service.history(new Types.ObjectId().toString(), record._id.toString(), permissions)).rejects.toMatchObject({ status: 403 });
    expect(histories.find).not.toHaveBeenCalled();
    expect(scope.canAccessRequest).not.toHaveBeenCalled();
  });

  it('given the draft creator, when reading history, then retain access', async () => {
    const { service, owner, record, history } = setup();
    await expect(service.history(owner.toString(), record._id.toString(), [])).resolves.toEqual(history);
  });

  it('given a scoped manager, when reading submitted request history, then retain scope access', async () => {
    const { service, record, history } = setup('IN_PROGRESS');
    await expect(service.history(new Types.ObjectId().toString(), record._id.toString(), [])).resolves.toEqual(history);
  });
});

describe('RequestQueryService global list draft privacy', () => {
  it.each([
    { status: undefined, expected: ['own-draft', 'other-approved'] },
    { status: 'DRAFT' as const, expected: ['own-draft'] },
    { status: 'APPROVED' as const, expected: ['other-approved'] },
  ])('given a global reader with status=$status, when listing all requests, then only return permitted drafts and matching submitted requests', async ({ status, expected }) => {
    const actor = new Types.ObjectId();
    const other = new Types.ObjectId();
    const formId = new Types.ObjectId();
    const records = [
      { title: 'own-draft', requesterUserId: actor, status: 'DRAFT' },
      { title: 'other-draft', requesterUserId: other, status: 'DRAFT' },
      { title: 'other-approved', requesterUserId: other, status: 'APPROVED' },
    ].map((row) => ({ ...row, _id: new Types.ObjectId(), formDefinitionId: formId, formVersion: 1, requesterSnapshot: {}, createdAt: new Date(), updatedAt: new Date() }));
    const matches = (row: typeof records[number], filter: Record<string, unknown>): boolean => Object.entries(filter).every(([key, value]) => {
      if (key === '$and') return (value as Record<string, unknown>[]).every((condition) => matches(row, condition));
      if (key === '$or') return (value as Record<string, unknown>[]).some((condition) => matches(row, condition));
      if (key === 'status') return typeof value === 'string' ? row.status === value : row.status !== (value as { $ne: string }).$ne;
      if (key === 'requesterUserId') return row.requesterUserId.toString() === String(value);
      throw new Error(`Unexpected filter ${key}`);
    });
    const requests = {
      find: vi.fn((filter: Record<string, unknown>) => ({ sort() { return this; }, skip() { return this; }, limit() { return this; }, lean() { return this; }, exec: async () => records.filter((row) => matches(row, filter)) })),
      countDocuments: vi.fn((filter: Record<string, unknown>) => ({ exec: async () => records.filter((row) => matches(row, filter)).length })),
    };
    const forms = { find: () => ({ select() { return this; }, lean() { return this; }, exec: async () => [] }) };
    const service = new RequestQueryService(requests as never, forms as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const result = await service.findAll(actor.toString(), { page: 1, limit: 10, sortBy: 'createdAt', sortOrder: 'desc', status });
    expect(result.data.map((row) => row.title)).toEqual(expected);
    expect(result.pagination.total).toBe(expected.length);
  });
});

type DetailMapper = {
  toDetail(
    request: Record<string, unknown>,
    availableActions: Record<string, boolean>,
  ): Record<string, unknown>;
};

describe('RequestQueryService detail mapping', () => {
  it('given a stored request without protected system fields in formData, when detail is returned, then computed request code and status values are included separately', () => {
    const snapshots = {
      normalizeFormSnapshot: vi.fn().mockReturnValue({ fields: [] }),
    };
    const service = new RequestQueryService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      snapshots as never,
      {} as never,
    );
    const request = {
      _id: { toString: () => 'request-id' },
      requestNo: 'LEAVE-000001',
      title: 'Đơn xin nghỉ phép',
      status: 'IN_PROGRESS',
      formDefinitionId: { toString: () => 'form-id' },
      formVersion: 1,
      workflowDefinitionId: { toString: () => 'workflow-id' },
      workflowVersion: 1,
      requesterUserId: { toString: () => 'user-id' },
      requesterSnapshot: {},
      formData: { reason: 'Nghỉ phép năm' },
      formSnapshot: { fields: [] },
      workflowSnapshot: {
        steps: [{ stepKey: 'manager-approval', name: 'Quản lý phê duyệt' }],
      },
      currentStepKey: 'manager-approval',
      revisionRound: 0,
      historySequence: 0,
      createdAt: new Date('2026-11-07T00:00:00.000Z'),
      updatedAt: new Date('2026-11-07T00:00:00.000Z'),
    };

    const result = (service as unknown as DetailMapper).toDetail(request, {});

    expect(result.formData).toEqual({ reason: 'Nghỉ phép năm' });
    expect(result.displayStatusLabel).toBeUndefined();
    expect(result.currentStepName).toBe('Quản lý phê duyệt');
    expect(result.systemAutoFillValues).toEqual({
      REQUEST_CODE: 'LEAVE-000001',
      REQUEST_STATUS: 'Đang xử lý',
    });
  });

  it('given a DRAFT request containing annual leave autoFill, when findOne loads it after another request is submitted or rejected, then availableAnnualLeaveDays is refreshed dynamically', async () => {
    const requestDoc = {
      _id: { toString: () => 'draft-2' },
      requestNo: 'LEAVE-000002',
      title: 'Đơn xin nghỉ phép 2',
      status: 'DRAFT',
      formDefinitionId: { toString: () => 'form-id' },
      formVersion: 1,
      workflowDefinitionId: { toString: () => 'workflow-id' },
      workflowVersion: 1,
      requesterUserId: { toString: () => 'user-id' },
      requesterSnapshot: {},
      formData: { annual_leave_days: 2, so_ngay_nghi: 1 },
      formSnapshot: {
        fields: [
          {
            key: 'annual_leave_days',
            label: 'Số ngày phép còn lại',
            type: 'NUMBER',
            required: false,
            order: 10,
            autoFill: { source: 'REQUESTER_ANNUAL_LEAVE_DAYS', readOnly: true },
          },
          {
            key: 'so_ngay_nghi',
            label: 'Số ngày nghỉ',
            type: 'NUMBER',
            required: true,
            order: 20,
          },
        ],
      },
      revisionRound: 0,
      historySequence: 0,
      createdAt: new Date('2026-11-13T00:00:00.000Z'),
      updatedAt: new Date('2026-11-13T00:00:00.000Z'),
    };
    const requestsModel = {
      findById: vi.fn().mockReturnValue({
        lean: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue(requestDoc),
        }),
      }),
    };
    const formsModel = {
      findById: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockReturnValue({
            exec: vi.fn().mockResolvedValue(null),
          }),
        }),
      }),
    };
    const accessPolicy = {
      notFound: vi.fn(),
      canComment: vi.fn().mockResolvedValue(false),
      requireReadAccess: vi.fn().mockResolvedValue(undefined),
      currentApprovalTaskId: vi.fn().mockResolvedValue(undefined),
      availableActions: vi.fn().mockReturnValue({ canEdit: true }),
    };
    const snapshots = {
      normalizeFormSnapshot: vi.fn((snap) => snap),
    };
    const actorContext = {
      resolve: vi.fn().mockResolvedValue({
        autoFillProfile: { availableAnnualLeaveDays: 5 },
      }),
    };

    const service = new RequestQueryService(
      requestsModel as never,
      formsModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      accessPolicy as never,
      snapshots as never,
      {} as never,
      actorContext as never,
    );

    const detail = await service.findOne('user-id', 'draft-2', []);

    expect(actorContext.resolve).toHaveBeenCalledWith('user-id', undefined, {
      excludeRequestId: requestDoc._id,
    });
    expect(detail.formData).toEqual({ annual_leave_days: 5, so_ngay_nghi: 1 });
  });
});

describe('RequestQueryService managed monitoring', () => {
  it('given an employee without managed scope or VIEW_ALL permission, when findManaged or getManagedDepartments is called, then ForbiddenException is thrown', async () => {
    const organizationScope = {
      resolve: vi.fn().mockResolvedValue({
        fullAccess: false,
        departmentIds: [],
        directReportEmployeeIds: [],
      }),
    };
    const service = new RequestQueryService(
      { exists: vi.fn().mockResolvedValue(null) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      organizationScope as never,
    );

    await expect(service.findManaged('emp-user', { page: 1, limit: 20, sortBy: 'updatedAt', sortOrder: 'desc' }, []))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getManagedDepartments('emp-user', []))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('given an area manager searching with a selected unit filter, when findManaged runs, then scope, recursive unit filter, and search combine via $and and attach currentApprovers', async () => {
    const reqId = new Types.ObjectId();
    const formId = new Types.ObjectId();
    const hcmRegionId = new Types.ObjectId().toString();
    const hcmStore1Id = new Types.ObjectId().toString();
    const requestsFindChain = {
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue([
          {
            _id: reqId,
            requestNo: 'MUA-0001',
            title: 'Mua thiết bị cửa hàng',
            status: 'IN_PROGRESS',
            formDefinitionId: formId,
            formVersion: 1,
            requesterUserId: new Types.ObjectId(),
            requesterSnapshot: {
              employeeCode: 'NV-010',
              fullName: 'Nguyễn Văn A',
              departmentId: new Types.ObjectId(),
              departmentName: 'Cửa hàng HCM 01',
            },
            currentStepKey: 'STORE_MGR',
            currentStepRunNo: 1,
            workflowSnapshot: { steps: [{ stepKey: 'STORE_MGR', name: 'Quản lý cửa hàng duyệt', type: 'APPROVAL' }] },
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
            updatedAt: new Date('2026-12-02T00:00:00.000Z'),
          },
        ]),
      }),
    };
    const requestsModel = {
      find: vi.fn().mockReturnValue(requestsFindChain),
      countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(1) }),
    };
    const formsModel = {
      find: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        lean: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue([{ _id: formId, code: 'MUA', name: 'Đề xuất mua sắm', version: 1 }]),
        }),
      }),
    };
    const approvalTasksModel = {
      aggregate: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
      find: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        sort: vi.fn().mockReturnThis(),
        lean: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue([
            { requestId: reqId, assigneeSnapshot: { fullName: 'Phạm Hoàng Long' } },
          ]),
        }),
      }),
    };
    const scopeFilter = { $or: [{ 'requesterSnapshot.workUnitId': { $in: [hcmRegionId, hcmStore1Id] } }] };
    const organizationScope = {
      resolve: vi.fn().mockResolvedValue({
        fullAccess: false,
        departmentIds: [hcmRegionId, hcmStore1Id],
      }),
      descendantUnitIds: vi.fn().mockResolvedValue([hcmRegionId, hcmStore1Id]),
      managedRequestFilter: vi.fn().mockResolvedValue(scopeFilter),
    };
    const service = new RequestQueryService(
      requestsModel as never,
      formsModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      organizationScope as never,
      undefined,
      undefined,
      undefined,
      undefined,
      approvalTasksModel as never,
    );

    const result = await service.findManaged(
      '64b64b64b64b64b64b64b601',
      { page: 1, limit: 10, sortBy: 'updatedAt', sortOrder: 'desc', departmentId: hcmRegionId, search: 'MUA' },
      ['APPROVALS.HANDLE'],
    );

    const mongoFilter = requestsModel.find.mock.calls[0][0] as { $and?: unknown[] };
    expect(Array.isArray(mongoFilter.$and)).toBe(true);
    expect(mongoFilter.$and).toHaveLength(4);
    expect(mongoFilter.$and?.[0]).toEqual({ $or: [scopeFilter, { notifiedUserIds: new Types.ObjectId('64b64b64b64b64b64b64b601'), status: { $ne: 'DRAFT' } }] });
    expect(mongoFilter.$and?.[1]).toEqual({ status: { $ne: 'DRAFT' } });
    expect(result.data[0].currentStepName).toBe('Quản lý cửa hàng duyệt');
    expect(result.data[0].currentApprovers).toEqual(['Phạm Hoàng Long']);
  });

  it('given an area manager, when getManagedDepartments is called, then only units in their subtree are returned in tree order', async () => {
    const regionId = new Types.ObjectId();
    const storeId = new Types.ObjectId();
    const companyId = new Types.ObjectId();
    const organizationScope = {
      resolve: vi.fn().mockResolvedValue({
        fullAccess: false,
        departmentIds: [regionId.toString(), storeId.toString()],
      }),
    };
    const departmentsModel = {
      find: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        sort: vi.fn().mockReturnThis(),
        lean: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue([
            { _id: regionId, code: 'REGION_HCM', name: 'Khu vực TP.HCM', unitType: 'REGION', parentId: companyId },
            { _id: storeId, code: 'HCM_STORE_01', name: 'Cửa hàng HCM 01', unitType: 'STORE', parentId: regionId },
          ]),
        }),
      }),
    };
    const service = new RequestQueryService(
      { find: vi.fn().mockReturnValue({ select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue([]) }) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      organizationScope as never,
      undefined,
      departmentsModel as never,
    );

    const options = await service.getManagedDepartments('area-mgr', ['APPROVALS.HANDLE']);

    expect(options).toEqual([
      {
        id: regionId.toString(),
        code: 'REGION_HCM',
        name: 'Khu vực TP.HCM',
        unitType: 'REGION',
        parentId: companyId.toString(),
        depth: 0,
      },
      {
        id: storeId.toString(),
        code: 'HCM_STORE_01',
        name: 'Cửa hàng HCM 01',
        unitType: 'STORE',
        parentId: regionId.toString(),
        depth: 1,
      },
    ]);
  });

  it('given a userId calling findOwn, when listing requests, then only requests created by that user are queried', async () => {
    const userId = new Types.ObjectId().toString();
    const listChain = {
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
    };
    const requestsModel = {
      find: vi.fn().mockReturnValue(listChain),
      countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
    };
    const service = new RequestQueryService(
      requestsModel as never,
      { find: vi.fn().mockReturnValue({ select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }) }) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.findOwn(userId, { page: 1, limit: 10, sortBy: 'updatedAt', sortOrder: 'desc' });

    const expectedObjectId = new Types.ObjectId(userId);
    expect(requestsModel.find).toHaveBeenCalledWith({ requesterUserId: expectedObjectId });
  });
});
