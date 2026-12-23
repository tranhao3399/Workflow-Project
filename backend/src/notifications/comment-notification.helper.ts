import { ConflictException } from '@nestjs/common';

export class CommentNotificationConflict extends Error {
  constructor() { super('Concurrent comment notification update.'); }
}

/** Retry the complete transaction, never a write in an already aborted session. */
export async function withCommentNotificationRetries<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try { return await work(); }
    catch (error) {
      if (!(error instanceof CommentNotificationConflict)) throw error;
      if (attempt >= 4) throw new ConflictException('Có bình luận được cập nhật đồng thời. Vui lòng thử lại.');
    }
  }
}

export function groupedCommentVersion(item: { type: string; data?: Record<string, unknown> }): number | undefined {
  const count = item.data?.commentCount;
  return item.type === 'COMMENT' && typeof count === 'number' && Number.isSafeInteger(count) && count >= 1 ? count : undefined;
}
