import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

/** Durable event/recipient receipt, independent of whether its notification was read. */
@Schema({ collection: 'comment_notification_receipts', timestamps: { createdAt: true, updatedAt: false } })
export class CommentNotificationReceipt {
  @Prop({ type: String, required: true }) _id: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true }) recipientUserId: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true }) commentId: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true }) requestId: Types.ObjectId;
  createdAt: Date;
}
export const CommentNotificationReceiptSchema = SchemaFactory.createForClass(CommentNotificationReceipt);
