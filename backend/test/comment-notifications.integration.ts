import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { createConnection, type Connection, type Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalHistory, ApprovalHistorySchema } from '../src/approvals/schemas/approval-history.schema.js';
import { ApprovalTask, ApprovalTaskSchema } from '../src/approvals/schemas/approval-task.schema.js';
import { CommentNotificationsService, type CommentNotificationInput } from '../src/notifications/comment-notifications.service.js';
import { withCommentNotificationRetries } from '../src/notifications/comment-notification.helper.js';
import { NotificationsService } from '../src/notifications/notifications.service.js';
import { CommentNotificationReceipt, CommentNotificationReceiptSchema } from '../src/notifications/schemas/comment-notification-receipt.schema.js';
import { Notification, NotificationSchema } from '../src/notifications/schemas/notification.schema.js';
import { NotificationRead, NotificationReadSchema } from '../src/notifications/schemas/notification-read.schema.js';
import { RequestAccessPolicy } from '../src/requests/request-access.policy.js';
import { RequestsService } from '../src/requests/requests.service.js';
import { Request, RequestSchema, requestStatuses } from '../src/requests/schemas/request.schema.js';
import { User, UserSchema } from '../src/users/schemas/user.schema.js';
import type { SafeUser } from '../src/users/users.service.js';
import { WorkflowHistoryService } from '../src/workflow-runtime/workflow-history.service.js';

const databaseName = `workflow_comment_notifications_${process.pid}_${Date.now()}_test`;

