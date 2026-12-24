import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User } from '../users/schemas/user.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import { createPaginationMetadata } from '../common/http/pagination.js';
import { DefinitionActivityQueryDto } from './dto/definition-activity-query.dto.js';
import { AuditLog } from './schemas/audit-log.schema.js';
import { AuditOutcome } from './enums/audit-outcome.enum.js';
import { profileHistoryActions, toProfileHistoryEntry } from './profile-history-display.js';

@Injectable()
export class ProfileHistoryService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(AuditLog.name) private readonly logs: Model<AuditLog>,
    private readonly scope: OrganizationScopeService,
  ) {}

  async read(actorId: string, permissions: readonly string[], type: 'EMPLOYEE' | 'USER', id: string | undefined, query: DefinitionActivityQueryDto) {
    const actor = await this.users.findById(actorId).select({ employeeId: 1 }).lean().exec();
    if (!actor) throw new ForbiddenException('Không có quyền xem lịch sử này.');
    const targetId = (id ?? (type === 'USER' ? actorId : actor.employeeId?.toString()))?.toLowerCase();
    if (!targetId) throw new ForbiddenException('Không có quyền xem lịch sử này.');
    const owns = type === 'USER' ? targetId === actorId : targetId === actor.employeeId?.toString();
    if (!owns) {
      const domainPermission = type === 'USER' ? 'USER.VIEW' : 'EMPLOYEE.VIEW';
      if (!permissions.includes('AUDIT_LOG.VIEW') || !permissions.includes(domainPermission)
        || (type === 'EMPLOYEE' && !await this.scope.canAccessEmployee(actorId, targetId))) {
        throw new ForbiddenException('Không có quyền xem lịch sử này.');
      }
    }
    const exists = type === 'EMPLOYEE' ? await this.employees.exists({ _id: targetId }).exec() : await this.users.exists({ _id: targetId }).exec();
    if (!exists) throw new NotFoundException('Không tìm thấy đối tượng.');
    const filter = { 'resource.type': type, 'resource.id': targetId, outcome: AuditOutcome.SUCCESS, action: { $in: Object.keys(profileHistoryActions[type]) } };
    const [rows, total] = await Promise.all([
      this.logs.find(filter).select({ occurredAt: 1, action: 1, resource: 1, actor: 1, changes: 1, outcome: 1, 'metadata.source': 1 })
        .sort({ occurredAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean().exec(),
      this.logs.countDocuments(filter).exec(),
    ]);
    return { data: rows.map(row => toProfileHistoryEntry(row, actorId)), pagination: createPaginationMetadata(query.page, query.limit, total) };
  }
}
