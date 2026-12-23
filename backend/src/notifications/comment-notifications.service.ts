import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import { CommentNotificationConflict } from './comment-notification.helper.js';
import { boundAutomaticNotificationText, formatRequestNotificationSummary } from './notification-request-format.helper.js';
import { CommentNotificationReceipt } from './schemas/comment-notification-receipt.schema.js';
import { Notification, commentUnreadIndexKeys, commentUnreadIndexOptions } from './schemas/notification.schema.js';

export interface CommentNotificationInput {
  recipientUserId: string;
  requestId: Types.ObjectId;
  commentId: Types.ObjectId;
  sequenceNo: number;
  requestNo: string;
  requestTitle: string;
  actorUserId: string;
  actorName: string;
}

@Injectable()
export class CommentNotificationsService implements OnModuleInit {
  constructor(
    @InjectModel(Notification.name) private readonly notifications: Model<Notification>,
    @InjectModel(CommentNotificationReceipt.name) private readonly receipts: Model<CommentNotificationReceipt>,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.receipts.init();
    // Add only the new partial index; never rebuild/drop historical indexes or data.
    await this.notifications.collection.createIndex(commentUnreadIndexKeys, commentUnreadIndexOptions);
  }

  async create(input: CommentNotificationInput, session: ClientSession) {
    const recipientUserId = new Types.ObjectId(input.recipientUserId);
    const actorUserId = new Types.ObjectId(input.actorUserId);
    if (recipientUserId.equals(actorUserId)) return null;
    const receiptId = `${recipientUserId.toString()}:${input.commentId.toString()}`;
    if (await this.receipts.exists({ _id: receiptId }).session(session).exec()) return null;

    try {
      await this.receipts.create([{ _id: receiptId, recipientUserId, commentId: input.commentId, requestId: input.requestId }], { session });
      // Old releases delivered one SYSTEM notification per history sequence. Preserve
      // those rows, while treating their event/recipient pair as already delivered.
      if (await this.notifications.exists({
        recipientUserId, 'data.action': 'COMMENTED',
        dedupeKey: `REQUEST:${input.requestId.toString()}:STEP:COMMENT:RUN:${input.sequenceNo}:COMMENTED`,
      }).session(session).exec()) return null;
      const summary = boundAutomaticNotificationText(formatRequestNotificationSummary(input.requestTitle, input.requestNo), 400);
      const singleMessage = boundAutomaticNotificationText(`${input.actorName} đã bình luận trên phiếu ${summary}.`, 500);
      const now = new Date();
      return await this.notifications.findOneAndUpdate({
        targetType: 'PERSONAL', type: 'COMMENT', recipientUserId, isRead: false,
        'resource.type': 'REQUEST', 'resource.id': input.requestId,
      }, [
        { $set: {
          targetType: 'PERSONAL', type: 'COMMENT', recipientUserId, isRead: false,
          resource: { $literal: { type: 'REQUEST', id: input.requestId } },
          link: { $literal: `/requests/${input.requestId.toString()}?tab=comments` },
          createdAt: { $ifNull: ['$createdAt', now] }, lastActivityAt: now,
          createdByUserId: actorUserId,
          data: { $mergeObjects: [{ $ifNull: ['$data', {}] }, { $literal: {
            requestId: input.requestId.toString(), requestNo: input.requestNo, action: 'COMMENTED',
            lastCommentId: input.commentId.toString(),
          } }] },
        } },
        { $set: { 'data.commentCount': { $add: [{ $ifNull: ['$data.commentCount', 0] }, 1] } } },
        { $set: {
          title: { $cond: [ { $eq: ['$data.commentCount', 1] },
            'Có bình luận mới trên phiếu.', { $concat: [{ $toString: '$data.commentCount' }, ' bình luận mới trên phiếu.'] } ] },
          message: { $cond: [ { $eq: ['$data.commentCount', 1] }, { $literal: singleMessage },
            { $concat: [{ $literal: `Phiếu ${summary} có ` }, { $toString: '$data.commentCount' }, ' bình luận mới.'] } ] },
        } },
      ], { session, upsert: true, returnDocument: 'after', updatePipeline: true }).lean().exec();
    } catch (error) {
      // A receipt or partial-index collision must roll back the comment transaction.
      if (isMongoDuplicateKeyError(error)) throw new CommentNotificationConflict();
      throw error;
    }
  }
}
