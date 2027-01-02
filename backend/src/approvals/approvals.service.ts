import { ApprovalReassignmentPolicy } from './approval-reassignment.policy.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  ClientSession,
  Connection,
  Model,
  type PipelineStage,
  QueryFilter,
  Types,
} from 'mongoose';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import { queryWithSession } from '../common/database/serialized-transaction.js';
import { findApproverEligibleUserIds } from '../common/authorization/approver-eligibility.helper.js';
import { createPaginationMetadata } from '../common/http/pagination.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { escapeRegExp } from '../common/text/escape-reg-exp.js';
import { Department } from '../departments/schemas/department.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { formatRequestNotificationSummary } from '../notifications/notification-request-format.helper.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { Position } from '../positions/schemas/position.schema.js';
import { Request, type RequestDocument } from '../requests/schemas/request.schema.js';
import { isApprovalStepFlagEnabled } from '../requests/workflow-snapshot-step.helper.js';
import { Role } from '../roles/schemas/role.schema.js';
import { User } from '../users/schemas/user.schema.js';
import { WorkflowHistoryService } from '../workflow-runtime/workflow-history.service.js';
import { WorkflowRuntimeService } from '../workflow-runtime/workflow-runtime.service.js';
import {
  ListApprovalInboxDto,
  type ApprovalInboxScope,
} from './dto/approval.dto.js';
import { ApprovalHistory } from './schemas/approval-history.schema.js';
import {
  ApprovalTask,
  type ApprovalAssigneeSnapshot,
  type ApprovalTaskDocument,
  type ApprovalTaskStatus,
} from './schemas/approval-task.schema.js';

type Decision = 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
type StoredTask = ApprovalTask & { _id: Types.ObjectId; __v?: number };
type StoredRequest = Request & { _id: Types.ObjectId };

