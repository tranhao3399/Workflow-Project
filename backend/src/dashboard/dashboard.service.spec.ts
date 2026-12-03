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
import type { WorkspaceModule } from '../workspace-modules/schemas/workspace-module.schema.js';
import { DashboardService } from './dashboard.service.js';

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
    emptyModel<Employee>(),
    emptyModel<User>(),
    emptyModel<Department>(),
    emptyModel<Position>(),
    emptyModel<Request>(),
    emptyModel<ApprovalTask>(),
    emptyModel<FormDefinition>(),
    emptyModel<WorkflowDefinition>(),
    emptyModel<AuditLog>(),
    emptyModel<WorkspaceModule>(),
    {} as OrganizationScopeService,
  );
}

describe('DashboardService', () => {
  it('given no system permission, when requesting system view, then reject access', async () => {
    await expect(createService().getDashboard(user, [], 'SYSTEM'))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('given an employee with no special permissions, when loading without a view, then return an empty personal workspace safely', async () => {
    const result = await createService().getDashboard(user, []);

    expect(result.activeView).toBe('MY_WORK');
    expect(result.availableViews).toEqual(['MY_WORK']);
    expect(result.metrics).toHaveLength(4);
    expect(result.recentRequests).toEqual([]);
    expect(result.canApprove).toBe(false);
    expect(result.metrics.some((metric) => metric.label === 'Phiếu đang xử lý')).toBe(true);
  });

  it('given a pure admin without an employee record, when loading default dashboard, then MY_WORK is hidden, SYSTEM opens by default, request creation is disabled, and admin summaries are populated', async () => {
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
      emptyModel<WorkspaceModule>(),
      { employeeFilter: vi.fn().mockResolvedValue({}) } as unknown as OrganizationScopeService,
    );

    const result = await service.getDashboard(
      { ...user, role: 'ADMIN', roles: ['ADMIN'], employeeId: undefined },
      ['USER.VIEW', 'AUDIT_LOG.VIEW', 'WORKSPACE_MODULE.VIEW', 'EMPLOYEE.VIEW'],
    );

    expect(result.availableViews).toEqual(['HR', 'SYSTEM']);
    expect(result.activeView).toBe('SYSTEM');
    expect(result.hasPersonalSection).toBe(false);
    expect(result.canCreateRequest).toBe(false);
    expect(result.hrSummary).toEqual({ activeEmployees: 12, newEmployeesThisMonth: 12, unlinkedEmployees: 12 });
    expect(result.systemSummary).toEqual({
      canViewUsers: true,
      activeUsers: 4,
      unlinkedUsers: 4,
      canViewAudit: true,
      failedLogins24h: 0,
    });
    expect(auditFind).toHaveBeenCalledWith(
      expect.objectContaining({
        action: {
          $in: ['USER.LOGIN_FAILED', 'AUTH.LOGIN_FAILED', 'USER.ACCOUNT_LOCKED', 'USER.LOGIN_LOCKED'],
        },
        occurredAt: expect.objectContaining({ $gte: expect.any(Date) }),
      }),
    );
  });

  it('given failed login audit events without resolved user actor, when loading dashboard, then extract attempted account into target and actor', async () => {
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
      emptyModel<WorkspaceModule>(),
      {} as OrganizationScopeService,
    );

    const result = await service.getDashboard(
      { ...user, role: 'ADMIN', roles: ['ADMIN'], employeeId: undefined },
      ['USER.VIEW', 'AUDIT_LOG.VIEW'],
    );

    expect(result.systemSummary?.failedLogins24h).toBe(2);
    expect(result.securityEvents).toEqual([
      {
        id: 'evt-1',
        action: 'USER.LOGIN_FAILED',
        description: 'USER đăng nhập thất bại.',
        actor: 'unknown.staff@nexasport.vn',
        target: 'unknown.staff@nexasport.vn',
        outcome: 'FAILED',
        occurredAt,
      },
      {
        id: 'evt-2',
        action: 'USER.LOGIN_LOCKED',
        description: 'Tài khoản bị tạm khóa.',
        actor: 'Trần Bảo Long',
        target: 'long.tb@nexasport.vn',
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
      emptyModel<WorkspaceModule>(),
      { managedRequestFilter: vi.fn().mockResolvedValue({}) } as unknown as OrganizationScopeService,
    );

    const result = await service.getDashboard(
      user,
      ['REQUESTS.VIEW_ALL', 'FORM_BUILDER.VIEW', 'WORKFLOW_BUILDER.VIEW'],
    );

    expect(result.workflowGovernance).toEqual({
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
});
