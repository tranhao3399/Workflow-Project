import { ForbiddenException } from '@nestjs/common';
import type { Model } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import type { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import type { AuditLog } from '../audit-logs/schemas/audit-log.schema.js';
import type { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import type { Department } from '../departments/schemas/department.schema.js';
import type { Employee } from '../employees/schemas/employee.schema.js';
import type { FormDefinition } from '../form-definitions/schemas/form-definition.schema.js';
import type { Position } from '../positions/schemas/position.schema.js';
import type { Request } from '../requests/schemas/request.schema.js';
import type { User } from '../users/schemas/user.schema.js';
import type { SafeUser } from '../users/users.service.js';
import type { WorkflowDefinition } from '../workflow-definitions/schemas/workflow-definition.schema.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardQueryDto } from './dto/dashboard-query.dto.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

const enabledWorkspaceModules = () => ({ exists: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ _id: 'enabled' }) }) }) as never;

const emptyModel = <T>() => ({}) as Model<T>;

const user: SafeUser = {
  id: '507f1f77bcf86cd799439011',
  fullName: 'Nguyễn Minh Anh',
  email: 'minhanh@example.com',
  role: 'EMPLOYEE',
  roles: ['EMPLOYEE'],
  department: 'Kinh doanh',
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function createService() {
  return new DashboardService(
    enabledWorkspaceModules(),
    emptyModel<Employee>(),
    emptyModel<User>(),
    emptyModel<Department>(),
    emptyModel<Position>(),
    emptyModel<Request>(),
    emptyModel<ApprovalTask>(),
    emptyModel<FormDefinition>(),
    emptyModel<WorkflowDefinition>(),
    emptyModel<AuditLog>(),
    {} as OrganizationScopeService,
  );
}

describe('DashboardService', () => {
  it('given a dashboard request status filter, when validating query input, then accept supported statuses and reject unknown values', async () => {
    expect(await validate(plainToInstance(DashboardQueryDto, { requestStatus: 'APPROVED' }))).toEqual([]);
    expect(await validate(plainToInstance(DashboardQueryDto, { requestStatus: 'ALL' }))).toEqual([]);
    expect((await validate(plainToInstance(DashboardQueryDto, { requestStatus: 'UNKNOWN' }))).length).toBeGreaterThan(0);
  });
  it('given management of another department, when returning governance scope, then use the managed roots instead of the profile department', async () => {
    const query = <T>(value: T) => ({ select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) });
    const scope = {
      managedRequestFilter: vi.fn().mockResolvedValue({ requesterEmployeeId: { $in: ['report-1'] } }),
      resolve: vi.fn().mockResolvedValue({ fullAccess: false, managedRootDepartmentIds: ['purchasing'], departmentIds: ['purchasing', 'purchasing-child'], directReportEmployeeIds: ['report-1'] }),
    };
    const service = new DashboardService(
      enabledWorkspaceModules(),
      emptyModel<Employee>(), emptyModel<User>(),
      { find: vi.fn().mockReturnValue(query([{ _id: 'purchasing', name: 'Phòng Mua hàng' }])) } as unknown as Model<Department>,
      emptyModel<Position>(), { find: vi.fn().mockReturnValue(query([])) } as unknown as Model<Request>,
      emptyModel<ApprovalTask>(), emptyModel<FormDefinition>(), emptyModel<WorkflowDefinition>(), emptyModel<AuditLog>(), scope as unknown as OrganizationScopeService,
    );
    const result = await service.getDashboard({ ...user, department: 'Phòng khác', hasManagedScope: true }, []);
    expect(result.workflowGovernance?.scopeLabel).toBe('Phòng Mua hàng');
    expect(scope.resolve).toHaveBeenCalledWith(user.id, 'request');
    expect(scope.managedRequestFilter).toHaveBeenCalledWith(user.id);
  });
  it('given no system permission, when requesting system view, then reject access', async () => {
    await expect(createService().getDashboard(user, [], 'SYSTEM'))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('given only personal employee scope and employee view permission, omit HR statistics before querying employee counts', async () => {
    const scope = {
      resolve: vi.fn().mockResolvedValue({
        fullAccess: false, employeeId: user.id, managedRootDepartmentIds: [], departmentIds: [],
      }),
      employeeFilter: vi.fn(),
    };
    const service = new DashboardService(
      enabledWorkspaceModules(), emptyModel<Employee>(), emptyModel<User>(), emptyModel<Department>(),
      emptyModel<Position>(), emptyModel<Request>(), emptyModel<ApprovalTask>(), emptyModel<FormDefinition>(),
      emptyModel<WorkflowDefinition>(), emptyModel<AuditLog>(), scope as unknown as OrganizationScopeService,
    );
    const result = await service.getDashboard(user, ['EMPLOYEE.VIEW', 'WORKSPACE_MODULE.VIEW']);
    expect(result.hrSummary).toBeUndefined();
    expect(scope.employeeFilter).not.toHaveBeenCalled();
  });

  it.each(['MY_WORK', 'SYSTEM'] as const)('given a linked custom auditor opening %s, when loading the dashboard, then omit unused widget data and only prepare visible personal work', async (view) => {
    const query = <T>(value: T) => ({
      select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value),
    });
    const employees = {
      findById: vi.fn().mockReturnValue(query({ departmentId: user.id, positionId: user.id })),
      find: vi.fn(), countDocuments: vi.fn(),
    };
    const departments = { find: vi.fn() };
    const positions = { findById: vi.fn().mockReturnValue(query({ code: 'REVIEW' })), find: vi.fn() };
    const requests = { countDocuments: vi.fn().mockReturnValue(query(0)), aggregate: vi.fn().mockReturnValue(query([])) };
    const workflows = { distinct: vi.fn().mockReturnValue(query([])) };
    const audit = { countDocuments: vi.fn().mockReturnValue(query(0)), find: vi.fn().mockReturnValue(query([])) };
    const service = new DashboardService(
      enabledWorkspaceModules(),
      employees as never, emptyModel<User>(), departments as never, positions as never,
      requests as never, emptyModel<ApprovalTask>(), emptyModel<FormDefinition>(), workflows as never,
      audit as never, {} as OrganizationScopeService,
    );
    const result = await service.getDashboard({ ...user, role: 'CUSTOM', roles: ['CUSTOM'], employeeId: user.id }, ['AUDIT_LOG.VIEW'], view);

    expect(result.activeView).toBe(view);
    expect(result.hasPersonalSection).toBe(view !== 'SYSTEM');
    expect(employees.find).not.toHaveBeenCalled();
    expect(employees.countDocuments).not.toHaveBeenCalled();
    expect(departments.find).not.toHaveBeenCalled();
    expect(positions.find).not.toHaveBeenCalled();
    for (const property of ['availableViews', 'scopeLabel', 'directReports', 'directReportsTotal', 'recentEmployees', 'workspaceModules', 'analytics']) {
      expect(result).not.toHaveProperty(property);
    }
    if (view === 'SYSTEM') {
      expect(employees.findById).not.toHaveBeenCalled();
      expect(positions.findById).not.toHaveBeenCalled();
      expect(requests.countDocuments).not.toHaveBeenCalled();
      expect(requests.aggregate).not.toHaveBeenCalled();
      expect(workflows.distinct).not.toHaveBeenCalled();
      expect(result.metrics).toEqual([]);
      expect(result.recentRequests).toEqual([]);
      expect(result.approvalQueue).toEqual([]);
      expect(result.quickForms).toEqual([]);
    } else {
      expect(employees.findById).toHaveBeenCalledOnce();
      expect(requests.countDocuments).toHaveBeenCalledTimes(4);
      expect(result.metrics).toHaveLength(4);
    }
    expect(result.systemSummary).toMatchObject({ canViewAudit: true, failedLogins24h: 0 });
  });

  it('given an employee with no special permissions, when loading without a view, then return an empty personal workspace safely', async () => {
    const result = await createService().getDashboard(user, []);

    expect(result.activeView).toBe('MY_WORK');
    expect(result).not.toHaveProperty('availableViews');
    expect(result.metrics).toHaveLength(4);
    expect(result.recentRequests).toEqual([]);
    expect(result.canApprove).toBe(false);
    expect(result.metrics.map((metric) => metric.label)).toEqual(['Cần bổ sung', 'Đang xử lý', 'Bản nháp', 'Đã phê duyệt']);
  });

  it('given a custom role with administrative view permissions and no employee record, when loading dashboard, then SYSTEM opens and summaries follow permissions', async () => {
    const emptyQuery = <T>(value: T) => {
      const chain = {
        select: vi.fn(),
        sort: vi.fn(),
        limit: vi.fn(),
        lean: vi.fn(),
        exec: vi.fn().mockResolvedValue(value),
      };
      chain.select.mockReturnValue(chain);
      chain.sort.mockReturnValue(chain);
      chain.limit.mockReturnValue(chain);
      chain.lean.mockReturnValue(chain);
      return chain;
    };
    const auditFind = vi.fn().mockReturnValue(emptyQuery([]));
    const service = new DashboardService(
      enabledWorkspaceModules(),
      { countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(12) }) } as unknown as Model<Employee>,
      {
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(4) }),
        distinct: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
      } as unknown as Model<User>,
      emptyModel<Department>(),
      emptyModel<Position>(),
      emptyModel<Request>(),
      emptyModel<ApprovalTask>(),
      emptyModel<FormDefinition>(),
      emptyModel<WorkflowDefinition>(),
      {
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
        find: auditFind,
      } as unknown as Model<AuditLog>,
      { employeeFilter: vi.fn().mockResolvedValue({}), resolve: vi.fn().mockResolvedValue({ fullAccess: true }) } as unknown as OrganizationScopeService,
    );

    const result = await service.getDashboard(
      { ...user, role: 'CUSTOM_GOVERNANCE', roles: ['CUSTOM_GOVERNANCE'], employeeId: undefined },
      ['USER.VIEW', 'ROLE.VIEW', 'AUDIT_LOG.VIEW', 'WORKSPACE_MODULE.VIEW', 'EMPLOYEE.VIEW'],
    );

    expect(result).not.toHaveProperty('availableViews');
    expect(result.activeView).toBe('SYSTEM');
    expect(result.hasPersonalSection).toBe(false);
    expect(result.canCreateRequest).toBe(false);
    expect(result.hrSummary).toEqual({ activeEmployees: 12, activeDepartments: 0, activePositions: 0 });
    expect(result.systemSummary).toEqual({
      canViewUsers: true,
      activeUsers: 4,
      canViewRoles: true,
      activeRoles: 0,
      canViewAudit: true,
      failedLogins24h: 0,
    });
    expect(auditFind).toHaveBeenCalledWith(expect.objectContaining({ $or: expect.any(Array) }));
    expect(auditFind).toHaveBeenCalledOnce();
    expect(result).not.toHaveProperty('securityEvents');
  });

  it('given anonymous login audit events, when loading dashboard, then keep the attempted account as target without inventing the performer', async () => {
    const occurredAt = new Date('2026-11-26T08:46:00.000Z');
    const queryChain = <T>(value: T) => {
      const chain = {
        select: vi.fn(),
        sort: vi.fn(),
        limit: vi.fn(),
        lean: vi.fn(),
        exec: vi.fn().mockResolvedValue(value),
      };
      chain.select.mockReturnValue(chain);
      chain.sort.mockReturnValue(chain);
      chain.limit.mockReturnValue(chain);
      chain.lean.mockReturnValue(chain);
      return chain;
    };
    const service = new DashboardService(
      enabledWorkspaceModules(),
      emptyModel<Employee>(),
      { countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(3) }) } as unknown as Model<User>,
      emptyModel<Department>(),
      emptyModel<Position>(),
      emptyModel<Request>(),
      emptyModel<ApprovalTask>(),
      emptyModel<FormDefinition>(),
      emptyModel<WorkflowDefinition>(),
      {
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(2) }),
        find: vi.fn().mockReturnValue(
          queryChain([
            {
              _id: 'evt-1',
              action: 'USER.LOGIN_FAILED',
              description: 'USER đăng nhập thất bại.',
              actor: { rolesAtTime: [] },
              resource: { type: 'AUTH_SESSION', code: 'unknown.staff@nexasport.vn' },
              metadata: { attemptedEmail: 'unknown.staff@nexasport.vn' },
              outcome: 'FAILED',
              occurredAt,
            },
            {
              _id: 'evt-2',
              action: 'USER.LOGIN_LOCKED',
              description: 'Tài khoản bị tạm khóa.',
              actor: { fullName: 'Trần Bảo Long', email: 'long.tb@nexasport.vn', rolesAtTime: ['EMPLOYEE'] },
              resource: { type: 'USER', code: 'long.tb@nexasport.vn' },
              outcome: 'FAILED',
              occurredAt,
            },
          ]),
        ),
      } as unknown as Model<AuditLog>,
      {} as OrganizationScopeService,
    );

    const result = await service.getDashboard(
      { ...user, role: 'ADMIN', roles: ['ADMIN'], employeeId: undefined },
      ['USER.VIEW', 'AUDIT_LOG.VIEW'],
    );

    expect(result.systemSummary?.failedLogins24h).toBe(2);
    expect(result.recentAuditEvents).toEqual([
      {
        id: 'evt-1',
        action: 'USER.LOGIN_FAILED',
        description: 'USER đăng nhập thất bại.',
        actor: 'Chưa xác định người thực hiện',
        actorDetails: {},
        target: 'unknown.staff@nexasport.vn',
        resourceType: 'AUTH_SESSION',
        resourceCode: 'unknown.staff@nexasport.vn',
        outcome: 'FAILED',
        occurredAt,
      },
      {
        id: 'evt-2',
        action: 'USER.LOGIN_LOCKED',
        description: 'Tài khoản bị tạm khóa.',
        actor: 'Trần Bảo Long',
        actorDetails: { fullName: 'Trần Bảo Long', email: 'long.tb@nexasport.vn' },
        target: 'long.tb@nexasport.vn',
        resourceType: 'USER',
        resourceCode: 'long.tb@nexasport.vn',
        outcome: 'FAILED',
        occurredAt,
      },
    ]);
  });

  it('given workflow governance permissions, when loading dashboard, then running requests, SLA overdue count, forms and workflows are returned', async () => {
    const selectQuery = <T>(value: T) => ({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(value) }),
      }),
    });
    const service = new DashboardService(
      enabledWorkspaceModules(),
      emptyModel<Employee>(),
      emptyModel<User>(),
      emptyModel<Department>(),
      emptyModel<Position>(),
      {
        find: vi.fn().mockReturnValue(selectQuery([{ _id: 'req-1' }, { _id: 'req-2' }])),
      } as unknown as Model<Request>,
      {
        distinct: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(['req-1']) }),
      } as unknown as Model<ApprovalTask>,
      {
        countDocuments: vi
          .fn()
          .mockReturnValueOnce({ exec: vi.fn().mockResolvedValue(5) })
          .mockReturnValueOnce({ exec: vi.fn().mockResolvedValue(2) }),
      } as unknown as Model<FormDefinition>,
      {
        countDocuments: vi
          .fn()
          .mockReturnValueOnce({ exec: vi.fn().mockResolvedValue(4) })
          .mockReturnValueOnce({ exec: vi.fn().mockResolvedValue(1) }),
      } as unknown as Model<WorkflowDefinition>,
      emptyModel<AuditLog>(),
      { managedRequestFilter: vi.fn().mockResolvedValue({}) } as unknown as OrganizationScopeService,
    );

    const result = await service.getDashboard(
      user,
      ['REQUESTS.VIEW_ALL', 'FORM_BUILDER.VIEW', 'WORKFLOW_BUILDER.VIEW'],
    );

    expect(result.workflowGovernance).toEqual({
      scopeLabel: 'Toàn hệ thống',
      canViewRequests: true,
      runningRequests: 2,
      overdueSlaRequests: 1,
      canViewForms: true,
      publishedForms: 5,
      draftForms: 2,
      canViewWorkflows: true,
      publishedWorkflows: 4,
      draftWorkflows: 1,
    });
  });

  it('given managed scope and employee view permission, when loading dashboard, then governance uses permissions regardless of role name', async () => {
    const emptyListChain = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
    };
    const service = new DashboardService(
      enabledWorkspaceModules(),
      {
        findById: vi.fn().mockReturnValue({ select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(null) }) }),
        find: vi.fn().mockReturnValue(emptyListChain),
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
        distinct: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
      } as unknown as Model<Employee>,
      emptyModel<User>(),
      emptyModel<Department>(),
      emptyModel<Position>(),
      {
        find: vi.fn().mockReturnValue(emptyListChain),
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
      } as unknown as Model<Request>,
      {
        find: vi.fn().mockReturnValue(emptyListChain),
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
      } as unknown as Model<ApprovalTask>,
      emptyModel<FormDefinition>(),
      { distinct: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }) } as unknown as Model<WorkflowDefinition>,
      emptyModel<AuditLog>(),
      {
        managedRequestFilter: vi.fn().mockResolvedValue({}),
        employeeFilter: vi.fn().mockResolvedValue({}),
        resolve: vi.fn().mockResolvedValue({ fullAccess: false, departmentIds: [], directReportEmployeeIds: ['report-1'] }),
      } as unknown as OrganizationScopeService,
    );

    const managerDashboard = await service.getDashboard(
      { ...user, role: 'MANAGER', roles: ['MANAGER'], employeeId: '507f1f77bcf86cd799439022', hasManagedScope: true },
      ['EMPLOYEE.VIEW', 'APPROVALS.HANDLE'],
    );
    const accountantDashboard = await service.getDashboard(
      { ...user, role: 'ACCOUNTANT', roles: ['ACCOUNTANT'], employeeId: '507f1f77bcf86cd799439023', hasManagedScope: false },
      ['APPROVALS.HANDLE'],
    );

    expect(managerDashboard.workflowGovernance).toMatchObject({ canViewRequests: true, runningRequests: 0 });
    expect(managerDashboard.hrSummary).toMatchObject({ activeEmployees: 0, activePositions: 0 });
    expect(managerDashboard.systemSummary).toBeUndefined();
    expect(managerDashboard.metrics.map((m) => m.label)).toEqual([
      'Chờ tôi duyệt',
      'Quá hạn xử lý',
      'Phiếu của tôi đang xử lý',
      'Phiếu của tôi cần bổ sung',
    ]);
    expect(accountantDashboard.workflowGovernance).toBeUndefined();
    expect(accountantDashboard.hrSummary).toBeUndefined();
    expect(accountantDashboard.systemSummary).toBeUndefined();
  });

  it('given DIRECTOR role, when loading dashboard, then workflowGovernance and hrSummary appear without systemSummary', async () => {
    const emptyListChain = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
    };
    const service = new DashboardService(
      enabledWorkspaceModules(),
      {
        findById: vi.fn().mockReturnValue({ select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(null) }) }),
        find: vi.fn().mockReturnValue(emptyListChain),
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(25) }),
      } as unknown as Model<Employee>,
      emptyModel<User>(),
      { countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(8) }) } as unknown as Model<Department>,
      { countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(6) }) } as unknown as Model<Position>,
      {
        find: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({ lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }) }),
          sort: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
        }),
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
      } as unknown as Model<Request>,
      {
        find: vi.fn().mockReturnValue(emptyListChain),
        countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
        distinct: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
      } as unknown as Model<ApprovalTask>,
      emptyModel<FormDefinition>(),
      { distinct: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }) } as unknown as Model<WorkflowDefinition>,
      emptyModel<AuditLog>(),
      {
        employeeFilter: vi.fn().mockResolvedValue({}),
        resolve: vi.fn().mockResolvedValue({ fullAccess: true }),
        managedRequestFilter: vi.fn().mockResolvedValue({}),
      } as unknown as OrganizationScopeService,
    );

    const directorDashboard = await service.getDashboard(
      { ...user, role: 'DIRECTOR', roles: ['DIRECTOR'], employeeId: '507f1f77bcf86cd799439024', hasManagedScope: true },
      ['EMPLOYEE.VIEW', 'DEPARTMENT.VIEW', 'JOB_TITLE.VIEW', 'APPROVALS.HANDLE'],
    );

    expect(directorDashboard.workflowGovernance).toEqual({
      scopeLabel: 'Toàn hệ thống',
      canViewRequests: true,
      runningRequests: 0,
      overdueSlaRequests: 0,
      canViewForms: false,
      publishedForms: 0,
      draftForms: 0,
      canViewWorkflows: false,
      publishedWorkflows: 0,
      draftWorkflows: 0,
    });
    expect(directorDashboard.hrSummary).toEqual({
      activeEmployees: 25,
      activeDepartments: 8,
      activePositions: 6,
    });
    expect(directorDashboard.systemSummary).toBeUndefined();
    expect(directorDashboard.recentAuditEvents).toEqual([]);
  });
});
