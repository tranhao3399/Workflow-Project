import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { Types } from 'mongoose';
import { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import {
  Request,
  type RequestDocument,
} from './schemas/request.schema.js';
import type {
  AvailableActions,
  RequestDefinitionVersion,
  StoredRequest,
} from './request.types.js';
import { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import { APPROVAL_HANDLE_PERMISSION } from '../roles/permission-registry.js';
import { isApprovalStepFlagEnabled } from './workflow-snapshot-step.helper.js';

@Injectable()
export class RequestAccessPolicy {
  constructor(
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    @InjectModel(ApprovalTask.name) private readonly tasks: Model<ApprovalTask>,
    private readonly organizationScope: OrganizationScopeService,
  ) {}

  async ownedRequest(
    id: string,
    userId: string,
    session: ClientSession,
  ): Promise<RequestDocument> {
    const request = await this.requests
      .findOne({ _id: id, requesterUserId: userId })
      .session(session)
      .exec();
    if (!request) throw this.notFound();
    return request;
  }

  async requireReadAccess(
    request: Pick<
      StoredRequest,
      '_id' | 'requesterUserId' | 'requesterEmployeeId' | 'requesterSnapshot' | 'notifiedUserIds' | 'status'
    >,
    userId: string,
    permissionKeys: readonly string[],
  ): Promise<void> {
    if (request.status === 'DRAFT' && request.requesterUserId.toString() !== userId) {
      throw new ForbiddenException('Chỉ người tạo được phép xem phiếu nháp.');
    }
    if (
      request.requesterUserId.toString() === userId ||
      permissionKeys.includes('REQUESTS.VIEW_ALL') ||
      request.notifiedUserIds?.some((id) => id.toString() === userId)
    )
      return;
    const hasOrgScopeAccess =
      typeof this.organizationScope.canAccessRequest === 'function'
        ? await this.organizationScope.canAccessRequest(userId, request)
        : await this.organizationScope.canAccessDepartment(
            userId,
            request.requesterSnapshot.workUnitId ??
              request.requesterSnapshot.departmentId,
          );
    if (hasOrgScopeAccess) return;
    const hasTask = await this.tasks.exists({
      requestId: request._id,
      assigneeUserId: userId,
    });
    if (!hasTask) throw this.notFound();
  }

  /** Viewing and participating in a discussion are separate from approval authority. */
  async canComment(
    request: Parameters<RequestAccessPolicy['requireReadAccess']>[0],
    userId: string,
    session?: ClientSession,
  ): Promise<boolean> {
    if (!['IN_PROGRESS', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED'].includes(request.status)) return false;
    if (request.requesterUserId.toString() === userId || request.notifiedUserIds?.some((id) => id.toString() === userId)) return true;
    const task = this.tasks.exists({ requestId: request._id, assigneeUserId: userId });
    if (session) task.session(session);
    return Boolean(await task);
  }

  async requireCommentAccess(
    request: Parameters<RequestAccessPolicy['requireReadAccess']>[0],
    userId: string,
    permissionKeys: readonly string[],
    session?: ClientSession,
  ): Promise<void> {
    await this.requireReadAccess(request, userId, permissionKeys);
    if (!await this.canComment(request, userId, session)) {
      throw new ForbiddenException('Bạn không được phép bình luận trên phiếu này.');
    }
  }

  availableActions(
    request: StoredRequest,
    userId: string,
    permissionKeys: readonly string[],
    hasPendingTask: boolean,
    definitionVersion: RequestDefinitionVersion,
    hasCommentAccess = false,
  ): AvailableActions {
    const permissions = new Set(permissionKeys);
    const owner = request.requesterUserId.toString() === userId;
    const editable =
      request.status === 'REVISION_REQUESTED' ||
      (request.status === 'DRAFT' && definitionVersion.status === 'CURRENT');
    const pendingTask =
      request.status === 'IN_PROGRESS' &&
      hasPendingTask &&
      permissions.has(APPROVAL_HANDLE_PERMISSION);
    return {
      canComment: hasCommentAccess,
      canEdit: owner && editable,
      canSubmit:
        owner &&
        request.status === 'DRAFT' &&
        definitionVersion.status === 'CURRENT',
      canResubmit:
        owner &&
        request.status === 'REVISION_REQUESTED',
      canApprove: pendingTask,
      canReject: pendingTask,
      canRequestRevision: pendingTask && this.isRevisionAllowed(request),
      canReassign: pendingTask && this.isReassignAllowed(request),
      canDelete:
        owner &&
        request.status === 'DRAFT' &&
        !request.submittedAt,
      canRecreate:
        owner &&
        request.status === 'DRAFT' &&
        definitionVersion.status === 'OUTDATED' &&
        Boolean(
          definitionVersion.currentForm && definitionVersion.currentWorkflow,
        ),
    };
  }

  async currentApprovalTaskId(
    request: StoredRequest,
    userId: string,
    _permissionKeys: readonly string[],
  ): Promise<string | undefined> {
    if (request.status !== 'IN_PROGRESS' || request.requesterUserId?.toString() === userId) {
      return undefined;
    }
    const task = await this.tasks
      .findOne({
        requestId: request._id,
        assigneeUserId: new Types.ObjectId(userId),
        stepKey: request.currentStepKey,
        stepRunNo: request.currentStepRunNo,
        status: 'PENDING',
      })
      .select({ _id: 1 })
      .lean()
      .exec();
    return task?._id.toString();
  }

  isReassignAllowed(
    request: Pick<StoredRequest, 'workflowSnapshot' | 'currentStepKey'>,
  ): boolean {
    return isApprovalStepFlagEnabled(request.workflowSnapshot, request.currentStepKey, 'allowReassign', true);
  }

  isRevisionAllowed(
    request: Pick<StoredRequest, 'workflowSnapshot' | 'currentStepKey'>,
  ): boolean {
    return isApprovalStepFlagEnabled(request.workflowSnapshot, request.currentStepKey, 'allowRevision', true);
  }

  notFound(): NotFoundException {
    return new NotFoundException('Không tìm thấy phiếu yêu cầu.');
  }
}
