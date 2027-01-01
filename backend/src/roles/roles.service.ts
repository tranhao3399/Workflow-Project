import { ConflictException, Injectable, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types, type ClientSession, type Connection } from 'mongoose';
import { queryWithSession, withSerializedTransaction } from '../common/database/serialized-transaction.js';
import { requireNoPendingApprovals } from '../common/authorization/approval-work-guard.js';
import { requireNoManagementReferences } from '../common/authorization/management-reference.guard.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { Department } from '../departments/schemas/department.schema.js';
import { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { UserRole } from '../users/enums/user-role.enum.js';
import { User } from '../users/schemas/user.schema.js';
import { CreateRoleDto, ListRolesDto, UpdateRoleDto } from './dto/role.dto.js';
import { ALL_PERMISSION_KEYS, APPROVAL_HANDLE_PERMISSION, PERMISSION_KEYS, PERMISSION_REGISTRY } from './permission-registry.js';
import { Role, RoleDocument } from './schemas/role.schema.js';
import { normalizeSearchText } from '../common/text/normalize-search-text.js';
import { isMongoDuplicateField, isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';

const APPROVER_SYSTEM_ROLE_KEYS = [
  UserRole.MANAGER,
  UserRole.ACCOUNTANT,
  UserRole.DIRECTOR,
] as const;

const ROLE_SEEDS: Array<Pick<Role, 'key' | 'name' | 'permissionKeys' | 'isSystem' | 'isActive'>> = [
  { key: UserRole.EMPLOYEE, name: 'Nhân viên', permissionKeys: [], isSystem: true, isActive: true },
  { key: UserRole.MANAGER, name: 'Quản lý', permissionKeys: ['EMPLOYEE.VIEW', APPROVAL_HANDLE_PERMISSION], isSystem: true, isActive: true },
  { key: UserRole.ACCOUNTANT, name: 'Kế toán', permissionKeys: [APPROVAL_HANDLE_PERMISSION], isSystem: true, isActive: true },
  { key: UserRole.DIRECTOR, name: 'Giám đốc', permissionKeys: ['EMPLOYEE.VIEW', 'EMPLOYEE.VIEW_ALL', 'DEPARTMENT.VIEW', 'DEPARTMENT.VIEW_ALL', 'JOB_TITLE.VIEW', 'REQUESTS.VIEW_ALL', APPROVAL_HANDLE_PERMISSION], isSystem: true, isActive: true },
  { key: UserRole.ADMIN, name: 'Quản trị viên', permissionKeys: ALL_PERMISSION_KEYS, isSystem: true, isActive: true },
];

/** Legacy permission keys consolidated by the versioned migration and on save. */
const LEGACY_PERMISSION_KEY_MAP: Readonly<Record<string, string>> = {
  'APPROVALS.APPROVE_ASSIGNED': APPROVAL_HANDLE_PERMISSION,
  'APPROVAL.APPROVE_ASSIGNED': APPROVAL_HANDLE_PERMISSION,
  'USER.CHANGE_STATUS': 'USER.UPDATE',
  'USER.LINK_EMPLOYEE': 'USER.UPDATE',
  'USER.MANAGE_ROLES': 'USER.UPDATE',
  'ROLE.MANAGE_PERMISSIONS': 'ROLE.UPDATE',
  'ROLE.CHANGE_STATUS': 'ROLE.UPDATE',
  'FORM_BUILDER.CHANGE_STATUS': 'FORM_BUILDER.PUBLISH',
  'WORKFLOW_BUILDER.CHANGE_STATUS': 'WORKFLOW_BUILDER.PUBLISH',
  'EMPLOYEE.CHANGE_STATUS': 'EMPLOYEE.UPDATE',
  'EMPLOYEE.UPLOAD_AVATAR': 'EMPLOYEE.UPDATE',
  'DEPARTMENT.MANAGE_POSITIONS': 'DEPARTMENT.UPDATE',
  'JOB_TITLE.CHANGE_STATUS': 'JOB_TITLE.UPDATE',
  'POSITION.VIEW': 'JOB_TITLE.VIEW',
  'POSITION.CREATE': 'JOB_TITLE.CREATE',
  'POSITION.UPDATE': 'JOB_TITLE.UPDATE',
};

const DEPRECATED_PERMISSION_KEYS = [
  'DASHBOARD.VIEW',
  'NOTIFICATION.VIEW',
  'REQUESTS.MANAGE_OWN',
  'REQUESTS.VIEW_SCOPE',
  'REQUESTS.VOID',
  'APPROVALS.VIEW_ASSIGNED',
  'APPROVALS.REASSIGN',
  'APPROVAL.REASSIGN',
  'REQUEST.VIEW',
  'REQUEST.CREATE',
  'REQUEST.UPDATE',
  'REQUEST.DELETE',
  'REQUEST.SUBMIT',
  'REQUEST.CANCEL',
  'REQUEST.VOID',
  'REQUESTS.VIEW_OWN',
  'REQUESTS.CREATE',
  'REQUESTS.UPDATE_OWN_DRAFT',
  'REQUESTS.DELETE_OWN_DRAFT',
  'REQUESTS.SUBMIT',
  'REQUESTS.CANCEL_OWN',
  'APPROVAL.VIEW',
] as const;

type StoredRole = Role & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };

@Injectable()
export class RolesService implements OnModuleInit {
  constructor(
    @InjectModel(Role.name) private readonly model: Model<Role>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly audit: AuditLogService,
    @Optional() @InjectModel(ApprovalTask.name) private readonly tasks?: Model<ApprovalTask>,
    @Optional() @InjectConnection() private readonly connection?: Connection,
    @Optional() @InjectModel(Employee.name) private readonly employees?: Model<Employee>,
    @Optional() @InjectModel(Department.name) private readonly departments?: Model<Department>,
  ) {}

  async onModuleInit(): Promise<void> {
    await Promise.all(ROLE_SEEDS.map(async (role) => {
      const permissionKeys = this.normalizePermissionKeys(role.permissionKeys);
      await this.model.updateOne(
        { key: role.key },
        { $setOnInsert: { ...role, nameNormalized: normalizeSearchText(role.name), permissionKeys, createdAt: new Date(), updatedAt: new Date() } },
        { upsert: true, timestamps: false },
      ).exec();
    }));

    await this.migratePermissionsOnce();
  }

  private async migratePermissionsOnce(): Promise<void> {
    const migrations = this.model.db.collection<{ _id: string; completedAt: Date }>('migrations');
    const migrationId = 'roles.permissions.v1';
    if (await migrations.findOne({ _id: migrationId })) return;

    await Promise.all([
      this.model.updateOne(
        { key: UserRole.MANAGER, isSystem: true },
        { $addToSet: { permissionKeys: 'EMPLOYEE.VIEW' } },
      ).exec(),
      this.model.updateOne(
        { key: UserRole.DIRECTOR, isSystem: true },
        { $addToSet: { permissionKeys: { $each: ['EMPLOYEE.VIEW', 'EMPLOYEE.VIEW_ALL', 'DEPARTMENT.VIEW', 'DEPARTMENT.VIEW_ALL', 'JOB_TITLE.VIEW', 'REQUESTS.VIEW_ALL'] } } },
      ).exec(),
      this.model.updateOne(
        { key: 'CEO' },
        { $addToSet: { permissionKeys: { $each: ['EMPLOYEE.VIEW', 'EMPLOYEE.VIEW_ALL', 'DEPARTMENT.VIEW', 'DEPARTMENT.VIEW_ALL', 'REQUESTS.VIEW_ALL'] } } },
      ).exec(),
      this.model.updateOne(
        { key: UserRole.ACCOUNTANT, isSystem: true },
        { $pull: { permissionKeys: 'REQUESTS.VIEW_ALL' } },
      ).exec(),
    ]);
    await this.migrateApproverHandlePermission();
    await this.migrateConsolidatedPermissionKeys();
    // Only mark successful conversions; a failed rollout can retry on the next start.
    await migrations.updateOne(
      { _id: migrationId },
      { $setOnInsert: { completedAt: new Date() } },
      { upsert: true },
    );
  }

  /** Grants APPROVALS.HANDLE on initial rollout to approver roles (Director, Manager, Accountant, or roles with APPROVALS.REASSIGN), leaving employee roles off. */
  private async migrateApproverHandlePermission(): Promise<void> {
    const hasMigratedApproverRole = await this.model.exists({
      key: { $ne: UserRole.ADMIN },
      permissionKeys: APPROVAL_HANDLE_PERMISSION,
    });
    if (hasMigratedApproverRole) return;
    await this.model.updateMany(
      {
        key: { $ne: UserRole.EMPLOYEE },
        $or: [
          { key: { $in: APPROVER_SYSTEM_ROLE_KEYS } },
          { permissionKeys: 'APPROVALS.REASSIGN' },
        ],
      },
      { $addToSet: { permissionKeys: APPROVAL_HANDLE_PERMISSION } },
    ).exec();
  }

  private async migrateConsolidatedPermissionKeys(): Promise<void> {
    if (typeof this.model.find !== 'function') return;
    const legacyKeys = [...Object.keys(LEGACY_PERMISSION_KEY_MAP), ...DEPRECATED_PERMISSION_KEYS];
    const roles = await this.model.find({
      key: { $ne: UserRole.ADMIN },
      permissionKeys: { $in: legacyKeys },
    }).exec();
    await Promise.all(
      roles.map(async (role) => {
        const nextKeys = this.normalizePermissionKeys(
          (role.permissionKeys ?? [])
            .map((key) => this.mapLegacyPermissionKey(key))
            .filter((key) => PERMISSION_KEYS.has(key)),
        );
        if (this.samePermissionKeys(role.permissionKeys ?? [], nextKeys)) return;
        await this.model.updateOne(
          { _id: role._id },
          { $set: { permissionKeys: nextKeys } },
        ).exec();
      }),
    );
  }

  permissionRegistry() {
    return PERMISSION_REGISTRY;
  }

  async findAll(query: ListRolesDto) {
    const roles = await this.model.aggregate<StoredRole & { assignedUserCount: number }>([
      { $match: query.active === undefined ? {} : { isActive: query.active } },
      { $sort: { key: 1 } },
      {
        $lookup: {
          from: 'users',
          let: { roleId: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $or: [
                    { $in: ['$$roleId', { $ifNull: ['$roleIds', []] }] },
                  ],
                },
              },
            },
            { $count: 'count' },
          ],
          as: 'assignmentCount',
        },
      },
      { $addFields: { assignedUserCount: { $ifNull: [{ $arrayElemAt: ['$assignmentCount.count', 0] }, 0] } } },
      { $project: { assignmentCount: 0 } },
    ]).exec();
    return roles.map((role) => ({ ...this.toResponse(role), assignedUserCount: role.assignedUserCount }));
  }

  async findOne(id: string) {
    const role = await this.model.findById(id).lean().exec();
    if (!role) throw new NotFoundException('Không tìm thấy vai trò.');
    return { ...this.toResponse(role as StoredRole), assignedUserCount: await this.assignedUserCount(role as StoredRole) };
  }

  async create(request: RequestWithContext, input: CreateRoleDto) {
    const key = input.key.trim().toUpperCase();
    if (await this.model.exists({ key })) throw new ConflictException({ message: 'Mã vai trò đã tồn tại.', field: 'key' });
    const permissionKeys = this.normalizePermissionKeys(input.permissionKeys ?? []);
    const item = await this.withCatalogUniqueness(() => this.model.create({
      key,
      name: input.name.trim(),
      nameNormalized: normalizeSearchText(input.name),
      description: input.description?.trim(),
      permissionKeys,
      isSystem: false,
      isActive: input.isActive ?? true,
      createdBy: request.user?.id,
      updatedBy: request.user?.id,
    }));
    await this.record(request, 'ROLE.CREATED', item, undefined, this.snapshot(item));
    return { ...this.toResponse(item.toObject() as StoredRole), assignedUserCount: 0 };
  }

  async update(request: RequestWithContext, id: string, input: UpdateRoleDto) {
    return withSerializedTransaction(this.connection, 'APPROVAL_ELIGIBILITY', (session) => this.updateInTransaction(request, id, input, session));
  }

  private async updateInTransaction(request: RequestWithContext, id: string, input: UpdateRoleDto, session?: ClientSession) {
    const current = await queryWithSession(this.model.findById(id), session).exec();
    if (!current) throw new NotFoundException('Không tìm thấy vai trò.');

    const nextKey = input.key === undefined ? current.key : input.key.trim().toUpperCase();
    const nextName = input.name === undefined ? current.name : input.name.trim();
    const nextDescription = input.description === undefined ? current.description : input.description.trim();
    const nextPermissionKeys = current.key === UserRole.ADMIN
      ? [...ALL_PERMISSION_KEYS]
      : input.permissionKeys === undefined
        ? this.currentPermissionKeys(current)
        : this.normalizePermissionKeys(input.permissionKeys);
    const nextIsActive = input.isActive === undefined ? current.isActive : input.isActive;

    if (current.isActive && current.permissionKeys.includes(APPROVAL_HANDLE_PERMISSION)
      && (!nextIsActive || !nextPermissionKeys.includes(APPROVAL_HANDLE_PERMISSION)) && this.tasks) {
      const affected = await queryWithSession(this.users.find({ roleIds: current._id }), session).select({ _id: 1, roleIds: 1, employeeId: 1 }).lean().exec();
      for (const user of affected) {
        const alternative = await queryWithSession(this.model.exists({
          _id: { $in: user.roleIds, $ne: current._id }, isActive: true, permissionKeys: APPROVAL_HANDLE_PERMISSION,
        }), session).exec();
        if (!alternative) {
          await requireNoPendingApprovals(this.tasks, user._id, session);
          if (user.employeeId && this.employees && this.departments) {
            await requireNoManagementReferences(this.employees, this.departments, user.employeeId, session);
          }
        }
      }
    }

    if (input.key !== undefined) {
      if (current.key === UserRole.ADMIN) throw new ConflictException({ message: 'Không thể đổi mã vai trò ADMIN.', field: 'key' });
      if (await this.model.exists({ key: nextKey, _id: { $ne: current._id } })) {
        throw new ConflictException({ message: 'Mã vai trò đã tồn tại.', field: 'key' });
      }
    }
    if (current.key === UserRole.ADMIN && current.isActive && !nextIsActive) await this.ensureNotLastAdminRole();

    const hasKeyChange = nextKey !== current.key;
    const hasNameChange = nextName !== current.name;
    const hasDescriptionChange = nextDescription !== current.description;
    const hasPermissionChange = !this.samePermissionKeys(nextPermissionKeys, this.currentPermissionKeys(current));
    const hasStatusChange = nextIsActive !== current.isActive;
    if (!hasKeyChange && !hasNameChange && !hasDescriptionChange && !hasPermissionChange && !hasStatusChange) {
      return { ...this.toResponse(current.toObject() as StoredRole), assignedUserCount: await this.assignedUserCount(current as StoredRole) };
    }

    const item = await this.withCatalogUniqueness(() => this.model.findByIdAndUpdate(
      id,
      {
        $set: {
          key: nextKey,
          name: nextName,
          nameNormalized: normalizeSearchText(nextName),
          ...(input.description === undefined ? {} : { description: nextDescription }),
          permissionKeys: nextPermissionKeys,
          isActive: nextIsActive,
          updatedBy: request.user?.id,
        },
      },
      { returnDocument: 'after', runValidators: true, session },
    ).exec());
    if (!item) throw new NotFoundException('Không tìm thấy vai trò.');

    const action = hasPermissionChange && !hasKeyChange && !hasNameChange && !hasDescriptionChange && !hasStatusChange
      ? 'ROLE.PERMISSIONS_UPDATED'
      : hasStatusChange && !hasKeyChange && !hasNameChange && !hasDescriptionChange && !hasPermissionChange
        ? 'ROLE.STATUS_CHANGED'
        : 'ROLE.UPDATED';
    await this.record(request, action, item, this.snapshot(current), this.snapshot(item), session);
    return { ...this.toResponse(item.toObject() as StoredRole), assignedUserCount: await this.assignedUserCount(item as StoredRole) };
  }

  async updateStatus(request: RequestWithContext, id: string, isActive: boolean) {
    return this.update(request, id, { isActive });
  }

  async remove(request: RequestWithContext, id: string): Promise<void> {
    await withSerializedTransaction(this.connection, 'APPROVAL_ELIGIBILITY', async (session) => {
      const current = await queryWithSession(this.model.findById(id), session).exec();
      if (!current) throw new NotFoundException('Không tìm thấy vai trò.');
      if (await this.assignedUserCount(current as StoredRole, session) > 0) {
        throw new ConflictException('Không thể xóa vai trò đang được gán cho tài khoản.');
      }
      if (current.isSystem) throw new ConflictException('Không thể xóa vai trò hệ thống.');
      await queryWithSession(this.model.deleteOne({ _id: current._id }), session).exec();
      await this.record(request, 'ROLE.DELETED', current, this.snapshot(current), undefined, session);
    });
  }

  private async assignedUserCount(role: StoredRole, session?: ClientSession): Promise<number> {
    return queryWithSession(this.users.countDocuments({ roleIds: role._id }), session).exec();
  }

  private async ensureNotLastAdminRole(): Promise<void> {
    if (await this.model.countDocuments({ key: UserRole.ADMIN, isActive: true }).exec() <= 1) {
      throw new ConflictException('Không thể ngưng hoạt động vai trò ADMIN cuối cùng.');
    }
  }

  private normalizePermissionKeys(values: string[]): string[] {
    const selected = [...new Set(values.map((value) => this.mapLegacyPermissionKey(value)).filter(Boolean))];
    const invalidPermissionKeys = selected.filter((value) => !PERMISSION_KEYS.has(value));
    if (invalidPermissionKeys.length) {
      throw new ConflictException({
        message: `Permission key không tồn tại trong Permission Registry: ${invalidPermissionKeys.join(', ')}.`,
        invalidPermissionKeys,
      });
    }
    const normalized = new Set(selected);
    const viewPermissions = PERMISSION_REGISTRY.filter((permission) => permission.matrixColumn === 'VIEW');
    for (const viewPermission of viewPermissions) {
      const hasDependentPermission = PERMISSION_REGISTRY.some((permission) => (
        permission.module === viewPermission.module
        && permission.key !== viewPermission.key
        && normalized.has(permission.key)
      ));
      if (hasDependentPermission) normalized.add(viewPermission.key);
    }
    return PERMISSION_REGISTRY
      .map((permission) => permission.key)
      .filter((permission) => normalized.has(permission));
  }

  private currentPermissionKeys(item: RoleDocument): string[] {
    return [...new Set(
      (item.permissionKeys ?? [])
        .map((value) => this.mapLegacyPermissionKey(value))
        .filter((value) => PERMISSION_KEYS.has(value)),
    )];
  }

  private mapLegacyPermissionKey(value: string): string {
    const key = value.trim();
    return LEGACY_PERMISSION_KEY_MAP[key] ?? key;
  }

  private samePermissionKeys(first: string[], second: string[]): boolean {
    return first.length === second.length && first.every((key) => second.includes(key));
  }

  private async withCatalogUniqueness<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isMongoDuplicateKeyError(error)) {
        if (isMongoDuplicateField(error, 'nameNormalized')) {
          throw new ConflictException({ field: 'name', message: 'Tên vai trò trùng theo ràng buộc tên hiện tại.' });
        }
        throw new ConflictException({ message: 'Mã vai trò đã tồn tại.', field: 'key' });
      }
      throw error;
    }
  }

  private toResponse(item: StoredRole) {
    const id = item._id.toString();
    return {
      id,
      _id: id,
      key: item.key,
      name: item.name,
      description: item.description,
      permissionKeys: this.currentPermissionKeys(item as RoleDocument),
      isSystem: item.isSystem === true,
      isActive: item.isActive !== false,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }

  private snapshot(item: RoleDocument) {
    return {
      key: item.key,
      name: item.name,
      permissionKeys: this.currentPermissionKeys(item),
      isSystem: item.isSystem,
      isActive: item.isActive,
    };
  }

  private async record(
    request: RequestWithContext,
    action: string,
    item: RoleDocument,
    before?: Record<string, unknown>,
    after?: Record<string, unknown>,
    session?: ClientSession,
  ): Promise<void> {
    await this.audit.record(request, {
      action,
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'ROLE', id: item._id.toString(), code: item.key, name: item.name },
      changes: { ...(before ? { before } : {}), ...(after ? { after } : {}) },
    }, session);
  }
}