const SCOPE_STATUSES: Readonly<Record<ApprovalInboxScope, readonly ApprovalTaskStatus[]>> = {
  pending: ['PENDING'],
  // CANCELLED is included only when a matching REASSIGNED history event exists below.
  processed: ['APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'CANCELLED'],
  closed: ['CANCELLED', 'SKIPPED', 'EXPIRED'],
  all: ['PENDING', 'APPROVED', 'REJECTED', 'REVISION_REQUESTED'],
};

@Injectable()
export class ApprovalsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(ApprovalTask.name) private readonly tasks: Model<ApprovalTask>,
    @InjectModel(ApprovalHistory.name) private readonly histories: Model<ApprovalHistory>,
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Role.name) private readonly roles: Model<Role>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(Department.name) private readonly departments: Model<Department>,
    @InjectModel(Position.name) private readonly positions: Model<Position>,
    private readonly runtime: WorkflowRuntimeService,
    private readonly workflowHistory: WorkflowHistoryService,
    private readonly auditLogs: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly reassignment: ApprovalReassignmentPolicy,
  ) {}

  async inbox(userId: string, query: ListApprovalInboxDto) {
    const scopeStatuses = SCOPE_STATUSES[query.scope];
    if (query.status && !scopeStatuses.includes(query.status)) {
      throw new BadRequestException('Trạng thái task không thuộc scope đã chọn.');
    }
    if (query.overdue !== undefined && query.scope !== 'pending') {
      throw new BadRequestException('Bộ lọc tình trạng hạn chỉ áp dụng cho scope pending.');
    }
    const dateFrom = query.dateFrom ? new Date(query.dateFrom) : undefined;
    const dateTo = query.dateTo ? new Date(query.dateTo) : undefined;
    if (dateFrom && dateTo && dateFrom > dateTo) {
      throw new BadRequestException('dateFrom không được sau dateTo.');
    }

    const requestFilter: QueryFilter<Request> = {};
    if (query.requestStatus) requestFilter.status = query.requestStatus;
    if (query.departmentId) requestFilter['requesterSnapshot.departmentId'] = new Types.ObjectId(query.departmentId);
    let allowedRequestIds: Types.ObjectId[] | undefined;
    if (Object.keys(requestFilter).length) {
      const requests = await this.requests.find(requestFilter).select({ _id: 1 }).lean().exec();
      allowedRequestIds = requests.map((request) => request._id);
      if (allowedRequestIds.length === 0) {
        return {
          data: [],
          pagination: createPaginationMetadata(query.page, query.limit, 0),
        };
      }
    }

    let searchRegex: RegExp | undefined;
    let matchingRequestIds: Types.ObjectId[] = [];
    if (query.search) {
      searchRegex = new RegExp(escapeRegExp(query.search), 'i');
      const matchingRequests = await this.requests.find({
        ...(allowedRequestIds ? { _id: { $in: allowedRequestIds } } : {}),
        $or: [
          { requestNo: searchRegex },
          { title: searchRegex },
          { 'requesterSnapshot.fullName': searchRegex },
          { 'requesterSnapshot.employeeCode': searchRegex },
        ],
      }).select({ _id: 1 }).lean().exec();
      matchingRequestIds = matchingRequests.map((request) => request._id);
    }

    const postGroupMatch: Record<string, unknown> = {
      status: query.status ?? { $in: scopeStatuses },
    };
    if (query.approvalMode) postGroupMatch.approvalMode = query.approvalMode;
    const now = new Date();
    if (query.overdue === true) {
      postGroupMatch.dueAt = { $lt: now };
    } else if (query.overdue === false) {
      postGroupMatch.$and = [
        ...((postGroupMatch.$and as Array<Record<string, unknown>> | undefined) ?? []),
        { $or: [{ dueAt: { $gte: now } }, { dueAt: null }, { dueAt: { $exists: false } }] },
      ];
    }
    if (dateFrom || dateTo) {
      postGroupMatch[query.scope === 'processed' ? 'actedAt' : 'assignedAt'] = {
        ...(dateFrom ? { $gte: dateFrom } : {}),
        ...(dateTo ? { $lte: dateTo } : {}),
      };
    }
    if (searchRegex) {
      postGroupMatch.$or = [
        { stepNameSnapshot: searchRegex },
        { stepKey: searchRegex },
        { requestId: { $in: matchingRequestIds } },
      ];
    }

    const direction: 1 | -1 = query.sortOrder === 'asc' ? 1 : -1;
    // Undated tasks are lower priority than overdue/upcoming deadlines in either direction.
    const sort: Record<string, 1 | -1> = query.sortBy === 'dueAt'
      ? { _hasDeadline: -1, dueAt: direction, _id: direction }
      : { [query.sortBy]: direction, _id: direction };
    const skip = (query.page - 1) * query.limit;

    const pipeline: PipelineStage[] = [
      ...this.inboxTasks(userId, query.scope, allowedRequestIds),
      { $match: postGroupMatch },
      ...(query.sortBy === 'dueAt' ? [
        { $set: { _hasDeadline: { $cond: [{ $ifNull: ['$dueAt', false] }, 1, 0] } } },
      ] satisfies PipelineStage[] : []),
      {
        $facet: {
          items: [
            { $sort: sort },
            { $skip: skip },
            { $limit: query.limit },
          ],
          totalCount: [{ $count: 'count' }],
        },
      },
    ];

    const aggregated = await this.tasks.aggregate<{
      items: Array<StoredTask & { processingResult?: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED' | 'REASSIGNED' }>;
      totalCount: Array<{ count: number }>;
    }>(pipeline).exec();
    const items = aggregated[0]?.items ?? [];
    const total = aggregated[0]?.totalCount[0]?.count ?? 0;

    const requests = items.length
      ? await this.requests.find({ _id: { $in: items.map((task) => task.requestId) } }).lean().exec()
      : [];
    const requestsById = new Map(requests.map((request) => [request._id.toString(), request as StoredRequest]));
    return {
      data: items.map((task) => ({
        ...this.toTaskResponse(task, requestsById.get(task.requestId.toString())),
        ...(task.processingResult ? { processingResult: task.processingResult } : {}),
      })),
      pagination: createPaginationMetadata(query.page, query.limit, total),
    };
  }

  async inboxDepartments(userId: string, scope: 'pending' | 'processed') {
    return this.tasks.aggregate<{ id: string; name: string }>([
      ...this.inboxTasks(userId, scope),
      { $match: { status: { $in: SCOPE_STATUSES[scope] } } },
      {
        $lookup: {
          from: this.requests.collection.name,
          localField: 'requestId',
          foreignField: '_id',
          pipeline: [{ $project: { requesterSnapshot: 1 } }],
          as: 'request',
        },
      },
      { $unwind: '$request' },
      { $match: { 'request.requesterSnapshot.departmentId': { $type: 'objectId' }, 'request.requesterSnapshot.departmentName': { $type: 'string', $ne: '' } } },
      { $sort: { updatedAt: -1, _id: -1 } },
      { $group: { _id: '$request.requesterSnapshot.departmentId', name: { $first: '$request.requesterSnapshot.departmentName' } } },
      { $sort: { name: 1, _id: 1 } },
      { $project: { _id: 0, id: { $toString: '$_id' }, name: 1 } },
    ]).exec();
  }

  private inboxTasks(userId: string, scope: ApprovalInboxScope, allowedRequestIds?: Types.ObjectId[]): PipelineStage[] {
    const actorId = new Types.ObjectId(userId);
    return [
      {
        $match: {
          assigneeUserId: actorId,
          ...(allowedRequestIds ? { requestId: { $in: allowedRequestIds } } : {}),
        },
      },
      {
        $addFields: {
          _isPendingPriority: { $cond: [{ $eq: ['$status', 'PENDING'] }, 1, 0] },
          _processedRecency: { $ifNull: ['$actedAt', '$updatedAt'] },
        },
      },
      {
        $sort: {
          _isPendingPriority: -1,
          _processedRecency: -1,
          updatedAt: -1,
          assignedAt: -1,
          _id: -1,
        },
      },
      {
        $group: {
          _id: '$requestId',
          task: { $first: '$$ROOT' },
        },
      },
      { $replaceRoot: { newRoot: '$task' } },
      { $unset: ['_isPendingPriority', '_processedRecency'] },
      ...(scope === 'processed' ? [
        {
          $lookup: {
            from: 'approval_histories',
            let: { taskId: '$_id', taskStatus: '$status' },
            pipeline: [
              { $match: { $expr: { $and: [
                { $eq: ['$$taskStatus', 'CANCELLED'] },
                { $eq: ['$taskId', '$$taskId'] },
                { $eq: ['$action', 'REASSIGNED'] },
                { $eq: ['$actorUserId', actorId] },
              ] } } },
              { $limit: 1 },
              { $project: { _id: 1 } },
            ],
            as: '_reassignment',
          },
        },
        { $set: { processingResult: { $cond: [{ $gt: [{ $size: '$_reassignment' }, 0] }, 'REASSIGNED', '$status'] } } },
        { $unset: '_reassignment' },
        { $match: { processingResult: { $in: ['APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'REASSIGNED'] } } },
      ] satisfies PipelineStage[] : []),
    ];
  }

  async findOne(userId: string, id: string, permissionKeys: readonly string[]) {
    const task = await this.tasks.findById(id).lean().exec();
    if (!task) throw this.notFound();
    const storedTask = task as StoredTask;
    if (
      storedTask.assigneeUserId.toString() !== userId
      && !permissionKeys.includes('REQUESTS.VIEW_ALL')
    ) {
      throw this.notFound();
    }
    const request = await this.requests.findById(storedTask.requestId).lean().exec();
    if (!request) throw this.notFound();
    const history = await this.histories.find({ requestId: storedTask.requestId })
      .sort({ sequenceNo: 1, _id: 1 }).lean().exec();
    return {
      ...this.toTaskResponse(storedTask, request as StoredRequest, true),
      history,
      availableActions: this.availableActions(
        storedTask,
        request as StoredRequest,
        userId,
        permissionKeys,
        storedTask.status === 'PENDING' && request.requesterUserId?.toString() !== userId && await this.isEligibleActor(storedTask, userId),
      ),
    };
  }

  approve(
    context: RequestWithContext,
    userId: string,
    id: string,
    comment: string | undefined,
    permissionKeys: readonly string[],
  ) {
    return this.decide(context, userId, id, 'APPROVED', comment, permissionKeys);
  }

  reject(
    context: RequestWithContext,
    userId: string,
    id: string,
    comment: string,
    permissionKeys: readonly string[],
  ) {
    return this.decide(context, userId, id, 'REJECTED', comment, permissionKeys);
  }

  requestRevision(
    context: RequestWithContext,
    userId: string,
    id: string,
    comment: string,
    permissionKeys: readonly string[],
  ) {
    return this.decide(context, userId, id, 'REVISION_REQUESTED', comment, permissionKeys);
  }

  async listReassignCandidates(
    userId: string,
    id: string,
    permissionKeys: readonly string[],
  ) {
    const task = await this.tasks.findById(id).lean().exec();
    if (!task) throw this.notFound();
    const storedTask = task as StoredTask;
    if (
      storedTask.assigneeUserId.toString() !== userId
      && !permissionKeys.includes('REQUESTS.VIEW_ALL')
    ) {
      throw this.notFound();
    }
    const request = await this.requests.findById(storedTask.requestId).lean().exec();
    if (!request) throw this.notFound();

    if (!await this.isEligibleActor(storedTask, storedTask.assigneeUserId.toString())) {
      throw this.approverUnavailable();
    }
    const eligible = await this.reassignment.findCandidates(request, storedTask, userId);
    if (!eligible.length) return [];
    const candidateUsers = eligible.map(candidate => ({ _id: candidate.userId, employeeId: candidate.employeeId }));
    const callerUser = await this.users.findById(userId).select({ employeeId: 1 }).lean().exec();

    const employeeIds = [
      ...(callerUser?.employeeId ? [callerUser.employeeId] : []),
      ...candidateUsers
        .map((candidate) => candidate.employeeId)
        .filter((employeeId): employeeId is Types.ObjectId => Boolean(employeeId)),
    ];
    const employees = employeeIds.length
      ? await this.employees.find({ _id: { $in: employeeIds }, isActive: true })
          .select({
            _id: 1,
            employeeCode: 1,
            fullName: 1,
            departmentId: 1,
            workUnitId: 1,
            positionId: 1,
          })
          .lean()
          .exec()
      : [];
    const employeesById = new Map(employees.map((emp) => [emp._id.toString(), emp]));
    const callerEmployee = callerUser?.employeeId
      ? employeesById.get(callerUser.employeeId.toString())
      : undefined;

    const departmentIds = new Set<string>();
    const positionIds = new Set<string>();
    for (const emp of employees) {
      if (emp.departmentId) departmentIds.add(emp.departmentId.toString());
      if (emp.workUnitId) departmentIds.add(emp.workUnitId.toString());
      if (emp.positionId) positionIds.add(emp.positionId.toString());
    }

    const [departments, positions] = await Promise.all([
      departmentIds.size
        ? this.departments.find({ _id: { $in: [...departmentIds].map((deptId) => new Types.ObjectId(deptId)) } })
            .select({ _id: 1, name: 1, code: 1 })
            .lean()
            .exec()
        : Promise.resolve([]),
      positionIds.size
        ? this.positions.find({ _id: { $in: [...positionIds].map((posId) => new Types.ObjectId(posId)) } })
            .select({ _id: 1, name: 1, code: 1 })
            .lean()
            .exec()
        : Promise.resolve([]),
    ]);
    const departmentsById = new Map(departments.map((dept) => [dept._id.toString(), dept]));
    const positionsById = new Map(positions.map((pos) => [pos._id.toString(), pos]));

    const callerDepartmentId = callerEmployee?.departmentId?.toString();
    const callerWorkUnitId = callerEmployee?.workUnitId?.toString();
    const callerPositionId = callerEmployee?.positionId?.toString();

    const candidates = candidateUsers
      .map((candidate) => {
        const emp = candidate.employeeId
          ? employeesById.get(candidate.employeeId.toString())
          : undefined;
        if (!emp) return null;
        const departmentId = emp.departmentId?.toString();
        const workUnitId = emp.workUnitId?.toString();
        const positionId = emp.positionId?.toString();
        const dept = departmentId ? departmentsById.get(departmentId) : undefined;
        const workUnit = workUnitId ? departmentsById.get(workUnitId) : undefined;
        const pos = positionId ? positionsById.get(positionId) : undefined;
        const isSameDepartment = Boolean(
          (callerDepartmentId && departmentId && callerDepartmentId === departmentId)
          || (!callerDepartmentId && !departmentId && callerWorkUnitId && workUnitId && callerWorkUnitId === workUnitId),
        );
        const isSamePosition = Boolean(callerPositionId && positionId && callerPositionId === positionId);
        return {
          id: candidate._id.toString(),
          userId: candidate._id.toString(),
          employeeId: emp._id.toString(),
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          ...(departmentId ? { departmentId } : {}),
          ...(dept?.name ? { departmentName: dept.name } : {}),
          ...(workUnitId ? { workUnitId } : {}),
          ...(workUnit?.name ? { workUnitName: workUnit.name } : {}),
          ...(positionId ? { positionId } : {}),
          ...(pos?.name ? { positionName: pos.name } : {}),
          isSameDepartment,
          isSamePosition,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    candidates.sort((left, right) => {
      const leftRank = (left.isSamePosition ? 2 : 0) + (left.isSameDepartment ? 1 : 0);
      const rightRank = (right.isSamePosition ? 2 : 0) + (right.isSameDepartment ? 1 : 0);
      if (leftRank !== rightRank) return rightRank - leftRank;
      return left.fullName.localeCompare(right.fullName, 'vi');
    });

    return candidates;
  }

  async reassign(
    context: RequestWithContext,
    userId: string,
    id: string,
    newAssigneeUserId: string,
    reason: string,
    permissionKeys: readonly string[],
  ) {
    const newTaskId = await this.withTaskConflictContext(id, () => this.inTransaction(async (session) => {
      const task = await this.assignedTask(id, userId, session);
      if (task.status !== 'PENDING') throw this.taskAlreadyProcessed();
      const request = await this.currentRequest(task, session);
      if (!this.reassignAllowed(request, task.stepKey)) {
        throw new ConflictException({
          code: 'REASSIGN_NOT_ALLOWED',
          message: 'Bước phê duyệt hiện tại không cho phép chuyển giao người xử lý.',
        });
      }
      if (newAssigneeUserId === userId) {
        throw new BadRequestException({
          code: 'SAME_APPROVAL_ASSIGNEE',
          message: 'Người nhận mới phải khác người đang được giao task.',
        });
      }
      if (newAssigneeUserId === request.requesterUserId?.toString()) {
        throw new BadRequestException({
          code: 'REQUESTER_CANNOT_REASSIGN',
          message: 'Không thể chuyển giao phê duyệt cho chính người tạo phiếu.',
        });
      }
      await this.requireEligibleActor(task, userId, session);
      const candidates = await this.reassignment.findCandidates(request, task, userId, session);
      if (!candidates.some(candidate => candidate.userId.toString() === newAssigneeUserId)) {
        throw new BadRequestException({ code: 'ASSIGNEE_OUTSIDE_REASSIGNMENT_AUTHORITY', message: 'Người nhận không thuộc phạm vi được phép nhận chuyển giao của bước này hoặc đã được xác định phê duyệt ở bước khác.' });
      }
      const assignee = await this.resolveEligibleAssignee(newAssigneeUserId, session);
      const [existing, approvedPriorStep] = await Promise.all([
        this.tasks.exists({
          requestId: task.requestId,
          stepKey: task.stepKey,
          stepRunNo: task.stepRunNo,
          assigneeUserId: assignee.userId,
        }).session(session),
        this.tasks.exists({
          requestId: task.requestId,
          assigneeUserId: assignee.userId,
          status: 'APPROVED',
        }).session(session),
      ]);
      if (existing) {
        throw new ConflictException({
          code: 'ASSIGNEE_ALREADY_HAS_TASK',
          message: 'Người dùng này đã có task trong cùng bước xử lý.',
        });
      }
      if (approvedPriorStep) {
        throw new ConflictException({
          code: 'PRIOR_APPROVER_CANNOT_REASSIGN',
          message: 'Người này đã phê duyệt ở bước trước của phiếu nên không thể nhận chuyển giao.',
        });
      }

      const updated = await this.tasks.findOneAndUpdate(
        {
          _id: task._id,
          assigneeUserId: new Types.ObjectId(userId),
          status: 'PENDING',
          __v: task.get('__v'),
        },
        {
          $set: {
            status: 'CANCELLED',
            actedAt: new Date(),
            cancelReason: reason,
          },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', runValidators: true, session },
      ).exec();
      if (!updated) throw this.taskAlreadyProcessed();

      let replacement: ApprovalTaskDocument;
      try {
        [replacement] = await this.tasks.create([{
          requestId: task.requestId,
          stepKey: task.stepKey,
          stepNameSnapshot: task.stepNameSnapshot,
          stepRunNo: task.stepRunNo,
          assigneeUserId: assignee.userId,
          assigneeEmployeeId: assignee.employeeId,
          assigneeSnapshot: assignee.snapshot,
          assigneeRuleSnapshot: task.assigneeRuleSnapshot,
          approvalMode: task.approvalMode,
          requiredApprovals: task.requiredApprovals,
          revisionRound: task.revisionRound,
          status: 'PENDING',
          assignedAt: new Date(),
          dueAt: task.dueAt,
        }], { session });
      } catch (error) {
        if (isMongoDuplicateKeyError(error)) {
          throw new ConflictException({
            code: 'ASSIGNEE_ALREADY_HAS_TASK',
            message: 'Người dùng này đã có task trong cùng bước xử lý.',
          });
        }
        throw error;
      }
      await this.workflowHistory.record(request, {
        taskId: task._id,
        stepKey: task.stepKey,
        stepRunNo: task.stepRunNo,
        actorUserId: new Types.ObjectId(userId),
        actorSnapshot: task.assigneeSnapshot,
        action: 'REASSIGNED',
        fromStatus: 'PENDING',
        toStatus: 'CANCELLED',
        comment: reason,
        metadata: {
          newTaskId: replacement._id,
          newAssigneeUserId: assignee.userId,
          newAssigneeSnapshot: assignee.snapshot,
        },
      }, session);
      const requesterName = request.requesterSnapshot?.fullName || 'Nhân viên';
      const requestSummary = formatRequestNotificationSummary(request.title, request.requestNo);
      await this.notifications.createPersonal({
        recipientUserId: assignee.userId,
        type: 'APPROVAL',
        title: 'Bạn được chuyển giao một task phê duyệt',
        message: `${requesterName} — ${requestSummary} được chuyển cho bạn — Bước: ${task.stepNameSnapshot}.`,
        link: `/requests/${request._id.toString()}?from=approval-inbox`,
        resource: { type: 'APPROVAL_TASK', id: replacement._id },
        createdByUserId: userId,
        data: {
          action: 'REASSIGNED',
          actorName: task.assigneeSnapshot.fullName,
          comment: reason,
          requestId: request._id.toString(),
          requestNo: request.requestNo,
          stepKey: task.stepKey,
          stepRunNo: task.stepRunNo,
          assignedAt: replacement.assignedAt.toISOString(),
          ...(task.dueAt ? { dueAt: task.dueAt.toISOString() } : {}),
        },
        dedupeKey: this.notificationDedupeKey(
          request._id,
          task.stepKey,
          task.stepRunNo,
          'REASSIGNED',
        ),
      }, session);
      await this.auditLogs.record(context, {
        action: 'APPROVAL.REASSIGNED',
        description: 'Đã chuyển giao task phê duyệt cho người xử lý khác.',
        outcome: AuditOutcome.SUCCESS,
        resource: {
          type: 'APPROVAL_TASK',
          id: task._id.toString(),
          code: task.stepKey,
          name: task.stepNameSnapshot,
        },
        changes: {
          before: {
            status: 'PENDING',
            assigneeId: task.assigneeUserId.toString(),
          },
          after: {
            status: 'CANCELLED',
            assigneeId: assignee.userId.toString(),
          },
        },
        metadata: {
          requestId: request._id.toString(),
          requestNo: request.requestNo,
          requestTitle: request.title,
          newTaskId: replacement._id.toString(),
          stepKey: task.stepKey,
          stepName: task.stepNameSnapshot,
          stepRunNo: task.stepRunNo,
          reason,
        },
      }, session);
      return replacement._id.toString();
    }));
    return {
      previousTask: await this.findOne(userId, id, permissionKeys),
      newTaskId,
    };
  }

  private async decide(
    context: RequestWithContext,
    userId: string,
    id: string,
    decision: Decision,
    comment: string | undefined,
    permissionKeys: readonly string[],
  ) {
    if (decision !== 'APPROVED' && !comment?.trim()) {
      throw new BadRequestException('Nhận xét là bắt buộc khi từ chối hoặc yêu cầu chỉnh sửa.');
    }
    await this.withTaskConflictContext(id, () => this.inTransaction(async (session) => {
      const task = await this.assignedTask(id, userId, session);
      if (task.status !== 'PENDING') throw this.taskAlreadyProcessed();
      const request = await this.currentRequest(task, session);
      if (request.requesterUserId?.toString() === userId) {
        throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'Người tạo phiếu không thể xử lý quyết định phê duyệt của chính mình.' });
      }
      await this.requireEligibleActor(task, userId, session);
      if (
        decision === 'REVISION_REQUESTED'
        && !this.revisionAllowed(request, task.stepKey)
      ) {
        throw new ConflictException({
          code: 'REVISION_NOT_ALLOWED',
          message: 'Bước phê duyệt hiện tại không cho phép yêu cầu bổ sung.',
        });
      }

      const updated = await this.tasks.findOneAndUpdate(
        {
          _id: task._id,
          assigneeUserId: new Types.ObjectId(userId),
          status: 'PENDING',
          __v: task.get('__v'),
        },
        {
          $set: {
            status: decision,
            actedAt: new Date(),
            ...(comment ? { decisionComment: comment } : {}),
          },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', runValidators: true, session },
      ).exec();
      if (!updated) throw this.taskAlreadyProcessed();

      await this.workflowHistory.record(request, {
        taskId: updated._id,
        stepKey: updated.stepKey,
        stepRunNo: updated.stepRunNo,
        actorUserId: new Types.ObjectId(userId),
        actorSnapshot: updated.assigneeSnapshot,
        action: decision,
        fromStatus: 'PENDING',
        toStatus: decision,
        comment,
        metadata: { approvalMode: updated.approvalMode },
      }, session);

      const runTasks = await this.tasks.find({
        requestId: updated.requestId,
        stepKey: updated.stepKey,
        stepRunNo: updated.stepRunNo,
      }).session(session).exec();
      const outcome = this.stepOutcome(updated, decision, runTasks);
      if (outcome) {
        await this.closeRemainingTasks(request, updated, outcome, runTasks, session);
        await this.runtime.continueTransition(request, outcome, session, {
          comment: comment?.trim() || undefined,
          actorUserId: userId,
          actorName: updated.assigneeSnapshot?.fullName,
          decisionStepKey: updated.stepKey,
        });
      }
      await this.auditLogs.record(context, {
        action: `APPROVAL.${decision}`,
        description: this.decisionAuditDescription(decision),
        outcome: AuditOutcome.SUCCESS,
        resource: {
          type: 'APPROVAL_TASK',
          id: updated._id.toString(),
          code: updated.stepKey,
          name: updated.stepNameSnapshot,
        },
        changes: {
          before: { status: 'PENDING' },
          after: { status: updated.status },
        },
        metadata: {
          requestId: request._id.toString(),
          requestNo: request.requestNo,
          requestTitle: request.title,
          stepKey: updated.stepKey,
          stepName: updated.stepNameSnapshot,
          stepRunNo: updated.stepRunNo,
          approvalMode: updated.approvalMode,
          stepOutcome: outcome,
        },
      }, session);
    }));
    return this.findOne(userId, id, permissionKeys);
  }

  private stepOutcome(
    actedTask: ApprovalTaskDocument,
    decision: Decision,
    runTasks: ApprovalTaskDocument[],
  ): Decision | undefined {
    if (decision === 'REVISION_REQUESTED') return decision;
    if (actedTask.approvalMode === 'ANY') return decision;
    if (actedTask.approvalMode === 'ALL') {
      if (decision === 'REJECTED') return decision;
      const approved = runTasks.filter((task) => task.status === 'APPROVED').length;
      return approved >= actedTask.requiredApprovals ? 'APPROVED' : undefined;
    }

    const approved = runTasks.filter((task) => task.status === 'APPROVED').length;
    if (approved >= actedTask.requiredApprovals) return 'APPROVED';
    const pending = runTasks.filter((task) => task.status === 'PENDING').length;
    return approved + pending < actedTask.requiredApprovals ? 'REJECTED' : undefined;
  }

  private async closeRemainingTasks(
    request: RequestDocument,
    actedTask: ApprovalTaskDocument,
    outcome: Decision,
    runTasks: ApprovalTaskDocument[],
    session: ClientSession,
  ): Promise<void> {
    const pending = runTasks.filter((task) => task.status === 'PENDING');
    if (!pending.length) return;
    const nextStatus: ApprovalTaskStatus = outcome === 'REVISION_REQUESTED' ? 'CANCELLED' : 'SKIPPED';
    const now = new Date();
    const cancelReason = outcome === 'REVISION_REQUESTED'
      ? 'Bước xử lý đã yêu cầu người gửi chỉnh sửa phiếu.'
      : undefined;
    await this.tasks.updateMany(
      { _id: { $in: pending.map((task) => task._id) }, status: 'PENDING' },
      {
        $set: {
          status: nextStatus,
          actedAt: now,
          ...(cancelReason ? { cancelReason } : {}),
        },
        $inc: { __v: 1 },
      },
      { session, runValidators: true },
    ).exec();

    for (const task of pending) {
      await this.workflowHistory.record(request, {
        taskId: task._id,
        stepKey: task.stepKey,
        stepRunNo: task.stepRunNo,
        action: nextStatus === 'SKIPPED' ? 'AUTO_SKIPPED' : 'CANCELLED',
        fromStatus: 'PENDING',
        toStatus: nextStatus,
        metadata: {
          stepOutcome: outcome,
          decidedByTaskId: actedTask._id,
        },
      }, session);
    }
  }

  private async assignedTask(id: string, userId: string, session: ClientSession): Promise<ApprovalTaskDocument> {
    const task = await this.tasks.findById(id).session(session).exec();
    if (!task) throw this.notFound();
    if (task.assigneeUserId.toString() !== userId) throw this.taskAlreadyProcessed();
    return task;
  }

  private async currentRequest(task: ApprovalTaskDocument, session: ClientSession): Promise<RequestDocument> {
    const request = await this.requests.findById(task.requestId).session(session).exec();
    if (
      !request
      || request.status !== 'IN_PROGRESS'
      || request.currentStepKey !== task.stepKey
      || request.currentStepRunNo !== task.stepRunNo
    ) {
      throw this.taskAlreadyProcessed();
    }
    return request;
  }

  private async resolveEligibleAssignee(userId: string, session: ClientSession) {
    const user = await this.users.findOne({ _id: userId, isActive: true })
      .select({ _id: 1, displayName: 1, email: 1, employeeId: 1, roleIds: 1 })
      .session(session).lean().exec();
    if (!user) {
      throw new BadRequestException({
        code: 'INVALID_APPROVAL_ASSIGNEE',
        message: 'Người nhận mới không tồn tại hoặc đã ngưng hoạt động.',
      });
    }
    const role = await this.roles.findOneAndUpdate({
      _id: { $in: user.roleIds },
      isActive: true,
      permissionKeys: 'APPROVALS.HANDLE',
    }, { $inc: { approvalAssignmentVersion: 1 } }, { session, timestamps: false }).select({ _id: 1 }).lean().exec();
    if (!role) {
      throw new BadRequestException({
        code: 'ASSIGNEE_PERMISSION_REQUIRED',
        message: 'Người nhận mới chưa có vai trò đang hoạt động được cấp quyền Phê duyệt phiếu.',
      });
    }

    if (!user.employeeId) {
      throw new BadRequestException({
        code: 'INVALID_APPROVAL_ASSIGNEE',
        message: 'Người nhận mới chưa được liên kết hồ sơ nhân viên đang hoạt động.',
      });
    }
    const employee = await this.employees.findOne({ _id: user.employeeId, isActive: true })
      .select({ employeeCode: 1, fullName: 1, departmentId: 1, positionId: 1 })
      .session(session).lean().exec();
    if (!employee) {
      throw new BadRequestException({
        code: 'INVALID_APPROVAL_ASSIGNEE',
        message: 'Hồ sơ nhân viên của người nhận mới đã ngưng hoạt động.',
      });
    }
    const locked = await this.users.updateOne(
      { _id: user._id, isActive: true },
      { $inc: { approvalAssignmentVersion: 1 } },
      { session },
    ).exec();
    if (locked.matchedCount !== 1) {
      throw new ConflictException({ code: 'APPROVER_UNAVAILABLE', message: 'Người nhận đã thay đổi trạng thái. Vui lòng thử lại.' });
    }
    const [department, position] = await Promise.all([
      this.departments.findById(employee.departmentId).select({ name: 1 }).session(session).lean().exec(),
      this.positions.findById(employee.positionId).select({ name: 1 }).session(session).lean().exec(),
    ]);
    return {
      userId: user._id,
      employeeId: employee._id,
      snapshot: {
        fullName: employee.fullName,
        employeeCode: employee.employeeCode,
        departmentName: department?.name,
        positionName: position?.name,
      } satisfies ApprovalAssigneeSnapshot,
    };
  }

  private async isEligibleActor(task: StoredTask, userId: string, session?: ClientSession): Promise<boolean> {
    if (task.assigneeUserId.toString() !== userId) return false;
    const eligible = await findApproverEligibleUserIds(this.roles, this.users, this.employees, session, [new Types.ObjectId(userId)]);
    if (!eligible.length) return false;
    if (!task.assigneeEmployeeId) return true;
    const user = await queryWithSession(this.users.findById(userId), session).select({ employeeId: 1 }).lean().exec();
    return user?.employeeId?.toString() === task.assigneeEmployeeId.toString();
  }

  private async requireEligibleActor(task: StoredTask, userId: string, session: ClientSession): Promise<void> {
    if (!await this.isEligibleActor(task, userId, session)) {
      throw this.approverUnavailable();
    }
    // Conflict with offboarding/account-link changes, then recheck on transaction retry.
    const locked = await this.users.updateOne({ _id: userId, isActive: true }, { $inc: { approvalAssignmentVersion: 1 } }, { session, timestamps: false }).exec();
    if (locked.matchedCount !== 1) {
      throw new ForbiddenException({ code: 'APPROVER_UNAVAILABLE', message: 'Tài khoản không còn đủ điều kiện xử lý tác vụ này.' });
    }
  }

  private approverUnavailable(): ForbiddenException {
    return new ForbiddenException({
      code: 'APPROVER_UNAVAILABLE',
      message: 'Tài khoản hoặc hồ sơ nhân viên không còn đủ điều kiện xử lý tác vụ này.',
    });
  }

  private availableActions(
    task: StoredTask,
    request: StoredRequest,
    userId: string,
    permissionKeys: readonly string[],
    eligibleActor = true,
  ) {
    const assigned = task.assigneeUserId.toString() === userId;
    const current = task.status === 'PENDING'
      && request.status === 'IN_PROGRESS'
      && request.currentStepKey === task.stepKey
      && request.currentStepRunNo === task.stepRunNo;
    const canDecide = assigned && current && permissionKeys.includes('APPROVALS.HANDLE') && eligibleActor;
    return {
      canApprove: canDecide,
      canReject: canDecide,
      canRequestRevision: canDecide && this.revisionAllowed(request, task.stepKey),
      canReassign: canDecide && this.reassignAllowed(request, task.stepKey),
    };
  }

  private toTaskResponse(task: StoredTask, request?: StoredRequest, includeRequestData = false) {
    return {
      id: task._id.toString(),
      requestId: task.requestId.toString(),
      stepKey: task.stepKey,
      stepName: task.stepNameSnapshot,
      stepRunNo: task.stepRunNo,
      assigneeUserId: task.assigneeUserId.toString(),
      assigneeSnapshot: task.assigneeSnapshot,
      approvalMode: task.approvalMode,
      requiredApprovals: task.requiredApprovals,
      revisionRound: task.revisionRound,
      status: task.status,
      assignedAt: task.assignedAt,
      dueAt: task.dueAt,
      actedAt: task.actedAt,
      decisionComment: task.decisionComment,
      isOverdue: task.status === 'PENDING' && Boolean(task.dueAt && task.dueAt < new Date()),
      ...(request ? {
        request: {
          id: request._id.toString(),
          requestNo: request.requestNo,
          title: request.title,
          status: request.status,
          requesterSnapshot: request.requesterSnapshot,
          submittedAt: request.submittedAt,
          form: this.formSummary(request.formSnapshot, request.formVersion),
          ...(includeRequestData ? {
            formData: request.formData,
            formSnapshot: request.formSnapshot,
          } : {}),
        },
      } : {}),
    };
  }

  private formSummary(snapshot: Record<string, unknown> | undefined, version: number) {
    if (!snapshot) return { version };
    return {
      ...(typeof snapshot.id === 'string' ? { id: snapshot.id } : {}),
      ...(typeof snapshot.code === 'string' ? { code: snapshot.code } : {}),
      ...(typeof snapshot.name === 'string' ? { name: snapshot.name } : {}),
      version: typeof snapshot.version === 'number' ? snapshot.version : version,
    };
  }

  private async inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = await this.connection.startSession();
    try {
      let completed = false;
      let result: T | undefined;
      await session.withTransaction(async () => {
        result = await work(session);
        completed = true;
      });
      if (!completed) throw new Error('Transaction did not complete.');
      return result as T;
    } catch (error) {
      if (this.isConcurrencyError(error)) throw this.taskAlreadyProcessed();
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private taskAlreadyProcessed(
    message = 'Bước này đã được xử lý hoặc trạng thái phiếu đã thay đổi. Vui lòng tải lại dữ liệu.',
  ): ConflictException {
    return new ConflictException({
      code: 'TASK_ALREADY_PROCESSED',
      message,
    });
  }

  private async withTaskConflictContext<T>(taskId: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (this.isTaskAlreadyProcessedError(error)) {
        throw await this.buildTaskAlreadyProcessedConflict(taskId);
      }
      throw error;
    }
  }

  private isTaskAlreadyProcessedError(error: unknown): boolean {
    if (!(error instanceof ConflictException)) return false;
    const response = error.getResponse();
    return this.isRecord(response) && response.code === 'TASK_ALREADY_PROCESSED';
  }

  private async buildTaskAlreadyProcessedConflict(taskId: string): Promise<ConflictException> {
    try {
      // Read outside the aborted/completed transaction session so MongoDB sees the committed writer.
      const task = await this.tasks
        .findById(taskId)
        .select({ requestId: 1, stepKey: 1, stepRunNo: 1, status: 1, assigneeSnapshot: 1 })
        .lean()
        .exec();
      if (!task) return this.taskAlreadyProcessed();

      const decidedTask = await this.tasks
        .findOne({
          requestId: task.requestId,
          stepKey: task.stepKey,
          stepRunNo: task.stepRunNo,
          status: { $in: ['APPROVED', 'REJECTED', 'REVISION_REQUESTED'] },
        })
        .sort({ actedAt: -1, updatedAt: -1 })
        .select({ status: 1, assigneeSnapshot: 1 })
        .lean()
        .exec();
      if (decidedTask) {
        const actorName = decidedTask.assigneeSnapshot?.fullName?.trim();
        const verb = this.decisionVerb(decidedTask.status as Decision);
        return this.taskAlreadyProcessed(
          actorName ? `Bước này vừa được ${actorName} ${verb}.` : `Bước này vừa được ${verb}.`,
        );
      }

      const [request, latestEvent] = await Promise.all([
        this.requests.findById(task.requestId).select({ status: 1 }).lean().exec(),
        this.histories
          .findOne({
            requestId: task.requestId,
            action: { $in: ['REASSIGNED', 'CANCELLED', 'VOIDED'] },
          })
          .sort({ sequenceNo: -1 })
          .select({ action: 1, stepKey: 1, stepRunNo: 1, actorSnapshot: 1 })
          .lean()
          .exec(),
      ]);

      const eventActorName = latestEvent?.actorSnapshot?.fullName?.trim();
      if (
        latestEvent?.action === 'REASSIGNED'
        && latestEvent.stepKey === task.stepKey
        && latestEvent.stepRunNo === task.stepRunNo
      ) {
        return this.taskAlreadyProcessed(
          eventActorName
            ? `Bước này vừa được ${eventActorName} chuyển cho người xử lý khác.`
            : 'Bước này vừa được chuyển cho người xử lý khác.',
        );
      }
      if (request?.status === 'CANCELLED' || latestEvent?.action === 'CANCELLED') {
        return this.taskAlreadyProcessed(
          eventActorName ? `Phiếu này vừa được ${eventActorName} hủy.` : 'Phiếu này vừa bị hủy.',
        );
      }
      if (request?.status === 'VOIDED' || latestEvent?.action === 'VOIDED') {
        return this.taskAlreadyProcessed(
          eventActorName
            ? `Phiếu này vừa được ${eventActorName} vô hiệu hóa.`
            : 'Phiếu này vừa bị vô hiệu hóa.',
        );
      }
      return this.taskAlreadyProcessed();
    } catch {
      return this.taskAlreadyProcessed();
    }
  }

  private decisionVerb(decision: Decision): string {
    if (decision === 'APPROVED') return 'phê duyệt';
    if (decision === 'REJECTED') return 'từ chối';
    return 'yêu cầu bổ sung thông tin';
  }

  private decisionAuditDescription(decision: Decision): string {
    if (decision === 'APPROVED') return 'Đã phê duyệt task được giao.';
    if (decision === 'REJECTED') return 'Đã từ chối task được giao.';
    return 'Đã yêu cầu người gửi bổ sung thông tin.';
  }

  private reassignAllowed(
    request: Pick<Request, 'workflowSnapshot'>,
    stepKey: string,
  ): boolean {
    return isApprovalStepFlagEnabled(request.workflowSnapshot, stepKey, 'allowReassign', true);
  }

  private revisionAllowed(
    request: Pick<Request, 'workflowSnapshot'>,
    stepKey: string,
  ): boolean {
    return isApprovalStepFlagEnabled(request.workflowSnapshot, stepKey, 'allowRevision', true);
  }

  private notificationDedupeKey(
    requestId: Types.ObjectId,
    stepKey: string,
    stepRunNo: number,
    action: string,
  ): string {
    return `REQUEST:${requestId.toString()}:STEP:${stepKey}:RUN:${stepRunNo}:${action}`;
  }

  private notFound(): NotFoundException {
    return new NotFoundException('Không tìm thấy task phê duyệt.');
  }

  private isConcurrencyError(error: unknown): boolean {
    if (!this.isRecord(error)) return false;
    if (error.name === 'VersionError' || error.code === 112 || error.code === 251) return true;
    return Array.isArray(error.errorLabels) && error.errorLabels.some((label) => (
      label === 'TransientTransactionError' || label === 'UnknownTransactionCommitResult'
    ));
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }
}
