import { BadRequestException, ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { ApprovalsService } from './approvals.service.js';

function createSessionMock() {
  return {
    withTransaction: vi.fn(async (work: () => Promise<void>) => {
      await work();
    }),
    endSession: vi.fn().mockResolvedValue(undefined),
  };
}

function createChainQuery(result: unknown) {
  const exec = vi.fn().mockResolvedValue(result);
  const lean = vi.fn().mockReturnValue({ exec });
  const select = vi.fn().mockReturnValue({ lean, exec });
  const sort = vi.fn().mockReturnValue({ select, lean, exec });
  const session = vi.fn().mockReturnValue({ select, sort, lean, exec });
  return { session, sort, select, lean, exec };
}

function createServiceHarness(options: {
  inTxTask: unknown;
  outTxTask: unknown;
  decidedTask: unknown;
  outTxRequest?: unknown;
  outTxHistory?: unknown;
  txError?: unknown;
}) {
  const session = createSessionMock();
  if (options.txError) {
    session.withTransaction.mockRejectedValue(options.txError);
  }
  const connection = {
    startSession: vi.fn().mockResolvedValue(session),
  };

  const inTxFindByIdQuery = createChainQuery(options.inTxTask);
  const outTxFindByIdQuery = createChainQuery(options.outTxTask);
  const outTxDecidedQuery = createChainQuery(options.decidedTask);
  const outTxRequestQuery = createChainQuery(options.outTxRequest ?? null);
  const outTxHistoryQuery = createChainQuery(options.outTxHistory ?? null);

  const tasks = {
    findById: vi.fn((_id: string) => (
      tasks.findById.mock.calls.length === 1 && !options.txError
        ? inTxFindByIdQuery
        : outTxFindByIdQuery
    )),
    findOne: vi.fn().mockReturnValue(outTxDecidedQuery),
  };
  const histories = {
    findOne: vi.fn().mockReturnValue(outTxHistoryQuery),
  };
  const requests = {
    findById: vi.fn().mockReturnValue(outTxRequestQuery),
  };

  const service = new ApprovalsService(
    connection as never,
    tasks as never,
    histories as never,
    requests as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  return {
    service,
    tasks,
    histories,
    requests,
    outTxDecidedQuery,
    outTxFindByIdQuery,
    outTxHistoryQuery,
    outTxRequestQuery,
  };
}

const dummyContext = {} as RequestWithContext;

describe('ApprovalsService conflict context', () => {
  it('given a task already skipped when another approver approved the step, when approving concurrently, then throws 409 naming the approver queried outside session', async () => {
    const taskId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const userBId = new Types.ObjectId();
    const { service, outTxFindByIdQuery, outTxDecidedQuery } = createServiceHarness({
      inTxTask: {
        _id: taskId,
        requestId,
        stepKey: 'APPROVAL_1',
        stepRunNo: 1,
        assigneeUserId: userBId,
        status: 'SKIPPED',
      },
      outTxTask: {
        _id: taskId,
        requestId,
        stepKey: 'APPROVAL_1',
        stepRunNo: 1,
        status: 'SKIPPED',
      },
      decidedTask: {
        status: 'APPROVED',
        assigneeSnapshot: { fullName: 'Nguyễn Văn A' },
      },
    });

    await expect(
      service.approve(dummyContext, userBId.toString(), taskId.toString(), undefined, ['APPROVALS.APPROVE_ASSIGNED']),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'TASK_ALREADY_PROCESSED',
        message: 'Bước này vừa được Nguyễn Văn A phê duyệt.',
      });
      return true;
    });

    expect(outTxFindByIdQuery.session).not.toHaveBeenCalled();
    expect(outTxDecidedQuery.session).not.toHaveBeenCalled();
  });

  it('given a WriteConflict (112) aborted the transaction after another approver rejected the step, when approving concurrently, then throws 409 naming the rejector', async () => {
    const taskId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const userBId = new Types.ObjectId();
    const { service } = createServiceHarness({
      inTxTask: null,
      txError: { code: 112, message: 'WriteConflict' },
      outTxTask: {
        _id: taskId,
        requestId,
        stepKey: 'APPROVAL_1',
        stepRunNo: 1,
        status: 'SKIPPED',
      },
      decidedTask: {
        status: 'REJECTED',
        assigneeSnapshot: { fullName: 'Trần Thị B' },
      },
    });

    await expect(
      service.approve(dummyContext, userBId.toString(), taskId.toString(), undefined, ['APPROVALS.APPROVE_ASSIGNED']),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'TASK_ALREADY_PROCESSED',
        message: 'Bước này vừa được Trần Thị B từ chối.',
      });
      return true;
    });
  });

  it('given the requester cancelled the request concurrently, when approving the pending task, then throws 409 naming the actor who cancelled', async () => {
    const taskId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const userBId = new Types.ObjectId();
    const { service } = createServiceHarness({
      inTxTask: {
        _id: taskId,
        requestId,
        stepKey: 'APPROVAL_1',
        stepRunNo: 1,
        assigneeUserId: userBId,
        status: 'CANCELLED',
      },
      outTxTask: {
        _id: taskId,
        requestId,
        stepKey: 'APPROVAL_1',
        stepRunNo: 1,
        status: 'CANCELLED',
      },
      decidedTask: null,
      outTxRequest: { status: 'CANCELLED' },
      outTxHistory: {
        action: 'CANCELLED',
        actorSnapshot: { fullName: 'Lê Minh C' },
      },
    });

    await expect(
      service.approve(dummyContext, userBId.toString(), taskId.toString(), undefined, ['APPROVALS.APPROVE_ASSIGNED']),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        code: 'TASK_ALREADY_PROCESSED',
        message: 'Phiếu này vừa được Lê Minh C hủy.',
      });
      return true;
    });
  });
});

