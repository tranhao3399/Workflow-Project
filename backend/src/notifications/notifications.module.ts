import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { AuditLogModule } from '../audit-logs/audit-log.module.js';
import { ApprovalTask, ApprovalTaskSchema } from '../approvals/schemas/approval-task.schema.js';
import { OrganizationScopeModule } from '../common/organization/organization-scope.module.js';
import { Department, DepartmentSchema } from '../departments/schemas/department.schema.js';
import { Employee, EmployeeSchema } from '../employees/schemas/employee.schema.js';
import { MailModule } from '../mail/mail.module.js';
import { Request, RequestSchema } from '../requests/schemas/request.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { CommentNotificationsService } from './comment-notifications.service.js';
import { CommentNotificationReceipt, CommentNotificationReceiptSchema } from './schemas/comment-notification-receipt.schema.js';
import { Notification, NotificationSchema } from './schemas/notification.schema.js';
import { NotificationRead, NotificationReadSchema } from './schemas/notification-read.schema.js';

@Module({
  imports: [
    AuditLogModule,
    MailModule,
    OrganizationScopeModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    MongooseModule.forFeature([
      { name: Notification.name, schema: NotificationSchema },
      { name: CommentNotificationReceipt.name, schema: CommentNotificationReceiptSchema },
      { name: NotificationRead.name, schema: NotificationReadSchema },
      { name: ApprovalTask.name, schema: ApprovalTaskSchema },
      { name: User.name, schema: UserSchema },
      { name: Employee.name, schema: EmployeeSchema },
      { name: Request.name, schema: RequestSchema },
      { name: Department.name, schema: DepartmentSchema },
    ]),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService, CommentNotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
