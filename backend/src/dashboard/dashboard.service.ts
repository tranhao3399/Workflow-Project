import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type QueryFilter } from 'mongoose';
import { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import { AuditLog } from '../audit-logs/schemas/audit-log.schema.js';
import { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import { Department } from '../departments/schemas/department.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { FormDefinition } from '../form-definitions/schemas/form-definition.schema.js';
import { Position } from '../positions/schemas/position.schema.js';
import { Request } from '../requests/schemas/request.schema.js';
import { APPROVAL_HANDLE_PERMISSION } from '../roles/permission-registry.js';
import {
  type ApprovalStepProgress,
  findWorkflowSnapshotStep,
  loadApprovalProgressMap,
  resolveRequestDisplayStatus,
} from '../requests/workflow-snapshot-step.helper.js';
import { User } from '../users/schemas/user.schema.js';
import type { SafeUser } from '../users/users.service.js';
import {
  buildDepartmentAncestorMap,
  canActorAccessForm,
  type FormAccessActorProfile,
} from '../requests/form-access-scope.helper.js';
import { WorkflowDefinition } from '../workflow-definitions/schemas/workflow-definition.schema.js';
import { WorkspaceModule } from '../workspace-modules/schemas/workspace-module.schema.js';
import type { DashboardView } from './dto/dashboard-query.dto.js';

type DashboardTone = 'neutral' | 'warning' | 'success' | 'danger';

export interface DashboardMetric {
  key: string;
  label: string;
  value: number;
  description: string;
  tone: DashboardTone;
  target?: string;
  filter?: Record<string, string>;
}

export interface DashboardWorkflowGovernance {
  canViewRequests: boolean;
  runningRequests: number;
  overdueSlaRequests: number;
  canViewForms: boolean;
  publishedForms: number;
  draftForms: number;
  canViewWorkflows: boolean;
  publishedWorkflows: number;
  draftWorkflows: number;
}

export interface DashboardHrSummary {
  activeEmployees: number;
  newEmployeesThisMonth: number;
  unlinkedEmployees: number;
}

export interface DashboardSystemSummary {
  canViewUsers: boolean;
  activeUsers: number;
  unlinkedUsers: number;
  canViewAudit: boolean;
  failedLogins24h: number;
}

const securityAlertActions = [
  'USER.LOGIN_FAILED',
  'AUTH.LOGIN_FAILED',
  'USER.ACCOUNT_LOCKED',
  'USER.LOGIN_LOCKED',
] as const;

const readNonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;

const hasAnyPermission = (
  permissions: ReadonlySet<string>,
  expected: readonly string[],
) => expected.some((permission) => permissions.has(permission));

@Injectable()
export class DashboardService {
  constructor(
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Department.name) private readonly departments: Model<Department>,
    @InjectModel(Position.name) private readonly positions: Model<Position>,
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    @InjectModel(ApprovalTask.name) private readonly approvalTasks: Model<ApprovalTask>,
    @InjectModel(FormDefinition.name) private readonly forms: Model<FormDefinition>,
    @InjectModel(WorkflowDefinition.name) private readonly workflows: Model<WorkflowDefinition>,
    @InjectModel(AuditLog.name) private readonly auditLogs: Model<AuditLog>,
    @InjectModel(WorkspaceModule.name) private readonly workspaceModules: Model<WorkspaceModule>,
    private readonly organizationScope: OrganizationScopeService,
  ) {}

  async getDashboard(
    user: SafeUser,
    permissionKeys: readonly string[],
    requestedView?: DashboardView,
  ) {
    const permissions = new Set(permissionKeys);
    const availableViews = this.availableViews(user, permissions);
    const defaultView = availableViews.includes('SYSTEM') ? 'SYSTEM' : availableViews[0];
    const activeView = requestedView ?? defaultView;
    if (!availableViews.includes(activeView)) {
      throw new ForbiddenException('Bạn không có quyền xem góc nhìn dashboard này.');
    }

    const linkedEmployee = user.employeeId
      ? await this.employees
          .findById(user.employeeId)
          .select({ annualLeaveDays: 1, departmentId: 1, workUnitId: 1, positionId: 1 })
          .lean()
          .exec()
      : null;
    const linkedPosition =
      linkedEmployee?.positionId && typeof this.positions?.findById === 'function'
        ? await this.positions.findById(linkedEmployee.positionId).select({ code: 1 }).lean().exec()
        : null;
    const actorScopeProfile: FormAccessActorProfile | undefined = linkedEmployee
      ? {
          departmentId: linkedEmployee.departmentId,
          workUnitId: linkedEmployee.workUnitId,
          positionId: linkedEmployee.positionId,
          ...(linkedPosition?.code ? { positionCode: linkedPosition.code } : {}),
        }
      : undefined;

    const hasPersonalSection =
      Boolean(user.employeeId) || availableViews.includes('MY_WORK');

    const [personal, governance] = await Promise.all([
      hasPersonalSection
        ? this.myWorkDashboard(user, permissions, actorScopeProfile)
        : Promise.resolve({
            scopeLabel: 'Toàn hệ thống',
            metrics: [] as DashboardMetric[],
            recentRequests: [],
            approvalQueue: [],
            quickForms: [],
            directReports: [],
            directReportsTotal: 0,
            recentEmployees: [],
            securityEvents: [],
            workspaceModules: [],
            analytics: [],
          }),
      this.governanceSections(user, permissions),
    ]);

    return {
      profile: {
        fullName: user.fullName,
        position: user.position,
        department: user.department,
        employeeCode: user.employeeCode,
        ...(typeof linkedEmployee?.annualLeaveDays === 'number'
          ? { annualLeaveDays: linkedEmployee.annualLeaveDays }
          : {}),
      },
      availableViews,
      activeView,
      hasPersonalSection,
      canCreateRequest: Boolean(user.employeeId),
      canApprove: Boolean(user.employeeId && permissions.has(APPROVAL_HANDLE_PERMISSION)),
      ...personal,
      ...governance,
      recentEmployees: [],
      workspaceModules: [],
      analytics: [],
    };
  }

  private availableViews(
    user: SafeUser,
    permissions: ReadonlySet<string>,
  ): DashboardView[] {
    const views: DashboardView[] = [];
    if (user.employeeId) {
      views.push('MY_WORK');
    }
    if (
      Boolean(user.hasManagedScope) ||
      hasAnyPermission(permissions, [
        'EMPLOYEE.VIEW',
        'DEPARTMENT.VIEW',
        'JOB_TITLE.VIEW',
        'REQUESTS.VIEW_ALL',
      ])
    ) {
      views.push('HR');
    }
    if (
      hasAnyPermission(permissions, [
        'USER.VIEW',
        'AUDIT_LOG.VIEW',
        'WORKSPACE_MODULE.VIEW',
      ])
    ) {
      views.push('SYSTEM');
    }
    return views.length ? views : ['MY_WORK'];
  }

  private async myWorkDashboard(
    user: SafeUser,
    permissions: ReadonlySet<string>,
    actorProfile?: FormAccessActorProfile,
  ) {
    const userObjectId = new Types.ObjectId(user.id);
    const canViewOwnRequests = Boolean(user.employeeId);
    const canViewApprovals = Boolean(user.employeeId && permissions.has(APPROVAL_HANDLE_PERMISSION));
    const now = new Date();
    const requestFilter = { requesterUserId: userObjectId };

    const [
      pendingApprovals,
      overdueApprovals,
      inProgressRequests,
      approvedRequests,
      revisionRequests,
      rejectedRequests,
      draftRequests,
      recentRequests,
      approvalRows,
      quickForms,
      directReports,
      directReportsTotal,
    ] = await Promise.all([
      canViewApprovals
        ? this.approvalTasks.countDocuments({ assigneeUserId: userObjectId, status: 'PENDING' }).exec()
        : 0,
      canViewApprovals
        ? this.approvalTasks.countDocuments({ assigneeUserId: userObjectId, status: 'PENDING', dueAt: { $lt: now } }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...requestFilter, status: 'IN_PROGRESS' }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...requestFilter, status: 'APPROVED' }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...requestFilter, status: 'REVISION_REQUESTED' }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...requestFilter, status: 'REJECTED' }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...requestFilter, status: 'DRAFT' }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.find(requestFilter).sort({ updatedAt: -1 }).limit(5).lean().exec()
        : [],
      canViewApprovals
        ? this.approvalTasks
            .find({ assigneeUserId: userObjectId, status: 'PENDING' })
            .sort({ dueAt: 1, assignedAt: 1 })
            .limit(5)
            .lean()
            .exec()
        : [],
      canViewOwnRequests ? this.quickForms(actorProfile) : [],
      user.employeeId
        ? this.employees
            .find({ managerId: new Types.ObjectId(user.employeeId), isActive: true })
            .select({ employeeCode: 1, fullName: 1, departmentId: 1, positionId: 1, employmentType: 1, isActive: 1 })
            .sort({ fullName: 1 })
            .limit(3)
            .lean()
            .exec()
        : [],
      user.employeeId
        ? this.employees.countDocuments({ managerId: new Types.ObjectId(user.employeeId), isActive: true }).exec()
        : 0,
    ]);

    const approvalRequestIds = approvalRows.map((task) => task.requestId);
    const [approvalRequests, recentProgress] = await Promise.all([
      approvalRequestIds.length
        ? this.requests.find({ _id: { $in: approvalRequestIds } }).lean().exec()
        : Promise.resolve([]),
      loadApprovalProgressMap(this.approvalTasks, recentRequests),
    ]);
    const approvalRequestById = new Map(
      approvalRequests.map((request) => [request._id.toString(), request]),
    );

    const attentionStatus =
      revisionRequests > 0 || rejectedRequests === 0 ? 'REVISION_REQUESTED' : 'REJECTED';

    const metrics: DashboardMetric[] = canViewApprovals
      ? [
          {
            key: 'pending-approvals',
            label: 'Chờ tôi duyệt',
            value: pendingApprovals,
            description: 'Công việc cần bạn quyết định.',
            tone: pendingApprovals ? 'warning' : 'neutral',
            target: 'approval-inbox',
            filter: { scope: 'pending' },
          },
          {
            key: 'overdue-approvals',
            label: 'Quá hạn xử lý',
            value: overdueApprovals,
            description: 'Công việc quá hạn vẫn đang chờ xử lý.',
            tone: overdueApprovals ? 'danger' : 'neutral',
            target: 'approval-inbox',
            filter: { scope: 'pending', overdue: 'true' },
          },
          {
            key: 'in-progress-requests',
            label: 'Phiếu đang xử lý',
            value: inProgressRequests,
            description: 'Phiếu của bạn đang chạy quy trình.',
            tone: 'neutral',
            target: 'my-requests',
            filter: { status: 'IN_PROGRESS' },
          },
          {
            key: 'revision-requests',
            label: 'Cần bổ sung',
            value: revisionRequests,
            description: 'Phiếu cần bạn cập nhật thêm thông tin.',
            tone: revisionRequests ? 'warning' : 'neutral',
            target: 'my-requests',
            filter: { status: 'REVISION_REQUESTED' },
          },
        ]
      : [
          {
            key: 'in-progress-requests',
            label: 'Phiếu đang xử lý',
            value: inProgressRequests,
            description: 'Phiếu của bạn đang chạy quy trình.',
            tone: inProgressRequests ? 'warning' : 'neutral',
            target: 'my-requests',
            filter: { status: 'IN_PROGRESS' },
          },
          {
            key: 'approved-requests',
            label: 'Đã được phê duyệt',
            value: approvedRequests,
            description: 'Phiếu đã hoàn tất phê duyệt.',
            tone: 'success',
            target: 'my-requests',
            filter: { status: 'APPROVED' },
          },
          {
            key: 'attention-requests',
            label: 'Cần lưu ý',
            value: revisionRequests + rejectedRequests,
            description: 'Phiếu cần bổ sung hoặc đã bị từ chối.',
            tone: revisionRequests + rejectedRequests ? 'danger' : 'neutral',
            target: 'my-requests',
            filter: { status: attentionStatus },
          },
          {
            key: 'draft-requests',
            label: 'Bản nháp',
            value: draftRequests,
            description: 'Phiếu chưa gửi đang chờ hoàn thiện.',
            tone: 'neutral',
            target: 'my-requests',
            filter: { status: 'DRAFT' },
          },
        ];

    return {
      scopeLabel: 'Dữ liệu cá nhân',
      metrics,
      recentRequests: recentRequests.map((request) => (
        this.requestItem(request, recentProgress.get(request._id.toString()))
      )),
      approvalQueue: approvalRows.flatMap((task) => {
        const request = approvalRequestById.get(task.requestId.toString());
        if (!request) return [];
        return [{
          id: task._id.toString(),
          requestId: request._id.toString(),
          requestNo: request.requestNo,
          title: request.title,
          requester: request.requesterSnapshot.fullName,
          department: request.requesterSnapshot.departmentName,
          stepName: task.stepNameSnapshot,
          assignedAt: task.assignedAt,
          dueAt: task.dueAt,
          isOverdue: Boolean(task.dueAt && task.dueAt < now),
        }];
      }),
      quickForms,
      directReports: await this.employeeItems(directReports),
      directReportsTotal,
      recentEmployees: [],
      securityEvents: [],
      workspaceModules: [],
      analytics: [],
    };
  }

  private async governanceSections(
    user: SafeUser,
    permissions: ReadonlySet<string>,
  ): Promise<{
    workflowGovernance?: DashboardWorkflowGovernance;
    hrSummary?: DashboardHrSummary;
    systemSummary?: DashboardSystemSummary;
    securityEvents: Array<{
      id: string;
      action: string;
      description: string;
      actor: string;
      target?: string;
      outcome: string;
      occurredAt: Date;
    }>;
  }> {
    const canViewManagedRequests =
      Boolean(user.hasManagedScope) || permissions.has('REQUESTS.VIEW_ALL');
    const canViewForms = permissions.has('FORM_BUILDER.VIEW');
    const canViewWorkflows = permissions.has('WORKFLOW_BUILDER.VIEW');
    const hasWorkflowGovernance =
      canViewManagedRequests || canViewForms || canViewWorkflows;
    const canViewEmployees = permissions.has('EMPLOYEE.VIEW');
    const canViewUsers = permissions.has('USER.VIEW');
    const canViewAudit = permissions.has('AUDIT_LOG.VIEW');

    const [workflowGovernance, hrSummary, systemResult] = await Promise.all([
      hasWorkflowGovernance
        ? this.workflowGovernanceSection(
            user.id,
            canViewManagedRequests,
            canViewForms,
            canViewWorkflows,
          )
        : Promise.resolve(undefined),
      canViewEmployees ? this.hrSummarySection(user.id) : Promise.resolve(undefined),
      canViewUsers || canViewAudit
        ? this.systemSummarySection(canViewUsers, canViewAudit)
        : Promise.resolve({ systemSummary: undefined, securityEvents: [] }),
    ]);

    return {
      ...(workflowGovernance ? { workflowGovernance } : {}),
      ...(hrSummary ? { hrSummary } : {}),
      ...(systemResult.systemSummary ? { systemSummary: systemResult.systemSummary } : {}),
      securityEvents: systemResult.securityEvents,
    };
  }

  private async workflowGovernanceSection(
    userId: string,
    canViewRequests: boolean,
    canViewForms: boolean,
    canViewWorkflows: boolean,
  ): Promise<DashboardWorkflowGovernance> {
    const now = new Date();
    const managedRequestFilter = canViewRequests
      ? await this.organizationScope.managedRequestFilter(userId)
      : { _id: { $in: [] } };

    const [
      inProgressRequestRows,
      publishedForms,
      draftForms,
      publishedWorkflows,
      draftWorkflows,
    ] = await Promise.all([
      canViewRequests
        ? this.requests
            .find({ $and: [managedRequestFilter, { status: 'IN_PROGRESS' }] })
            .select({ _id: 1 })
            .lean()
            .exec()
        : Promise.resolve([]),
      canViewForms ? this.forms.countDocuments({ status: 'PUBLISHED' }).exec() : 0,
      canViewForms ? this.forms.countDocuments({ status: 'DRAFT' }).exec() : 0,
      canViewWorkflows ? this.workflows.countDocuments({ status: 'PUBLISHED' }).exec() : 0,
      canViewWorkflows ? this.workflows.countDocuments({ status: 'DRAFT' }).exec() : 0,
    ]);

    const inProgressIds = inProgressRequestRows.map((row) => row._id);
    const overdueRequestIds =
      canViewRequests && inProgressIds.length
        ? await this.approvalTasks
            .distinct('requestId', {
              requestId: { $in: inProgressIds },
              status: 'PENDING',
              dueAt: { $lt: now },
            })
            .exec()
        : [];

    return {
      canViewRequests,
      runningRequests: inProgressIds.length,
      overdueSlaRequests: overdueRequestIds.length,
      canViewForms,
      publishedForms,
      draftForms,
      canViewWorkflows,
      publishedWorkflows,
      draftWorkflows,
    };
  }

  private async hrSummarySection(userId: string): Promise<DashboardHrSummary> {
    const employeeScope = await this.organizationScope.employeeFilter(userId);
    const activeEmployeeFilter: QueryFilter<Employee> = {
      $and: [employeeScope, { isActive: true }],
    };
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const linkedEmployeeIds = await this.users
      .distinct('employeeId', { employeeId: { $exists: true, $ne: null } })
      .exec();

    const [activeEmployees, newEmployeesThisMonth, unlinkedEmployees] =
      await Promise.all([
        this.employees.countDocuments(activeEmployeeFilter).exec(),
        this.employees
          .countDocuments({
            $and: [activeEmployeeFilter, { hiredAt: { $gte: startOfMonth } }],
          })
          .exec(),
        this.employees
          .countDocuments({
            $and: [activeEmployeeFilter, { _id: { $nin: linkedEmployeeIds } }],
          })
          .exec(),
      ]);

    return {
      activeEmployees,
      newEmployeesThisMonth,
      unlinkedEmployees,
    };
  }

  private async systemSummarySection(
    canViewUsers: boolean,
    canViewAudit: boolean,
  ) {
    const since24Hours = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const since7Days = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [activeUsers, unlinkedUsers, failedLogins24h, rawSecurityEvents] =
      await Promise.all([
        canViewUsers ? this.users.countDocuments({ isActive: true }).exec() : 0,
        canViewUsers
          ? this.users
              .countDocuments({
                isActive: true,
                $or: [{ employeeId: { $exists: false } }, { employeeId: null }],
              })
              .exec()
          : 0,
        canViewAudit
          ? this.auditLogs
              .countDocuments({
                action: { $in: ['USER.LOGIN_FAILED', 'AUTH.LOGIN_FAILED'] },
                occurredAt: { $gte: since24Hours },
              })
              .exec()
          : 0,
        canViewAudit
          ? this.auditLogs
              .find({
                action: { $in: [...securityAlertActions] },
                occurredAt: { $gte: since7Days },
              })
              .sort({ occurredAt: -1 })
              .limit(5)
              .lean()
              .exec()
          : [],
      ]);

    return {
      systemSummary: {
        canViewUsers,
        activeUsers,
        unlinkedUsers,
        canViewAudit,
        failedLogins24h,
      },
      securityEvents: rawSecurityEvents.map((event) => {
        const actorName = readNonEmptyString(event.actor?.fullName);
        const target =
          readNonEmptyString(event.metadata?.attemptedEmail) ??
          readNonEmptyString(event.metadata?.email) ??
          readNonEmptyString(event.metadata?.username) ??
          readNonEmptyString(event.resource?.code) ??
          readNonEmptyString(event.actor?.email);

        return {
          id: event._id.toString(),
          action: event.action,
          description: event.description,
          actor: actorName ?? target ?? 'Không rõ tài khoản',
          ...(target ? { target } : {}),
          outcome: event.outcome,
          occurredAt: event.occurredAt,
        };
      }),
    };
  }

  private async quickForms(actorProfile?: FormAccessActorProfile) {
    const formIds = await this.workflows.distinct('formDefinitionId', { status: 'PUBLISHED' }).exec();
    if (!formIds.length) return [];
    const forms = await this.forms
      .find({ _id: { $in: formIds }, status: 'PUBLISHED' })
      .select({ code: 1, name: 1, description: 1, category: 1, settings: 1, updatedAt: 1 })
      .sort({ updatedAt: -1 })
      .limit(20)
      .lean()
      .exec();
    const hasRestricted = forms.some((form) => form.settings?.accessScope === 'RESTRICTED');
    const ancestors = hasRestricted
      ? buildDepartmentAncestorMap(
          await this.departments.find({ isActive: true }).select({ _id: 1, parentId: 1 }).lean().exec(),
        )
      : undefined;
    return forms
      .filter((form) => canActorAccessForm(form.settings, actorProfile, ancestors))
      .slice(0, 6)
      .map((form) => ({
        id: form._id.toString(),
        code: form.code,
        name: form.name,
        ...(form.description ? { description: form.description } : {}),
        category: form.category,
      }));
  }

  private requestItem(
    request: Request & { _id: Types.ObjectId },
    progress?: ApprovalStepProgress,
  ) {
    const displayStatusLabel = resolveRequestDisplayStatus(request, progress);
    const currentStepName = request.status === 'IN_PROGRESS'
      ? findWorkflowSnapshotStep(request.workflowSnapshot, request.currentStepKey)?.name
      : undefined;
    return {
      id: request._id.toString(),
      requestNo: request.requestNo,
      title: request.title,
      requester: request.requesterSnapshot.fullName,
      department: request.requesterSnapshot.departmentName,
      status: request.status,
      ...(displayStatusLabel ? { displayStatusLabel } : {}),
      ...(currentStepName ? { currentStepName } : {}),
      submittedAt: request.submittedAt,
      updatedAt: request.updatedAt,
    };
  }

  private async employeeItems(employees: Array<Employee & { _id: Types.ObjectId }>) {
    if (!employees.length) return [];
    const departmentIds = [...new Set(employees.flatMap((employee) => [employee.departmentId?.toString(), employee.workUnitId?.toString()].filter((value): value is string => Boolean(value))))];
    const positionIds = [...new Set(employees.map((employee) => employee.positionId?.toString()).filter((value): value is string => Boolean(value)))];
    const [departments, positions] = await Promise.all([
      this.departments.find({ _id: { $in: departmentIds } }).select({ name: 1 }).lean().exec(),
      this.positions.find({ _id: { $in: positionIds } }).select({ name: 1 }).lean().exec(),
    ]);
    const departmentById = new Map(departments.map((department) => [department._id.toString(), department.name]));
    const positionById = new Map(positions.map((position) => [position._id.toString(), position.name]));
    return employees.map((employee) => ({
      id: employee._id.toString(),
      employeeCode: employee.employeeCode,
      fullName: employee.fullName,
      department: departmentById.get((employee.workUnitId ?? employee.departmentId).toString()) ?? 'Chưa xác định',
      position: positionById.get(employee.positionId.toString()) ?? 'Chưa xác định',
      employmentType: employee.employmentType,
      isActive: employee.isActive,
      hiredAt: employee.hiredAt,
    }));
  }
}
