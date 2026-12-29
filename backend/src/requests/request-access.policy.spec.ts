import { NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { RequestAccessPolicy } from './request-access.policy.js';

const request = {
  _id: new Types.ObjectId(),
  requesterUserId: new Types.ObjectId(),
  requesterSnapshot: { departmentId: new Types.ObjectId() },
  status: 'IN_PROGRESS' as const,
  formSnapshot: {},
};

function createPolicy(canAccessDepartment: boolean, hasAssignedTask = false) {
  const tasks = {
    exists: vi.fn().mockResolvedValue(hasAssignedTask),
    findOne: vi.fn(),
  };
  const scope = { canAccessDepartment: vi.fn().mockResolvedValue(canAccessDepartment) };
  return { policy: new RequestAccessPolicy({} as never, tasks as never, scope as never), tasks, scope };
}

describe('RequestAccessPolicy organization scope', () => {
  it('given a scoped observer, when reading or commenting, then retain read access but forbid posting', async () => {
    const { policy } = createPolicy(true, false);
    const userId = new Types.ObjectId().toString();
    await expect(policy.requireReadAccess(request as never, userId, [])).resolves.toBeUndefined();
    await expect(policy.requireCommentAccess(request as never, userId, [])).rejects.toMatchObject({ status: 403 });
    expect(await policy.canComment(request as never, userId)).toBe(false);
  });

  it('given a previous assignee, when commenting on a submitted request, then allow discussion without granting another decision', async () => {
    const { policy } = createPolicy(false, true);
    const userId = new Types.ObjectId().toString();
    await expect(policy.requireCommentAccess(request as never, userId, [])).resolves.toBeUndefined();
    const actions = policy.availableActions(request as never, userId, ['APPROVALS.HANDLE'], false, { status: 'SNAPSHOT_LOCKED' }, true);
    expect(actions.canComment).toBe(true);
    expect(actions.canApprove).toBe(false);
    expect(actions.canReject).toBe(false);
    expect(actions.canReassign).toBe(false);
  });
  it.each<[string[]]>([[[]], [['REQUESTS.VIEW_ALL']]])('given a non-owner with managed scope or global permissions %j, when reading a draft, then return 403 before any scope/task lookup', async (permissions) => {
    const { policy, tasks, scope } = createPolicy(true, true);
    const userId = new Types.ObjectId();
    await expect(policy.requireReadAccess(
      { ...request, status: 'DRAFT', notifiedUserIds: [userId] } as never,
      userId.toString(), permissions,
    )).rejects.toMatchObject({ status: 403 });
    expect(scope.canAccessDepartment).not.toHaveBeenCalled();
    expect(tasks.exists).not.toHaveBeenCalled();
  });

  it('given the creator without extra permissions, when reading their own draft, then allow access', async () => {
    const { policy } = createPolicy(false);
    await expect(policy.requireReadAccess(
      { ...request, status: 'DRAFT' } as never, request.requesterUserId.toString(), [],
    )).resolves.toBeUndefined();
  });
  it('given an HCM manager with scope access, when opening an HCM request, then read access is allowed without extra permission key', async () => {
    const { policy, tasks } = createPolicy(true);

    await expect(policy.requireReadAccess(request as never, new Types.ObjectId().toString(), []))
      .resolves.toBeUndefined();
    expect(tasks.exists).not.toHaveBeenCalled();
  });

  it('given an HCM manager with scope access, when opening a Hanoi request by URL, then the API hides the request', async () => {
    const { policy } = createPolicy(false, false);

    await expect(policy.requireReadAccess(request as never, new Types.ObjectId().toString(), []))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('given a manager who may view the request but has no assigned task, when actions are calculated, then approval actions remain disabled', () => {
    const { policy } = createPolicy(true);

    const actions = policy.availableActions(
      request as never,
      new Types.ObjectId().toString(),
      [],
      false,
      { status: 'SNAPSHOT_LOCKED' },
    );

    expect(actions.canApprove).toBe(false);
    expect(actions.canReject).toBe(false);
    expect(actions.canRequestRevision).toBe(false);
  });

  it('given a user with an assigned pending task without APPROVALS.HANDLE, when actions are calculated, then approval actions stay disabled', () => {
    const { policy } = createPolicy(true);

    const actions = policy.availableActions(
      request as never,
      new Types.ObjectId().toString(),
      ['REQUESTS.VIEW_ALL'],
      true,
      { status: 'SNAPSHOT_LOCKED' },
    );

    expect(actions.canApprove).toBe(false);
    expect(actions.canReject).toBe(false);
    expect(actions.canRequestRevision).toBe(false);
    expect(actions.canReassign).toBe(false);
  });

  it('given a user with an assigned pending task and APPROVALS.HANDLE, when step allows reassign, then approval and reassign actions are enabled', () => {
    const { policy } = createPolicy(true);

    const actions = policy.availableActions(
      request as never,
      new Types.ObjectId().toString(),
      ['APPROVALS.HANDLE'],
      true,
      { status: 'SNAPSHOT_LOCKED' },
    );

    expect(actions.canApprove).toBe(true);
    expect(actions.canReject).toBe(true);
    expect(actions.canRequestRevision).toBe(true);
    expect(actions.canReassign).toBe(true);
  });

  it('given a step with allowReassign=false in workflowSnapshot even with APPROVALS.HANDLE permission, when actions are calculated, then canReassign is disabled', () => {
    const { policy } = createPolicy(true);

    const actions = policy.availableActions(
      {
        ...request,
        currentStepKey: 'STEP_1',
        workflowSnapshot: {
          steps: [{ stepKey: 'STEP_1', type: 'APPROVAL', allowReassign: false }],
        },
      } as never,
      new Types.ObjectId().toString(),
      ['APPROVALS.HANDLE'],
      true,
      { status: 'SNAPSHOT_LOCKED' },
    );

    expect(actions.canApprove).toBe(true);
    expect(actions.canReassign).toBe(false);
  });

  it('given a step with allowRevision=false in workflowSnapshot, when actions are calculated, then canRequestRevision is disabled', () => {
    const { policy } = createPolicy(true);

    const actions = policy.availableActions(
      {
        ...request,
        currentStepKey: 'STEP_1',
        workflowSnapshot: {
          steps: [{ stepKey: 'STEP_1', type: 'APPROVAL', allowRevision: false }],
        },
      } as never,
      new Types.ObjectId().toString(),
      ['APPROVALS.HANDLE'],
      true,
      { status: 'SNAPSHOT_LOCKED' },
    );

    expect(actions.canApprove).toBe(true);
    expect(actions.canReject).toBe(true);
    expect(actions.canRequestRevision).toBe(false);
  });

  it('given a user in request.notifiedUserIds outside department scope and without tasks, then allow reading/commenting without approval authority', async () => {
    const ccUserId = new Types.ObjectId();
    const { policy, tasks, scope } = createPolicy(false, false);
    const ccRequest = {
      ...request,
      notifiedUserIds: [ccUserId],
    };

    await expect(policy.requireReadAccess(ccRequest as never, ccUserId.toString(), []))
      .resolves.toBeUndefined();
    expect(scope.canAccessDepartment).not.toHaveBeenCalled();
    expect(tasks.exists).not.toHaveBeenCalled();

    const actions = policy.availableActions(
      ccRequest as never,
      ccUserId.toString(),
      [],
      false,
      { status: 'SNAPSHOT_LOCKED' },
      await policy.canComment(ccRequest as never, ccUserId.toString()),
    );
    expect(actions).toEqual({
      canComment: true,
      canEdit: false,
      canSubmit: false,
      canResubmit: false,
      canApprove: false,
      canReject: false,
      canRequestRevision: false,
      canReassign: false,
      canDelete: false,
      canRecreate: false,
    });
  });
});
