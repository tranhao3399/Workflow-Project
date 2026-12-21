import { ConflictException } from '@nestjs/common';
import type { ClientSession, Model, Types } from 'mongoose';
import type { ApprovalTask } from '../../approvals/schemas/approval-task.schema.js';
import { queryWithSession } from '../database/serialized-transaction.js';

export async function requireNoPendingApprovals(tasks: Model<ApprovalTask>, userId: string | Types.ObjectId, session?: ClientSession): Promise<void> {
  if (await queryWithSession(tasks.exists({ assigneeUserId: userId, status: 'PENDING' }), session).exec()) {
    throw new ConflictException({
      code: 'USER_HAS_PENDING_APPROVALS',
      message: 'Tài khoản còn công việc phê duyệt đang chờ. Vui lòng xử lý hoặc chuyển giao các công việc trước khi gỡ liên kết nhân viên, thu hồi quyền hoặc khóa tài khoản.',
    });
  }
}
