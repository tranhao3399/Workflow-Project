import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { ClientSession, Model, Types, type Connection, type QueryFilter } from 'mongoose';
import { queryWithSession, withSerializedTransaction } from '../common/database/serialized-transaction.js';
import { isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import { groupedCommentVersion } from './comment-notification.helper.js';
import { CommentNotificationsService, type CommentNotificationInput } from './comment-notifications.service.js';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import { createPaginationMetadata } from '../common/http/pagination.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import { Department } from '../departments/schemas/department.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { MailService } from '../mail/mail.service.js';
import { Request, type RequestStatus } from '../requests/schemas/request.schema.js';
import { User } from '../users/schemas/user.schema.js';
import type { SafeUser } from '../users/users.service.js';
import { boundAutomaticNotificationText, isResubmittedApprovalAction } from './notification-request-format.helper.js';
import { CreateNotificationDto, ListNotificationsDto } from './dto/notification.dto.js';
import {
  Notification,
  type NotificationTargetType,
  type NotificationType,
} from './schemas/notification.schema.js';
import { NotificationRead } from './schemas/notification-read.schema.js';

type NotificationResult = Notification & { _id: Types.ObjectId; resolvedIsRead?: boolean; sortActivityAt?: Date };
type SessionWithEndedEvent = ClientSession & {
  once?: (event: 'ended', listener: () => void) => unknown;
};
type DuplicateKeyError = {
  code?: unknown;
  keyPattern?: Record<string, unknown>;
  message?: unknown;
};

const NOTIFICATION_DEDUPE_INDEX = 'uniq_notification_dedupe_recipient';
const REQUEST_EMAIL_RESOURCE_TYPES = new Set(['REQUEST', 'APPROVAL_TASK']);
const requestStatusLabels: Record<RequestStatus, string> = {
  DRAFT: 'Nháp',
  IN_PROGRESS: 'Đang xử lý',
  REVISION_REQUESTED: 'Yêu cầu bổ sung',
  APPROVED: 'Đã phê duyệt',
  REJECTED: 'Đã từ chối',
  CANCELLED: 'Đã hủy',
  VOIDED: 'Đã vô hiệu hóa',
};

export interface CreatePersonalNotificationInput {
  recipientUserId: string | Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  resource?: {
    type: string;
    id: string | Types.ObjectId;
  };
  data?: Record<string, unknown>;
  actorUserId?: string | Types.ObjectId;
  createdByUserId?: string | Types.ObjectId;
  dedupeKey: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectModel(Notification.name) private readonly notifications: Model<Notification>,
    @InjectModel(NotificationRead.name) private readonly reads: Model<NotificationRead>,
    private readonly auditLogs: AuditLogService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly mailService?: MailService,
    @Optional() @InjectModel(User.name) private readonly users?: Model<User>,
    @Optional() @InjectModel(Employee.name) private readonly employees?: Model<Employee>,
    @Optional() @InjectModel(Request.name) private readonly requests?: Model<Request>,
    @Optional() @InjectModel(Department.name) private readonly departments?: Model<Department>,
    @Optional() private readonly organizationScope?: OrganizationScopeService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
    @Optional() @InjectModel(ApprovalTask.name) private readonly approvalTasks?: Model<ApprovalTask>,
    @Optional() private readonly commentNotifications?: CommentNotificationsService,
  ) {}

  async findAll(user: SafeUser, query: ListNotificationsDto) {
    const userId = new Types.ObjectId(user.id);
    const pipeline = [
      { $match: { $or: [{ targetType: 'BROADCAST' }, { targetType: 'PERSONAL', recipientUserId: userId }], $and: [{ $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }] }] } },
      { $lookup: { from: 'notification_reads', let: { notificationId: '$_id' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$notificationId', '$$notificationId'] }, { $eq: ['$userId', userId] }] } } }], as: 'readReceipts' } },
      { $addFields: { resolvedIsRead: { $cond: [{ $eq: ['$targetType', 'PERSONAL'] }, '$isRead', { $gt: [{ $size: '$readReceipts' }, 0] }] } } },
      ...(query.isRead === undefined ? [] : [{ $match: { resolvedIsRead: query.isRead } }]),
      { $addFields: { sortActivityAt: { $ifNull: ['$lastActivityAt', '$createdAt'] } } },
      { $sort: { sortActivityAt: -1 as const, _id: -1 as const } },
      { $facet: { data: [{ $skip: (query.page - 1) * query.limit }, { $limit: query.limit }], total: [{ $count: 'value' }] } },
    ];
    const [result] = await this.notifications.aggregate<{ data: NotificationResult[]; total: Array<{ value: number }> }>(pipeline).exec();
    const total = result?.total[0]?.value ?? 0;
    return {
      data: (result?.data ?? []).map((item) => this.toResponse(item, item.resolvedIsRead ?? false)),
      pagination: createPaginationMetadata(query.page, query.limit, total),
    };
  }

  async findOne(user: SafeUser, id: string) {
    const item = await this.findVisible(user, id);
    return this.toResponse(item, await this.readState(user, item));
  }

  private async resolveScopedRecipientFilter(
    actorUserId?: string,
  ): Promise<{ fullAccess: boolean; userQuery: Record<string, unknown> }> {
    const userQuery: Record<string, unknown> = { isActive: true };
    if (!this.organizationScope || !actorUserId) {
      return { fullAccess: true, userQuery };
    }
    const scope = await this.organizationScope.resolve(actorUserId, 'employee');
    if (scope.fullAccess) {
      return { fullAccess: true, userQuery };
    }
    if (!this.employees) {
      return { fullAccess: false, userQuery: { _id: { $in: [] } } };
    }
    const employeeFilter = await this.organizationScope.employeeFilter(actorUserId);
    const matchingEmployees = await this.employees
      .find({ ...employeeFilter, isActive: true })
      .select({ _id: 1 })
      .lean()
      .exec();
    const employeeIds = matchingEmployees.map((emp) => emp._id);
    if (employeeIds.length === 0) {
      return { fullAccess: false, userQuery: { _id: { $in: [] } } };
    }
    userQuery.employeeId = { $in: employeeIds };
    if (Types.ObjectId.isValid(actorUserId)) {
      userQuery._id = { $ne: new Types.ObjectId(actorUserId) };
    }
    return { fullAccess: false, userQuery };
  }

  async listRecipients(actor?: Pick<SafeUser, 'id'>) {
    if (!this.users) return [];
    const { fullAccess, userQuery } = await this.resolveScopedRecipientFilter(actor?.id);
    if (!fullAccess && '_id' in userQuery && typeof userQuery._id === 'object' && userQuery._id !== null && '$in' in userQuery._id) {
      return [];
    }
    const users = await this.users
      .find(userQuery)
      .select({ _id: 1, displayName: 1, email: 1, employeeId: 1 })
      .sort({ email: 1 })
      .lean()
      .exec();
    const employeeIds = users
      .map((item) => item.employeeId)
      .filter((item): item is Types.ObjectId => Boolean(item));
    const employeeMap = new Map<
      string,
      { fullName?: string; employeeCode?: string; departmentId?: string }
    >();
    const departmentIds = new Set<string>();
    if (this.employees && employeeIds.length > 0) {
      const employees = await this.employees
        .find({ _id: { $in: employeeIds } })
        .select({ _id: 1, fullName: 1, employeeCode: 1, departmentId: 1, workUnitId: 1 })
        .lean()
        .exec();
      for (const emp of employees) {
        const unitId = (emp.workUnitId ?? emp.departmentId)?.toString();
        if (unitId) {
          departmentIds.add(unitId);
        }
        employeeMap.set(emp._id.toString(), {
          fullName: emp.fullName,
          employeeCode: emp.employeeCode,
          departmentId: unitId,
        });
      }
    }
    const departmentNameMap = new Map<string, string>();
    if (this.departments && departmentIds.size > 0) {
      const departments = await this.departments
        .find({ _id: { $in: Array.from(departmentIds, (id) => new Types.ObjectId(id)) } })
        .select({ _id: 1, name: 1 })
        .lean()
        .exec();
      for (const dept of departments) {
        if (dept.name?.trim()) {
          departmentNameMap.set(dept._id.toString(), dept.name.trim());
        }
      }
    }
    return users.map((user) => {
      const emp = user.employeeId ? employeeMap.get(user.employeeId.toString()) : undefined;
      const departmentName = emp?.departmentId ? departmentNameMap.get(emp.departmentId) : undefined;
      return {
        id: user._id.toString(),
        fullName: emp?.fullName?.trim() || user.displayName?.trim() || user.email,
        email: user.email,
        ...(emp?.employeeCode ? { employeeCode: emp.employeeCode } : {}),
        ...(departmentName ? { departmentName } : {}),
      };
    });
  }

  async create(request: RequestWithContext, input: CreateNotificationDto) {
    const manualType: NotificationType = 'SYSTEM';
    const requestedUserIds = Array.from(
      new Set([...(input.userIds ?? []), ...(input.userId ? [input.userId] : [])].filter(Boolean)),
    );
    const { fullAccess, userQuery } = await this.resolveScopedRecipientFilter(request.user?.id);
    let targetUserIds = requestedUserIds;
    if (!fullAccess) {
      const scopedUsers = this.users
        ? await this.users.find(userQuery).select({ _id: 1 }).lean().exec()
        : [];
      const allowedUserIds = scopedUsers.map((user) => user._id.toString());
      const allowedSet = new Set(allowedUserIds);
      if (requestedUserIds.length > 0) {
        if (requestedUserIds.some((uid) => !allowedSet.has(uid))) {
          throw new ForbiddenException('Bạn chỉ có thể gửi thông báo cho nhân sự thuộc phạm vi quản lý của mình.');
        }
        targetUserIds = requestedUserIds;
      } else {
        if (allowedUserIds.length === 0) {
          throw new BadRequestException('Hiện chưa có nhân sự nào thuộc phạm vi quản lý của bạn đang có tài khoản hoạt động.');
        }
        targetUserIds = allowedUserIds;
      }
    }

    const operationKey = input.dedupeKey?.trim() || randomUUID();
    const batchKey = 'MANUAL:' + createHash('sha256').update((request.user?.id ?? '') + ':' + operationKey).digest('hex');
    const recipients = [...targetUserIds].sort();
    const signature = createHash('sha256').update(JSON.stringify({ recipients, title: input.title, description: input.description })).digest('hex');
    return withSerializedTransaction(this.connection, 'NOTIFICATION:' + batchKey, async (session) => {
      if (input.dedupeKey) {
        const previous = await queryWithSession(this.notifications.find({ dedupeKey: batchKey }), session).sort({ _id: 1 }).lean().exec();
        if (previous.length) {
          if (previous.length !== Math.max(1, recipients.length) || previous.some((item) => item.data?.manualSignature !== signature)) {
            throw new ConflictException('Nội dung lượt gửi đã thay đổi. Vui lòng tạo lượt gửi mới.');
          }
          return this.toResponse(previous[0], previous[0].isRead);
        }
      }
      let first: NotificationResult | undefined;
      for (const uid of recipients.length ? recipients : [undefined]) {
        const document = {
          targetType: uid ? 'PERSONAL' as const : 'BROADCAST' as const,
          ...(uid ? { recipientUserId: new Types.ObjectId(uid) } : {}),
          type: manualType, title: input.title, message: input.description, isRead: false,
          createdByUserId: request.user?.id, dedupeKey: batchKey, data: { manualSignature: signature },
        };
        const item = session ? (await this.notifications.create([document], { session }))[0] : await this.notifications.create(document);
        first ??= item.toObject() as NotificationResult;
      }
      const item = first!;
      const event = {
        action: 'NOTIFICATION.CREATED', outcome: AuditOutcome.SUCCESS,
        resource: { type: 'NOTIFICATION', id: item._id.toString(), code: item.title },
        changes: { after: { userIds: recipients, recipientCount: recipients.length, type: item.type, title: item.title } },
      };
      if (session) await this.auditLogs.record(request, event, session);
      else await this.auditLogs.record(request, event);
      return this.toResponse(item, false);
    });
  }

  async createPersonal(
    input: CreatePersonalNotificationInput,
    session?: ClientSession,
  ): Promise<NotificationResult | null> {
    const recipientUserId = this.toObjectId(input.recipientUserId);
    const actorUserId = input.actorUserId ?? input.createdByUserId;
    if (actorUserId && recipientUserId.equals(this.toObjectId(actorUserId))) {
      return null;
    }
    const dedupeKey = input.dedupeKey.trim();
    const existing = await this.findByDedupeKey(
      dedupeKey,
      'PERSONAL',
      recipientUserId,
      session,
    );
    if (existing) return existing;

    const document = {
      targetType: 'PERSONAL' as const,
      recipientUserId,
      type: input.type,
      title: boundAutomaticNotificationText(input.title, 160),
      message: boundAutomaticNotificationText(input.message, 500),
      isRead: false,
      ...(input.link ? { link: input.link.trim() } : {}),
      ...(input.resource ? {
        resource: {
          type: input.resource.type.trim().toUpperCase(),
          id: this.toObjectId(input.resource.id),
        },
      } : {}),
      ...(input.data ? { data: input.data } : {}),
      ...(actorUserId ? {
        createdByUserId: this.toObjectId(actorUserId),
      } : {}),
      dedupeKey,
      ...(input.type === 'SLA' ? { emailDelivery: { status: 'PENDING' as const, attempts: 0, nextAttemptAt: new Date() } } : {}),
    };

    try {
      const created = await this.notifications.create([document], { session });
      const createdObject = created[0].toObject() as NotificationResult;
      if (input.type !== 'SLA' && !this.isCommentNotification(input)) {
        this.scheduleRequestNotificationEmail(createdObject._id, input, session);
      }
      return createdObject;
    } catch (error) {
      if (!this.isDedupeConflict(error) || session) throw error;
      const duplicate = await this.findByDedupeKey(
        dedupeKey,
        'PERSONAL',
        recipientUserId,
      );
      if (!duplicate) throw error;
      return duplicate;
    }
  }

  async createComment(input: CommentNotificationInput, session: ClientSession) {
    if (!this.commentNotifications) throw new Error('Comment notification service is unavailable.');
    return this.commentNotifications.create(input, session);
  }

  async updateRead(user: SafeUser, id: string, isRead: boolean, commentCount?: number) {
    const item = await this.findVisible(user, id);
    if (item.targetType === 'PERSONAL') {
      const version = groupedCommentVersion(item);
      if (version !== undefined && isRead) {
        if (item.isRead) return this.toResponse(item, true);
        const updated = await this.notifications.findOneAndUpdate({
          _id: item._id, recipientUserId: user.id, isRead: false,
          'data.commentCount': commentCount ?? version,
        }, { $set: { isRead: true, readAt: new Date() } }, { returnDocument: 'after' }).lean().exec();
        // A newer comment won the race: leave it unread and return the current version.
        return updated ? this.toResponse(updated, true) : this.findOne(user, id);
      }
      let updated: NotificationResult | null;
      try {
        updated = await this.notifications.findByIdAndUpdate(id, isRead
          ? { $set: { isRead: true, readAt: new Date() } }
          : { $set: { isRead: false }, $unset: { readAt: 1 } }, { returnDocument: 'after' }).lean().exec();
      } catch (error) {
        if (item.type === 'COMMENT' && isMongoDuplicateKeyError(error)) {
          throw new ConflictException('Phiếu này đã có thông báo bình luận chưa đọc mới hơn.');
        }
        throw error;
      }
      if (!updated) throw new NotFoundException('Không tìm thấy thông báo.');
      return this.toResponse(updated, updated.isRead);
    }
    const notificationId = new Types.ObjectId(id);
    const userId = new Types.ObjectId(user.id);
    if (isRead) {
      await this.reads.updateOne({ notificationId, userId }, { $setOnInsert: { notificationId, userId } }, { upsert: true }).exec();
    } else {
      await this.reads.deleteOne({ notificationId, userId }).exec();
    }
    return this.toResponse(item, isRead);
  }

  async markAllRead(user: SafeUser): Promise<{ updatedCount: number }> {
    const userId = new Types.ObjectId(user.id);
    const now = new Date();
    const activeFilter = {
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
    };
    const grouped = { type: 'COMMENT' as const, 'data.commentCount': { $gte: 1 } };
    const [personalResult, broadcasts, commentSnapshots] = await Promise.all([
      this.notifications.updateMany(
        {
          targetType: 'PERSONAL',
          recipientUserId: userId,
          isRead: false,
          $nor: [grouped],
          ...activeFilter,
        },
        { $set: { isRead: true, readAt: now } },
      ).exec(),
      this.notifications.find({ targetType: 'BROADCAST', ...activeFilter }).select({ _id: 1 }).lean().exec(),
      this.notifications.find({ targetType: 'PERSONAL', recipientUserId: userId, isRead: false, ...grouped, ...activeFilter })
        .select({ _id: 1, data: 1 }).lean().exec(),
    ]);
    const commentResult = commentSnapshots.length ? await this.notifications.bulkWrite(commentSnapshots.map((item) => ({
      updateOne: {
        filter: { _id: item._id, recipientUserId: userId, isRead: false, 'data.commentCount': item.data?.commentCount },
        update: { $set: { isRead: true, readAt: now } },
      },
    })), { ordered: false }) : { modifiedCount: 0 };
    const personalUpdatedCount = personalResult.modifiedCount + commentResult.modifiedCount;

    if (broadcasts.length === 0) {
      return { updatedCount: personalUpdatedCount };
    }

    const broadcastResult = await this.reads.bulkWrite(
      broadcasts.map((notification) => ({
        updateOne: {
          filter: { notificationId: notification._id, userId },
          update: { $setOnInsert: { notificationId: notification._id, userId, readAt: now } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    return {
      updatedCount: personalUpdatedCount + broadcastResult.upsertedCount,
    };
  }

  /**
   * Marks unread personal notifications targeting a specific request (or its active approval task) as read
   * when the recipient opens the request detail view.
   */
  async markRequestNotificationsRead(
    userId: string,
    requestId: string,
    approvalTaskId?: string,
  ): Promise<number> {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(requestId)) {
      return 0;
    }
    const recipientUserId = new Types.ObjectId(userId);
    const requestObjectId = new Types.ObjectId(requestId);
    const targets: Array<Record<string, unknown>> = [
      { 'resource.type': 'REQUEST', 'resource.id': requestObjectId },
      { 'data.requestId': requestId },
    ];
    if (approvalTaskId && Types.ObjectId.isValid(approvalTaskId)) {
      targets.push({
        'resource.type': 'APPROVAL_TASK',
        'resource.id': new Types.ObjectId(approvalTaskId),
      });
    }
    const result = await this.notifications.updateMany(
      {
        targetType: 'PERSONAL',
        recipientUserId,
        isRead: false,
        type: { $ne: 'COMMENT' },
        'data.action': { $ne: 'COMMENTED' },
        $or: targets,
      },
      { $set: { isRead: true, readAt: new Date() } },
    ).exec();
    return result.modifiedCount ?? 0;
  }

  private async findVisible(user: SafeUser, id: string): Promise<NotificationResult> {
    const item = await this.notifications.findOne({
      _id: id,
      $or: [{ targetType: 'BROADCAST' }, { targetType: 'PERSONAL', recipientUserId: user.id }],
      $and: [{ $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }] }],
    }).lean().exec();
    if (!item) throw new NotFoundException('Không tìm thấy thông báo.');
    return item as NotificationResult;
  }

  private async readState(user: SafeUser, item: NotificationResult) {
    if (item.targetType === 'PERSONAL') return item.isRead;
    return Boolean(await this.reads.exists({ notificationId: item._id, userId: new Types.ObjectId(user.id) }));
  }

  private async findByDedupeKey(
    dedupeKey: string,
    targetType: NotificationTargetType,
    recipientUserId?: Types.ObjectId,
    session?: ClientSession,
  ): Promise<NotificationResult | null> {
    const recipientFilter = recipientUserId
      ? { recipientUserId }
      : { $or: [{ recipientUserId: { $exists: false } }, { recipientUserId: null }] };
    return this.notifications
      .findOne({ dedupeKey, targetType, ...recipientFilter })
      .session(session ?? null)
      .lean()
      .exec() as Promise<NotificationResult | null>;
  }

  private toObjectId(value: string | Types.ObjectId): Types.ObjectId {
    return value instanceof Types.ObjectId ? value : new Types.ObjectId(value);
  }

  private isDedupeConflict(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const duplicate = error as DuplicateKeyError;
    if (duplicate.code !== 11000) return false;
    const keys = duplicate.keyPattern ? Object.keys(duplicate.keyPattern) : [];
    const hasExactKeyPattern = keys.length === 2
      && duplicate.keyPattern?.dedupeKey === 1
      && duplicate.keyPattern?.recipientUserId === 1;
    return hasExactKeyPattern || (typeof duplicate.message === 'string' && duplicate.message.includes(NOTIFICATION_DEDUPE_INDEX));
  }

  private isCommentNotification(input: CreatePersonalNotificationInput): boolean {
    return input.type === 'COMMENT' || this.dataString(input.data, 'action')?.toUpperCase() === 'COMMENTED';
  }

  private isUserEmailPreferenceEnabled(
    prefs: {
      approvalAssigned?: boolean;
      revisionRequested?: boolean;
      decisionCompleted?: boolean;
      slaOverdue?: boolean;
    } | undefined,
    type: NotificationType,
  ): boolean {
    if (!prefs) return true;
    switch (type) {
      case 'APPROVAL':
        return prefs.approvalAssigned !== false;
      case 'REVISION':
        return prefs.revisionRequested !== false;
      case 'DECISION':
        return prefs.decisionCompleted !== false;
      case 'SLA':
        return prefs.slaOverdue !== false;
      case 'WORKFLOW':
      case 'SYSTEM':
      default:
        return true;
    }
  }

  private toResponse(item: NotificationResult, isRead: boolean) {
    const { resolvedIsRead: _resolved, sortActivityAt: _sort, emailDelivery: _delivery, recipientUserId, message, ...rest } = item;
    return { ...rest, ...(recipientUserId ? { userId: recipientUserId } : {}), description: message, isRead };
  }

  /** Claims committed SLA emails independently of in-app reminder creation. */
  async deliverPendingSlaEmails(): Promise<void> {
    if (!this.mailService || !this.users || !this.approvalTasks) return;
    const now = new Date();
    const due: QueryFilter<Notification> = {
      type: 'SLA',
      $or: [
        { 'emailDelivery.status': 'PENDING', 'emailDelivery.nextAttemptAt': { $lte: now } },
        { 'emailDelivery.status': 'SENDING', 'emailDelivery.lockedUntil': { $lte: now } },
      ],
    };
    const candidates = await this.notifications.find(due).sort({ createdAt: 1, _id: 1 }).limit(100).lean().exec();
    for (const candidate of candidates) {
      const attemptId = randomUUID();
      const item = await this.notifications.findOneAndUpdate({ _id: candidate._id, ...due }, {
        $set: { 'emailDelivery.status': 'SENDING', 'emailDelivery.attemptId': attemptId, 'emailDelivery.lockedUntil': new Date(Date.now() + 5 * 60_000) },
        $inc: { 'emailDelivery.attempts': 1 },
      }, { returnDocument: 'after' }).lean().exec();
      if (!item) continue;
      const claim = { _id: item._id, 'emailDelivery.attemptId': attemptId, 'emailDelivery.status': 'SENDING' as const };
      try {
        const activeTask = item.resource?.type === 'APPROVAL_TASK'
          ? await this.approvalTasks.exists({ _id: item.resource.id, assigneeUserId: item.recipientUserId, status: 'PENDING', dueAt: { $lte: new Date() } }).exec()
          : null;
        const result = activeTask && item.recipientUserId
          ? await this.dispatchRequestNotificationEmail(item._id, {
              recipientUserId: item.recipientUserId, type: item.type, title: item.title, message: item.message,
              link: item.link, resource: item.resource, data: item.data, dedupeKey: item.dedupeKey ?? '',
            }, false)
          : 'SKIPPED';
        await this.notifications.updateOne(claim, {
          $set: { 'emailDelivery.status': result, 'emailDelivery.completedAt': new Date() },
          $unset: { 'emailDelivery.lockedUntil': 1, 'emailDelivery.attemptId': 1, 'emailDelivery.nextAttemptAt': 1 },
        }).exec();
      } catch {
        // Mail transports may include credentials in their raw errors. Persist only retry state.
        const delay = Math.min(60 * 60_000, 5 * 60_000 * 2 ** Math.min(4, Math.max(0, (item.emailDelivery?.attempts ?? 1) - 1)));
        await this.notifications.updateOne(claim, {
          $set: { 'emailDelivery.status': 'PENDING', 'emailDelivery.nextAttemptAt': new Date(Date.now() + delay) },
          $unset: { 'emailDelivery.lockedUntil': 1, 'emailDelivery.attemptId': 1 },
        }).exec();
        this.logger.warn('Chưa gửi được email nhắc quá hạn; hệ thống sẽ tự động thử lại.');
      }
    }
  }

  private scheduleRequestNotificationEmail(
    notificationId: Types.ObjectId,
    input: CreatePersonalNotificationInput,
    session?: ClientSession,
  ): void {
    if (this.isCommentNotification(input)) return;
    const resourceType = input.resource?.type.trim().toUpperCase();
    if (!resourceType || !REQUEST_EMAIL_RESOURCE_TYPES.has(resourceType)) return;
    if (!this.mailService || !this.users) return;

    const sessionWithEvents = session as SessionWithEndedEvent | undefined;
    if (sessionWithEvents && typeof sessionWithEvents.once === 'function') {
      sessionWithEvents.once('ended', () => {
        void this.dispatchRequestNotificationEmail(notificationId, input, true).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : 'Lỗi không xác định';
          this.logger.warn(`Không thể gửi email thông báo phiếu: ${message}`);
        });
      });
      return;
    }

    void this.dispatchRequestNotificationEmail(notificationId, input, false).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Lỗi không xác định';
      this.logger.warn(`Không thể gửi email thông báo phiếu: ${message}`);
    });
  }

  private async dispatchRequestNotificationEmail(
    notificationId: Types.ObjectId,
    input: CreatePersonalNotificationInput,
    verifyPersisted: boolean,
  ): Promise<'SENT' | 'SKIPPED'> {
    if (!this.mailService || !this.users) return 'SKIPPED';
    if (verifyPersisted) {
      const persisted = await this.notifications.exists({ _id: notificationId }).exec();
      if (!persisted) return 'SKIPPED';
    }

    const user = await this.users
      .findOne({ _id: this.toObjectId(input.recipientUserId), isActive: true })
      .select({ email: 1, displayName: 1, employeeId: 1, preferences: 1 })
      .lean()
      .exec();
    if (!user?.email) return 'SKIPPED';
    const emailTypes: NotificationType[] = isResubmittedApprovalAction(input.data?.action) ? ['APPROVAL', 'REVISION'] : [input.type];
    const emailType = emailTypes.find(type => this.isUserEmailPreferenceEnabled(user.preferences?.emailNotifications, type)
      && this.mailService!.isRequestNotificationEmailEnabled?.(type) !== false);
    if (!emailType) return 'SKIPPED';

    const requestId = this.resolveRequestId(input);
    const [employee, request] = await Promise.all([
      user.employeeId && this.employees
        ? this.employees.findById(user.employeeId).select({ fullName: 1 }).lean().exec()
        : Promise.resolve(null),
      requestId && this.requests
        ? this.requests
            .findById(requestId)
            .select({
              requestNo: 1,
              title: 1,
              status: 1,
              submittedAt: 1,
              currentStepKey: 1,
              requesterSnapshot: 1,
              formSnapshot: 1,
              workflowSnapshot: 1,
            })
            .lean()
            .exec()
        : Promise.resolve(null),
    ]);

    const stepKey =
      this.dataString(input.data, 'decisionStepKey')
      ?? this.dataString(input.data, 'stepKey')
      ?? request?.currentStepKey;
    const stepName = this.resolveStepName(request?.workflowSnapshot, stepKey);
    const formName = this.resolveFormName(request?.formSnapshot);
    const requestNo = request?.requestNo ?? this.dataString(input.data, 'requestNo');
    const assignedAt = this.dataDate(input.data, 'assignedAt');
    const resubmittedAt = this.dataDate(input.data, 'resubmittedAt');
    const dueAt = this.dataDate(input.data, 'dueAt');
    const notificationAction = this.dataString(input.data, 'action');
    const decisionComment = this.dataString(input.data, 'comment');
    const actorName = this.dataString(input.data, 'actorName');
    const rawResult = this.dataString(input.data, 'result');
    const decisionResult =
      rawResult === 'APPROVED' || rawResult === 'REJECTED' || rawResult === 'REVISION_REQUESTED'
        ? rawResult
        : undefined;

    const sent = await this.mailService.sendRequestNotification({
      toEmail: user.email,
      recipientName: employee?.fullName ?? user.displayName ?? user.email,
      type: emailType,
      title: input.title.trim(),
      message: input.message.trim(),
      requestNo,
      requestTitle: request?.title,
      formName,
      requesterName: request?.requesterSnapshot?.fullName,
      requesterDepartment: request?.requesterSnapshot?.departmentName,
      stepName,
      statusLabel: request?.status ? requestStatusLabels[request.status] : undefined,
      ...(notificationAction ? { notificationAction } : {}),
      ...(decisionResult ? { decisionResult } : {}),
      ...(decisionComment ? { decisionComment } : {}),
      ...(actorName ? { actorName } : {}),
      submittedAt: request?.submittedAt,
      assignedAt,
      resubmittedAt,
      dueAt,
      actionUrl: this.buildActionUrl(input, requestId),
    });
    if (!sent) throw new Error('Không gửi được email thông báo phiếu.');
    return 'SENT';
  }

  private dataDate(data: Record<string, unknown> | undefined, key: string): Date | undefined {
    const raw = data?.[key];
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = new Date(raw);
      return Number.isNaN(parsed.getTime()) ? undefined : parsed;
    }
    return undefined;
  }

  private resolveRequestId(input: CreatePersonalNotificationInput): string | undefined {
    const resourceType = input.resource?.type.trim().toUpperCase();
    if (resourceType === 'REQUEST' && input.resource?.id) {
      return input.resource.id.toString();
    }
    return this.dataString(input.data, 'requestId');
  }

  private resolveStepName(
    workflowSnapshot: Record<string, unknown> | undefined,
    stepKey: string | undefined,
  ): string | undefined {
    if (!workflowSnapshot || !stepKey) return stepKey;
    const steps = workflowSnapshot.steps;
    if (!Array.isArray(steps)) return stepKey;
    const matched = steps.find(
      (step): step is { stepKey?: unknown; name?: unknown } =>
        Boolean(step && typeof step === 'object' && (step as { stepKey?: unknown }).stepKey === stepKey),
    );
    return typeof matched?.name === 'string' && matched.name.trim() ? matched.name.trim() : stepKey;
  }

  private resolveFormName(formSnapshot: Record<string, unknown> | undefined): string | undefined {
    const name = formSnapshot?.name;
    return typeof name === 'string' && name.trim() ? name.trim() : undefined;
  }

  private buildActionUrl(
    input: CreatePersonalNotificationInput,
    requestId: string | undefined,
  ): string | undefined {
    const origin =
      this.configService?.get<string>('FRONTEND_ORIGIN') ??
      this.configService?.get<string>('FRONTEND_URL') ??
      'http://localhost:5173';
    const baseUrl = origin.split(',')[0]?.trim().replace(/\/+$/, '');
    if (!baseUrl) return undefined;

    const resourceType = input.resource?.type.trim().toUpperCase();
    if (resourceType === 'APPROVAL_TASK' && requestId && input.resource?.id) {
      return `${baseUrl}/requests/${requestId}?from=approval-inbox&taskId=${encodeURIComponent(input.resource.id.toString())}`;
    }
    if (resourceType === 'REQUEST' && requestId) {
      return `${baseUrl}/requests/${requestId}`;
    }
    if (input.link?.startsWith('/')) {
      return `${baseUrl}${input.link}`;
    }
    return undefined;
  }

  private dataString(data: Record<string, unknown> | undefined, key: string): string | undefined {
    const value = data?.[key];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }
}
