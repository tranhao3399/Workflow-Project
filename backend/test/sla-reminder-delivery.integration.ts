import { createConnection, type Connection, type Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalSlaReminderService } from '../src/approvals/approval-sla-reminder.service.js';
import { ApprovalHistory, ApprovalHistorySchema } from '../src/approvals/schemas/approval-history.schema.js';
import { ApprovalTask, ApprovalTaskSchema } from '../src/approvals/schemas/approval-task.schema.js';
import { NotificationsService } from '../src/notifications/notifications.service.js';
import { Notification, NotificationSchema } from '../src/notifications/schemas/notification.schema.js';
import { NotificationRead, NotificationReadSchema } from '../src/notifications/schemas/notification-read.schema.js';
import { Request, RequestSchema } from '../src/requests/schemas/request.schema.js';
import { User, UserSchema } from '../src/users/schemas/user.schema.js';
import { WorkflowRuntimeService } from '../src/workflow-runtime/workflow-runtime.service.js';
import { WorkflowHistoryService } from '../src/workflow-runtime/workflow-history.service.js';

const databaseName = `workflow_sla_delivery_${process.pid}_${Date.now()}_test`;

describe('SLA reminder delivery with real MongoDB transactions', () => {
  let connection: Connection;
  let requests: Model<Request>;
  let tasks: Model<ApprovalTask>;
  let notifications: Model<Notification>;
  let reads: Model<NotificationRead>;
  let users: Model<User>;
  let histories: Model<ApprovalHistory>;
  const userId = new Types.ObjectId();
  const mail = { sendRequestNotification: vi.fn(), isRequestNotificationEmailEnabled: vi.fn() };
  const audit = { record: vi.fn() };

  function notifier() {
    return new NotificationsService(notifications, reads, audit as never, undefined, mail as never, users,
      undefined, requests, undefined, undefined, connection, tasks);
  }
  function scanner(service = notifier()) { return new ApprovalSlaReminderService(tasks, requests, service, connection); }

  beforeAll(async () => {
    connection = await createConnection(process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0', {
      dbName: databaseName, serverSelectionTimeoutMS: 5000,
    }).asPromise();
    requests = connection.model(Request.name, RequestSchema);
    tasks = connection.model(ApprovalTask.name, ApprovalTaskSchema);
    notifications = connection.model(Notification.name, NotificationSchema);
    reads = connection.model(NotificationRead.name, NotificationReadSchema);
    users = connection.model(User.name, UserSchema);
    histories = connection.model(ApprovalHistory.name, ApprovalHistorySchema);
    await Promise.all(connection.modelNames().map((name) => connection.model(name).init()));
  });
  beforeEach(async () => {
    vi.restoreAllMocks();
    mail.sendRequestNotification.mockReset().mockResolvedValue(true);
    mail.isRequestNotificationEmailEnabled.mockReset().mockReturnValue(true);
    await Promise.all(connection.modelNames().map((name) => connection.model(name).deleteMany({})));
    await users.create({ _id: userId, email: 'review@example.test', displayName: 'Review', passwordHash: 'unused-fixture', isActive: true, roleIds: [new Types.ObjectId()] });
  });
  afterAll(async () => {
    if (connection) {
      if (connection.name !== databaseName || !databaseName.startsWith('workflow_sla_delivery_') || !databaseName.endsWith('_test')) throw new Error('Unexpected test database');
      await connection.dropDatabase();
      await connection.close();
    }
  });

  async function requestRecord(long = false) {
    return requests.create({
      requestNo: long ? `${'L'.repeat(80)}-000001` : `REVIEW-${new Types.ObjectId()}`,
      title: long ? 'T'.repeat(150) : 'Review request',
      formDefinitionId: new Types.ObjectId(), workflowDefinitionId: new Types.ObjectId(), formVersion: 1, workflowVersion: 1,
      requesterUserId: new Types.ObjectId(), requesterEmployeeId: new Types.ObjectId(),
      requesterSnapshot: { employeeCode: 'REVIEW', fullName: long ? 'N'.repeat(100) : 'Review employee', departmentId: new Types.ObjectId(), departmentName: 'Review department', positionId: new Types.ObjectId(), positionName: 'Review position' },
      formData: {}, formSnapshot: { fields: [] }, workflowSnapshot: { steps: [] }, submittedAt: new Date(),
    });
  }
  async function overdueTask() {
    const request = await requestRecord();
    await requests.updateOne({ _id: request._id }, { $set: { status: 'IN_PROGRESS', currentStepKey: 'APPROVAL', currentStepRunNo: 1 } });
    return tasks.create({
      requestId: request._id, stepKey: 'APPROVAL', stepNameSnapshot: 'Approval', stepRunNo: 1,
      assigneeUserId: userId, assigneeSnapshot: { fullName: 'Review approver' }, assigneeRuleSnapshot: { type: 'SPECIFIC_USER' },
      approvalMode: 'ANY', requiredApprovals: 1, revisionRound: 0, status: 'PENDING', dueAt: new Date(Date.now() - 60_000),
    });
  }
  async function makeEmailDue() {
    await notifications.updateMany({ type: 'SLA' }, { $set: { 'emailDelivery.nextAttemptAt': new Date(0) } });
  }

  it('given maximum-length valid names, when entering approval, then commit the step with bounded copy and preserve full source names', async () => {
    const request = await requestRecord(true);
    const service = new NotificationsService(notifications, reads, audit as never);
    const history = new WorkflowHistoryService(requests, histories);
    const resolver = { resolve: vi.fn().mockResolvedValue([{ userId, snapshot: { fullName: 'Review approver' } }]) };
    const runtime = new WorkflowRuntimeService(tasks, {} as never, resolver as never, {} as never, history, service, requests);
    await connection.transaction(async (session) => {
      const current = await requests.findById(request._id).session(session).exec();
      await runtime.enterApprovalStep(current!, { stepKey: 'APPROVAL', name: 'S'.repeat(160), type: 'APPROVAL', approvalMode: 'ANY', assigneeRule: { type: 'SPECIFIC_USER', includeInactive: false, userIds: [userId] } }, session);
    });
    expect((await requests.findById(request._id))?.status).toBe('IN_PROGRESS');
    expect((await tasks.findOne({ requestId: request._id }))?.stepNameSnapshot).toHaveLength(160);
    const notification = await notifications.findOne().lean();
    expect(notification?.message.length).toBeLessThanOrEqual(500);
    expect(notification?.message.endsWith('…')).toBe(true);
    expect(await histories.countDocuments({ requestId: request._id })).toBeGreaterThan(0);
  });

  it.each(['false', 'throw'])('given transport %s failure, when restarting the scanner after recovery, then retry email once without duplicating the bell', async (failure) => {
    await overdueTask();
    if (failure === 'false') mail.sendRequestNotification.mockResolvedValueOnce(false);
    else mail.sendRequestNotification.mockRejectedValueOnce(new Error('Temporary outage'));
    await expect(scanner().notifyOverdueTasks()).resolves.toBe(1);
    expect(mail.sendRequestNotification).toHaveBeenCalledTimes(1);
    const failed = await notifications.findOne({ type: 'SLA' }).lean();
    expect(failed?.emailDelivery?.status).toBe('PENDING');
    expect(failed?.emailDelivery?.attempts).toBe(1);
    expect(failed?.emailDelivery?.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
    await makeEmailDue();
    await expect(scanner().notifyOverdueTasks()).resolves.toBe(0);
    expect(mail.sendRequestNotification).toHaveBeenCalledTimes(2);
    expect((await notifications.findOne({ type: 'SLA' }))?.emailDelivery?.status).toBe('SENT');
    expect(await notifications.countDocuments({ type: 'SLA' })).toBe(1);
    await scanner().notifyOverdueTasks();
    expect(mail.sendRequestNotification).toHaveBeenCalledTimes(2);
  });

  it('given a notification write that fails after insertion, when scanning, then roll back both the reminder flag and outbox and send no email', async () => {
    const task = await overdueTask();
    const service = notifier();
    const original = service.createPersonal.bind(service);
    const create = vi.spyOn(service, 'createPersonal').mockImplementation(async (...args) => { await original(...args); throw new Error('Simulated failure after insert'); });
    await expect(scanner(service).notifyOverdueTasks()).resolves.toBe(0);
    expect((await tasks.findById(task._id))?.slaReminderSentAt).toBeUndefined();
    expect(await notifications.countDocuments()).toBe(0);
    expect(mail.sendRequestNotification).not.toHaveBeenCalled();
    create.mockRestore();
    await expect(scanner(service).notifyOverdueTasks()).resolves.toBe(1);
  });

  it('given a task completed after the candidate scan, when scanning inside a fresh transaction, then create no stale reminder', async () => {
    const task = await overdueTask();
    const original = tasks.find.bind(tasks);
    vi.spyOn(tasks, 'find').mockImplementation((...args: Parameters<typeof original>) => {
      const query = original(...args);
      const exec = query.exec.bind(query);
      query.exec = async () => {
        const rows = await exec();
        await tasks.collection.updateOne({ _id: task._id }, { $set: { status: 'APPROVED', actedAt: new Date() } });
        return rows;
      };
      return query;
    });
    await expect(scanner().notifyOverdueTasks()).resolves.toBe(0);
    expect(await notifications.countDocuments()).toBe(0);
    expect(mail.sendRequestNotification).not.toHaveBeenCalled();
  });

  it('given completion after the transaction read but before claim, when the task write conflicts, then retry and suppress the stale reminder', async () => {
    const task = await overdueTask();
    const original = tasks.updateOne.bind(tasks);
    let compete = true;
    vi.spyOn(tasks, 'updateOne').mockImplementation((...args: Parameters<typeof original>) => {
      const query = original(...args);
      const exec = query.exec.bind(query);
      query.exec = async () => {
        if (compete) {
          compete = false;
          await tasks.collection.updateOne({ _id: task._id }, { $set: { status: 'APPROVED', actedAt: new Date() }, $inc: { __v: 1 } });
        }
        return exec();
      };
      return query;
    });
    await expect(scanner().notifyOverdueTasks()).resolves.toBe(0);
    expect(await notifications.countDocuments()).toBe(0);
    expect((await tasks.findById(task._id))?.slaReminderSentAt).toBeUndefined();
  });

  it('given two scanner instances, when scanning concurrently, then create and email one reminder', async () => {
    const task = await overdueTask();
    const counts = await Promise.all([scanner().notifyOverdueTasks(), scanner().notifyOverdueTasks()]);
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect(await notifications.countDocuments({ type: 'SLA' })).toBe(1);
    expect(mail.sendRequestNotification).toHaveBeenCalledTimes(1);
    expect((await tasks.findById(task._id))?.status).toBe('PENDING');
    expect((await requests.findById(task.requestId))?.status).toBe('IN_PROGRESS');
  });

  it('given an email worker in flight, when another worker runs, then hold the lease and send only after commit', async () => {
    const task = await overdueTask();
    let release: () => void = () => undefined;
    let committed = false;
    mail.sendRequestNotification.mockImplementation(async () => {
      committed = Boolean((await tasks.findById(task._id))?.slaReminderSentAt && await notifications.exists({ type: 'SLA' }));
      await new Promise<void>((resolve) => { release = resolve; });
      return true;
    });
    const scan = scanner().notifyOverdueTasks();
    await vi.waitFor(() => expect(mail.sendRequestNotification).toHaveBeenCalledOnce());
    await notifier().deliverPendingSlaEmails();
    expect(mail.sendRequestNotification).toHaveBeenCalledOnce();
    release();
    await scan;
    expect(committed).toBe(true);
  });

  it('given a task completed while its email was pending retry, when retrying, then skip the obsolete email', async () => {
    const task = await overdueTask();
    mail.sendRequestNotification.mockResolvedValueOnce(false);
    await scanner().notifyOverdueTasks();
    await tasks.updateOne({ _id: task._id }, { $set: { status: 'APPROVED', actedAt: new Date() } });
    await makeEmailDue();
    await scanner().notifyOverdueTasks();
    expect(mail.sendRequestNotification).toHaveBeenCalledOnce();
    expect((await notifications.findOne({ type: 'SLA' }))?.emailDelivery?.status).toBe('SKIPPED');
  });

  it('given an expired worker lease, when a new process scans, then reclaim delivery without creating another notification', async () => {
    await overdueTask();
    mail.sendRequestNotification.mockResolvedValueOnce(false);
    await scanner().notifyOverdueTasks();
    await notifications.updateOne({ type: 'SLA' }, { $set: { 'emailDelivery.status': 'SENDING', 'emailDelivery.lockedUntil': new Date(0) } });
    await scanner().notifyOverdueTasks();
    expect(mail.sendRequestNotification).toHaveBeenCalledTimes(2);
    expect(await notifications.countDocuments({ type: 'SLA' })).toBe(1);
  });

  it.each(['personal', 'system'])('given %s email preferences disable SLA, when scanning, then complete without sending and keep delivery internals out of API responses', async (scope) => {
    await overdueTask();
    if (scope === 'personal') await users.updateOne({ _id: userId }, { $set: { 'preferences.emailNotifications.slaOverdue': false } });
    else mail.isRequestNotificationEmailEnabled.mockReturnValue(false);
    const service = notifier();
    await scanner(service).notifyOverdueTasks();
    expect(mail.sendRequestNotification).not.toHaveBeenCalled();
    const notification = await notifications.findOne({ type: 'SLA' }).lean();
    expect(notification?.emailDelivery?.status).toBe('SKIPPED');
    const response = await service.findOne({ id: userId.toString() } as never, notification!._id.toString());
    expect(response).not.toHaveProperty('emailDelivery');
  });
});
