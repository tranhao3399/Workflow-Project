import { queryWithSession, withSerializedTransaction } from '../common/database/serialized-transaction.js';
import { WorkspaceModuleUpdateItemDto } from './dto/batch-update-workspace-modules.dto.js';
import { BadRequestException, Injectable, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, type Connection } from 'mongoose';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { APPROVAL_HANDLE_PERMISSION, PERMISSION_KEYS } from '../roles/permission-registry.js';
import { UpdateWorkspaceModuleDto } from './dto/update-workspace-module.dto.js';
import { WorkspaceModuleGroup } from './enums/workspace-module-group.enum.js';
import { WorkspaceModule } from './schemas/workspace-module.schema.js';

type WorkspaceModuleSeed = Pick<WorkspaceModule, 'moduleKey' | 'name' | 'path' | 'groupKey' | 'sortOrder' | 'isEnabled' | 'requiredPermission' | 'isCore'>;

const MODULE_RESPONSE_PROJECTION = { icon: 0, description: 0 } as const;

const SEEDS: WorkspaceModuleSeed[] = [
  { moduleKey: 'DASHBOARD', name: 'Tổng quan', path: '/overview', groupKey: WorkspaceModuleGroup.WORKSPACE, sortOrder: 10, isEnabled: true, isCore: true },
  { moduleKey: 'MY_REQUESTS', name: 'Phiếu của tôi', path: '/my-requests', groupKey: WorkspaceModuleGroup.WORKSPACE, sortOrder: 20, isEnabled: true, isCore: false },
  { moduleKey: 'APPROVAL_INBOX', name: 'Phê duyệt', path: '/approval-inbox', groupKey: WorkspaceModuleGroup.WORKSPACE, sortOrder: 30, isEnabled: true, requiredPermission: APPROVAL_HANDLE_PERMISSION, isCore: false },
  { moduleKey: 'REQUEST_MONITORING', name: 'Theo dõi phiếu', path: '/request-monitoring', groupKey: WorkspaceModuleGroup.WORKSPACE, sortOrder: 35, isEnabled: true, isCore: false },
  { moduleKey: 'FORM_BUILDER', name: 'Quản lý biểu mẫu', path: '/form-builder', groupKey: WorkspaceModuleGroup.WORKSPACE, sortOrder: 40, isEnabled: true, requiredPermission: 'FORM_BUILDER.VIEW', isCore: false },
  { moduleKey: 'WORKFLOW_BUILDER', name: 'Quản lý quy trình', path: '/workflow-builder', groupKey: WorkspaceModuleGroup.WORKSPACE, sortOrder: 50, isEnabled: true, requiredPermission: 'WORKFLOW_BUILDER.VIEW', isCore: false },
  { moduleKey: 'EMPLOYEES', name: 'Nhân viên', path: '/employees', groupKey: WorkspaceModuleGroup.ADMIN, sortOrder: 10, isEnabled: true, requiredPermission: 'EMPLOYEE.VIEW', isCore: false },
  { moduleKey: 'DEPARTMENTS', name: 'Phòng ban', path: '/departments', groupKey: WorkspaceModuleGroup.ADMIN, sortOrder: 15, isEnabled: true, requiredPermission: 'DEPARTMENT.VIEW', isCore: false },
  { moduleKey: 'JOB_TITLES', name: 'Chức danh', path: '/job-titles', groupKey: WorkspaceModuleGroup.ADMIN, sortOrder: 16, isEnabled: true, requiredPermission: 'JOB_TITLE.VIEW', isCore: false },
  { moduleKey: 'USERS', name: 'Tài khoản người dùng', path: '/users', groupKey: WorkspaceModuleGroup.ADMIN, sortOrder: 20, isEnabled: true, requiredPermission: 'USER.VIEW', isCore: false },
  { moduleKey: 'ROLE_PERMISSIONS', name: 'Vai trò & phân quyền', path: '/permissions', groupKey: WorkspaceModuleGroup.ADMIN, sortOrder: 30, isEnabled: true, requiredPermission: 'ROLE.VIEW', isCore: false },
  { moduleKey: 'AUDIT_LOGS', name: 'Nhật ký hệ thống', path: '/audit-logs', groupKey: WorkspaceModuleGroup.ADMIN, sortOrder: 40, isEnabled: true, requiredPermission: 'AUDIT_LOG.VIEW', isCore: false },
  { moduleKey: 'WORKSPACE_MODULES', name: 'Quản lý không gian làm việc', path: '/workspace-modules', groupKey: WorkspaceModuleGroup.ADMIN, sortOrder: 50, isEnabled: true, requiredPermission: 'WORKSPACE_MODULE.VIEW', isCore: true },
];

