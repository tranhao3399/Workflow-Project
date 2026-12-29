import { EventEmitter } from 'node:events';
import { ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

const notificationId = new Types.ObjectId('64b64b64b64b64b64b64b640');
const userId = new Types.ObjectId('64b64b64b64b64b64b64b641');
const user = {
  id: userId.toString(),
  fullName: 'Test User',
  email: 'test@example.com',
  role: 'EMPLOYEE' as const,
  roles: ['EMPLOYEE' as const],
  department: 'Engineering',
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function queryResult<T>(value: T) {
  return { lean: () => ({ exec: vi.fn().mockResolvedValue(value) }) };
}

describe('NotificationsService broadcast read receipts', () => {
  it('stores a read receipt for the current user without changing the broadcast notification', async () => {
    const notification = {
      _id: notificationId,
      type: 'SYSTEM',
      title: 'System update',
      description: 'A broadcast notification',
      isRead: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const notifications = { findOne: vi.fn().mockReturnValue(queryResult(notification)) };
    const notificationReads = { updateOne: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(undefined) }) };
    const audit = { record: vi.fn() };
    const service = new NotificationsService(notifications as never, notificationReads as never, audit as never);

    const result = await service.updateRead(user, notificationId.toString(), true);

    expect(result.isRead).toBe(true);
    expect(notificationReads.updateOne).toHaveBeenCalledWith(
      { notificationId, userId },
      { $setOnInsert: { notificationId, userId } },
      { upsert: true },
    );
  });

  it('writes an audit event when an administrator creates a notification', async () => {
    const created = {
      _id: notificationId,
      type: 'SYSTEM',
      title: 'Maintenance',
      description: 'Scheduled maintenance',
      isRead: false,
      toObject: () => ({ _id: notificationId, type: 'SYSTEM', title: 'Maintenance', description: 'Scheduled maintenance', isRead: false }),
    };
    const notifications = { create: vi.fn().mockResolvedValue(created) };
    const notificationReads = {};
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const service = new NotificationsService(notifications as never, notificationReads as never, audit as never);

    await service.create({ user } as never, { type: 'SYSTEM', title: 'Maintenance', description: 'Scheduled maintenance' });

    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'NOTIFICATION.CREATED' }),
    );
  });
});

function chainSelectLean<T>(value: T) {
  return {
    select: () => ({
      lean: () => ({
        exec: vi.fn().mockResolvedValue(value),
      }),
    }),
  };
}

function findOneChain<T>(value: T) {
  return {
    session: () => ({
      lean: () => ({
        exec: vi.fn().mockResolvedValue(value),
      }),
    }),
  };
}

