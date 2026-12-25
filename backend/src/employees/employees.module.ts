import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { AuditLogModule } from '../audit-logs/audit-log.module.js';
import { readCloudinaryConfig } from '../common/storage/cloudinary-client.js';
import { UsersModule } from '../users/users.module.js';
import { EmployeesController } from './employees.controller.js';
import { EmployeesService } from './employees.service.js';
import { Employee, EmployeeSchema } from './schemas/employee.schema.js';
import { Department, DepartmentSchema } from '../departments/schemas/department.schema.js';
import { Position, PositionSchema } from '../positions/schemas/position.schema.js';
import { DepartmentPosition, DepartmentPositionSchema } from '../departments/schemas/department-position.schema.js';
import { Role, RoleSchema } from '../roles/schemas/role.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { Request, RequestSchema } from '../requests/schemas/request.schema.js';
import { AVATAR_STORAGE } from './avatar-storage/avatar-storage.adapter.js';
import { CloudinaryAvatarStorageAdapter } from './avatar-storage/cloudinary-avatar-storage.adapter.js';
import { LocalAvatarStorageAdapter } from './avatar-storage/local-avatar-storage.adapter.js';
import { OrganizationScopeModule } from '../common/organization/organization-scope.module.js';
import { EmployeeCodeService } from './employee-code.service.js';
import { ApprovalTask, ApprovalTaskSchema } from '../approvals/schemas/approval-task.schema.js';
import {
  EmployeeCodeSequence,
  EmployeeCodeSequenceSchema,
} from './schemas/employee-code-sequence.schema.js';

@Module({
  imports: [
    AuditLogModule,
    UsersModule,
    OrganizationScopeModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    MongooseModule.forFeature([
      { name: Employee.name, schema: EmployeeSchema },
      { name: EmployeeCodeSequence.name, schema: EmployeeCodeSequenceSchema },
      { name: Department.name, schema: DepartmentSchema },
      { name: Position.name, schema: PositionSchema },
      { name: DepartmentPosition.name, schema: DepartmentPositionSchema },
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
      { name: Request.name, schema: RequestSchema },
      { name: ApprovalTask.name, schema: ApprovalTaskSchema },
    ]),
  ],
  controllers: [EmployeesController],
  providers: [
    EmployeesService,
    EmployeeCodeService,
    LocalAvatarStorageAdapter,
    {
      provide: AVATAR_STORAGE,
      inject: [ConfigService, LocalAvatarStorageAdapter],
      useFactory: (configService: ConfigService, localAdapter: LocalAvatarStorageAdapter) => {
        const cloudinaryConfig = readCloudinaryConfig(configService);
        return cloudinaryConfig
          ? new CloudinaryAvatarStorageAdapter(cloudinaryConfig)
          : localAdapter;
      },
    },
  ],
})
export class EmployeesModule {}