@Injectable()
export class WorkspaceModulesService implements OnModuleInit {
  constructor(
    @InjectModel(WorkspaceModule.name) private readonly modules: Model<WorkspaceModule>,
    private readonly auditLogs: AuditLogService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async onModuleInit() {
    for (const seed of SEEDS) {
      if (seed.requiredPermission && !PERMISSION_KEYS.has(seed.requiredPermission)) {
        throw new Error(`Workspace permission is not registered: ${seed.requiredPermission}`);
      }
      const now = new Date();
      await this.modules.updateOne(
        { moduleKey: seed.moduleKey },
        { $setOnInsert: { ...seed, createdAt: now, updatedAt: now } },
        { upsert: true, runValidators: true, timestamps: false },
      ).exec();
    }
  }

  async findEnabled(permissionKeys: readonly string[], hasMonitoringAccess = false) {
    const items = await this.modules.find({
      isEnabled: true,
      $or: [
        { requiredPermission: { $exists: false } },
        { requiredPermission: null },
        { requiredPermission: '' },
        { requiredPermission: { $in: permissionKeys } },
      ],
    })
      .sort({ groupKey: 1, sortOrder: 1, name: 1 }).select(MODULE_RESPONSE_PROJECTION).lean().exec();
    return hasMonitoringAccess
      ? items
      : items.filter((item) => item.moduleKey !== 'REQUEST_MONITORING');
  }

  async findAll() {
    return this.modules.find().sort({ groupKey: 1, sortOrder: 1, name: 1 }).select(MODULE_RESPONSE_PROJECTION).lean().exec();
  }

  async update(request: RequestWithContext, moduleKey: string, updateDto: UpdateWorkspaceModuleDto) {
    const existing = await this.modules.findOne({ moduleKey: moduleKey.toUpperCase() }).exec();
    if (!existing) throw new NotFoundException('Không tìm thấy module.');
    return (await this.updateBatch(request, [{ moduleKey: existing.moduleKey, isEnabled: updateDto.isEnabled ?? existing.isEnabled }]))[0];
  }

  async updateBatch(request: RequestWithContext, items: WorkspaceModuleUpdateItemDto[]) {
    return withSerializedTransaction(this.connection, 'WORKSPACE_MODULES', async (session) => {
      const changes = [];
      for (const item of items) {
        const existing = await queryWithSession(this.modules.findOne({ moduleKey: item.moduleKey.toUpperCase() }), session).exec();
        if (!existing) throw new NotFoundException('Không tìm thấy module.');
        if (existing.isCore && !item.isEnabled) throw new BadRequestException('Không thể tắt module lõi.');
        changes.push({ existing, isEnabled: item.isEnabled });
      }
      const saved = [];
      for (const { existing, isEnabled } of changes) {
        const updated = await queryWithSession(this.modules.findOneAndUpdate(
          { moduleKey: existing.moduleKey },
          { $set: { isEnabled } },
          { returnDocument: 'after', runValidators: true, projection: MODULE_RESPONSE_PROJECTION },
        ), session).exec();
        if (!updated) throw new NotFoundException('Không tìm thấy module.');
        await this.auditLogs.record(request, {
          action: 'WORKSPACE_MODULE.UPDATED', outcome: AuditOutcome.SUCCESS,
          resource: { type: 'WORKSPACE_MODULE', id: updated.moduleKey, code: updated.moduleKey },
          changes: { before: this.snapshot(existing), after: this.snapshot(updated) },
        }, session);
        saved.push(updated.toObject());
      }
      return saved;
    });
  }

  private snapshot(module: WorkspaceModule) {
    return { moduleKey: module.moduleKey, name: module.name, groupKey: module.groupKey, requiredPermission: module.requiredPermission, sortOrder: module.sortOrder, isEnabled: module.isEnabled };
  }
}
