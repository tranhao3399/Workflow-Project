import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { type ClientSession, type Connection, Model, PipelineStage, Types } from 'mongoose';
import { createWithSession, queryWithSession, withSerializedTransaction } from '../common/database/serialized-transaction.js';
import { requireNoPendingApprovals } from '../common/authorization/approval-work-guard.js';
import { CreateManagedUserDto } from './dto/create-managed-user.dto.js';
import { UpdateManagedUserDto } from './dto/update-managed-user.dto.js';
import { ListUsersDto } from './dto/list-users.dto.js';
import { UserRole } from './enums/user-role.enum.js';
import { User, UserDocument } from './schemas/user.schema.js';
import { resolvePublicAvatarUrl } from '../employees/avatar-storage/avatar-url.helper.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { Role, RoleDocument } from '../roles/schemas/role.schema.js';
import { UserSession } from '../auth/schemas/user-session.schema.js';
import { PasswordResetRequest } from '../auth/schemas/password-reset-request.schema.js';
import { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { Department } from '../departments/schemas/department.schema.js';
import { Position } from '../positions/schemas/position.schema.js';
import {
  buildEmployeeAnnualLeaveSummary,
  buildEmployeeDepartmentHierarchy,
  type DepartmentHierarchyNodeSummary,
  type DirectManagerSummary,
  type EmployeeAnnualLeaveSummary,
} from '../requests/leave-balance.helper.js';
import { Request } from '../requests/schemas/request.schema.js';
import { normalizeSearchText } from '../common/text/normalize-search-text.js';
import { escapeRegExp } from '../common/text/escape-reg-exp.js';
import { isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import { createPaginationMetadata } from '../common/http/pagination.js';
import { assertPasswordMeetsPolicy } from '../common/validation/password-policy.js';
import { SettingsService } from '../settings/settings.service.js';

export interface SafeUser {
  id: string;
  fullName: string;
  email: string;
  role: string;
  roles: string[];
  department: string;
  isActive: boolean;
  employeeId?: string;
  employeeCode?: string;
  position?: string;
  avatarUrl?: string;
  workEmail?: string;
  phone?: string;
  address?: string;
  dateOfBirth?: Date;
  gender?: string;
  citizenId?: string;
  hiredAt?: Date;
  employmentType?: string;
  workUnitName?: string;
  annualLeaveDays?: number;
  departmentHierarchy?: DepartmentHierarchyNodeSummary[];
  directManager?: DirectManagerSummary;
  annualLeave?: EmployeeAnnualLeaveSummary;
  roleIds?: string[];
  roleNames?: string[];
  hasManagedScope?: boolean;
  hasFollowedRequests?: boolean;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  sessionId?: string;
  permissionKeys?: string[];
}

export interface SafeUserWithPermissions extends SafeUser {
  permissionKeys: string[];
}

type UserProfile = {
  employeeId?: string;
  employeeCode?: string;
  fullName?: string;
  department?: string;
  position?: string;
  avatarUrl?: string;
  workEmail?: string;
  phone?: string;
  address?: string;
  dateOfBirth?: Date;
  gender?: string;
  citizenId?: string;
  hiredAt?: Date;
  employmentType?: string;
  workUnitName?: string;
  annualLeaveDays?: number;
  departmentHierarchy?: DepartmentHierarchyNodeSummary[];
  directManager?: DirectManagerSummary;
  annualLeave?: EmployeeAnnualLeaveSummary;
};

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(Employee.name) private readonly employeeModel: Model<Employee>,
    @InjectModel(Role.name) private readonly roleModel: Model<Role>,
    @InjectModel(UserSession.name) private readonly userSessionModel: Model<UserSession>,
    @InjectModel(Department.name) private readonly departmentModel: Model<Department>,
    @InjectModel(Position.name) private readonly positionModel: Model<Position>,
    private readonly auditLogService: AuditLogService,
    @InjectModel(PasswordResetRequest.name) private readonly passwordResetRequestModel: Model<PasswordResetRequest>,
    @InjectModel(ApprovalTask.name) private readonly approvalTasks: Model<ApprovalTask>,
    @Optional() @InjectModel(Request.name) private readonly requestModel?: Model<Request>,
    @Optional() private readonly settingsService?: SettingsService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async findByEmailForAuth(email: string, session?: ClientSession): Promise<UserDocument | null> {
    return queryWithSession(this.userModel
      .findOne({ email: email.toLowerCase() })
      .select('+passwordHash'), session)
      .exec();
  }

  async findById(id: string): Promise<UserDocument | null> {
    return this.userModel.findById(id).exec();
  }

  async findByIdForAuth(id: string): Promise<UserDocument | null> {
    return this.userModel.findById(id).select('+passwordHash').exec();
  }

  async findLinksByEmployeeIds(employeeIds: string[]): Promise<Map<string, string>> {
    if (!employeeIds.length) return new Map();
    const users = await this.userModel.find({ employeeId: { $in: employeeIds } }).select({ employeeId: 1 }).lean().exec();
    return new Map(users.flatMap((user) => user.employeeId ? [[user.employeeId.toString(), user._id.toString()] as const] : []));
  }

  async findAllLinkedEmployeeIds(): Promise<string[]> {
    const ids = await this.userModel
      .distinct('employeeId', { employeeId: { $exists: true, $ne: null } })
      .exec();
    return ids.map((id) => id.toString());
  }

  async recordLogin(userId: string): Promise<void> {
    await this.userModel.updateOne({ _id: userId }, { $set: { lastLoginAt: new Date() } }).exec();
  }

  async resetLoginFailures(userId: string): Promise<void> {
    await this.userModel.updateOne(
      { _id: userId },
      { $set: { failedLoginCount: 0 }, $unset: { firstFailedLoginAt: 1, lastFailedLoginAt: 1, loginLockedUntil: 1 } },
    ).exec();
  }

  async recordLoginFailure(
    userId: string,
    now: Date,
    windowStart: Date,
    lockedUntil: Date,
    maxFailedAttempts = 5,
  ): Promise<UserDocument | null> {
    const startsNewWindow = {
      $or: [
        { $eq: [{ $ifNull: ['$firstFailedLoginAt', null] }, null] },
        { $lt: ['$firstFailedLoginAt', windowStart] },
      ],
    };
    return this.userModel.findByIdAndUpdate(
      userId,
      [
        {
          $set: {
            firstFailedLoginAt: { $cond: [startsNewWindow, now, '$firstFailedLoginAt'] },
            lastFailedLoginAt: now,
            failedLoginCount: { $cond: [startsNewWindow, 1, { $add: [{ $ifNull: ['$failedLoginCount', 0] }, 1] }] },
          },
        },
        {
          $set: {
            loginLockedUntil: { $cond: [{ $gte: ['$failedLoginCount', maxFailedAttempts] }, lockedUntil, '$loginLockedUntil'] },
          },
        },
      ],
      { returnDocument: 'after', updatePipeline: true },
    ).exec();
  }

  async revokeActiveSessions(userId: string, reason: 'ACCOUNT_DEACTIVATED' | 'PASSWORD_CHANGED', session?: ClientSession): Promise<void> {
    await this.userSessionModel.updateMany(
      { userId: new Types.ObjectId(userId), revokedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
      { session },
    ).exec();
  }

  async resetPasswordFromForgotPassword(
    userId: string,
    newPassword: string,
    expectedPasswordVersion: number,
    session?: ClientSession,
  ): Promise<UserDocument | null> {
    if (!Number.isSafeInteger(expectedPasswordVersion) || expectedPasswordVersion < 0) {
      throw new BadRequestException('Phiên xác thực mật khẩu không hợp lệ.');
    }
    assertPasswordMeetsPolicy(newPassword, this.settingsService?.getCached().security);
    const passwordHash = await bcrypt.hash(newPassword, 12);
    const replace = async (activeSession: ClientSession) => {
      const updated = await this.userModel.findOneAndUpdate(
        { _id: userId, isActive: true, ...this.passwordVersionFilter(expectedPasswordVersion) },
        { $set: { passwordHash, passwordChangedAt: new Date() }, $inc: { passwordVersion: 1 } },
        { returnDocument: 'after', runValidators: true, session: activeSession },
      ).select('+passwordHash').exec();
      if (updated) await this.invalidateCredentials(updated, activeSession);
      return updated;
    };
    return session ? replace(session) : this.userModel.db.transaction(replace);
  }

  private passwordVersionFilter(version: number) {
    return version === 0
      ? { $or: [{ passwordVersion: 0 }, { passwordVersion: { $exists: false } }] }
      : { passwordVersion: version };
  }

  private async invalidateCredentials(user: UserDocument, session: ClientSession): Promise<void> {
    await this.revokeActiveSessions(user.id, 'PASSWORD_CHANGED', session);
    await this.passwordResetRequestModel.updateMany({
      userId: user._id,
      status: { $in: ['PENDING', 'VERIFIED'] },
      $or: [
        { passwordVersion: { $lt: user.passwordVersion } },
        { passwordVersion: { $exists: false } },
      ],
    }, {
      $set: { status: 'INVALIDATED', invalidatedAt: new Date() },
      $unset: { otpHash: 1, resetTokenHash: 1, resetTokenExpiresAt: 1 },
    }, { session }).exec();
  }

  async findAllSafe(query: ListUsersDto): Promise<{ data: SafeUser[]; pagination: { page: number; limit: number; total: number; totalPages: number } }> {
    const conditions: Array<Record<string, unknown>> = [];
    if (query.isActive !== undefined) conditions.push({ isActive: query.isActive });
    if (query.hasEmployee === false) {
      conditions.push({ $or: [{ employeeId: { $exists: false } }, { employeeId: null }] });
    } else if (query.hasEmployee === true) {
      conditions.push({ employeeId: { $exists: true, $ne: null } });
    }
    if (query.role) {
      const role = await this.roleModel.findOne({ key: query.role }).select({ _id: 1 }).lean().exec();
      if (!role) return { data: [], pagination: { page: query.page, limit: query.limit, total: 0, totalPages: 0 } };
      conditions.push({ roleIds: role._id });
    }
    if (query.search?.trim()) {
      const rawSearch = query.search.trim();
      const search = new RegExp(escapeRegExp(rawSearch), 'i');
      const normalizedSearch = new RegExp(escapeRegExp(normalizeSearchText(rawSearch)), 'i');
      const employees = await this.employeeModel.find({
        $or: [{ employeeCode: search }, { fullNameNormalized: normalizedSearch }],
      }).select({ _id: 1 }).lean().exec();
      conditions.push({ $or: [{ email: search }, { displayName: search }, { employeeId: { $in: employees.map((employee) => employee._id) } }] });
    }
    const filter: Record<string, unknown> = conditions.length > 1 ? { $and: conditions } : (conditions[0] ?? {});
    const skip = (query.page - 1) * query.limit;
    const direction = query.sortOrder === 'asc' ? 1 : -1;
    const sortField = {
      createdAt: 'createdAt',
      email: 'email',
      employeeCode: 'employeeProfile.employeeCode',
      fullName: 'employeeProfile.fullNameNormalized',
      status: 'isActive',
    }[query.sortBy];
    const pipeline: PipelineStage[] = [
      { $match: filter },
      {
        $lookup: {
          from: 'employees',
          localField: 'employeeId',
          foreignField: '_id',
          as: 'employeeProfile',
        },
      },
      { $unwind: { path: '$employeeProfile', preserveNullAndEmptyArrays: true } },
      { $sort: { [sortField]: direction, _id: 1 } },
      { $skip: skip },
      { $limit: query.limit },
      { $project: { _id: 1 } },
    ];
    const [pageItems, total] = await Promise.all([
      this.userModel.aggregate<{ _id: Types.ObjectId }>(pipeline).exec(),
      this.userModel.countDocuments(filter).exec(),
    ]);
    const pageIds = pageItems.map((item) => item._id);
    const unorderedUsers = pageIds.length
      ? await this.userModel.find({ _id: { $in: pageIds } }).exec()
      : [];
    const pageOrder = new Map(pageIds.map((id, index) => [id.toString(), index]));
    const users = unorderedUsers.sort(
      (left, right) => (pageOrder.get(left.id) ?? 0) - (pageOrder.get(right.id) ?? 0),
    );
    const [roleMap, profileMap] = await Promise.all([
      this.loadRoleMap(users.flatMap((user) => user.roleIds ?? [])),
      this.loadProfileMap(users),
    ]);
    return {
      data: users.map((user) => this.buildSafeUser(user, this.rolesForUser(user, roleMap), profileMap.get(user.id))),
      pagination: createPaginationMetadata(query.page, query.limit, total),
    };
  }

  async findEmployeeOptions(query: { availableOnly?: boolean; includeEmployeeId?: string } = {}): Promise<Array<{ id: string; employeeCode: string; fullName: string; workEmail: string; department: string; position?: string; isActive: boolean; userId?: string }>> {
    const [employees, users] = await Promise.all([
      this.employeeModel.find().select({ employeeCode: 1, fullName: 1, workEmail: 1, departmentId: 1, positionId: 1, isActive: 1 }).sort({ employeeCode: 1 }).lean().exec(),
      this.userModel.find({ employeeId: { $exists: true } }).select({ _id: 1, employeeId: 1 }).lean().exec(),
    ]);
    const userIdByEmployeeId = new Map(users.flatMap((user) => user.employeeId ? [[user.employeeId.toString(), user._id.toString()] as const] : []));
    const eligibleEmployees = employees.filter((employee) => {
      if (!query.availableOnly) return true;
      const employeeId = employee._id.toString();
      return employee.isActive && (!userIdByEmployeeId.has(employeeId) || employeeId === query.includeEmployeeId);
    });
    const departmentIds = [...new Set(eligibleEmployees.map((employee) => employee.departmentId).filter(Boolean))];
    const positionIds = [...new Set(eligibleEmployees.map((employee) => employee.positionId).filter(Boolean))];
    const [departments, positions] = await Promise.all([
      departmentIds.length
        ? this.departmentModel.find({ _id: { $in: departmentIds } }).select({ name: 1 }).lean().exec()
        : Promise.resolve([]),
      positionIds.length
        ? this.positionModel.find({ _id: { $in: positionIds } }).select({ name: 1 }).lean().exec()
        : Promise.resolve([]),
    ]);
    const departmentById = new Map(departments.map((department) => [department._id.toString(), department.name]));
    const positionById = new Map(positions.map((position) => [position._id.toString(), position.name]));
    return eligibleEmployees.map((employee) => {
      const positionName = employee.positionId ? positionById.get(employee.positionId.toString()) : undefined;
      return {
        id: employee._id.toString(),
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        workEmail: employee.workEmail,
        department: employee.departmentId ? (departmentById.get(employee.departmentId.toString()) ?? '') : '',
        ...(positionName ? { position: positionName } : {}),
        isActive: employee.isActive,
        ...(userIdByEmployeeId.get(employee._id.toString()) ? { userId: userIdByEmployeeId.get(employee._id.toString()) } : {}),
      };
    });
  }

  async findSafeById(id: string): Promise<SafeUser> {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    return this.toSafeUser(user);
  }

  async findSafeByIdWithPermissions(id: string): Promise<SafeUserWithPermissions> {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    const roleIds = user.roleIds ?? [];
    const assignedRoles = roleIds.length
      ? await this.roleModel.find({ _id: { $in: roleIds } }).exec()
      : [];
    const orderedRoles = this.orderRoles(roleIds, assignedRoles);
    const permissionKeys = [...new Set(orderedRoles.filter((role) => role.isActive).flatMap((role) => role.permissionKeys ?? []))].sort();
    const profile = await this.loadSelfProfile(user);
    const hasManagedScope = await this.resolveHasManagedScope(orderedRoles, user.employeeId);
    const hasFollowedRequests = Boolean(this.requestModel && await this.requestModel.exists({ notifiedUserIds: user._id, status: { $ne: 'DRAFT' } }));
    return {
      ...this.buildSafeUser(user, orderedRoles, profile),
      hasManagedScope,
      hasFollowedRequests,
      permissionKeys,
    };
  }

  private async resolveHasManagedScope(
    roles: readonly RoleDocument[],
    employeeId?: Types.ObjectId | null,
  ): Promise<boolean> {
    if (
      roles.some(
        (role) =>
          role.isActive && role.permissionKeys?.includes('REQUESTS.VIEW_ALL'),
      )
    ) {
      return true;
    }
    if (!employeeId) return false;
    const [managesDepartment, managesEmployee] = await Promise.all([
      typeof this.departmentModel?.exists === 'function'
        ? this.departmentModel.exists({ managerEmployeeId: employeeId, isActive: { $ne: false } })
        : null,
      typeof this.employeeModel?.exists === 'function'
        ? this.employeeModel.exists({ managerId: employeeId, isActive: { $ne: false } })
        : null,
    ]);
    return Boolean(managesDepartment || managesEmployee);
  }

  async createManagedAccount(request: RequestWithContext, input: CreateManagedUserDto): Promise<SafeUser> {
    assertPasswordMeetsPolicy(input.temporaryPassword, this.settingsService?.getCached().security);
    const passwordHash = await bcrypt.hash(input.temporaryPassword, 12);
    const saved = await withSerializedTransaction(this.connection, 'APPROVAL_ELIGIBILITY', (session) =>
      this.createManagedAccountInTransaction(request, input, passwordHash, session));
    return this.buildSafeUser(saved.user, saved.roles, await this.loadProfile(saved.user));
  }

  private async createManagedAccountInTransaction(request: RequestWithContext, input: CreateManagedUserDto, passwordHash: string, session?: ClientSession) {
    const roleReferences = await this.resolveRoleReferences(input.roleIds, session);
    const employee = input.employeeId ? await queryWithSession(this.employeeModel.findById(input.employeeId), session).exec() : null;
    if (input.employeeId) this.assertEmployeeCanLink(employee);
    if (employee && await queryWithSession(this.userModel.exists({ employeeId: employee._id }), session)) throw new ConflictException('Nhân viên đã được liên kết với một tài khoản.');
    const email = input.email.toLowerCase();
    if (await this.findByEmailForAuth(email, session)) {
      throw new ConflictException({
        message: 'Email đã được sử dụng.',
        code: 'EMAIL_ALREADY_EXISTS',
        field: 'email',
      });
    }
    try {
      const user = await createWithSession(this.userModel, {
        ...(employee ? { displayName: employee.fullName, employeeId: employee._id } : {}),
        email,
        passwordHash,
        roleIds: roleReferences.ids,
        isActive: input.isActive,
        createdBy: request.user?.id,
        updatedBy: request.user?.id,
      }, session);
      if (employee) await this.auditLogService.record(request, {
        action: 'EMPLOYEE.USER_LINKED',
        outcome: AuditOutcome.SUCCESS,
        resource: { type: 'EMPLOYEE', id: employee._id.toString(), code: employee.employeeCode },
        changes: { after: { userId: user._id.toString(), employeeId: employee._id.toString() } },
      }, session);
      await this.auditLogService.record(request, {
        action: 'USER.CREATED',
        outcome: AuditOutcome.SUCCESS,
        resource: { type: 'USER', id: user._id.toString(), code: user.email },
        changes: { after: { email: user.email, roles: roleReferences.roles.map((role) => role.key), roleIds: user.roleIds.map((roleId) => roleId.toString()), isActive: user.isActive, ...(employee ? { employeeId: employee._id.toString() } : {}) } },
      }, session);
      return { user, roles: roleReferences.roles };
    } catch (error) {
      if (isMongoDuplicateKeyError(error) && typeof error.keyPattern?.email !== 'undefined') {
        throw new ConflictException({
          message: 'Email đã được sử dụng.',
          code: 'EMAIL_ALREADY_EXISTS',
          field: 'email',
        });
      }
      if (isMongoDuplicateKeyError(error)) throw new ConflictException('Liên kết nhân viên đã tồn tại.');
      throw error;
    }
  }

  async updateManagedAccount(request: RequestWithContext, id: string, input: UpdateManagedUserDto): Promise<SafeUser> {
    if (input.newPassword !== undefined) {
      assertPasswordMeetsPolicy(input.newPassword, this.settingsService?.getCached().security);
    }
    const saved = await withSerializedTransaction(this.connection, 'APPROVAL_ELIGIBILITY', async (session) => {
      try { return await this.updateManagedAccountInTransaction(request, id, input, session); }
      catch (error) {
        if (isMongoDuplicateKeyError(error)) throw new ConflictException('Email hoặc liên kết nhân viên đã được sử dụng.');
        throw error;
      }
    });
    return this.buildSafeUser(saved.updated, saved.updatedRoles, await this.loadProfile(saved.updated));
  }

  private async updateManagedAccountInTransaction(request: RequestWithContext, id: string, input: UpdateManagedUserDto, session?: ClientSession) {
    const user = await queryWithSession(this.userModel.findById(id), session).exec();
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    const currentRoles = await this.findAssignedRoles(user.roleIds ?? [], session);
    const roleReferences = input.roleIds ? await this.resolveRoleReferences(input.roleIds, session) : { ids: user.roleIds ?? [], roles: currentRoles };
    if (!roleReferences.ids.length) throw new BadRequestException('Tài khoản phải có ít nhất một vai trò.');
    const hadAdminRole = await this.hasAdminRole(user.roleIds ?? []);
    const hasAdminRole = await this.hasAdminRole(roleReferences.ids);
    const removesAdmin = hadAdminRole && !hasAdminRole;
    const deactivatesAdmin = hadAdminRole && input.isActive === false;
    if (removesAdmin || deactivatesAdmin) await this.ensureNotLastAdmin(user.id);
    const email = input.email?.toLowerCase();
    if (email && email !== user.email && await this.findByEmailForAuth(email)) throw new ConflictException('Email đã được sử dụng.');
    const employeeChanged = input.employeeId !== undefined && (input.employeeId ?? '') !== (user.employeeId?.toString() ?? '');
    const employee = employeeChanged && input.employeeId
      ? await queryWithSession(this.employeeModel.findById(input.employeeId), session).exec() : null;
    if (employeeChanged && input.employeeId) {
      this.assertEmployeeCanLink(employee);
      if (await queryWithSession(this.userModel.exists({ employeeId: employee._id, _id: { $ne: user._id } }), session).exec()) {
        throw new ConflictException('Nhân viên đã được liên kết với một tài khoản.');
      }
    }
    const losesApproval = input.roleIds !== undefined
      && currentRoles.some((role) => role.isActive && role.permissionKeys?.includes('APPROVALS.HANDLE'))
      && !roleReferences.roles.some((role) => role.isActive && role.permissionKeys?.includes('APPROVALS.HANDLE'));
    if (losesApproval || (employeeChanged && input.employeeId === null)) {
      await requireNoPendingApprovals(this.approvalTasks, user._id, session);
    }
    const passwordHash = input.newPassword ? await bcrypt.hash(input.newPassword, 12) : undefined;
    const update = {
      $set: {
        ...(email ? { email } : {}),
        ...(input.roleIds ? { roleIds: roleReferences.ids } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(passwordHash ? { passwordHash } : {}),
        ...(input.newPassword ? { passwordChangedAt: new Date() } : {}),
        ...(employeeChanged && employee ? { employeeId: employee._id } : {}),
        updatedBy: request.user?.id,
      },
      ...(input.newPassword ? { $inc: { passwordVersion: 1 } } : {}),
      ...(employeeChanged && input.employeeId === null ? { $unset: { employeeId: 1 } } : {}),
    };
    const applyUpdate = async (activeSession: ClientSession) => {
      if (input.isActive === false) {
        await requireNoPendingApprovals(this.approvalTasks, user._id, activeSession);
      }
      const result = await this.userModel.findOneAndUpdate(
        { _id: id, ...(input.newPassword ? this.passwordVersionFilter(user.passwordVersion ?? 0) : {}) },
        update,
        { returnDocument: 'after', runValidators: true, session: activeSession },
      ).exec();
      if (!result) {
        throw new ConflictException('Mật khẩu đã được thay đổi. Vui lòng tải lại và thử lại.');
      }
      if (input.newPassword) await this.invalidateCredentials(result, activeSession);
      else if (input.isActive === false) await this.revokeActiveSessions(result.id, 'ACCOUNT_DEACTIVATED', activeSession);
      return result;
    };
    const updated = session ? await applyUpdate(session) : input.newPassword || input.isActive === false
      ? await this.userModel.db.transaction(applyUpdate)
      : await this.userModel.findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true }).exec();
    if (!updated) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    const updatedRoles = input.roleIds ? roleReferences.roles : currentRoles;
    const beforeChanges: Record<string, unknown> = {};
    const afterChanges: Record<string, unknown> = {};
    if (employeeChanged) {
      beforeChanges.employeeId = user.employeeId?.toString() ?? null;
      afterChanges.employeeId = employee?._id.toString() ?? null;
      const previousEmployee = user.employeeId ? await queryWithSession(this.employeeModel.findById(user.employeeId), session).select({ employeeCode: 1 }).lean().exec() : null;
      beforeChanges.employeeCode = previousEmployee?.employeeCode ?? null;
      afterChanges.employeeCode = employee?.employeeCode ?? null;
    }

    if (updated.email !== user.email) {
      beforeChanges.email = user.email;
      afterChanges.email = updated.email;
    }

    const previousRoleIds = (user.roleIds ?? []).map((roleId) => roleId.toString());
    const nextRoleIds = (updated.roleIds ?? []).map((roleId) => roleId.toString());
    const rolesChanged =
      previousRoleIds.length !== nextRoleIds.length ||
      previousRoleIds.some((roleId, index) => roleId !== nextRoleIds[index]);

    if (rolesChanged) {
      beforeChanges.roles = currentRoles.map((role) => role.key);
      beforeChanges.roleIds = previousRoleIds;
      afterChanges.roles = updatedRoles.map((role) => role.key);
      afterChanges.roleIds = nextRoleIds;
    }

    if (updated.isActive !== user.isActive) {
      beforeChanges.isActive = user.isActive;
      afterChanges.isActive = updated.isActive;
    }

    await this.auditLogService.record(request, {
      action: input.newPassword ? 'USER.PASSWORD_RESET' : input.isActive !== undefined && input.isActive !== user.isActive ? 'USER.STATUS_CHANGED' : 'USER.UPDATED',
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'USER', id: updated._id.toString(), code: updated.email },
      changes: Object.keys(beforeChanges).length > 0 ? { before: beforeChanges, after: afterChanges } : undefined,
    }, session);
    return { updated, updatedRoles };
  }

  async linkManagedEmployee(request: RequestWithContext, userId: string, employeeId: string): Promise<SafeUser> {
    const [user, employee] = await Promise.all([this.findById(userId), this.employeeModel.findById(employeeId).exec()]);
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    this.assertEmployeeCanLink(employee);
    const linkedUser = await this.userModel.findOne({ employeeId: employee._id, _id: { $ne: user._id } }).select({ _id: 1 }).lean().exec();
    if (linkedUser) throw new ConflictException('Nhân viên đã được liên kết với một tài khoản.');
    const previousEmployeeId = user.employeeId?.toString();
    if (previousEmployeeId === employeeId) return this.toSafeUser(user);
    let updated: UserDocument | null;
    try {
      updated = await this.userModel.findByIdAndUpdate(userId, { $set: { employeeId: employee._id, updatedBy: request.user?.id } }, { returnDocument: 'after', runValidators: true }).exec();
    } catch (error) {
      if (isMongoDuplicateKeyError(error)) throw new ConflictException('Nhân viên đã được liên kết với một tài khoản.');
      throw error;
    }
    if (!updated) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    await this.auditLogService.record(request, { action: 'USER.EMPLOYEE_LINKED', outcome: AuditOutcome.SUCCESS, resource: { type: 'USER', id: updated._id.toString(), code: updated.email }, changes: { before: { employeeId: previousEmployeeId ?? null }, after: { employeeId: employee._id.toString(), employeeCode: employee.employeeCode } } });
    return this.toSafeUser(updated);
  }

  private assertEmployeeCanLink(employee: Employee | null): asserts employee is Employee {
    if (!employee?.isActive) throw new BadRequestException('Nhân viên không tồn tại hoặc đã ngưng hoạt động.');
  }

  async unlinkManagedEmployee(request: RequestWithContext, userId: string): Promise<SafeUser> {
    const updated = await withSerializedTransaction(this.connection, 'APPROVAL_ELIGIBILITY', async (session) => {
      const user = await queryWithSession(this.userModel.findById(userId), session).exec();
      if (!user) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
      const employeeId = user.employeeId?.toString();
      if (!employeeId) throw new BadRequestException('Tài khoản chưa được liên kết với nhân viên.');
      await requireNoPendingApprovals(this.approvalTasks, user._id, session);
      const employee = await queryWithSession(this.employeeModel.findById(employeeId), session).exec();
      const updated = await this.userModel.findByIdAndUpdate(userId, { $unset: { employeeId: 1 }, $set: { updatedBy: request.user?.id } }, { returnDocument: 'after', runValidators: true, session }).exec();
      if (!updated) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
      await this.auditLogService.record(request, { action: 'USER.EMPLOYEE_UNLINKED', outcome: AuditOutcome.SUCCESS, resource: { type: 'USER', id: updated._id.toString(), code: updated.email }, changes: { before: { employeeId, employeeCode: employee?.employeeCode }, after: { employeeId: null, employeeCode: null } } }, session);
      return updated;
    });
    return this.toSafeUser(updated);
  }

  async addManagedRoles(request: RequestWithContext, userId: string, roleIds: string[]): Promise<SafeUser> {
    const updated = await withSerializedTransaction(this.connection, 'APPROVAL_ELIGIBILITY', (session) => this.addManagedRolesInTransaction(request, userId, roleIds, session));
    return this.toSafeUser(updated);
  }

  private async addManagedRolesInTransaction(request: RequestWithContext, userId: string, roleIds: string[], session?: ClientSession) {
    const user = await queryWithSession(this.userModel.findById(userId), session).exec();
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    const uniqueRoleIds = [...new Set(roleIds)];
    const roles = await queryWithSession(this.roleModel.find({ _id: { $in: uniqueRoleIds }, isActive: true }), session).exec();
    if (roles.length !== uniqueRoleIds.length) throw new BadRequestException('Có vai trò không tồn tại hoặc đã ngưng hoạt động.');
    const existingIds = new Set((user.roleIds ?? []).map((roleId) => roleId.toString()));
    const rolesToAdd = roles.filter((role) => !existingIds.has(role._id.toString()));
    if (rolesToAdd.length === 0) throw new ConflictException('Các vai trò đã chọn đã được gán cho tài khoản.');
    const updated = await queryWithSession(this.userModel.findByIdAndUpdate(userId, { $addToSet: { roleIds: { $each: rolesToAdd.map((role) => role._id) } }, $set: { updatedBy: request.user?.id } }, { returnDocument: 'after', runValidators: true }), session).exec();
    if (!updated) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    await this.auditLogService.record(request, { action: 'USER.ROLES_ADDED', outcome: AuditOutcome.SUCCESS, resource: { type: 'USER', id: updated._id.toString(), code: updated.email }, changes: { before: { roleIds: [...existingIds] }, after: { roleIds: (updated.roleIds ?? []).map((roleId) => roleId.toString()) } } }, session);
    return updated;
  }

  async removeManagedRoles(request: RequestWithContext, userId: string, roleIds: string[]): Promise<SafeUser> {
    const updated = await withSerializedTransaction(this.connection, 'APPROVAL_ELIGIBILITY', (session) => this.removeManagedRolesInTransaction(request, userId, roleIds, session));
    return this.toSafeUser(updated);
  }

  private async removeManagedRolesInTransaction(request: RequestWithContext, userId: string, roleIds: string[], session?: ClientSession) {
    const user = await queryWithSession(this.userModel.findById(userId), session).exec();
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản người dùng.');
    const idsToRemove = new Set(roleIds);
    const currentIds = (user.roleIds ?? []).map((roleId) => roleId.toString());
    if (roleIds.some((roleId) => !currentIds.includes(roleId))) throw new BadRequestException('Có vai trò chưa được gán cho tài khoản.');
    const nextRoleIds = (user.roleIds ?? []).filter((roleId) => !idsToRemove.has(roleId.toString()));
    if (nextRoleIds.length === 0) throw new BadRequestException('Tài khoản phải có ít nhất một vai trò.');
    const removesAdmin = await this.hasAdminRole(user.roleIds ?? []) && !await this.hasAdminRole(nextRoleIds);
    if (removesAdmin) await this.ensureNotLastAdmin(user.id);
    const remaining = await this.findAssignedRoles(nextRoleIds, session);
    if (!remaining.some((role) => role.isActive && role.permissionKeys?.includes('APPROVALS.HANDLE'))) {
      await requireNoPendingApprovals(this.approvalTasks, user._id, session);
    }
    const updated = await queryWithSession(this.userModel.findOneAndUpdate(
      { _id: userId, roleIds: { $elemMatch: { $nin: roleIds.map((id) => new Types.ObjectId(id)) } } },
      { $pull: { roleIds: { $in: roleIds } }, $set: { updatedBy: request.user?.id } },
      // The filter preserves a remaining role; array-level validators do not support $pull.$in.
      { returnDocument: 'after', runValidators: false },
    ), session).exec();
    if (!updated) throw new ConflictException('Tài khoản đã thay đổi hoặc không còn vai trò khác. Vui lòng tải lại.');
    await this.auditLogService.record(request, { action: 'USER.ROLES_REMOVED', outcome: AuditOutcome.SUCCESS, resource: { type: 'USER', id: updated._id.toString(), code: updated.email }, changes: { before: { roleIds: currentIds }, after: { roleIds: (updated.roleIds ?? []).map((roleId) => roleId.toString()) } } }, session);
    return updated;
  }

  async toSafeUser(user: UserDocument): Promise<SafeUser> {
    const [roles, profile] = await Promise.all([this.findAssignedRoles(user.roleIds ?? []), this.loadProfile(user)]);
    return this.buildSafeUser(user, roles, profile);
  }

  private buildSafeUser(user: UserDocument, assignedRoles: RoleDocument[], profile?: UserProfile): SafeUser {
    const roleKeys = assignedRoles.map((role) => role.key);
    return {
      id: user._id.toString(),
      fullName: profile?.fullName ?? user.displayName ?? user.email.split('@')[0],
      email: user.email,
      role: this.primaryRole(roleKeys),
      roles: roleKeys,
      department: profile?.department ?? '',
      isActive: user.isActive,
      ...(user.employeeId ? { employeeId: user.employeeId.toString() } : {}),
      ...(profile?.employeeCode ? { employeeCode: profile.employeeCode } : {}),
      ...(profile?.position ? { position: profile.position } : {}),
      ...(profile?.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
      ...(profile?.workEmail ? { workEmail: profile.workEmail } : {}),
      ...(profile?.phone ? { phone: profile.phone } : {}),
      ...(profile?.address ? { address: profile.address } : {}),
      ...(profile?.dateOfBirth ? { dateOfBirth: profile.dateOfBirth } : {}),
      ...(profile?.gender ? { gender: profile.gender } : {}),
      ...(profile?.citizenId ? { citizenId: profile.citizenId } : {}),
      ...(profile?.hiredAt ? { hiredAt: profile.hiredAt } : {}),
      ...(profile?.employmentType ? { employmentType: profile.employmentType } : {}),
      ...(profile?.workUnitName ? { workUnitName: profile.workUnitName } : {}),
      ...(profile?.annualLeaveDays !== undefined ? { annualLeaveDays: profile.annualLeaveDays } : {}),
      ...(profile?.departmentHierarchy ? { departmentHierarchy: profile.departmentHierarchy } : {}),
      ...(profile?.directManager ? { directManager: profile.directManager } : {}),
      ...(profile?.annualLeave ? { annualLeave: profile.annualLeave } : {}),
      ...(user.roleIds?.length ? { roleIds: user.roleIds.map((id) => id.toString()) } : {}),
      ...(assignedRoles.length ? { roleNames: assignedRoles.map((role) => role.name) } : {}),
      ...(user.lastLoginAt ? { lastLoginAt: user.lastLoginAt } : {}),
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  private async loadSelfProfile(user: UserDocument): Promise<UserProfile | undefined> {
    if (!user.employeeId) return undefined;
    const employee = await this.employeeModel
      .findById(user.employeeId)
      .select({
        fullName: 1,
        employeeCode: 1,
        workEmail: 1,
        phone: 1,
        address: 1,
        dateOfBirth: 1,
        gender: 1,
        citizenId: 1,
        hiredAt: 1,
        employmentType: 1,
        annualLeaveDays: 1,
        departmentId: 1,
        workUnitId: 1,
        positionId: 1,
        managerId: 1,
        avatarKey: 1,
      })
      .lean()
      .exec();
    if (!employee) return undefined;

    const [department, workUnit, position, manager, departmentHierarchy, annualLeave] = await Promise.all([
      employee.departmentId
        ? this.departmentModel.findById(employee.departmentId).select({ name: 1 }).lean().exec()
        : Promise.resolve(null),
      employee.workUnitId
        ? this.departmentModel.findById(employee.workUnitId).select({ name: 1 }).lean().exec()
        : Promise.resolve(null),
      employee.positionId
        ? this.positionModel.findById(employee.positionId).select({ name: 1 }).lean().exec()
        : Promise.resolve(null),
      employee.managerId
        ? this.employeeModel.findById(employee.managerId).select({ fullName: 1, employeeCode: 1 }).lean().exec()
        : Promise.resolve(null),
      buildEmployeeDepartmentHierarchy(this.departmentModel, employee.departmentId, employee.workUnitId),
      buildEmployeeAnnualLeaveSummary(this.requestModel, employee._id, employee.annualLeaveDays),
    ]);

    return {
      employeeId: employee._id.toString(),
      employeeCode: employee.employeeCode,
      fullName: employee.fullName,
      department: department?.name ?? '',
      position: position?.name ?? '',
      ...(employee.avatarKey ? { avatarUrl: resolvePublicAvatarUrl(employee.avatarKey) } : {}),
      ...(employee.workEmail ? { workEmail: employee.workEmail } : {}),
      ...(employee.phone ? { phone: employee.phone } : {}),
      ...(employee.address ? { address: employee.address } : {}),
      ...(employee.dateOfBirth ? { dateOfBirth: employee.dateOfBirth } : {}),
      ...(employee.gender ? { gender: employee.gender } : {}),
      ...(employee.citizenId ? { citizenId: employee.citizenId } : {}),
      ...(employee.hiredAt ? { hiredAt: employee.hiredAt } : {}),
      ...(employee.employmentType ? { employmentType: employee.employmentType } : {}),
      ...(workUnit?.name ? { workUnitName: workUnit.name } : {}),
      ...(typeof employee.annualLeaveDays === 'number' ? { annualLeaveDays: employee.annualLeaveDays } : {}),
      ...(departmentHierarchy.length ? { departmentHierarchy } : {}),
      ...(manager
        ? {
            directManager: {
              id: manager._id.toString(),
              fullName: manager.fullName,
              employeeCode: manager.employeeCode,
            },
          }
        : {}),
      ...(annualLeave ? { annualLeave } : {}),
    };
  }

  private async loadProfile(user: UserDocument): Promise<UserProfile | undefined> {
    if (!user.employeeId) return undefined;
    const map = await this.loadProfileMap([user]);
    return map.get(user.id);
  }

  private async loadProfileMap(users: UserDocument[]): Promise<Map<string, UserProfile>> {
    const employeeIds = users.flatMap((user) => user.employeeId ? [user.employeeId] : []);
    if (!employeeIds.length) return new Map();
    const employees = await this.employeeModel.find({ _id: { $in: employeeIds } })
      .select({ fullName: 1, employeeCode: 1, departmentId: 1, positionId: 1, avatarKey: 1 })
      .lean().exec();
    const [departments, positions] = await Promise.all([
      this.departmentModel.find({ _id: { $in: employees.map((employee) => employee.departmentId) } }).select({ name: 1 }).lean().exec(),
      this.positionModel.find({ _id: { $in: employees.map((employee) => employee.positionId) } }).select({ name: 1 }).lean().exec(),
    ]);
    const departmentsById = new Map(departments.map((department) => [department._id.toString(), department.name]));
    const positionsById = new Map(positions.map((position) => [position._id.toString(), position.name]));
    const profilesByEmployeeId = new Map(employees.map((employee) => [employee._id.toString(), {
      employeeId: employee._id.toString(),
      employeeCode: employee.employeeCode,
      fullName: employee.fullName,
      department: departmentsById.get(employee.departmentId.toString()) ?? '',
      position: positionsById.get(employee.positionId.toString()) ?? '',
      ...(employee.avatarKey ? { avatarUrl: resolvePublicAvatarUrl(employee.avatarKey) } : {}),
    }]));
    return new Map(users.flatMap((user) => {
      const profile = user.employeeId ? profilesByEmployeeId.get(user.employeeId.toString()) : undefined;
      return profile ? [[user.id, profile] as const] : [];
    }));
  }

  private async ensureNotLastAdmin(userId: string): Promise<void> {
    const adminRole = await this.roleModel.findOne({ key: UserRole.ADMIN }).select({ _id: 1 }).lean().exec();
    if (!adminRole) throw new BadRequestException('Vai trò ADMIN không tồn tại.');
    const activeAdmins = await this.userModel.countDocuments({ _id: { $ne: userId }, isActive: true, roleIds: adminRole._id }).exec();
    if (activeAdmins === 0) throw new BadRequestException('Không thể thay đổi hoặc ngưng hoạt động tài khoản ADMIN cuối cùng.');
  }

  private primaryRole(roles: string[]): string {
    return roles.includes(UserRole.ADMIN) ? UserRole.ADMIN : roles[0] ?? UserRole.EMPLOYEE;
  }

  private async findAssignedRoles(roleIds: Types.ObjectId[], session?: ClientSession): Promise<RoleDocument[]> {
    if (!roleIds.length) return [];
    const roles = await queryWithSession(this.roleModel.find({ _id: { $in: roleIds } }), session).exec();
    return this.orderRoles(roleIds, roles);
  }

  private async loadRoleMap(roleIds: Types.ObjectId[]): Promise<Map<string, RoleDocument>> {
    const uniqueIds = [...new Set(roleIds.map((roleId) => roleId.toString()))];
    if (!uniqueIds.length) return new Map();
    const roles = await this.roleModel.find({ _id: { $in: uniqueIds } }).exec();
    return new Map(roles.map((role) => [role._id.toString(), role]));
  }

  private rolesForUser(user: UserDocument, roleMap: Map<string, RoleDocument>): RoleDocument[] {
    return (user.roleIds ?? []).flatMap((roleId) => {
      const role = roleMap.get(roleId.toString());
      return role ? [role] : [];
    });
  }

  private orderRoles(roleIds: Types.ObjectId[], roles: RoleDocument[]): RoleDocument[] {
    const roleMap = new Map(roles.map((role) => [role._id.toString(), role]));
    return roleIds.flatMap((roleId) => {
      const role = roleMap.get(roleId.toString());
      return role ? [role] : [];
    });
  }

  private async resolveRoleReferences(roleIds: string[], session?: ClientSession): Promise<{ ids: Types.ObjectId[]; roles: RoleDocument[] }> {
    const uniqueRoleIds = [...new Set(roleIds)];
    if (!uniqueRoleIds.length) throw new BadRequestException('Tài khoản phải có ít nhất một vai trò.');
    const roles = await queryWithSession(this.roleModel.find({ _id: { $in: uniqueRoleIds }, isActive: true }), session).exec();
    if (roles.length !== uniqueRoleIds.length) throw new BadRequestException('Có vai trò không tồn tại hoặc đã ngưng hoạt động.');
    const roleMap = new Map(roles.map((role) => [role._id.toString(), role]));
    const orderedRoles = uniqueRoleIds.map((roleId) => roleMap.get(roleId)).filter((role): role is typeof roles[number] => Boolean(role));
    return { ids: orderedRoles.map((role) => role._id), roles: orderedRoles };
  }

  private async hasAdminRole(roleIds: Types.ObjectId[]): Promise<boolean> {
    if (!roleIds.length) return false;
    return Boolean(await this.roleModel.exists({ _id: { $in: roleIds }, key: UserRole.ADMIN }));
  }

}