describe('NotificationsService request email dispatch', () => {
  it('dispatches a request notification email immediately when no session is used', async () => {
    const recipientUserId = new Types.ObjectId('64b64b64b64b64b64b64b642');
    const employeeId = new Types.ObjectId('64b64b64b64b64b64b64b643');
    const requestId = new Types.ObjectId('64b64b64b64b64b64b64b644');
    const taskId = new Types.ObjectId('64b64b64b64b64b64b64b645');
    const createdDoc = {
      _id: notificationId,
      targetType: 'PERSONAL',
      recipientUserId,
      type: 'APPROVAL',
      title: 'Bạn có phiếu cần phê duyệt',
      message: 'Phiếu REQ-001 đang chờ xử lý.',
      toObject: () => ({
        _id: notificationId,
        targetType: 'PERSONAL',
        recipientUserId,
        type: 'APPROVAL',
        title: 'Bạn có phiếu cần phê duyệt',
        message: 'Phiếu REQ-001 đang chờ xử lý.',
      }),
    };
    const notifications = {
      findOne: vi.fn().mockReturnValue(findOneChain(null)),
      create: vi.fn().mockResolvedValue([createdDoc]),
    };
    const users = {
      findOne: vi.fn().mockReturnValue(chainSelectLean({
        _id: recipientUserId,
        email: 'manager@example.com',
        displayName: 'Manager Account',
        employeeId,
      })),
    };
    const employees = {
      findById: vi.fn().mockReturnValue(chainSelectLean({ fullName: 'Trần Quản Lý' })),
    };
    const submittedAt = new Date('2026-11-30T13:32:00.000Z');
    const assignedAt = '2026-11-30T13:35:00.000Z';
    const dueAt = '2026-12-01T13:35:00.000Z';
    const requests = {
      findById: vi.fn().mockReturnValue(chainSelectLean({
        _id: requestId,
        requestNo: 'REQ-001',
        title: 'Đơn nghỉ phép',
        status: 'IN_PROGRESS',
        submittedAt,
        currentStepKey: 'APPROVAL_1',
        requesterSnapshot: { fullName: 'Nguyễn Nhân Viên', departmentName: 'Kỹ thuật' },
        formSnapshot: { name: 'Nghỉ phép năm' },
        workflowSnapshot: { steps: [{ stepKey: 'APPROVAL_1', name: 'Quản lý duyệt' }] },
      })),
    };
    const config = { get: vi.fn((key: string) => (key === 'FRONTEND_ORIGIN' ? 'https://erp.example.com/' : undefined)) };
    const mailService = { sendRequestNotification: vi.fn().mockResolvedValue(true) };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
      config as never,
      mailService as never,
      users as never,
      employees as never,
      requests as never,
    );

    await service.createPersonal({
      recipientUserId,
      type: 'APPROVAL',
      title: 'Bạn có phiếu cần phê duyệt',
      message: 'Phiếu REQ-001 đang chờ xử lý.',
      resource: { type: 'APPROVAL_TASK', id: taskId },
      data: { requestId: requestId.toString(), requestNo: 'REQ-001', stepKey: 'APPROVAL_1', assignedAt, dueAt },
      dedupeKey: 'REQ:ASSIGNED:1',
    });

    await vi.waitFor(() => {
      expect(mailService.sendRequestNotification).toHaveBeenCalledTimes(1);
    });
    expect(mailService.sendRequestNotification).toHaveBeenCalledWith(expect.objectContaining({
      toEmail: 'manager@example.com',
      recipientName: 'Trần Quản Lý',
      requestNo: 'REQ-001',
      formName: 'Nghỉ phép năm',
      stepName: 'Quản lý duyệt',
      statusLabel: 'Đang xử lý',
      submittedAt,
      assignedAt: new Date(assignedAt),
      dueAt: new Date(dueAt),
      actionUrl: `https://erp.example.com/requests/${requestId.toString()}?from=approval-inbox&taskId=${taskId.toString()}`,
    }));
  });

  it('waits for transaction session end and skips sending email if the notification was rolled back', async () => {
    const recipientUserId = new Types.ObjectId('64b64b64b64b64b64b64b646');
    const requestId = new Types.ObjectId('64b64b64b64b64b64b64b647');
    const session = new EventEmitter();
    const notifications = {
      findOne: vi.fn().mockReturnValue(findOneChain(null)),
      create: vi.fn().mockResolvedValue([{ _id: notificationId, toObject: () => ({ _id: notificationId }) }]),
      exists: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(null) }),
    };
    const users = { findOne: vi.fn() };
    const mailService = { sendRequestNotification: vi.fn().mockResolvedValue(true) };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
      undefined,
      mailService as never,
      users as never,
    );

    await service.createPersonal(
      {
        recipientUserId,
        type: 'DECISION',
        title: 'Phiếu đã được phê duyệt',
        message: 'Phiếu REQ-002 đã được phê duyệt.',
        resource: { type: 'REQUEST', id: requestId },
        dedupeKey: 'REQ:DECISION:1',
      },
      session as never,
    );

    expect(mailService.sendRequestNotification).not.toHaveBeenCalled();
    session.emit('ended');
    await vi.waitFor(() => {
      expect(notifications.exists).toHaveBeenCalledWith({ _id: notificationId });
    });
    expect(users.findOne).not.toHaveBeenCalled();
    expect(mailService.sendRequestNotification).not.toHaveBeenCalled();
  });

  it('does not send duplicate email when notification dedupeKey already exists', async () => {
    const recipientUserId = new Types.ObjectId('64b64b64b64b64b64b64b648');
    const requestId = new Types.ObjectId('64b64b64b64b64b64b64b649');
    const notifications = {
      findOne: vi.fn().mockReturnValue(findOneChain({ _id: notificationId })),
      create: vi.fn(),
    };
    const mailService = { sendRequestNotification: vi.fn().mockResolvedValue(true) };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
      undefined,
      mailService as never,
      { findOne: vi.fn() } as never,
    );

    await service.createPersonal({
      recipientUserId,
      type: 'DECISION',
      title: 'Phiếu đã được phê duyệt',
      message: 'Phiếu REQ-003 đã được phê duyệt.',
      resource: { type: 'REQUEST', id: requestId },
      dedupeKey: 'REQ:DECISION:DUP',
    });

    expect(notifications.create).not.toHaveBeenCalled();
    expect(mailService.sendRequestNotification).not.toHaveBeenCalled();
  });

  it('forwards decisionComment, actorName, decisionResult, and decisionStepKey when dispatching decision emails', async () => {
    const recipientUserId = new Types.ObjectId('64b64b64b64b64b64b64b650');
    const requestId = new Types.ObjectId('64b64b64b64b64b64b64b651');
    const notifications = {
      findOne: vi.fn().mockReturnValue(findOneChain(null)),
      create: vi.fn().mockResolvedValue([{ _id: notificationId, toObject: () => ({ _id: notificationId }) }]),
    };
    const users = {
      findOne: vi.fn().mockReturnValue(chainSelectLean({
        _id: recipientUserId,
        email: 'employee@example.com',
        displayName: 'Trần Nhân Viên',
      })),
    };
    const requests = {
      findById: vi.fn().mockReturnValue(chainSelectLean({
        _id: requestId,
        requestNo: 'REQ-004',
        title: 'Mượn thiết bị',
        status: 'REJECTED',
        requesterSnapshot: { fullName: 'Trần Nhân Viên', departmentName: 'Vận hành' },
        formSnapshot: { name: 'Mượn thiết bị' },
        workflowSnapshot: {
          steps: [
            { stepKey: 'APPROVAL_1', name: 'Quản lý duyệt' },
            { stepKey: 'END_REJECTED', name: 'Từ chối' },
          ],
        },
      })),
    };
    const mailService = { sendRequestNotification: vi.fn().mockResolvedValue(true) };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
      undefined,
      mailService as never,
      users as never,
      undefined,
      requests as never,
    );

    await service.createPersonal({
      recipientUserId,
      type: 'DECISION',
      title: 'Phiếu đã bị từ chối',
      message: 'Mượn thiết bị (REQ-004) đã bị từ chối.',
      resource: { type: 'REQUEST', id: requestId },
      data: {
        requestId: requestId.toString(),
        requestNo: 'REQ-004',
        stepKey: 'END_REJECTED',
        decisionStepKey: 'APPROVAL_1',
        result: 'REJECTED',
        comment: 'Không còn thiết bị trong kho.',
        actorName: 'Dương Khánh Huy',
      },
      dedupeKey: 'REQ:DECISION:REJECTED:1',
    });

    await vi.waitFor(() => {
      expect(mailService.sendRequestNotification).toHaveBeenCalledTimes(1);
    });
    expect(mailService.sendRequestNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'DECISION',
      stepName: 'Quản lý duyệt',
      statusLabel: 'Đã từ chối',
      decisionResult: 'REJECTED',
      decisionComment: 'Không còn thiết bị trong kho.',
      actorName: 'Dương Khánh Huy',
    }));
  });

  it('forwards notificationAction and resubmittedAt when dispatching RESUBMITTED emails', async () => {
    const recipientUserId = new Types.ObjectId('64b64b64b64b64b64b64b652');
    const requestId = new Types.ObjectId('64b64b64b64b64b64b64b653');
    const notifications = {
      findOne: vi.fn().mockReturnValue(findOneChain(null)),
      create: vi.fn().mockResolvedValue([{ _id: notificationId, toObject: () => ({ _id: notificationId }) }]),
    };
    const users = {
      findOne: vi.fn().mockReturnValue(chainSelectLean({
        _id: recipientUserId,
        email: 'accountant@example.com',
        displayName: 'Trần Chí Hào',
      })),
    };
    const requests = {
      findById: vi.fn().mockReturnValue(chainSelectLean({
        _id: requestId,
        requestNo: 'DE_XUAT_THANH_TOAN-000003',
        title: 'Đề xuất thanh toán chi phí',
        status: 'IN_PROGRESS',
        submittedAt: new Date('2026-12-08T07:07:00.000Z'),
        requesterSnapshot: { fullName: 'Trần Minh Hào', departmentName: 'Vận hành' },
        formSnapshot: { name: 'Đề xuất thanh toán chi phí' },
        workflowSnapshot: {
          steps: [{ stepKey: 'APPROVAL_2', name: 'Kế toán kiểm tra chứng từ' }],
        },
      })),
    };
    const mailService = { sendRequestNotification: vi.fn().mockResolvedValue(true) };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
      undefined,
      mailService as never,
      users as never,
      undefined,
      requests as never,
    );

    const resubmittedAt = new Date('2026-12-08T08:12:00.000Z');
    await service.createPersonal({
      recipientUserId,
      type: 'REVISION',
      title: 'Phiếu đã được gửi lại',
      message: 'Trần Minh Hào vừa gửi lại Đề xuất thanh toán chi phí.',
      resource: { type: 'REQUEST', id: requestId },
      data: {
        action: 'RESUBMITTED',
        requestId: requestId.toString(),
        requestNo: 'DE_XUAT_THANH_TOAN-000003',
        stepKey: 'APPROVAL_2',
        resubmittedAt: resubmittedAt.toISOString(),
      },
      dedupeKey: 'REQ:RESUBMITTED:1',
    });

    await vi.waitFor(() => {
      expect(mailService.sendRequestNotification).toHaveBeenCalledTimes(1);
    });
    expect(mailService.sendRequestNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'REVISION',
      notificationAction: 'RESUBMITTED',
      stepName: 'Kế toán kiểm tra chứng từ',
      resubmittedAt,
    }));
  });

  it.each(Array.from({ length: 16 }, (_, bits) => ({
    approvalSystem: Boolean(bits & 1), revisionSystem: Boolean(bits & 2), approvalPersonal: Boolean(bits & 4), revisionPersonal: Boolean(bits & 8),
  })))('sends at most one combined email for system/personal approval $approvalSystem/$approvalPersonal and revision $revisionSystem/$revisionPersonal', async flags => {
    const recipientUserId = new Types.ObjectId();
    const requestId = new Types.ObjectId();
    const taskId = new Types.ObjectId();
    const notifications = {
      findOne: vi.fn().mockReturnValue(findOneChain(null)),
      create: vi.fn().mockResolvedValue([{ _id: new Types.ObjectId(), toObject: () => ({}) }]),
    };
    const users = { findOne: vi.fn().mockReturnValue(chainSelectLean({ email: 'reviewer@example.test', preferences: { emailNotifications: { approvalAssigned: flags.approvalPersonal, revisionRequested: flags.revisionPersonal } } })) };
    const requests = { findById: vi.fn().mockReturnValue(chainSelectLean({ requestNo: 'REQ-1', title: 'Request', requesterSnapshot: { fullName: 'Sender' }, workflowSnapshot: { steps: [{ stepKey: 'REVIEW', name: 'Review' }] } })) };
    const mail = {
      isRequestNotificationEmailEnabled: vi.fn((type: string) => type === 'APPROVAL' ? flags.approvalSystem : flags.revisionSystem),
      sendRequestNotification: vi.fn().mockResolvedValue(true),
    };
    const service = new NotificationsService(notifications as never, {} as never, {} as never, undefined, mail as never, users as never, undefined, requests as never);
    await service.createPersonal({ recipientUserId, type: 'APPROVAL', title: 'Phiếu đã được bổ sung và gửi lại', message: 'Sender resubmitted, waiting at Review', resource: { type: 'APPROVAL_TASK', id: taskId }, data: { action: 'RESUBMITTED_FOR_APPROVAL', requestId: requestId.toString(), stepKey: 'REVIEW', stepRunNo: 2, revisionRound: 1 }, dedupeKey: 'combined-request-round-1' });
    await new Promise(resolve => setImmediate(resolve));
    const approvalAllowed = flags.approvalSystem && flags.approvalPersonal;
    const revisionAllowed = flags.revisionSystem && flags.revisionPersonal;
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(mail.sendRequestNotification).toHaveBeenCalledTimes(approvalAllowed || revisionAllowed ? 1 : 0);
    if (approvalAllowed || revisionAllowed) {
      expect(mail.sendRequestNotification).toHaveBeenCalledWith(expect.objectContaining({
        type: approvalAllowed ? 'APPROVAL' : 'REVISION', notificationAction: 'RESUBMITTED_FOR_APPROVAL',
        actionUrl: expect.stringContaining(`taskId=${taskId.toString()}`), stepName: 'Review',
      }));
    }
  });

  it('skips creating notifications and emails when recipientUserId matches actorUserId or createdByUserId', async () => {
    const actorUserId = new Types.ObjectId('64b64b64b64b64b64b64b654');
    const requestId = new Types.ObjectId('64b64b64b64b64b64b64b655');
    const notifications = {
      findOne: vi.fn(),
      create: vi.fn(),
    };
    const mailService = { sendRequestNotification: vi.fn() };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
      undefined,
      mailService as never,
      { findOne: vi.fn() } as never,
    );

    const byCreatedBy = await service.createPersonal({
      recipientUserId: actorUserId,
      createdByUserId: actorUserId.toString(),
      type: 'REVISION',
      title: 'Phiếu đã được gửi lại',
      message: 'Tự gửi lại phiếu.',
      resource: { type: 'REQUEST', id: requestId },
      dedupeKey: 'REQ:RESUBMITTED:SELF-1',
    });
    const byActorUser = await service.createPersonal({
      recipientUserId: actorUserId.toString(),
      actorUserId,
      type: 'DECISION',
      title: 'Phiếu đã được phê duyệt',
      message: 'Tự phê duyệt.',
      resource: { type: 'REQUEST', id: requestId },
      dedupeKey: 'REQ:DECISION:SELF-2',
    });

    expect(byCreatedBy).toBeNull();
    expect(byActorUser).toBeNull();
    expect(notifications.findOne).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
    expect(mailService.sendRequestNotification).not.toHaveBeenCalled();
  });

  it('given full workflow request codes, when formatting notification summaries, then preserves the full request code without shortening', async () => {
    const {
      formatRequestNotificationSummary,
    } = await import('./notification-request-format.helper.js');

    expect(formatRequestNotificationSummary('Đề xuất mua sắm thiết bị', 'DE_XUAT_MUA_SAM-000004')).toBe(
      'Đề xuất mua sắm thiết bị (DE_XUAT_MUA_SAM-000004)',
    );
    expect(formatRequestNotificationSummary('', 'DE_XUAT_MUA_SAM-000004')).toBe('Phiếu DE_XUAT_MUA_SAM-000004');
  });

  it('given unread request notifications, when markRequestNotificationsRead runs, then marks personal request notifications as read', async () => {
    const notifications = {
      updateMany: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ modifiedCount: 2 }),
      }),
    };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
    );

    const marked = await service.markRequestNotificationsRead(
      '507f1f77bcf86cd799439011',
      '507f1f77bcf86cd799439012',
      '507f1f77bcf86cd799439013',
    );

    expect(marked).toBe(2);
    expect(notifications.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: 'PERSONAL',
        isRead: false,
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          isRead: true,
          readAt: expect.any(Date),
        }),
      }),
    );
  });

  it('given controller routes for recipients and notification creation, when invoked, then forwards actor context and enforces scope via service', async () => {
    const serviceMock = {
      listRecipients: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: 'notif-1' }),
    };
    const controller = new NotificationsController(serviceMock as never);
    const managerReq = { user: { id: 'u1', role: 'MANAGER', roles: ['MANAGER'] } } as never;
    const adminReq = { user: { id: 'admin', role: 'ADMIN', roles: ['ADMIN'] } } as never;

    await controller.listRecipients(managerReq);
    await controller.create(adminReq, { title: 'Thông báo', description: 'Nội dung' } as never);

    expect(serviceMock.listRecipients).toHaveBeenCalledWith({ id: 'u1', role: 'MANAGER', roles: ['MANAGER'] });
    expect(serviceMock.create).toHaveBeenCalledWith(adminReq, { title: 'Thông báo', description: 'Nội dung' });
  });

  it('given a scoped manager, when listing recipients or sending notifications, then scopes recipients to managed units and forces SYSTEM without link', async () => {
    const managerUserId = new Types.ObjectId('64b64b64b64b64b64b64b690');
    const managedEmpId = new Types.ObjectId('64b64b64b64b64b64b64b691');
    const managedUserId = new Types.ObjectId('64b64b64b64b64b64b64b692');
    const outsiderUserId = new Types.ObjectId('64b64b64b64b64b64b64b693');

    const organizationScope = {
      resolve: vi.fn().mockResolvedValue({
        fullAccess: false,
        employeeId: 'mgr-emp',
        managedRootDepartmentIds: ['dept-hcm'],
        departmentIds: ['dept-hcm'],
      }),
      employeeFilter: vi.fn().mockResolvedValue({ workUnitId: { $in: ['dept-hcm'] } }),
    };
    const employees = {
      find: vi.fn().mockReturnValue(
        chainSelectLean([{ _id: managedEmpId, fullName: 'Nhân viên HCM', employeeCode: 'NV-101' }]),
      ),
    };
    const users = {
      find: vi.fn().mockReturnValue({
        select: () => ({
          sort: () => ({
            lean: () => ({
              exec: vi.fn().mockResolvedValue([
                { _id: managedUserId, email: 'nv101@nexasport.vn', displayName: 'NV 101', employeeId: managedEmpId },
              ]),
            }),
          }),
          lean: () => ({
            exec: vi.fn().mockResolvedValue([{ _id: managedUserId }]),
          }),
        }),
      }),
    };
    const notifications = {
      create: vi.fn().mockResolvedValue({
        _id: notificationId,
        targetType: 'PERSONAL',
        recipientUserId: managedUserId,
        type: 'SYSTEM',
        title: 'Họp cửa hàng',
        message: '14h chiều nay',
        toObject: () => ({
          _id: notificationId,
          targetType: 'PERSONAL',
          recipientUserId: managedUserId,
          type: 'SYSTEM',
          title: 'Họp cửa hàng',
          message: '14h chiều nay',
        }),
      }),
    };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn().mockResolvedValue(undefined) } as never,
      undefined,
      undefined,
      users as never,
      employees as never,
      undefined,
      undefined,
      organizationScope as never,
    );

    const recipients = await service.listRecipients({ id: managerUserId.toString() });
    expect(recipients).toHaveLength(1);
    expect(recipients[0]?.id).toBe(managedUserId.toString());

    await expect(
      service.create(
        { user: { id: managerUserId.toString() } } as never,
        { userIds: [outsiderUserId.toString()], type: 'APPROVAL', title: 'Test', description: 'Test body', link: '/overview' },
      ),
    ).rejects.toThrow(ForbiddenException);

    await service.create(
      { user: { id: managerUserId.toString() } } as never,
      { type: 'SLA', title: 'Họp cửa hàng', description: '14h chiều nay', link: '/my-requests' },
    );

    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: 'PERSONAL',
        recipientUserId: managedUserId,
        type: 'SYSTEM',
        title: 'Họp cửa hàng',
        message: '14h chiều nay',
      }),
    );
    expect(notifications.create.mock.calls[0]?.[0]).not.toHaveProperty('link');
  });

  it('given a new comment notification, when createPersonal runs, then creates in-app notification without dispatching email', async () => {
    const recipientUserId = new Types.ObjectId('64b64b64b64b64b64b64b660');
    const requestId = new Types.ObjectId('64b64b64b64b64b64b64b661');
    const createdDoc = {
      _id: notificationId,
      targetType: 'PERSONAL',
      recipientUserId,
      type: 'SYSTEM',
      title: 'Có bình luận mới trên phiếu',
      message: 'Nhân viên đã bình luận trên phiếu.',
      toObject: () => ({ _id: notificationId }),
    };
    const notifications = {
      findOne: vi.fn().mockReturnValue(findOneChain(null)),
      create: vi.fn().mockResolvedValue([createdDoc]),
    };
    const mailService = { sendRequestNotification: vi.fn().mockResolvedValue(true) };
    const users = { findOne: vi.fn() };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
      undefined,
      mailService as never,
      users as never,
    );

    await service.createPersonal({
      recipientUserId,
      type: 'SYSTEM',
      title: 'Có bình luận mới trên phiếu',
      message: 'Nhân viên đã bình luận trên phiếu.',
      resource: { type: 'REQUEST', id: requestId },
      data: {
        requestId: requestId.toString(),
        requestNo: 'REQ-005',
        stepKey: 'COMMENT',
        stepRunNo: 1,
        action: 'COMMENTED',
      },
      dedupeKey: 'REQ:COMMENTED:1',
    });

    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(users.findOne).not.toHaveBeenCalled();
    expect(mailService.sendRequestNotification).not.toHaveBeenCalled();
  });

  it('given a WORKFLOW action notification for a request, when createPersonal runs for active user, then dispatches email regardless of personal preferences', async () => {
    const recipientUserId = new Types.ObjectId('64b64b64b64b64b64b64b662');
    const requestId = new Types.ObjectId('64b64b64b64b64b64b64b663');
    const createdDoc = {
      _id: notificationId,
      targetType: 'PERSONAL',
      recipientUserId,
      type: 'WORKFLOW',
      title: 'Thông báo kế toán',
      message: '[REQ-006] Phiếu cần xử lý thanh toán.',
      toObject: () => ({ _id: notificationId }),
    };
    const notifications = {
      findOne: vi.fn().mockReturnValue(findOneChain(null)),
      create: vi.fn().mockResolvedValue([createdDoc]),
    };
    const users = {
      findOne: vi.fn().mockReturnValue(chainSelectLean({
        _id: recipientUserId,
        email: 'accounting@example.com',
        displayName: 'Kế toán',
        preferences: {
          emailNotifications: {
            approvalAssigned: false,
            revisionRequested: false,
            decisionCompleted: false,
            slaOverdue: false,
          },
        },
      })),
    };
    const requests = {
      findById: vi.fn().mockReturnValue(chainSelectLean({
        _id: requestId,
        requestNo: 'REQ-006',
        title: 'Thanh toán',
        status: 'APPROVED',
        requesterSnapshot: { fullName: 'Trần Văn A', departmentName: 'Mua hàng' },
        formSnapshot: { name: 'Đề nghị thanh toán' },
        workflowSnapshot: { steps: [{ stepKey: 'ACTION_NOTIFY', name: 'Thông báo kế toán' }] },
      })),
    };
    const mailService = { sendRequestNotification: vi.fn().mockResolvedValue(true) };
    const service = new NotificationsService(
      notifications as never,
      {} as never,
      { record: vi.fn() } as never,
      undefined,
      mailService as never,
      users as never,
      undefined,
      requests as never,
    );

    await service.createPersonal({
      recipientUserId,
      type: 'WORKFLOW',
      title: 'Thông báo kế toán',
      message: '[REQ-006] Phiếu cần xử lý thanh toán.',
      resource: { type: 'REQUEST', id: requestId },
      data: {
        requestId: requestId.toString(),
        requestNo: 'REQ-006',
        stepKey: 'ACTION_NOTIFY',
        stepRunNo: 2,
        actionType: 'SEND_NOTIFICATION',
      },
      dedupeKey: 'REQ:ACTION_NOTIFICATION:2',
    });

    await vi.waitFor(() => {
      expect(mailService.sendRequestNotification).toHaveBeenCalledTimes(1);
    });
    expect(mailService.sendRequestNotification).toHaveBeenCalledWith(expect.objectContaining({
      toEmail: 'accounting@example.com',
      type: 'WORKFLOW',
      message: '[REQ-006] Phiếu cần xử lý thanh toán.',
    }));
  });

  it('given active users linked to employees, when listing recipients, then includes departmentName resolved from workUnitId or departmentId', async () => {
    const emp1Id = new Types.ObjectId('64b64b64b64b64b64b64b671');
    const emp2Id = new Types.ObjectId('64b64b64b64b64b64b64b672');
    const deptId = new Types.ObjectId('64b64b64b64b64b64b64b681');
    const workUnitId = new Types.ObjectId('64b64b64b64b64b64b64b682');

    const users = {
      find: vi.fn().mockReturnValue({
        select: () => ({
          sort: () => ({
            lean: () => ({
              exec: vi.fn().mockResolvedValue([
                { _id: userId, email: 'hai@nexasport.vn', displayName: 'Hai', employeeId: emp1Id },
                { _id: new Types.ObjectId('64b64b64b64b64b64b64b670'), email: 'anh@nexasport.vn', displayName: 'Anh', employeeId: emp2Id },
              ]),
            }),
          }),
        }),
      }),
    };
    const employees = {
      find: vi.fn().mockReturnValue(
        chainSelectLean([
          { _id: emp1Id, fullName: 'Trần Thanh Hải', employeeCode: 'NV-087', departmentId: deptId, workUnitId },
          { _id: emp2Id, fullName: 'Nguyễn Minh Anh', employeeCode: 'NV-001', departmentId: deptId },
        ]),
      ),
    };
    const departments = {
      find: vi.fn().mockReturnValue(
        chainSelectLean([
          { _id: deptId, name: 'Khối Vận hành' },
          { _id: workUnitId, name: 'Cửa hàng HCM 01' },
        ]),
      ),
    };

    const service = new NotificationsService(
      {} as never,
      {} as never,
      { record: vi.fn() } as never,
      undefined,
      undefined,
      users as never,
      employees as never,
      undefined,
      departments as never,
    );

    const recipients = await service.listRecipients();

    expect(recipients).toEqual([
      {
        id: userId.toString(),
        fullName: 'Trần Thanh Hải',
        email: 'hai@nexasport.vn',
        employeeCode: 'NV-087',
        departmentName: 'Cửa hàng HCM 01',
      },
      {
        id: '64b64b64b64b64b64b64b670',
        fullName: 'Nguyễn Minh Anh',
        email: 'anh@nexasport.vn',
        employeeCode: 'NV-001',
        departmentName: 'Khối Vận hành',
      },
    ]);
  });
});