describe('comment notifications with real replica-set transactions', () => {
  let connection: Connection;
  let requests: Model<Request>;
  let tasks: Model<ApprovalTask>;
  let histories: Model<ApprovalHistory>;
  let notifications: Model<Notification>;
  let receipts: Model<CommentNotificationReceipt>;
  let users: Model<User>;
  let service: RequestsService;
  let notifier: NotificationsService;
  let comments: CommentNotificationsService;
  let policy: RequestAccessPolicy;
  const audit = { record: vi.fn() };
  const mail = { sendRequestNotification: vi.fn(), isRequestNotificationEmailEnabled: vi.fn() };
  const owner = new Types.ObjectId();
  const reviewer = new Types.ObjectId();
  const colleague = new Types.ObjectId();
  const previous = new Types.ObjectId();
  const future = new Types.ObjectId();
  const observer = new Types.ObjectId();
  const outsider = new Types.ObjectId();
  const actors = [owner, reviewer, colleague, previous, future, observer, outsider];
  const safeUser = (id: Types.ObjectId) => ({ id: id.toString(), isActive: true }) as SafeUser;

  beforeAll(async () => {
    connection = await createConnection(process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0', { dbName: databaseName, serverSelectionTimeoutMS: 5000 }).asPromise();
    requests = connection.model(Request.name, RequestSchema);
    tasks = connection.model(ApprovalTask.name, ApprovalTaskSchema);
    histories = connection.model(ApprovalHistory.name, ApprovalHistorySchema);
    notifications = connection.model(Notification.name, NotificationSchema);
    receipts = connection.model(CommentNotificationReceipt.name, CommentNotificationReceiptSchema);
    users = connection.model(User.name, UserSchema);
    const reads = connection.model(NotificationRead.name, NotificationReadSchema);
    await Promise.all(connection.modelNames().map((name) => connection.model(name).init()));
    comments = new CommentNotificationsService(notifications, receipts);
    await comments.onModuleInit();
    notifier = new NotificationsService(notifications, reads, audit as never, undefined, mail as never, users, undefined, requests, undefined, undefined, connection, tasks, comments);
    policy = new RequestAccessPolicy(requests, tasks, { canAccessRequest: vi.fn().mockResolvedValue(false) } as never);
    service = new RequestsService(connection, requests, {} as never, {} as never, tasks, {} as never, {} as never, {} as never, {} as never,
      new WorkflowHistoryService(requests, histories), audit as never, notifier, {} as never, policy,
      { resolve: async (id: string) => ({ requesterSnapshot: { fullName: id === owner.toString() ? 'Người tạo' : 'Người duyệt', employeeCode: 'NV-001', departmentName: 'Mua hàng', positionName: 'Nhân viên' } }) } as never,
      {} as never, {} as never, {} as never, users);
  });
  beforeEach(async () => {
    vi.restoreAllMocks();
    audit.record.mockReset().mockResolvedValue(undefined);
    mail.sendRequestNotification.mockReset().mockResolvedValue(true);
    mail.isRequestNotificationEmailEnabled.mockReset().mockReturnValue(true);
    await Promise.all(connection.modelNames().map((name) => connection.model(name).deleteMany({})));
    await users.create(actors.map((id, index) => ({ _id: id, email: `comment-${index}@example.test`, displayName: `Người ${index}`, passwordHash: 'unused-test-fixture', roleIds: [new Types.ObjectId()], isActive: true })));
  });
  afterAll(async () => {
    if (!connection) return;
    if (connection.name !== databaseName || !databaseName.startsWith('workflow_comment_notifications_') || !databaseName.endsWith('_test')) throw new Error('Unexpected test database.');
    await connection.dropDatabase();
    await connection.close();
  });

  async function task(requestId: Types.ObjectId, assignee: Types.ObjectId, stepKey = 'REVIEW', stepRunNo = 2, status: 'PENDING' | 'APPROVED' = 'PENDING') {
    return tasks.create({ requestId, assigneeUserId: assignee, stepKey, stepRunNo, stepNameSnapshot: stepKey, assigneeSnapshot: { fullName: 'Người duyệt' }, assigneeRuleSnapshot: {}, approvalMode: 'ALL', requiredApprovals: 2, revisionRound: 0, status, ...(status === 'APPROVED' ? { actedAt: new Date() } : {}) });
  }
  async function fixture() {
    const request = await requests.create({
      requestNo: `COMMENT-${new Types.ObjectId()}`, title: 'Đề nghị mua sắm', status: 'IN_PROGRESS', currentStepKey: 'REVIEW', currentStepRunNo: 2, revisionRound: 0, submittedAt: new Date(),
      formDefinitionId: new Types.ObjectId(), workflowDefinitionId: new Types.ObjectId(), formVersion: 1, workflowVersion: 1,
      requesterUserId: owner, requesterEmployeeId: new Types.ObjectId(),
      requesterSnapshot: { employeeCode: 'NV-001', fullName: 'Người tạo', departmentId: new Types.ObjectId(), departmentName: 'Mua hàng', positionId: new Types.ObjectId(), positionName: 'Nhân viên' },
      formData: {}, formSnapshot: { fields: [] }, workflowSnapshot: { steps: [{ stepKey: 'FUTURE', assigneeRule: { type: 'SPECIFIC_USER', userIds: [future.toString()] } }] },
    });
    await Promise.all([task(request._id, reviewer), task(request._id, colleague), task(request._id, previous, 'PAST', 1, 'APPROVED')]);
    return request;
  }
  const add = (requestId: Types.ObjectId, actor = owner, text = 'Bình luận kiểm thử') => service.addComment({ user: { id: actor.toString() } } as never, actor.toString(), requestId.toString(), text, []);
  const rowsFor = (recipient: Types.ObjectId) => notifications.find({ recipientUserId: recipient, type: 'COMMENT' }).sort({ createdAt: 1 }).lean();
  async function deliver(input: CommentNotificationInput) {
    return withCommentNotificationRetries(async () => {
      const session = await connection.startSession();
      try { return await session.withTransaction(() => notifier.createComment(input, session)); }
      finally { await session.endSession(); }
    });
  }

  it('owner comments notify only active current assignees, with no self, past, future or observer recipient and no emails', async () => {
    const request = await fixture();
    const entry = await add(request._id);
    const rows = await notifications.find().lean();
    expect(rows.map((row) => row.recipientUserId!.toString()).sort()).toEqual([reviewer, colleague].map(String).sort());
    expect(rows.every((row) => row.type === 'COMMENT' && row.data?.commentCount === 1 && row.data.lastCommentId === entry._id.toString())).toBe(true);
    expect(rows[0].title).toBe('Có bình luận mới trên phiếu.');
    expect(rows[0].message).toBe(`Người tạo đã bình luận trên phiếu Đề nghị mua sắm (${request.requestNo}).`);
    expect(mail.sendRequestNotification).not.toHaveBeenCalled();
    expect((await requests.findById(request._id))?.notifiedUserIds).not.toContainEqual(reviewer);
  });

  it('reviewer comments notify the owner and other current assignees and deduplicate per recipient/request rather than actor', async () => {
    const request = await fixture();
    await add(request._id); await add(request._id); await add(request._id, reviewer);
    const colleagueRows = await rowsFor(colleague);
    expect(colleagueRows).toHaveLength(1);
    expect(colleagueRows[0].data?.commentCount).toBe(3);
    expect(colleagueRows[0].title).toBe('3 bình luận mới trên phiếu.');
    expect(colleagueRows[0].message).toBe(`Phiếu Đề nghị mua sắm (${request.requestNo}) có 3 bình luận mới.`);
    expect((await rowsFor(reviewer))[0].data?.commentCount).toBe(2);
    expect((await rowsFor(owner))[0].data?.commentCount).toBe(1);
  });

  it('also suppresses self delivery when ObjectId strings have different letter casing', async () => {
    const request = await fixture();
    await deliver({ requestId: request._id, requestNo: request.requestNo, requestTitle: request.title, sequenceNo: 1, commentId: new Types.ObjectId(), recipientUserId: owner.toString(), actorUserId: owner.toString().toUpperCase(), actorName: 'Người tạo' });
    expect(await notifications.countDocuments()).toBe(0);
    expect(await receipts.countDocuments()).toBe(0);
  });

  it('separates concurrent requests and recipients with different read states and creates a fresh group after read', async () => {
    const first = await fixture(); const second = await fixture();
    await Promise.all([add(first._id), add(second._id)]);
    const before = (await rowsFor(reviewer)).find((row) => row.resource?.id.equals(first._id))!;
    await notifier.updateRead(safeUser(reviewer), before._id.toString(), true, 1);
    await Promise.all([add(first._id), add(second._id)]);
    const firstRows = await notifications.find({ type: 'COMMENT', recipientUserId: reviewer, 'resource.id': first._id }).lean();
    expect(firstRows).toHaveLength(2);
    expect(firstRows.filter((row) => row.isRead)).toHaveLength(1);
    expect(firstRows.find((row) => !row.isRead)?.data?.commentCount).toBe(1);
    expect((await notifications.findOne({ recipientUserId: reviewer, 'resource.id': second._id }))?.data?.commentCount).toBe(2);
    expect((await notifications.findOne({ recipientUserId: colleague, 'resource.id': first._id }))?.data?.commentCount).toBe(2);
  });

  it('keeps all counts and only one unread group under simultaneous comments from multiple actors', async () => {
    const request = await fixture();
    await Promise.all(Array.from({ length: 12 }, (_, index) => add(request._id, index % 2 ? reviewer : owner)));
    expect(await histories.countDocuments({ action: 'COMMENTED' })).toBe(12);
    expect(await notifications.countDocuments()).toBe(3);
    expect((await rowsFor(colleague))[0].data?.commentCount).toBe(12);
    expect((await rowsFor(reviewer))[0].data?.commentCount).toBe(6);
    expect((await rowsFor(owner))[0].data?.commentCount).toBe(6);
    expect((await requests.findById(request._id))?.status).toBe('IN_PROGRESS');
  });

  it('does not count a replayed event twice, including concurrent replay and replay after the group was read', async () => {
    const request = await fixture();
    const session = await connection.startSession();
    let commentId: Types.ObjectId;
    try { await session.withTransaction(async () => { const event = await new WorkflowHistoryService(requests, histories).record(request, { action: 'COMMENTED', actorUserId: owner, comment: 'Replay' }, session); commentId = event._id; }); }
    finally { await session.endSession(); }
    const input: CommentNotificationInput = { requestId: request._id, requestNo: request.requestNo, requestTitle: request.title, commentId: commentId!, sequenceNo: 1, recipientUserId: reviewer.toString(), actorUserId: owner.toString(), actorName: 'Người tạo' };
    await Promise.all(Array.from({ length: 6 }, () => deliver(input)));
    const [row] = await rowsFor(reviewer);
    expect(row.data?.commentCount).toBe(1);
    await notifier.updateRead(safeUser(reviewer), row._id.toString(), true, 1);
    await deliver(input);
    expect(await notifications.countDocuments()).toBe(1);
    expect(await receipts.countDocuments()).toBe(1);
    expect((await rowsFor(reviewer))[0].isRead).toBe(true);
  });

  it('keeps comments that arrive while the notification is being read unread', async () => {
    const request = await fixture(); await add(request._id);
    const [row] = await rowsFor(reviewer);
    const visible = notifier as unknown as { findVisible: (user: SafeUser, id: string) => Promise<Notification & { _id: Types.ObjectId }> };
    const original = visible.findVisible.bind(notifier);
    const captured = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>();
    vi.spyOn(visible, 'findVisible').mockImplementationOnce(async (...args) => { const item = await original(...args); captured.resolve(); await release.promise; return item; });
    const reading = notifier.updateRead(safeUser(reviewer), row._id.toString(), true, 1);
    await captured.promise;
    await add(request._id);
    release.resolve();
    expect((await reading).isRead).toBe(false);
    expect((await rowsFor(reviewer))[0].data?.commentCount).toBe(2);
  });

  it('never loses the new comment when reads and writes race in either order', async () => {
    const request = await fixture(); await add(request._id);
    for (let iteration = 0; iteration < 6; iteration += 1) {
      const row = await notifications.findOne({ recipientUserId: reviewer, type: 'COMMENT', isRead: false }).lean();
      expect(row).not.toBeNull();
      await Promise.all([notifier.updateRead(safeUser(reviewer), row!._id.toString(), true, row!.data?.commentCount as number), add(request._id)]);
      const unread = await notifications.find({ recipientUserId: reviewer, type: 'COMMENT', isRead: false }).lean();
      expect(unread).toHaveLength(1);
      expect(unread[0].data?.commentCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('uses the new step after transition, while prior handlers retain read/comment access without decision authority', async () => {
    const request = await fixture(); await add(request._id);
    await tasks.updateMany({ requestId: request._id, status: 'PENDING' }, { $set: { status: 'APPROVED', actedAt: new Date() } });
    await requests.updateOne({ _id: request._id }, { $set: { currentStepKey: 'NEXT', currentStepRunNo: 3 } });
    await task(request._id, future, 'NEXT', 3);
    await add(request._id);
    expect((await rowsFor(reviewer))[0].data?.commentCount).toBe(1);
    expect((await rowsFor(colleague))[0].data?.commentCount).toBe(1);
    expect((await rowsFor(future))[0].data?.commentCount).toBe(1);
    const stored = (await requests.findById(request._id))!;
    await expect(policy.requireReadAccess(stored as never, reviewer.toString(), [])).resolves.toBeUndefined();
    expect(policy.availableActions(stored as never, reviewer.toString(), ['APPROVALS.HANDLE'], false, { status: 'SNAPSHOT_LOCKED' }).canApprove).toBe(false);
    await add(request._id, reviewer);
    expect((await rowsFor(future))[0].data?.commentCount).toBe(2);
  });

  it('does not notify pending-looking tasks belonging to a different step or run', async () => {
    const request = await fixture();
    await task(request._id, observer, 'REVIEW', 1);
    await task(request._id, future, 'FUTURE', 3);
    await add(request._id);
    expect(await notifications.countDocuments({ recipientUserId: { $in: [observer, future] } })).toBe(0);
    expect(await notifications.countDocuments()).toBe(2);
  });

  it('keeps a new comment unread when it arrives after mark-all captured its versions', async () => {
    const request = await fixture(); await add(request._id);
    const captured = Promise.withResolvers<void>(); const release = Promise.withResolvers<void>();
    const find = notifications.find.bind(notifications);
    vi.spyOn(notifications, 'find').mockImplementation((filter) => {
      const query = find(filter);
      if ((filter as { type?: string } | undefined)?.type === 'COMMENT') {
        const exec = query.exec.bind(query);
        vi.spyOn(query, 'exec').mockImplementation(async () => { const rows = await exec(); captured.resolve(); await release.promise; return rows; });
      }
      return query;
    });
    const reading = notifier.markAllRead(safeUser(reviewer));
    await captured.promise;
    await add(request._id);
    release.resolve();
    expect((await reading).updatedCount).toBe(0);
    const [row] = await rowsFor(reviewer);
    expect(row.isRead).toBe(false);
    expect(row.data?.commentCount).toBe(2);
  });

  it('does not allow marking an older group unread alongside an existing unread group', async () => {
    const request = await fixture(); await add(request._id);
    const [old] = await rowsFor(reviewer);
    await notifier.updateRead(safeUser(reviewer), old._id.toString(), true, 1);
    await add(request._id);
    await expect(notifier.updateRead(safeUser(reviewer), old._id.toString(), false)).rejects.toMatchObject({ status: 409 });
    expect(await notifications.countDocuments({ recipientUserId: reviewer, type: 'COMMENT', isRead: false })).toBe(1);
  });

  it('does not grant access through notifications or future BPMN membership and refuses unauthorized comments', async () => {
    const request = await fixture();
    await expect(policy.requireReadAccess(request as never, future.toString(), [])).rejects.toBeInstanceOf(NotFoundException);
    await notifications.create({ targetType: 'PERSONAL', recipientUserId: outsider, type: 'SYSTEM', title: 'Thông báo', message: 'Chỉ là thông báo', resource: { type: 'REQUEST', id: request._id } });
    await expect(add(request._id, outsider)).rejects.toBeInstanceOf(NotFoundException);
    expect(await histories.countDocuments()).toBe(0);
    await expect(policy.requireReadAccess(request as never, observer.toString(), ['REQUESTS.VIEW_ALL'])).resolves.toBeUndefined();
    await add(request._id);
    expect(await notifications.countDocuments({ type: 'COMMENT', recipientUserId: observer })).toBe(0);
  });

  it('filters inactive recipients and rechecks their request access', async () => {
    const request = await fixture();
    await users.updateOne({ _id: reviewer }, { $set: { isActive: false } });
    const original = policy.requireReadAccess.bind(policy);
    vi.spyOn(policy, 'requireReadAccess').mockImplementation(async (record, id, permissions) => { if (id === colleague.toString()) throw new ForbiddenException(); return original(record, id, permissions); });
    await add(request._id);
    expect(await notifications.countDocuments()).toBe(0);
  });

  it('keeps drafts private and refuses even the owner draft comment without writing history or notifications', async () => {
    const request = await fixture();
    await requests.updateOne({ _id: request._id }, { $set: { status: 'DRAFT' } });
    await expect(policy.requireReadAccess({ ...request.toObject(), status: 'DRAFT' } as never, reviewer.toString(), ['REQUESTS.VIEW_ALL'])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(add(request._id)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await notifications.countDocuments()).toBe(0);
    expect(await histories.countDocuments({ action: 'COMMENTED' })).toBe(0);
  });

  it.each(requestStatuses)('separates read/comment rights for business participants and observers when status is %s', async (status) => {
    const request = await fixture();
    await requests.updateOne({ _id: request._id }, { $set: { status, notifiedUserIds: [outsider] } });
    const stored = (await requests.findById(request._id))!;
    const allowedStatus = ['IN_PROGRESS', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED'].includes(status);
    for (const participant of [owner, reviewer, previous, outsider]) {
      expect(await policy.canComment(stored as never, participant.toString())).toBe(allowedStatus);
      if (status !== 'DRAFT' || participant.equals(owner)) {
        await expect(policy.requireReadAccess(stored as never, participant.toString(), [])).resolves.toBeUndefined();
      } else {
        await expect(policy.requireReadAccess(stored as never, participant.toString(), ['REQUESTS.VIEW_ALL'])).rejects.toBeInstanceOf(ForbiddenException);
      }
      if (allowedStatus) await expect(policy.requireCommentAccess(stored as never, participant.toString(), [])).resolves.toBeUndefined();
      else await expect(policy.requireCommentAccess(stored as never, participant.toString(), [])).rejects.toBeInstanceOf(ForbiddenException);
    }
    if (status === 'DRAFT') await expect(policy.requireReadAccess(stored as never, observer.toString(), ['REQUESTS.VIEW_ALL'])).rejects.toBeInstanceOf(ForbiddenException);
    else await expect(policy.requireReadAccess(stored as never, observer.toString(), ['REQUESTS.VIEW_ALL'])).resolves.toBeUndefined();
    await expect(service.addComment({ user: { id: observer.toString() } } as never, observer.toString(), request._id.toString(), 'Observer', ['REQUESTS.VIEW_ALL'])).rejects.toBeInstanceOf(ForbiddenException);
    expect(await policy.canComment(stored as never, future.toString())).toBe(false);
    await expect(add(request._id, future)).rejects.toMatchObject({ status: status === 'DRAFT' ? 403 : 404 });
    expect(await histories.countDocuments()).toBe(0);
    expect((await requests.findById(request._id))?.notifiedUserIds?.map(String)).toEqual([outsider.toString()]);
  });

  it.each(['REVIEW', 'EARLIER_REVIEW'])('notifies the revision requester from the current run even when revision target is %s', async (targetStep) => {
    const request = await fixture();
    await requests.updateOne({ _id: request._id }, { $set: { status: 'REVISION_REQUESTED', currentStepKey: targetStep, revisionRound: 1, notifiedUserIds: [outsider] } });
    await tasks.updateOne({ requestId: request._id, assigneeUserId: reviewer }, { $set: { status: 'REVISION_REQUESTED', revisionRound: 1, actedAt: new Date() } });
    await tasks.updateOne({ requestId: request._id, assigneeUserId: colleague }, { $set: { status: 'CANCELLED', cancelReason: 'Step paused for revision' } });
    const oldRound = await task(request._id, observer, 'OLD_ROUND', 2);
    const oldRun = await task(request._id, future, 'OLD_RUN', 1);
    await tasks.updateOne({ _id: oldRound._id }, { $set: { status: 'REVISION_REQUESTED', actedAt: new Date() } });
    await tasks.updateOne({ _id: oldRun._id }, { $set: { status: 'REVISION_REQUESTED', revisionRound: 1, actedAt: new Date() } });
    await add(request._id);
    expect((await notifications.find().lean()).map((row) => row.recipientUserId!.toString())).toEqual([reviewer.toString()]);
    await add(request._id, reviewer);
    expect((await rowsFor(owner))[0].data?.commentCount).toBe(1);
    await add(request._id, outsider);
    expect((await rowsFor(owner))[0].data?.commentCount).toBe(2);
    expect((await rowsFor(reviewer))[0].data?.commentCount).toBe(2);
    expect(await notifications.countDocuments()).toBe(2);
    expect((await requests.findById(request._id))?.status).toBe('REVISION_REQUESTED');
  });

  it.each(['APPROVED', 'REJECTED'] as const)('notifies only the owner and business handoff recipients when status is %s', async (status) => {
    const request = await fixture();
    await requests.updateOne({ _id: request._id }, { $set: { status, completedAt: new Date(), notifiedUserIds: [outsider, outsider, observer] }, $unset: { currentStepKey: 1, currentStepRunNo: 1 } });
    await users.updateOne({ _id: observer }, { $set: { isActive: false } });
    await add(request._id);
    expect((await notifications.find().lean()).map((row) => row.recipientUserId!.toString())).toEqual([outsider.toString()]);
    await add(request._id, previous);
    expect((await rowsFor(outsider))[0].data?.commentCount).toBe(2);
    expect((await rowsFor(owner))[0].data?.commentCount).toBe(1);
    await add(request._id, outsider);
    expect((await rowsFor(owner))[0].data?.commentCount).toBe(2);
    expect(await notifications.countDocuments()).toBe(2);
    const stored = (await requests.findById(request._id))!;
    await expect(policy.requireReadAccess(stored as never, outsider.toString(), [])).resolves.toBeUndefined();
    expect(stored.notifiedUserIds?.map(String)).toEqual([outsider, outsider, observer].map(String));
    expect(stored.status).toBe(status);
    expect(stored.formData).toEqual({});
    expect(mail.sendRequestNotification).not.toHaveBeenCalled();
  });

  it('rolls back history, receipts and notifications if the comment transaction fails', async () => {
    const request = await fixture();
    audit.record.mockRejectedValueOnce(new Error('Rollback test'));
    await expect(add(request._id)).rejects.toThrow('Rollback test');
    expect(await histories.countDocuments()).toBe(0);
    expect(await notifications.countDocuments()).toBe(0);
    expect(await receipts.countDocuments()).toBe(0);
    await add(request._id);
    expect((await rowsFor(reviewer))[0].data?.commentCount).toBe(1);
  });

  it('retains legacy SYSTEM comment notifications and avoids redelivery of their history sequence', async () => {
    const request = await fixture();
    const legacy = await notifications.create({ targetType: 'PERSONAL', recipientUserId: reviewer, type: 'SYSTEM', title: 'Có bình luận', message: 'Nội dung cũ', isRead: false, data: { action: 'COMMENTED', requestId: request._id.toString() }, dedupeKey: `REQUEST:${request._id}:STEP:COMMENT:RUN:1:COMMENTED`, resource: { type: 'REQUEST', id: request._id } });
    await deliver({ requestId: request._id, requestTitle: request.title, requestNo: request.requestNo, recipientUserId: reviewer.toString(), commentId: new Types.ObjectId(), sequenceNo: 1, actorUserId: owner.toString(), actorName: 'Người tạo' });
    expect(await notifications.countDocuments()).toBe(1);
    expect((await notifications.findById(legacy._id))?.message).toBe('Nội dung cũ');
    await add(request._id); // The same legacy sequence is skipped for reviewer, but not colleague.
    await add(request._id);
    expect(await notifications.countDocuments({ recipientUserId: reviewer, type: 'COMMENT' })).toBe(1);
    expect((await notifications.findById(legacy._id))?.isRead).toBe(false);
    expect(await notifier.markRequestNotificationsRead(reviewer.toString(), request._id.toString())).toBe(0);
  });

  it('updates recent activity ordering and keeps unread badges counting notifications rather than comments', async () => {
    const request = await fixture(); await add(request._id); await add(request._id);
    const row = (await rowsFor(reviewer))[0];
    await notifications.updateOne({ _id: row._id }, { $set: { createdAt: new Date('2020-01-01'), lastActivityAt: new Date('2030-01-01') } }, { timestamps: false });
    await notifications.create({ targetType: 'PERSONAL', recipientUserId: reviewer, type: 'APPROVAL', title: 'Phê duyệt', message: 'Thông báo khác' });
    const list = await notifier.findAll(safeUser(reviewer), { page: 1, limit: 10, isRead: false });
    expect(list.pagination.total).toBe(2);
    expect(list.data[0]._id.equals(row._id)).toBe(true);
    expect(list.data[0].data?.commentCount).toBe(2);
    expect(await notifier.markAllRead(safeUser(reviewer))).toEqual({ updatedCount: 2 });
  });
});
