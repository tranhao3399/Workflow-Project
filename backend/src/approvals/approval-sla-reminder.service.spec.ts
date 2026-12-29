import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalSlaReminderService } from './approval-sla-reminder.service.js';

function query<T>(value: T) {
  return { select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    session: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) };
}
function fixture() {
  const task = { _id: new Types.ObjectId(), requestId: new Types.ObjectId(), assigneeUserId: new Types.ObjectId(),
    stepKey: 'APPROVAL', stepNameSnapshot: 'Approval', stepRunNo: 1, dueAt: new Date(Date.now() - 60_000), status: 'PENDING' };
  const candidates = query([task]);
  const current = query<typeof task | null>(task);
  const claim = query({ modifiedCount: 1 });
  const tasks = { find: vi.fn().mockReturnValue(candidates), findOne: vi.fn().mockReturnValue(current), updateOne: vi.fn().mockReturnValue(claim) };
  const requests = { findOne: vi.fn().mockReturnValue(query({ requestNo: 'REQ-001', title: 'Review' })) };
  const notifications = { createPersonal: vi.fn().mockResolvedValue({}), deliverPendingSlaEmails: vi.fn().mockResolvedValue(undefined) };
  const session = { withTransaction: vi.fn(async (work: () => Promise<boolean>) => work()), endSession: vi.fn() };
  const connection = { startSession: vi.fn().mockResolvedValue(session) };
  const service = new ApprovalSlaReminderService(tasks as never, requests as never, notifications as never, connection as never);
  return { service, task, tasks, current, claim, candidates, notifications, session, requests };
}

describe('ApprovalSlaReminderService', () => {
  it('given a current overdue task, when scanned, then claim it and create its reminder in one transaction without changing business status', async () => {
    const f = fixture();
    await expect(f.service.notifyOverdueTasks()).resolves.toBe(1);
    expect(f.tasks.updateOne).toHaveBeenCalledWith(expect.objectContaining({ _id: f.task._id, status: 'PENDING' }), {
      $set: { slaReminderSentAt: expect.any(Date) }, $inc: { __v: 1 },
    });
    expect(f.claim.session).toHaveBeenCalledWith(f.session);
    expect(f.notifications.createPersonal).toHaveBeenCalledWith(expect.objectContaining({ type: 'SLA', recipientUserId: f.task.assigneeUserId }), f.session);
    expect(f.notifications.deliverPendingSlaEmails).toHaveBeenCalledOnce();
    expect(f.session.endSession).toHaveBeenCalledOnce();
  });
  it('given a task completed after scanning, when read inside the transaction, then create no stale notification', async () => {
    const f = fixture();
    f.current.exec.mockResolvedValue(null);
    await expect(f.service.notifyOverdueTasks()).resolves.toBe(0);
    expect(f.tasks.updateOne).not.toHaveBeenCalled();
    expect(f.notifications.createPersonal).not.toHaveBeenCalled();
  });
  it('given a competing scanner claimed the task, when the conditional write fails, then create no duplicate', async () => {
    const f = fixture();
    f.claim.exec.mockResolvedValue({ modifiedCount: 0 });
    await expect(f.service.notifyOverdueTasks()).resolves.toBe(0);
    expect(f.notifications.createPersonal).not.toHaveBeenCalled();
  });
  it('given reminder creation fails, when scanned, then abort the transaction and end its session', async () => {
    const f = fixture();
    f.notifications.createPersonal.mockRejectedValue(new Error('Simulated failure'));
    vi.spyOn(f.service['logger'], 'error').mockImplementation(() => undefined);
    await expect(f.service.notifyOverdueTasks()).resolves.toBe(0);
    await expect(f.session.withTransaction.mock.results[0].value).rejects.toThrow('Simulated failure');
    expect(f.session.endSession).toHaveBeenCalledOnce();
  });
  it('continues past a full batch of obsolete candidates on the next scan', async () => {
    const f = fixture();
    const stale = Array.from({ length: 100 }, () => ({ ...f.task, _id: new Types.ObjectId() }));
    f.candidates.exec.mockResolvedValueOnce(stale).mockResolvedValueOnce([f.task]);
    f.requests.findOne.mockReturnValueOnce(query(null));
    for (let index = 0; index < 99; index += 1) f.requests.findOne.mockReturnValueOnce(query(null));
    await expect(f.service.notifyOverdueTasks()).resolves.toBe(0);
    await expect(f.service.notifyOverdueTasks()).resolves.toBe(1);
    expect(f.tasks.find).toHaveBeenLastCalledWith(expect.objectContaining({
      $or: expect.arrayContaining([expect.objectContaining({ _id: { $gt: stale[99]._id } })]),
    }));
  });

  it('given every in-app reminder already exists, when scanning after restart, then still process pending email', async () => {
    const f = fixture();
    f.candidates.exec.mockResolvedValue([]);
    await expect(f.service.notifyOverdueTasks()).resolves.toBe(0);
    expect(f.notifications.deliverPendingSlaEmails).toHaveBeenCalledOnce();
    expect(f.session.withTransaction).not.toHaveBeenCalled();
  });
});
