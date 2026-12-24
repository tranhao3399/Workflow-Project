import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { queryWithSession } from '../database/serialized-transaction.js';
import type { ClientSession, Model, QueryFilter, Types } from 'mongoose';
import { Department } from '../../departments/schemas/department.schema.js';
import { Employee } from '../../employees/schemas/employee.schema.js';
import { Role } from '../../roles/schemas/role.schema.js';
import { User } from '../../users/schemas/user.schema.js';

type ScopeDomain = 'employee' | 'department' | 'request';
const FULL_SCOPE_PERMISSION: Record<ScopeDomain, string> = {
  employee: 'EMPLOYEE.VIEW_ALL',
  department: 'DEPARTMENT.VIEW_ALL',
  request: 'REQUESTS.VIEW_ALL',
};

export interface OrganizationDataScope {
  fullAccess: boolean;
  employeeId?: string;
  homeDepartmentId?: string;
  homeWorkUnitId?: string;
  managedRootDepartmentIds: string[];
  departmentIds: string[];
  workUnitIds?: string[];
  functionalDepartmentIds?: string[];
  directReportEmployeeIds?: string[];
}

@Injectable()
export class OrganizationScopeService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Role.name) private readonly roles: Model<Role>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(Department.name)
    private readonly departments: Model<Department>,
  ) {}

  async resolve(userId: string, domain: ScopeDomain = 'department', session?: ClientSession): Promise<OrganizationDataScope> {
    const user = await queryWithSession(this.users.findById(userId), session)
      .select({ employeeId: 1, roleIds: 1 })
      .lean()
      .exec();
    if (!user)
      throw new NotFoundException('Không tìm thấy tài khoản người dùng.');

    const roles = user.roleIds?.length
      ? await queryWithSession(this.roles.find({ _id: { $in: user.roleIds }, isActive: true }), session)
          .select({ key: 1, permissionKeys: 1 })
          .lean()
          .exec()
      : [];
    const fullAccess = roles.some((role) =>
      role.permissionKeys?.includes(FULL_SCOPE_PERMISSION[domain]),
    );
    const employee = user.employeeId
      ? await queryWithSession(this.employees.findById(user.employeeId), session)
          .select({ departmentId: 1, workUnitId: 1 })
          .lean()
          .exec()
      : null;

    if (fullAccess) {
      const departments = await queryWithSession(this.departments.find(), session)
        .select({ _id: 1 })
        .lean()
        .exec();
      return {
        fullAccess: true,
        ...(user.employeeId ? { employeeId: user.employeeId.toString() } : {}),
        ...(employee
          ? { homeDepartmentId: employee.departmentId.toString() }
          : {}),
        ...(employee?.workUnitId
          ? { homeWorkUnitId: employee.workUnitId.toString() }
          : {}),
        managedRootDepartmentIds: [],
        departmentIds: departments.map((department) =>
          department._id.toString(),
        ),
      };
    }

    if (!user.employeeId || !employee) {
      return {
        fullAccess: false,
        managedRootDepartmentIds: [],
        departmentIds: [],
      };
    }

    const managedRoots = await queryWithSession(this.departments.find({ managerEmployeeId: user.employeeId }), session)
      .select({ _id: 1, unitType: 1 })
      .lean()
      .exec();
    const managedRootDepartmentIds = managedRoots.map((department) =>
      department._id.toString(),
    );
    const functionalRootIds = managedRoots
      .filter((department) => (department as { unitType?: string }).unitType === 'DEPARTMENT')
      .map((department) => department._id.toString());
    const workUnitRootIds = managedRoots
      .filter((department) => (department as { unitType?: string }).unitType !== 'DEPARTMENT')
      .map((department) => department._id.toString());
    const loadWorkUnits = () => workUnitRootIds.length ? this.descendantIds(workUnitRootIds, session) : Promise.resolve([]);
    const loadDepartments = () => functionalRootIds.length ? this.descendantIds(functionalRootIds, session) : Promise.resolve([]);
    // MongoDB sessions do not support parallel operations inside a transaction.
    const [workUnitIds, functionalDepartmentIds, directReportEmployeeIds] = session
      ? [await loadWorkUnits(), await loadDepartments(), await this.recursiveDirectReportIds(user.employeeId, session)]
      : await Promise.all([loadWorkUnits(), loadDepartments(), this.recursiveDirectReportIds(user.employeeId)]);
    const departmentIds = [...new Set([...workUnitIds, ...functionalDepartmentIds])];
    return {
      fullAccess: false,
      employeeId: user.employeeId.toString(),
      homeDepartmentId: employee.departmentId.toString(),
      ...(employee.workUnitId
        ? { homeWorkUnitId: employee.workUnitId.toString() }
        : {}),
      managedRootDepartmentIds,
      departmentIds,
      workUnitIds,
      functionalDepartmentIds,
      ...(directReportEmployeeIds.length ? { directReportEmployeeIds } : {}),
    };
  }

  async employeeFilter(userId: string): Promise<QueryFilter<Employee>> {
    const scope = await this.resolve(userId, 'employee');
    if (scope.fullAccess) return {};
    const functionalDepartmentIds = scope.functionalDepartmentIds ?? [];
    const workUnitIds =
      scope.workUnitIds ?? (functionalDepartmentIds.length ? [] : scope.departmentIds);
    const directReportEmployeeIds = scope.directReportEmployeeIds ?? [];
    const clauses: QueryFilter<Employee>[] = [];
    if (workUnitIds.length) {
      clauses.push(
        { workUnitId: { $in: workUnitIds } },
        {
          workUnitId: { $exists: false },
          departmentId: { $in: workUnitIds },
        },
      );
    }
    if (functionalDepartmentIds.length) {
      clauses.push({ departmentId: { $in: functionalDepartmentIds } });
    }
    if (directReportEmployeeIds.length) {
      const visibleIds = scope.employeeId
        ? [...new Set([scope.employeeId, ...directReportEmployeeIds])]
        : directReportEmployeeIds;
      clauses.push({ _id: { $in: visibleIds } });
    }
    if (clauses.length) {
      if (scope.employeeId) {
        const homeUnitId = scope.homeWorkUnitId ?? scope.homeDepartmentId;
        const selfIncluded =
          (homeUnitId && workUnitIds.includes(homeUnitId))
          || (scope.homeDepartmentId && functionalDepartmentIds.includes(scope.homeDepartmentId))
          || directReportEmployeeIds.length > 0;
        if (!selfIncluded) {
          clauses.push({ _id: scope.employeeId });
        }
      }
      return { $or: clauses };
    }
    return scope.employeeId ? { _id: scope.employeeId } : { _id: { $in: [] } };
  }

  async canAccessEmployee(
    userId: string,
    employeeId: string,
  ): Promise<boolean> {
    const scope = await this.resolve(userId, 'employee');
    if (
      scope.fullAccess ||
      scope.employeeId === employeeId ||
      Boolean(scope.directReportEmployeeIds?.includes(employeeId))
    ) {
      return true;
    }
    const employee = await this.employees
      .findById(employeeId)
      .select({ departmentId: 1, workUnitId: 1 })
      .lean()
      .exec();
    if (!employee) return false;
    const functionalDepartmentIds = scope.functionalDepartmentIds ?? [];
    const workUnitIds =
      scope.workUnitIds ?? (functionalDepartmentIds.length ? [] : scope.departmentIds);
    return (
      scope.fullAccess ||
      workUnitIds.includes(
        (employee.workUnitId ?? employee.departmentId).toString(),
      ) ||
      functionalDepartmentIds.includes(employee.departmentId.toString())
    );
  }

  async managedRequestFilter(userId: string): Promise<Record<string, unknown>> {
    const scope = await this.resolve(userId, 'request');
    if (scope.fullAccess) return {};
    const functionalDepartmentIds = scope.functionalDepartmentIds ?? [];
    const workUnitIds =
      scope.workUnitIds ?? (functionalDepartmentIds.length ? [] : scope.departmentIds);
    const directReportEmployeeIds = scope.directReportEmployeeIds ?? [];
    const clauses: Record<string, unknown>[] = [];
    if (workUnitIds.length) {
      clauses.push(
        { 'requesterSnapshot.workUnitId': { $in: workUnitIds } },
        {
          'requesterSnapshot.workUnitId': { $exists: false },
          'requesterSnapshot.departmentId': { $in: workUnitIds },
        },
      );
    }
    if (functionalDepartmentIds.length) {
      clauses.push({
        'requesterSnapshot.departmentId': { $in: functionalDepartmentIds },
      });
    }
    if (directReportEmployeeIds.length) {
      clauses.push({
        requesterEmployeeId: { $in: directReportEmployeeIds },
      });
    }
    if (!clauses.length) {
      return { 'requesterSnapshot.departmentId': { $in: [] } };
    }
    return { $or: clauses };
  }

  async canAccessDepartment(
    userId: string,
    departmentId: string | Types.ObjectId,
    domain: ScopeDomain = 'department',
  ): Promise<boolean> {
    const scope = await this.resolve(userId, domain);
    return (
      scope.fullAccess || scope.departmentIds.includes(departmentId.toString())
    );
  }

  async canAccessRequest(
    userId: string,
    request: {
      requesterEmployeeId?: string | Types.ObjectId;
      requesterSnapshot: {
        departmentId?: string | Types.ObjectId;
        workUnitId?: string | Types.ObjectId;
      };
    },
    session?: ClientSession,
  ): Promise<boolean> {
    const scope = await this.resolve(userId, 'request', session);
    if (scope.fullAccess) return true;
    const functionalDepartmentIds = scope.functionalDepartmentIds ?? [];
    const workUnitIds =
      scope.workUnitIds ?? (functionalDepartmentIds.length ? [] : scope.departmentIds);
    const requesterWorkUnitId = request.requesterSnapshot.workUnitId?.toString();
    const requesterDepartmentId = request.requesterSnapshot.departmentId?.toString();
    const effectiveWorkUnitId = requesterWorkUnitId ?? requesterDepartmentId;
    if (
      workUnitIds.length &&
      effectiveWorkUnitId &&
      workUnitIds.includes(effectiveWorkUnitId)
    ) {
      return true;
    }
    if (
      functionalDepartmentIds.length &&
      requesterDepartmentId &&
      functionalDepartmentIds.includes(requesterDepartmentId)
    ) {
      return true;
    }
    const requesterEmployeeId = request.requesterEmployeeId?.toString();
    return Boolean(
      requesterEmployeeId &&
        scope.directReportEmployeeIds?.includes(requesterEmployeeId),
    );
  }

  async descendantUnitIds(rootId: string): Promise<string[]> {
    return this.descendantIds([rootId]);
  }

  private async recursiveDirectReportIds(
    rootEmployeeId: string | Types.ObjectId,
    session?: ClientSession,
  ): Promise<string[]> {
    if (typeof this.employees.find !== 'function') return [];
    const seen = new Set<string>([rootEmployeeId.toString()]);
    const result: string[] = [];
    let frontier = [rootEmployeeId.toString()];
    while (frontier.length) {
      const children = await queryWithSession(this.employees.find({ managerId: { $in: frontier }, isActive: true }), session)
        .select({ _id: 1 })
        .lean()
        .exec();
      const nextFrontier: string[] = [];
      for (const child of children) {
        const id = child._id.toString();
        if (!seen.has(id)) {
          seen.add(id);
          result.push(id);
          nextFrontier.push(id);
        }
      }
      frontier = nextFrontier;
    }
    return result;
  }

  private async descendantIds(rootIds: readonly string[], session?: ClientSession): Promise<string[]> {
    const result = new Set(rootIds);
    let frontier = [...rootIds];
    while (frontier.length) {
      const children = await queryWithSession(this.departments.find({ parentId: { $in: frontier } }), session)
        .select({ _id: 1 })
        .lean()
        .exec();
      frontier = children
        .map((child) => child._id.toString())
        .filter((id) => !result.has(id));
      for (const id of frontier) result.add(id);
    }
    return [...result];
  }
}