describe('ApprovalsService reassign candidate security and self-approval', () => {
  it('rejects the requester deciding a legacy self-assigned task before any mutation', async () => {
    const requesterUserId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const taskId = new Types.ObjectId();
    const { service } = createServiceHarness({
      inTxTask: { _id: taskId, requestId, assigneeUserId: requesterUserId, stepKey: 'REVIEW', stepRunNo: 1, status: 'PENDING' },
      outTxRequest: {
        _id: requestId, requesterUserId, status: 'IN_PROGRESS', currentStepKey: 'REVIEW', currentStepRunNo: 1,
        workflowSnapshot: { steps: [{ stepKey: 'REVIEW', allowSelfApproval: true }] },
      },
      outTxTask: null,
      decidedTask: null,
    });
    await expect(service.approve(dummyContext, requesterUserId.toString(), taskId.toString(), undefined, ['APPROVALS.HANDLE']))
      .rejects.toMatchObject({ status: 403, response: { code: 'SELF_APPROVAL_NOT_ALLOWED' } });
  });

  it('given scoped reassignment policy results, when listing candidates, then returns only those candidates with business labels', async () => {
    const taskId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const requesterUserId = new Types.ObjectId();
    const assigneeUserId = new Types.ObjectId();
    const priorApproverUserId = new Types.ObjectId();
    const eligibleRoleId = new Types.ObjectId();
    const candidateUserId = new Types.ObjectId();
    const callerEmployeeId = new Types.ObjectId();
    const candidateEmployeeId = new Types.ObjectId();
    const departmentId = new Types.ObjectId();
    const positionId = new Types.ObjectId();

    const task = {
      _id: taskId,
      requestId,
      stepKey: 'APPROVAL_2',
      stepRunNo: 1,
      assigneeUserId,
      status: 'PENDING',
    };
    const request = {
      _id: requestId,
      requesterUserId,
      workflowSnapshot: {
        steps: [
          { stepKey: 'APPROVAL_1', type: 'APPROVAL' },
          { stepKey: 'APPROVAL_2', type: 'APPROVAL', allowSelfApproval: true },
        ],
      },
    };

    const tasks = {
      findById: vi.fn().mockReturnValue(createChainQuery(task)),
      find: vi.fn().mockReturnValue(createChainQuery([
        { assigneeUserId },
        { assigneeUserId: priorApproverUserId },
      ])),
    };
    const requests = {
      findById: vi.fn().mockReturnValue(createChainQuery(request)),
    };
    const roles = {
      find: vi.fn().mockReturnValue(createChainQuery([{ _id: eligibleRoleId }])),
    };
    const users = {
      findById: vi.fn().mockReturnValue(createChainQuery({ _id: assigneeUserId, employeeId: callerEmployeeId })),
      find: vi.fn().mockReturnValue(createChainQuery([
        { _id: assigneeUserId, employeeId: callerEmployeeId },
      ])),
    };
    const employees = {
      find: vi.fn().mockReturnValue(createChainQuery([
        {
          _id: callerEmployeeId,
          employeeCode: 'EMP0001',
          fullName: 'Người giao việc',
          departmentId,
          positionId,
        },
        {
          _id: candidateEmployeeId,
          employeeCode: 'EMP0002',
          fullName: 'Nguyễn Minh Quân',
          departmentId,
          positionId,
        },
      ])),
    };
    const departments = {
      find: vi.fn().mockReturnValue(createChainQuery([{ _id: departmentId, name: 'Phòng Kế toán' }])),
    };
    const positions = {
      find: vi.fn().mockReturnValue(createChainQuery([{ _id: positionId, name: 'Trưởng nhóm' }])),
    };

    const policy = { findCandidates: vi.fn().mockResolvedValue([{ userId: candidateUserId, employeeId: candidateEmployeeId, snapshot: {} }]) };
    const service = new ApprovalsService(
      {} as never,
      tasks as never,
      {} as never,
      requests as never,
      users as never,
      roles as never,
      employees as never,
      departments as never,
      positions as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      policy as never,
    );

    const result = await service.listReassignCandidates(
      assigneeUserId.toString(),
      taskId.toString(),
      ['APPROVALS.HANDLE'],
    );

    expect(policy.findCandidates).toHaveBeenCalledWith(request, task, assigneeUserId.toString());
    expect(users.find).toHaveBeenCalledTimes(1);
    expect(users.find).toHaveBeenCalledWith(expect.objectContaining({ _id: { $in: [assigneeUserId] } }));
    expect(employees.find).toHaveBeenCalledWith(expect.objectContaining({ isActive: true }));
    expect(result).toEqual([
      {
        id: candidateUserId.toString(),
        userId: candidateUserId.toString(),
        employeeId: candidateEmployeeId.toString(),
        employeeCode: 'EMP0002',
        fullName: 'Nguyễn Minh Quân',
        departmentId: departmentId.toString(),
        departmentName: 'Phòng Kế toán',
        positionId: positionId.toString(),
        positionName: 'Trưởng nhóm',
        isSameDepartment: true,
        isSamePosition: true,
      },
    ]);
    expect(result[0]).not.toHaveProperty('email');

    employees.find.mockReturnValueOnce(createChainQuery([]));
    await expect(service.listReassignCandidates(
      assigneeUserId.toString(), taskId.toString(), ['APPROVALS.HANDLE'],
    )).rejects.toMatchObject({ status: 403, response: { code: 'APPROVER_UNAVAILABLE' } });
    expect(policy.findCandidates).toHaveBeenCalledTimes(1);
  });

  it('given requester as newAssigneeUserId, when reassigning an approval task, then rejects with BadRequestException for Segregation of Duties', async () => {
    const taskId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const requesterUserId = new Types.ObjectId();
    const assigneeUserId = new Types.ObjectId();
    const session = createSessionMock();
    const connection = { startSession: vi.fn().mockResolvedValue(session) };
    const tasks = {
      findById: vi.fn().mockReturnValue(createChainQuery({
        _id: taskId,
        requestId,
        stepKey: 'APPROVAL_2',
        stepRunNo: 1,
        assigneeUserId,
        status: 'PENDING',
      })),
    };
    const requests = {
      findById: vi.fn().mockReturnValue(createChainQuery({
        _id: requestId,
        requesterUserId,
        status: 'IN_PROGRESS',
        currentStepKey: 'APPROVAL_2',
        currentStepRunNo: 1,
        workflowSnapshot: { steps: [{ stepKey: 'APPROVAL_2', type: 'APPROVAL', allowReassign: true }] },
      })),
    };
    const service = new ApprovalsService(
      connection as never,
      tasks as never,
      {} as never,
      requests as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.reassign(
        dummyContext,
        assigneeUserId.toString(),
        taskId.toString(),
        requesterUserId.toString(),
        'Đi công tác',
        ['APPROVALS.HANDLE'],
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('given requester is assigned to the current pending approval task, when checking availableActions, then APPROVALS.HANDLE enables approve, reject, revision, and reassign according to step config', () => {
    const requesterUserId = new Types.ObjectId();
    const { service } = createServiceHarness({
      inTxTask: null,
      outTxTask: null,
      decidedTask: null,
    });
    const actionsWithoutPerm = (service as unknown as {
      availableActions(task: Record<string, unknown>, request: Record<string, unknown>, userId: string, permissionKeys: string[]): Record<string, boolean>;
    }).availableActions(
      {
        assigneeUserId: requesterUserId,
        status: 'PENDING',
        stepKey: 'APPROVAL_1',
        stepRunNo: 1,
      },
      {
        requesterUserId,
        status: 'IN_PROGRESS',
        currentStepKey: 'APPROVAL_1',
        currentStepRunNo: 1,
        workflowSnapshot: {
          steps: [{ stepKey: 'APPROVAL_1', type: 'APPROVAL', allowReassign: true, allowRevision: true }],
        },
      },
      requesterUserId.toString(),
      [],
    );

    expect(actionsWithoutPerm).toEqual({
      canApprove: false,
      canReject: false,
      canRequestRevision: false,
      canReassign: false,
    });

    const actions = (service as unknown as {
      availableActions(task: Record<string, unknown>, request: Record<string, unknown>, userId: string, permissionKeys: string[]): Record<string, boolean>;
    }).availableActions(
      {
        assigneeUserId: requesterUserId,
        status: 'PENDING',
        stepKey: 'APPROVAL_1',
        stepRunNo: 1,
      },
      {
        requesterUserId,
        status: 'IN_PROGRESS',
        currentStepKey: 'APPROVAL_1',
        currentStepRunNo: 1,
        workflowSnapshot: {
          steps: [{ stepKey: 'APPROVAL_1', type: 'APPROVAL', allowReassign: true, allowRevision: true }],
        },
      },
      requesterUserId.toString(),
      ['APPROVALS.HANDLE'],
    );

    expect(actions).toEqual({
      canApprove: true,
      canReject: true,
      canRequestRevision: true,
      canReassign: true,
    });

    const disallowReassignActions = (service as unknown as {
      availableActions(task: Record<string, unknown>, request: Record<string, unknown>, userId: string, permissionKeys: string[]): Record<string, boolean>;
    }).availableActions(
      {
        assigneeUserId: requesterUserId,
        status: 'PENDING',
        stepKey: 'APPROVAL_1',
        stepRunNo: 1,
      },
      {
        requesterUserId,
        status: 'IN_PROGRESS',
        currentStepKey: 'APPROVAL_1',
        currentStepRunNo: 1,
        workflowSnapshot: {
          steps: [{ stepKey: 'APPROVAL_1', type: 'APPROVAL', allowReassign: false, allowRevision: true }],
        },
      },
      requesterUserId.toString(),
      ['APPROVALS.HANDLE'],
    );

    expect(disallowReassignActions.canReassign).toBe(false);
  });
});

describe('ApprovalsService inbox request grouping', () => {
  it('given a user querying processed inbox, when building the aggregation pipeline, then groups tasks by requestId prioritizing PENDING before post-group filtering and preserves stepRunNo', async () => {
    const userId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const taskId = new Types.ObjectId();
    const assignedAt = new Date('2026-11-22T08:44:00.000Z');

    const aggregate = vi.fn().mockReturnValue({
      exec: vi.fn().mockResolvedValue([
        {
          items: [
            {
              _id: taskId,
              requestId,
              stepKey: 'MANAGER_APPROVAL',
              stepNameSnapshot: 'Quản lý phê duyệt',
              stepRunNo: 2,
              assigneeUserId: userId,
              assigneeSnapshot: { fullName: 'Dương Khánh Huy' },
              approvalMode: 'ANY',
              requiredApprovals: 1,
              revisionRound: 1,
              status: 'APPROVED',
              assignedAt,
            },
          ],
          totalCount: [{ count: 1 }],
        },
      ]),
    });
    const requests = {
      find: vi.fn().mockReturnValue(createChainQuery([
        {
          _id: requestId,
          requestNo: 'DE_XUAT_MUA_SAM-000002',
          title: 'Đề xuất mua sắm thiết bị',
          status: 'APPROVED',
          formDefinitionId: new Types.ObjectId(),
          formVersion: 1,
          workflowVersion: 1,
          requesterSnapshot: { fullName: 'Trần Thanh Hải', employeeCode: 'NV-087', departmentName: 'Mua hàng' },
          formSnapshot: { name: 'Đề xuất mua sắm thiết bị' },
        },
      ])),
    };

    const service = new ApprovalsService(
      {} as never,
      { aggregate } as never,
      {} as never,
      requests as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.inbox(userId.toString(), {
      scope: 'processed',
      sortBy: 'assignedAt',
      sortOrder: 'desc',
      page: 1,
      limit: 10,
    });

    const pipeline = aggregate.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(pipeline[0]).toEqual({ $match: { assigneeUserId: userId } });
    expect(pipeline[1]).toEqual({
      $addFields: {
        _isPendingPriority: { $cond: [{ $eq: ['$status', 'PENDING'] }, 1, 0] },
        _processedRecency: { $ifNull: ['$actedAt', '$updatedAt'] },
      },
    });
    expect(pipeline[2]).toEqual({
      $sort: {
        _isPendingPriority: -1,
        _processedRecency: -1,
        updatedAt: -1,
        assignedAt: -1,
        _id: -1,
      },
    });
    expect(pipeline[3]).toEqual({
      $group: {
        _id: '$requestId',
        task: { $first: '$$ROOT' },
      },
    });
    expect(pipeline).toContainEqual({
      $match: {
        status: { $in: ['APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'CANCELLED'] },
      },
    });
    expect(pipeline).toContainEqual({ $match: { processingResult: { $in: ['APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'REASSIGNED'] } } });
    expect(result.pagination.total).toBe(1);
    expect(result.data[0]?.stepRunNo).toBe(2);
    expect(result.data[0]?.request?.requestNo).toBe('DE_XUAT_MUA_SAM-000002');
  });

  it('given scope is all, when querying without status filter, then filters post-group to the 4 active/decided statuses and rejects overdue filter outside pending scope', async () => {
    const userId = new Types.ObjectId();
    const aggregate = vi.fn().mockReturnValue({
      exec: vi.fn().mockResolvedValue([{ items: [], totalCount: [] }]),
    });

    const service = new ApprovalsService(
      {} as never,
      { aggregate } as never,
      {} as never,
      { find: vi.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const allResult = await service.inbox(userId.toString(), {
      scope: 'all',
      sortBy: 'assignedAt',
      sortOrder: 'desc',
      page: 1,
      limit: 10,
    });
    const pipeline = aggregate.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(pipeline[6]).toEqual({
      $match: {
        status: { $in: ['PENDING', 'APPROVED', 'REJECTED', 'REVISION_REQUESTED'] },
      },
    });
    expect(allResult.pagination.total).toBe(0);

    await expect(
      service.inbox(userId.toString(), {
        scope: 'all',
        overdue: true,
        sortBy: 'assignedAt',
        sortOrder: 'desc',
        page: 1,
        limit: 10,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await service.inbox(userId.toString(), {
      scope: 'pending',
      overdue: false,
      sortBy: 'assignedAt',
      sortOrder: 'desc',
      page: 1,
      limit: 10,
    });
    const onTimePipeline = aggregate.mock.calls[1]?.[0] as Array<Record<string, unknown>>;
    expect(onTimePipeline[6]).toEqual({
      $match: expect.objectContaining({
        status: { $in: ['PENDING'] },
        $and: [
          {
            $or: [
              { dueAt: { $gte: expect.any(Date) } },
              { dueAt: null },
              { dueAt: { $exists: false } },
            ],
          },
        ],
      }),
    });
  });
});
