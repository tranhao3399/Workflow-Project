import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { Request, RequestSchema } from '../requests/schemas/request.schema.js';
import { AuditLogController } from './audit-log.controller.js';
import { AuditLogService } from './audit-log.service.js';
import { AuditReferenceService } from './audit-reference.service.js';
import { AuditActorSnapshotService } from './audit-actor-snapshot.service.js';
import { AuditLog, AuditLogSchema } from './schemas/audit-log.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { Employee, EmployeeSchema } from '../employees/schemas/employee.schema.js';
import { OrganizationScopeModule } from '../common/organization/organization-scope.module.js';
import { ProfileHistoryController } from './profile-history.controller.js';
import { ProfileHistoryService } from './profile-history.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AuditLog.name, schema: AuditLogSchema },
      { name: Request.name, schema: RequestSchema },
      { name: User.name, schema: UserSchema },
      { name: Employee.name, schema: EmployeeSchema },
    ]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    OrganizationScopeModule,
  ],
  controllers: [AuditLogController, ProfileHistoryController],
  providers: [AuditLogService, AuditReferenceService, AuditActorSnapshotService, ProfileHistoryService],
  exports: [AuditLogService],
})
export class AuditLogModule {}
