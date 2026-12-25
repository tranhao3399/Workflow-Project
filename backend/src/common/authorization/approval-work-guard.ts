import { ConflictException } from '@nestjs/common';
import type { ClientSession, Model, Types } from 'mongoose';
import type { ApprovalTask } from '../../approvals/schemas/approval-task.schema.js';
import type { User } from '../../users/schemas/user.schema.js';
import { queryWithSession } from '../database/serialized-transaction.js';

export async function requireNoPendingApprovals(tasks: Model<ApprovalTask>, userId: string | Types.ObjectId, session?: ClientSession): Promise<void> {
  if (await queryWithSession(tasks.exists({ assigneeUserId: userId, status: 'PENDING' }), session).exec()) {
    throw new ConflictException({
      code: 'USER_HAS_PENDING_APPROVALS',
      message: 'Tài khoản còn công việc phê duyệt đang chờ. Vui lòng xử lý hoặc chuyển giao các công việc trước khi thay đổi liên kết nhân viên, thu hồi quyền hoặc khóa tài khoản.',
    });
  }
}

/** Lock linked accounts against concurrent assignment before checking employee offboarding. */
export async function requireNoPendingEmployeeApprovals(tasks: Model<ApprovalTask>, users: Model<User>, employeeId: string | Types.ObjectId, session?: ClientSession): Promise<void> {
  const accounts = await queryWithSession(users.find({ employeeId }), session).select({ _id: 1 }).lean().exec();
  const userIds = accounts.map(account => account._id);
  if (session && userIds.length) {
    await users.updateMany({ _id: { $in: userIds } }, { $inc: { approvalAssignmentVersion: 1 } }, { session, timestamps: false }).exec();
  }
  if (await queryWithSession(tasks.exists({
    status: 'PENDING',
    $or: [{ assigneeEmployeeId: employeeId }, { assigneeUserId: { $in: userIds } }],
  }), session).exec()) {
    throw new ConflictException({
      code: 'EMPLOYEE_HAS_PENDING_APPROVALS',
      message: 'Nhân viên còn công việc phê duyệt đang chờ. Vui lòng xử lý hoặc chuyển giao các công việc trước khi ngưng hoạt động.',
    });
  }
}
