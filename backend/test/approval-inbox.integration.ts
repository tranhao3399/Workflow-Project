import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createConnection, Types, type Connection } from 'mongoose';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { ApprovalTask, ApprovalTaskSchema } from '../src/approvals/schemas/approval-task.schema.js';
import { ApprovalHistory, ApprovalHistorySchema } from '../src/approvals/schemas/approval-history.schema.js';
import { Request, RequestSchema } from '../src/requests/schemas/request.schema.js';
import { ListApprovalInboxDto } from '../src/approvals/dto/approval.dto.js';

const uri = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/workflow_integration_test?replicaSet=rs0';
if (!uri.match(/\/([^/?]+)(?:\?|$)/)?.[1]?.endsWith('_test')) throw new Error('MONGODB_TEST_URI must target a _test database.');
const dbName = `workflow_approval_inbox_${process.pid}_${Date.now()}_test`;

describe('Approval inbox query integration', () => {
  let connection: Connection;
  let service: ApprovalsService;
  const userId = new Types.ObjectId();
  const otherUserId = new Types.ObjectId();
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000);
  beforeAll(async () => {
    connection = await createConnection(uri, { dbName, serverSelectionTimeoutMS: 5000 }).asPromise();
    const tasks = connection.model(ApprovalTask.name, ApprovalTaskSchema);
    const histories = connection.model(ApprovalHistory.name, ApprovalHistorySchema);
    const requests = connection.model(Request.name, RequestSchema);
    await Promise.all([tasks.init(), histories.init(), requests.init()]);
    service = new ApprovalsService(connection, tasks, histories, requests, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  });
  beforeEach(async () => { await Promise.all(Object.values(connection.collections).map(collection => collection.deleteMany({}))); });
  afterAll(async () => { if (connection) { await connection.dropDatabase(); await connection.close(); } });

  async function task(status: ApprovalTask['status'], hours: number, overrides: Partial<ApprovalTask> = {}) {
    const record = { _id: new Types.ObjectId(), requestId: new Types.ObjectId(), assigneeUserId: userId, stepKey: 'APPROVAL', stepNameSnapshot: 'Phê duyệt', stepRunNo: 1, revisionRound: 0, approvalMode: 'ANY', requiredApprovals: 1, assigneeSnapshot: { fullName: 'Người duyệt' }, status, assignedAt: at(-100), updatedAt: at(hours), ...(status === 'PENDING' ? {} : { actedAt: at(hours) }), ...overrides };
    // Query fixtures include legacy cancelled tasks; no approval mutation is exercised here.
    await connection.model(ApprovalTask.name).collection.insertOne(record);
    await connection.model(Request.name).collection.updateOne({ _id: record.requestId }, { $setOnInsert: { requestNo: `TEST-${record._id}`, status: 'IN_PROGRESS', requesterSnapshot: { fullName: 'Người gửi' }, formVersion: 1 } }, { upsert: true });
    return record;
  }
  const inbox = (options: Partial<ListApprovalInboxDto> = {}) => service.inbox(userId.toString(), Object.assign(new ListApprovalInboxDto(), { limit: 2, sortBy: 'dueAt', sortOrder: 'asc' }, options));

  it('prioritizes overdue then upcoming deadlines before undated work across pagination', async () => {
    const undated = await task('PENDING', -1);
    const later = await task('PENDING', -2, { dueAt: at(20) });
    const overdue = await task('PENDING', -3, { dueAt: at(-20) });
    const soon = await task('PENDING', -4, { dueAt: at(1) });
    const recentOverdue = await task('PENDING', -5, { dueAt: at(-1) });
    await task('PENDING', -6, { assigneeUserId: otherUserId, dueAt: at(-30) });
    const pages = await Promise.all([1, 2, 3].map(page => inbox({ page })));
    expect(pages.map(page => page.data.map(row => row.id))).toEqual([[overdue, recentOverdue], [soon, later], [undated]].map(rows => rows.map(row => row._id.toString())));
    expect(pages.every(page => page.pagination.total === 5)).toBe(true);
    expect((await inbox({ overdue: true })).pagination.total).toBe(2);
  });

  it('shows all four personal outcomes, excluding ordinary cancellation and reassignment performed by another actor', async () => {
    const approved = await task('APPROVED', -4);
    const rejected = await task('REJECTED', -3);
    const revision = await task('REVISION_REQUESTED', -2);
    const transferred = await task('CANCELLED', -1);
    const cancelled = await task('CANCELLED', -0.5);
    await connection.model(ApprovalHistory.name).collection.insertMany([
      { requestId: transferred.requestId, sequenceNo: 1, taskId: transferred._id, action: 'REASSIGNED', actorUserId: userId },
      { requestId: cancelled.requestId, sequenceNo: 1, taskId: cancelled._id, action: 'REASSIGNED', actorUserId: otherUserId },
    ]);
    await task('CANCELLED', -0.1);
    const result = await inbox({ scope: 'processed', sortBy: 'actedAt', sortOrder: 'desc', limit: 10 });
    expect(result.data.map(row => row.id)).toEqual([transferred, revision, rejected, approved].map(row => row._id.toString()));
    expect(result.data.map(row => row.processingResult)).toEqual(['REASSIGNED', 'REVISION_REQUESTED', 'REJECTED', 'APPROVED']);
    expect(result.data.at(-1)?.request?.status).toBe('IN_PROGRESS');
    expect(result.pagination.total).toBe(4);
    const filtered = await inbox({ scope: 'processed', status: 'CANCELLED' });
    expect(filtered.data.map(row => row.id)).toEqual([transferred._id.toString()]);
    expect(filtered.data[0].status).toBe('CANCELLED');
    expect(await connection.model(ApprovalTask.name).countDocuments({ status: 'CANCELLED' })).toBe(3);
  });

  it('counts requests once across revision rounds and keeps a current pending task out of processed results', async () => {
    const old = await task('REVISION_REQUESTED', -20);
    const latest = await task('APPROVED', -10, { requestId: old.requestId, stepRunNo: 2, revisionRound: 1 });
    expect((await inbox({ scope: 'processed' })).data.map(row => row.id)).toEqual([latest._id.toString()]);
    const pending = await task('PENDING', -1, { requestId: old.requestId, stepRunNo: 3, revisionRound: 2 });
    expect((await inbox({ scope: 'processed' })).pagination.total).toBe(0);
    const current = await inbox();
    expect(current.pagination.total).toBe(1);
    expect(current.data[0].id).toBe(pending._id.toString());
  });

  it('uses only sender departments in the caller’s inbox and combines exact department filtering with pagination, search and dates', async () => {
    const logistics = new Types.ObjectId();
    const finance = new Types.ObjectId();
    const privateDepartment = new Types.ObjectId();
    const workUnitId = new Types.ObjectId();
    const records = await Promise.all([
      task('PENDING', -8, { assignedAt: at(-8), dueAt: at(-2) }),
      task('PENDING', -7, { assignedAt: at(-7), dueAt: at(-1) }),
      task('PENDING', -6, { assignedAt: at(-6), dueAt: at(2) }),
      task('APPROVED', -5, { assignedAt: at(-100) }),
      task('PENDING', -4, { assigneeUserId: otherUserId, dueAt: at(-3) }),
    ]);
    const [first, second, third, approved] = records;
    const snapshots = [[logistics, 'Logistics'], [logistics, 'Logistics'], [finance, 'Finance'], [finance, 'Finance'], [privateDepartment, 'Private']] as const;
    await Promise.all(records.map((record, index) => connection.model(Request.name).collection.updateOne(
      { _id: record.requestId },
      { $set: { requesterSnapshot: { departmentId: snapshots[index][0], departmentName: snapshots[index][1], workUnitId, fullName: 'Test sender' } } },
    )));

    expect(await service.inboxDepartments(String(userId), 'pending')).toEqual([
      { id: String(finance), name: 'Finance' }, { id: String(logistics), name: 'Logistics' },
    ]);
    expect(await service.inboxDepartments(String(userId), 'processed')).toEqual([{ id: String(finance), name: 'Finance' }]);
    const filter = { departmentId: String(logistics), overdue: true, limit: 1 };
    for (const [page, row] of [[1, first], [2, second]] as const) {
      const result = await inbox({ ...filter, page });
      expect(result.pagination).toMatchObject({ total: 2, totalPages: 2 });
      expect(result.data.map(task => task.id)).toEqual([String(row._id)]);
    }
    expect((await inbox({ ...filter, dateFrom: at(-7.5).toISOString() })).data.map(row => row.id)).toEqual([String(second._id)]);
    expect((await inbox({ ...filter, search: `TEST-${first._id}` })).pagination.total).toBe(1);
    expect((await inbox({ ...filter, search: `TEST-${third._id}` })).pagination.total).toBe(0);
    expect((await inbox({ departmentId: String(workUnitId) })).pagination.total).toBe(0);
    expect((await inbox({ departmentId: String(privateDepartment) })).pagination.total).toBe(0);
    const processed = await inbox({ scope: 'processed', departmentId: String(finance), status: 'APPROVED', dateFrom: at(-6).toISOString() });
    expect(processed.data.map(row => row.id)).toEqual([String(approved._id)]);
    expect(processed.data[0].request?.status).toBe('IN_PROGRESS');
  });
});
