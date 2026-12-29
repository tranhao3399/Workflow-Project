import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Connection, Model, Types } from 'mongoose';
import { queryWithSession } from '../common/database/serialized-transaction.js';
import { formatRequestNotificationSummary } from '../notifications/notification-request-format.helper.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { Request } from '../requests/schemas/request.schema.js';
import { ApprovalTask } from './schemas/approval-task.schema.js';

const SLA_SCAN_INTERVAL_MS = 5 * 60 * 1000;
const SLA_SCAN_BATCH_SIZE = 100;

@Injectable()
export class ApprovalSlaReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ApprovalSlaReminderService.name);
  private scanTimer?: NodeJS.Timeout;
  private scanRunning = false;
  private scanCursor?: { dueAt: Date; id: Types.ObjectId };

  constructor(
    @InjectModel(ApprovalTask.name) private readonly approvalTasks: Model<ApprovalTask>,
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    private readonly notifications: NotificationsService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  onModuleInit(): void {
    this.startScan();
    this.scanTimer = setInterval(() => this.startScan(), SLA_SCAN_INTERVAL_MS);
    this.scanTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.scanTimer) clearInterval(this.scanTimer);
  }

  private startScan(): void {
    void this.notifyOverdueTasks().catch((error) => {
      const message = error instanceof Error ? error.message : 'Lỗi không xác định';
      this.logger.error(`Không thể quét công việc quá hạn: ${message}`);
    });
  }

  async notifyOverdueTasks(): Promise<number> {
    if (this.scanRunning) return 0;
    this.scanRunning = true;
    try {
      const now = new Date();
      const cursor = this.scanCursor;
      const tasks = await this.approvalTasks.find({
        ...(cursor ? { $or: [
          { dueAt: { $gt: cursor.dueAt, $lte: now } },
          { dueAt: cursor.dueAt, _id: { $gt: cursor.id } },
        ] } : {}),
        status: 'PENDING',
        dueAt: { $lte: now },
        slaReminderSentAt: { $exists: false },
      }).sort({ dueAt: 1, _id: 1 }).limit(SLA_SCAN_BATCH_SIZE).lean().exec();
      const last = tasks.at(-1);
      this.scanCursor = tasks.length === SLA_SCAN_BATCH_SIZE && last?.dueAt
        ? { dueAt: last.dueAt, id: last._id }
        : undefined;
      let notifiedCount = 0;
      for (const task of tasks) {
        try {
          if (await this.createReminder(task._id, now)) notifiedCount += 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Lỗi không xác định';
          this.logger.error(`Không thể gửi nhắc SLA cho công việc ${task._id.toString()}: ${message}`);
        }
      }
      // This also runs when every in-app reminder already exists, including after restart.
      await this.notifications.deliverPendingSlaEmails();
      return notifiedCount;
    } finally {
      this.scanRunning = false;
    }
  }

  private async createReminder(taskId: Types.ObjectId, now: Date): Promise<boolean> {
    const session = await this.connection.startSession();
    try {
      return await session.withTransaction(async () => this.createReminderInTransaction(taskId, now, session));
    } finally {
      await session.endSession();
    }
  }

  private async createReminderInTransaction(taskId: Types.ObjectId, now: Date, session: ClientSession): Promise<boolean> {
    const filter = { _id: taskId, status: 'PENDING' as const, dueAt: { $lte: now }, slaReminderSentAt: { $exists: false } };
    const task = await this.approvalTasks.findOne(filter).session(session).lean().exec();
    if (!task) return false;
    const request = await this.requests.findOne({
      _id: task.requestId, status: 'IN_PROGRESS', currentStepKey: task.stepKey, currentStepRunNo: task.stepRunNo,
    }).select({ requestNo: 1, title: 1 }).session(session).lean().exec();
    if (!request) return false;

    // The approval/close paths write this same task: a competing decision forces a retry
    // with a fresh snapshot, or makes this conditional claim fail before any notification.
    const claimed = await queryWithSession(this.approvalTasks.updateOne(filter, {
      $set: { slaReminderSentAt: now }, $inc: { __v: 1 },
    }), session).exec();
    if (claimed.modifiedCount !== 1) return false;
    const requestId = task.requestId.toString();
    const requestSummary = formatRequestNotificationSummary(request.title, request.requestNo);
    await this.notifications.createPersonal({
      recipientUserId: task.assigneeUserId, type: 'SLA', title: 'Phiếu chờ phê duyệt đã quá hạn',
      message: `${requestSummary} đã quá hạn xử lý — Bước: ${task.stepNameSnapshot}.`,
      link: `/requests/${requestId}?from=approval-inbox&taskId=${encodeURIComponent(taskId.toString())}`,
      resource: { type: 'APPROVAL_TASK', id: task._id },
      data: {
        requestId, requestNo: request.requestNo, stepKey: task.stepKey, stepRunNo: task.stepRunNo,
        assignedAt: task.assignedAt?.toISOString(), dueAt: task.dueAt?.toISOString(),
      },
      dedupeKey: `APPROVAL_TASK:${taskId.toString()}:SLA_OVERDUE`,
    }, session);
    return true;
  }
}
