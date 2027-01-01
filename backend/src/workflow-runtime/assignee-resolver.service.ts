import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Department } from '../departments/schemas/department.schema.js';
import { DepartmentPosition } from '../departments/schemas/department-position.schema.js';
import { OrganizationUnitType } from '../departments/enums/organization-unit-type.enum.js';
import {
  Employee,
  type EmployeeDocument,
} from '../employees/schemas/employee.schema.js';
import { Position } from '../positions/schemas/position.schema.js';
import type { Request } from '../requests/schemas/request.schema.js';
import { APPROVAL_HANDLE_PERMISSION } from '../roles/permission-registry.js';
import { Role } from '../roles/schemas/role.schema.js';
import { User, type UserDocument } from '../users/schemas/user.schema.js';
import type {
  ResolvedAssignee,
  RuntimeAssigneeRule,
} from './workflow-runtime.types.js';

const MAX_ORGANIZATION_HOPS = 100;
type AssigneeRequest = Pick<Request, 'requesterUserId'> & {
  requesterSnapshot: Omit<Request['requesterSnapshot'], 'departmentId'> & { departmentId?: Types.ObjectId };
};

@Injectable()
export class AssigneeResolverService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(Role.name) private readonly roles: Model<Role>,
    @InjectModel(Department.name)
    private readonly departments: Model<Department>,
    @InjectModel(Position.name) private readonly positions: Model<Position>,
    @InjectModel(DepartmentPosition.name) private readonly departmentPositions: Model<DepartmentPosition>,
  ) {}

  async resolve(
    request: AssigneeRequest,
    rule: RuntimeAssigneeRule,
    session: ClientSession,
    options?: { allowSelfApproval?: boolean; directManagerEmployeeId?: string | null },
  ): Promise<ResolvedAssignee[]> {
    const { snapshots, approverRoles } = await this.eligibleAssignees(request, rule, session, options);
    if (!snapshots.length) {
      throw new ConflictException({
        code: 'NO_APPROVER_FOUND',
        message: this.noApproverMessage(rule.type),
      });
    }
    // Coordinate assignment with permission changes on the roles used for eligibility.
    const lockedRoles = await this.roles.updateMany({
      _id: { $in: approverRoles.map((role) => role._id) },
      isActive: true, permissionKeys: APPROVAL_HANDLE_PERMISSION,
    }, { $inc: { approvalAssignmentVersion: 1 } }, { session, timestamps: false }).exec();
    if (lockedRoles.matchedCount !== approverRoles.length) {
      throw new ConflictException({ code: 'APPROVER_UNAVAILABLE', message: 'Quyền phê duyệt đã thay đổi. Vui lòng thử lại.' });
    }
    // Coordinate task assignment with account deactivation using a real write.
    // A concurrent deactivation must retry and observe the newly assigned task.
    const locked = await this.users.updateMany(
      { _id: { $in: snapshots.map((assignee) => assignee.userId) }, isActive: true },
      { $inc: { approvalAssignmentVersion: 1 } },
      { session },
    ).exec();
    if (locked.matchedCount !== snapshots.length) {
      throw new ConflictException({ code: 'APPROVER_UNAVAILABLE', message: 'Người phê duyệt đã thay đổi trạng thái. Vui lòng thử lại.' });
    }
    return snapshots.sort((first, second) =>
      first.userId.toString().localeCompare(second.userId.toString()),
    );
  }

  /** Resolve eligibility without assignment locks, tasks, history or notifications. */
  async resolveCandidates(
    request: AssigneeRequest,
    rule: RuntimeAssigneeRule,
    session?: ClientSession,
  ): Promise<ResolvedAssignee[]> {
    if (rule.type === 'ROLE_IN_REQUESTER_DEPARTMENT' || rule.type === 'POSITION_IN_REQUESTER_DEPARTMENT') {
      this.requireRequesterDepartment(request.requesterSnapshot.departmentId);
    }
    const { snapshots } = await this.eligibleAssignees(request, rule, session);
    return snapshots;
  }

  private async eligibleAssignees(
    request: AssigneeRequest,
    rule: RuntimeAssigneeRule,
    session?: ClientSession,
    options?: { allowSelfApproval?: boolean; directManagerEmployeeId?: string | null },
  ) {
    const directManagerId = options?.directManagerEmployeeId;
    const routingRequest = directManagerId !== undefined && rule.type === 'REQUESTER_DIRECT_MANAGER'
      ? { ...request, requesterSnapshot: { ...request.requesterSnapshot, managerEmployeeId: directManagerId ? new Types.ObjectId(directManagerId) : undefined } }
      : request;
    const initialUsers = await this.resolveRuleUsers(routingRequest, rule, session);
    const uniqueUsers = new Map(
      initialUsers.map((user) => [user._id.toString(), user]),
    );

    const candidates = [...uniqueUsers.values()];
    const employeeIds = candidates.flatMap((user) =>
      user.employeeId ? [user.employeeId] : [],
    );
    const employeeDocuments = employeeIds.length
      ? await this.employees
          .find({ _id: { $in: employeeIds }, isActive: true })
          .session(session ?? null)
          .exec()
      : [];
    const employeesById = new Map(
      employeeDocuments.map((employee) => [employee._id.toString(), employee]),
    );

    const roleIds = [
      ...new Set(
        candidates.flatMap((user) =>
          (user.roleIds ?? []).map((roleId) => roleId.toString()),
        ),
      ),
    ];
    const approverRoles = roleIds.length
      ? await this.roles
          .find({
            _id: { $in: roleIds },
            isActive: true,
            permissionKeys: APPROVAL_HANDLE_PERMISSION,
          })
          .select({ _id: 1 })
          .session(session ?? null)
          .exec()
      : [];
    const approverRoleIds = new Set(
      approverRoles.map((role) => role._id.toString()),
    );

    const excludeSelf = options?.allowSelfApproval !== true;
    const eligible = candidates.filter((user) => {
      if (excludeSelf && request.requesterUserId && user._id.equals(request.requesterUserId)) {
        return false;
      }
      if (!user.employeeId || !employeesById.has(user.employeeId.toString()))
        return false;
      return (user.roleIds ?? []).some((roleId) =>
        approverRoleIds.has(roleId.toString()),
      );
    });
    const snapshots = await this.snapshotAssignees(
      eligible,
      employeesById,
      session,
    );
    return { snapshots, approverRoles };
  }

  private noApproverMessage(ruleType: RuntimeAssigneeRule['type']): string {
    if (ruleType === 'ROLE_IN_REQUESTER_DEPARTMENT') {
      return 'Không tìm thấy người phê duyệt phù hợp trong phòng ban của người gửi cho vai trò đã chọn (đã loại trừ người tạo phiếu).';
    }
    if (ruleType === 'ROLE') {
      return 'Không tìm thấy người phê duyệt đang hoạt động cho vai trò đã chọn (đã loại trừ người tạo phiếu).';
    }
    return 'Không tìm thấy người phê duyệt đang hoạt động phù hợp cho bước quy trình này.';
  }

  async resolveNotificationRecipients(
    request: AssigneeRequest,
    rule: RuntimeAssigneeRule,
    session?: ClientSession,
  ): Promise<ResolvedAssignee[]> {
    const initialUsers = await this.resolveRuleUsers(request, rule, session);
    const uniqueUsers = new Map(
      initialUsers.map((user) => [user._id.toString(), user]),
    );
    const candidates = [...uniqueUsers.values()];
    if (!candidates.length) return [];

    const employeeIds = candidates.flatMap((user) =>
      user.employeeId ? [user.employeeId] : [],
    );
    const employeeDocuments = employeeIds.length
      ? await this.employees
          .find({ _id: { $in: employeeIds }, isActive: true })
          .session(session ?? null)
          .exec()
      : [];
    const employeesById = new Map(
      employeeDocuments.map((employee) => [employee._id.toString(), employee]),
    );

    const eligible = candidates.filter(
      (user) => !user.employeeId || employeesById.has(user.employeeId.toString()),
    );
    const snapshots = await this.snapshotAssignees(
      eligible,
      employeesById,
      session,
    );
    return snapshots.sort((first, second) =>
      first.userId.toString().localeCompare(second.userId.toString()),
    );
  }

  private async resolvePositionUsers(rule: RuntimeAssigneeRule, requesterDepartmentId?: Types.ObjectId, session?: ClientSession): Promise<UserDocument[]> {
    const fixedDepartment = rule.type === 'POSITION_IN_DEPARTMENT';
    const departmentId = fixedDepartment ? rule.departmentId : requesterDepartmentId;
    if (rule.type !== 'POSITION' && !departmentId) return [];
    if (rule.type !== 'POSITION_IN_DEPARTMENT' && rule.departmentId) return [];

    let positionIds = await this.activeRulePositionIds(rule.positionIds, session);
    if (!positionIds.length) return [];
    const departments = await this.departments.find({
      isActive: true, ...(rule.type !== 'POSITION' ? { _id: departmentId } : {}),
    }).select({ _id: 1 }).session(session ?? null).exec();
    if (!departments.length) return [];

    if (fixedDepartment) {
      const bindings = await this.departmentPositions.find({
        departmentId, positionId: { $in: positionIds },
      }).select({ positionId: 1 }).session(session ?? null).exec();
      positionIds = bindings.map((binding) => binding.positionId);
      if (!positionIds.length) return [];
    }

    const employeeIds = await this.activeEmployeeIds({
      departmentId: { $in: departments.map((department) => department._id) },
      positionId: { $in: positionIds },
    }, session);
    return this.usersForEmployeeIds(employeeIds, session);
  }

  private async resolveRuleUsers(
    request: AssigneeRequest,
    rule: RuntimeAssigneeRule,
    session?: ClientSession,
  ): Promise<UserDocument[]> {
    const requesterDepartmentId = request.requesterSnapshot.departmentId;
    const requesterOrganizationUnitId =
      request.requesterSnapshot.workUnitId ??
      requesterDepartmentId;
    switch (rule.type) {
      case 'REQUESTER_DIRECT_MANAGER':
        return this.usersForEmployeeIds(
          request.requesterSnapshot.managerEmployeeId
            ? [request.requesterSnapshot.managerEmployeeId]
            : [],
          session,
        );
      // REQUESTER_DEPARTMENT_MANAGER is retained for historical workflow snapshots.
      // It previously resolved the manager of workUnitId first, so keep that behavior.
      case 'REQUESTER_DEPARTMENT_MANAGER':
      case 'REQUESTER_WORK_UNIT_MANAGER': {
        const organizationUnitId = this.requireRequesterOrganizationUnit(
          requesterOrganizationUnitId,
        );
        const department = await this.departments
          .findOne({
            _id: organizationUnitId,
            isActive: true,
          })
          .select({ managerEmployeeId: 1 })
          .session(session ?? null)
          .exec();
        return this.usersForEmployeeIds(
          department?.managerEmployeeId ? [department.managerEmployeeId] : [],
          session,
        );
      }
      case 'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER': {
        const departmentId = this.requireRequesterDepartment(
          requesterDepartmentId,
        );
        const department = await this.departments
          .findOne({ _id: departmentId, isActive: true })
          .select({ managerEmployeeId: 1 })
          .session(session ?? null)
          .exec();
        return this.usersForEmployeeIds(
          department?.managerEmployeeId ? [department.managerEmployeeId] : [],
          session,
        );
      }
      // REQUESTER_PARENT_DEPARTMENT_MANAGER is retained for historical workflow snapshots.
      case 'REQUESTER_PARENT_DEPARTMENT_MANAGER':
      case 'REQUESTER_PARENT_WORK_UNIT_MANAGER': {
        const organizationUnitId = this.requireRequesterOrganizationUnit(
          requesterOrganizationUnitId,
        );
        const department = await this.departments
          .findOne({ _id: organizationUnitId, isActive: true })
          .select({ parentId: 1 })
          .session(session ?? null)
          .exec();
        if (!department?.parentId) return [];
        const parent = await this.departments
          .findOne({ _id: department.parentId, isActive: true })
          .select({ managerEmployeeId: 1 })
          .session(session ?? null)
          .exec();
        return this.usersForEmployeeIds(
          parent?.managerEmployeeId ? [parent.managerEmployeeId] : [],
          session,
        );
      }
      case 'COMPANY_MANAGER': {
        let departmentId: Types.ObjectId | undefined = this.requireRequesterOrganizationUnit(
          requesterOrganizationUnitId,
        );
        const visited = new Set<string>();
        let hops = 0;
        while (departmentId) {
          const key = departmentId.toString();
          if (visited.has(key) || hops >= MAX_ORGANIZATION_HOPS) {
            throw new ConflictException({
              code: 'INVALID_ORGANIZATION_HIERARCHY',
              message:
                'Cấu trúc phòng ban không hợp lệ nên không thể xác định người phê duyệt.',
            });
          }
          visited.add(key);
          hops += 1;
          const department = await this.departments
            .findOne({ _id: departmentId, isActive: true })
            .select({ parentId: 1, managerEmployeeId: 1, unitType: 1 })
            .session(session ?? null)
            .exec();
          if (!department) return [];
          if (department.unitType === OrganizationUnitType.COMPANY) {
            return this.usersForEmployeeIds(
              department.managerEmployeeId
                ? [department.managerEmployeeId]
                : [],
              session,
            );
          }
          departmentId = department.parentId;
        }
        return [];
      }
      case 'ROLE': {
        const roleIds = await this.activeRuleRoleIds(rule.roleIds, session);
        if (!roleIds.length) return [];
        return this.users
          .find({ isActive: true, roleIds: { $in: roleIds } })
          .session(session ?? null)
          .exec();
      }
      case 'ROLE_IN_REQUESTER_DEPARTMENT': {
        const roleIds = await this.activeRuleRoleIds(rule.roleIds, session);
        if (!roleIds.length) return [];
        const employeeIds = await this.activeEmployeeIds(
          { departmentId: request.requesterSnapshot.departmentId },
          session,
        );
        if (!employeeIds.length) return [];
        return this.users
          .find({
            isActive: true,
            employeeId: { $in: employeeIds },
            roleIds: { $in: roleIds },
          })
          .session(session ?? null)
          .exec();
      }
      case 'POSITION':
      case 'POSITION_IN_REQUESTER_DEPARTMENT':
      case 'POSITION_IN_DEPARTMENT':
        return this.resolvePositionUsers(rule, requesterDepartmentId, session);
      case 'SPECIFIC_USER':
        if (!rule.userIds?.length) return [];
        return this.users
          .find({ _id: { $in: rule.userIds }, isActive: true })
          .session(session ?? null)
          .exec();
      default:
        throw new BadRequestException({
          code: 'WORKFLOW_ASSIGNEE_RULE_INVALID',
          message: 'Loại quy tắc người phê duyệt không được hỗ trợ.',
        });
    }
  }

  private requireRequesterOrganizationUnit(
    organizationUnitId: Types.ObjectId | undefined,
  ): Types.ObjectId {
    if (organizationUnitId) return organizationUnitId;
    throw new ConflictException({
      code: 'REQUESTER_ORGANIZATION_UNIT_REQUIRED',
      message:
        'Há»“ sÆ¡ ngÆ°á»i táº¡o phiáº¿u chÆ°a Ä‘Æ°á»£c xáº¿p vÃ o phÃ²ng ban trá»±c thuá»™c nÃªn khÃ´ng thá»ƒ xÃ¡c Ä‘á»‹nh cáº¥p phÃª duyá»‡t.',
    });
  }

  private requireRequesterDepartment(
    departmentId: Types.ObjectId | undefined,
  ): Types.ObjectId {
    if (departmentId) return departmentId;
    throw new ConflictException({
      code: 'REQUESTER_DEPARTMENT_REQUIRED',
      message:
        'Hồ sơ người tạo phiếu chưa được xếp vào phòng ban chuyên môn nên không thể xác định trưởng phòng.',
    });
  }

  private async activeRuleRoleIds(
    roleIds: Types.ObjectId[] | undefined,
    session?: ClientSession,
  ): Promise<Types.ObjectId[]> {
    if (!roleIds?.length) return [];
    const roles = await this.roles
      .find({ _id: { $in: roleIds }, isActive: true })
      .select({ _id: 1 })
      .session(session ?? null)
      .exec();
    return roles.map((role) => role._id);
  }

  private async activeRulePositionIds(
    positionIds: Types.ObjectId[] | undefined,
    session?: ClientSession,
  ): Promise<Types.ObjectId[]> {
    if (!positionIds?.length) return [];
    const positions = await this.positions
      .find({ _id: { $in: positionIds }, isActive: true })
      .select({ _id: 1 })
      .session(session ?? null)
      .exec();
    return positions.map((position) => position._id);
  }

  private async activeEmployeeIds(
    filter: Record<string, unknown>,
    session?: ClientSession,
  ): Promise<Types.ObjectId[]> {
    const employees = await this.employees
      .find({ ...filter, isActive: true })
      .select({ _id: 1 })
      .session(session ?? null)
      .exec();
    return employees.map((employee) => employee._id);
  }

  private async usersForEmployeeIds(
    employeeIds: Types.ObjectId[],
    session?: ClientSession,
  ): Promise<UserDocument[]> {
    if (!employeeIds.length) return [];
    const activeEmployees = await this.employees
      .find({ _id: { $in: employeeIds }, isActive: true })
      .select({ _id: 1 })
      .session(session ?? null)
      .exec();
    if (!activeEmployees.length) return [];
    return this.users
      .find({
        employeeId: { $in: activeEmployees.map((employee) => employee._id) },
        isActive: true,
      })
      .session(session ?? null)
      .exec();
  }

  private async snapshotAssignees(
    users: UserDocument[],
    employeesById: Map<string, EmployeeDocument>,
    session?: ClientSession,
  ): Promise<ResolvedAssignee[]> {
    const employees = [...employeesById.values()];
    const departmentIds = [
      ...new Set(employees.map((employee) => employee.departmentId.toString())),
    ];
    const positionIds = [
      ...new Set(employees.map((employee) => employee.positionId.toString())),
    ];
    const departments = departmentIds.length
      ? await this.departments
          .find({ _id: { $in: departmentIds } })
          .select({ name: 1 })
          .session(session ?? null)
          .exec()
      : [];
    const positions = positionIds.length
      ? await this.positions
          .find({ _id: { $in: positionIds } })
          .select({ name: 1 })
          .session(session ?? null)
          .exec()
      : [];
    const departmentNames = new Map(
      departments.map((department) => [
        department._id.toString(),
        department.name,
      ]),
    );
    const positionNames = new Map(
      positions.map((position) => [position._id.toString(), position.name]),
    );

    return users.map((user) => {
      const employee = user.employeeId
        ? employeesById.get(user.employeeId.toString())
        : undefined;
      return {
        userId: user._id,
        ...(employee ? { employeeId: employee._id } : {}),
        snapshot: {
          fullName: employee?.fullName ?? user.displayName ?? 'Người phê duyệt',
          ...(employee?.employeeCode
            ? { employeeCode: employee.employeeCode }
            : {}),
          ...(employee
            ? {
                departmentName: departmentNames.get(
                  employee.departmentId.toString(),
                ),
              }
            : {}),
          ...(employee
            ? {
                positionName: positionNames.get(employee.positionId.toString()),
              }
            : {}),
        },
      };
    });
  }
}
