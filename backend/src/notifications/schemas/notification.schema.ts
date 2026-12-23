import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

export const notificationTypes = ['APPROVAL', 'REVISION', 'DECISION', 'SLA', 'WORKFLOW', 'SYSTEM', 'COMMENT'] as const;
export type NotificationType = (typeof notificationTypes)[number];
export const notificationTargetTypes = ['PERSONAL', 'BROADCAST'] as const;
export type NotificationTargetType = (typeof notificationTargetTypes)[number];

@Schema({ _id: false })
export class NotificationResource {
  @Prop({ required: true, trim: true, uppercase: true, maxlength: 80 })
  type: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  id: Types.ObjectId;
}

export const NotificationResourceSchema = SchemaFactory.createForClass(NotificationResource);

@Schema({ _id: false })
export class NotificationEmailDelivery {
  @Prop({ type: String, enum: ['PENDING', 'SENDING', 'SENT', 'SKIPPED'], required: true })
  status: 'PENDING' | 'SENDING' | 'SENT' | 'SKIPPED';

  @Prop({ type: Number, default: 0 }) attempts: number;
  @Prop() nextAttemptAt?: Date;
  @Prop() lockedUntil?: Date;
  @Prop() attemptId?: string;
  @Prop() completedAt?: Date;
}
export const NotificationEmailDeliverySchema = SchemaFactory.createForClass(NotificationEmailDelivery);

@Schema({ timestamps: true, collection: 'notifications' })
export class Notification {
  @Prop({ required: true, type: String, enum: notificationTargetTypes, index: true })
  targetType: NotificationTargetType;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: false, index: true })
  recipientUserId?: Types.ObjectId;

  @Prop({ required: true, type: String, enum: notificationTypes, index: true })
  type: NotificationType;

  @Prop({ required: true, trim: true, maxlength: 160 })
  title: string;

  @Prop({ required: true, trim: true, maxlength: 500 })
  message: string;

  @Prop({ required: true, default: false, index: true })
  isRead: boolean;

  @Prop({ required: false })
  readAt?: Date;

  @Prop({ required: false, trim: true, maxlength: 200 })
  link?: string;

  @Prop({ type: NotificationResourceSchema, required: false })
  resource?: NotificationResource;

  @Prop({ type: MongooseSchema.Types.Mixed, required: false })
  data?: Record<string, unknown>;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: false })
  createdByUserId?: Types.ObjectId;

  @Prop({ required: false })
  expiresAt?: Date;

  @Prop({ required: false, trim: true, maxlength: 160 })
  dedupeKey?: string;

  // Durable SLA email outbox. Kept private by the notification response mapper.
  @Prop({ type: NotificationEmailDeliverySchema, required: false })
  emailDelivery?: NotificationEmailDelivery;

  createdAt: Date;
  updatedAt: Date;

  @Prop() lastActivityAt?: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);
export const commentUnreadIndexKeys = { recipientUserId: 1, 'resource.id': 1 } as const;
export const commentUnreadIndexOptions = {
  name: 'uniq_unread_comment_request_recipient', unique: true,
  partialFilterExpression: { targetType: 'PERSONAL', type: 'COMMENT', isRead: false, 'resource.type': 'REQUEST' },
} as const;
NotificationSchema.index(commentUnreadIndexKeys, commentUnreadIndexOptions);
NotificationSchema.index({ type: 1, 'emailDelivery.status': 1, 'emailDelivery.nextAttemptAt': 1, 'emailDelivery.lockedUntil': 1 });
NotificationSchema.pre('validate', function validateTarget() {
  if (this.targetType === 'PERSONAL' && !this.recipientUserId) throw new Error('Personal notification requires recipientUserId');
  if (this.targetType === 'BROADCAST') this.recipientUserId = undefined;
});
NotificationSchema.index({ recipientUserId: 1, isRead: 1, createdAt: -1 });
NotificationSchema.index({ targetType: 1, createdAt: -1 });
NotificationSchema.index(
  { dedupeKey: 1, recipientUserId: 1 },
  {
    name: 'uniq_notification_dedupe_recipient',
    unique: true,
    partialFilterExpression: { dedupeKey: { $type: 'string' } },
  },
);
