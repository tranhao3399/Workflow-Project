import { publishedFormIds } from '../definition-packages/definition-binding.js';
import { InjectModel } from '@nestjs/mongoose';
import { Injectable, ForbiddenException, Optional } from '@nestjs/common';
import { Model, Types, type QueryFilter } from 'mongoose';
import { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import { AuditLog } from '../audit-logs/schemas/audit-log.schema.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { definitionAuditMetadataKeys } from '../audit-logs/definition-audit-metadata.js';
import { auditActorName } from '../audit-logs/audit-history-identity.js';
import { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import { Department } from '../departments/schemas/department.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { FormDefinition } from '../form-definitions/schemas/form-definition.schema.js';
import { FormGroup } from '../form-definitions/schemas/form-group.schema.js';
import { Position } from '../positions/schemas/position.schema.js';
import { Request } from '../requests/schemas/request.schema.js';
import { withWorkflowFollowers } from '../requests/request-monitoring-filter.js';
import { APPROVAL_HANDLE_PERMISSION } from '../roles/permission-registry.js';
import { Role } from '../roles/schemas/role.schema.js';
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
import type { DashboardRequestStatus, DashboardView } from './dto/dashboard-query.dto.js';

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
  scopeLabel: string;
  scopeDescription?: string;
  followsOnly?: boolean;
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
  activeDepartments: number;
  activePositions: number;
}

export interface DashboardSystemSummary {
  canViewUsers: boolean;
  activeUsers: number;
  canViewRoles: boolean;
  activeRoles: number;
  canViewAudit: boolean;
  failedLogins24h: number;
}

export interface DashboardAuditEvent {
  id: string;
  action: string;
  description: string;
  actor: string;
  actorDetails?: { userId?: string; fullName?: string; employeeCode?: string; email?: string; kind?: 'USER' | 'SYSTEM' | 'UNKNOWN' };
  metadata?: Record<string, unknown>;
  changes?: { before?: Record<string, unknown>; after?: Record<string, unknown> };
  target?: string;
  resourceType?: string;
  resourceCode?: string;
  resourceName?: string;
  outcome: string;
  occurredAt: Date;
}

const readNonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;

const hasAnyPermission = (
  permissions: ReadonlySet<string>,
  expected: readonly string[],
) => expected.some((permission) => permissions.has(permission));

const attentionAuditActions = [
  'ROLE.CREATED', 'ROLE.UPDATED', 'ROLE.PERMISSIONS_UPDATED', 'ROLE.STATUS_CHANGED', 'ROLE.DELETED',
  'USER.ROLES_ADDED', 'USER.ROLES_REMOVED', 'USER.PASSWORD_CHANGED', 'USER.PASSWORD_RESET',
  'USER.LOGIN_LOCKED', 'AUTH.PASSWORD_RESET_SUCCEEDED',
  'DEFINITION_PACKAGE.PUBLISHED', 'DEFINITION_PACKAGE.DEACTIVATED',
  'DEFINITION_PACKAGE.REACTIVATED', 'DEFINITION_PACKAGE.ARCHIVED',
  'FORM.PUBLISHED', 'FORM.REVERTED_TO_DRAFT', 'WORKFLOW.PUBLISHED', 'WORKFLOW.REVERTED_TO_DRAFT',
];

@Injectable()
export class DashboardService {
  constructor(
    @InjectModel(WorkspaceModule.name) private readonly workspaceModules: Model<WorkspaceModule>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Department.name) private readonly departments: Model<Department>,
    @InjectModel(Position.name) private readonly positions: Model<Position>,
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    @InjectModel(ApprovalTask.name) private readonly approvalTasks: Model<ApprovalTask>,
    @InjectModel(FormDefinition.name) private readonly forms: Model<FormDefinition>,
    @InjectModel(WorkflowDefinition.name) private readonly workflows: Model<WorkflowDefinition>,
    @InjectModel(AuditLog.name) private readonly auditLogs: Model<AuditLog>,
    private readonly organizationScope: OrganizationScopeService,
    @Optional() @InjectModel(Role.name) private readonly roles?: Model<Role>,
  ) {}

  async getDashboard(
    user: SafeUser,
    permissionKeys: readonly string[],
    requestedView?: DashboardView,
    requestStatus: DashboardRequestStatus = 'ALL',
  ) {
    const permissions = new Set(permissionKeys);
    const availableViews = this.availableViews(user, permissions);
    const canApprove = Boolean(user.employeeId && permissions.has(APPROVAL_HANDLE_PERMISSION));
    const defaultView = availableViews.includes('SYSTEM') && !canApprove ? 'SYSTEM' : availableViews[0];
    const activeView = requestedView ?? defaultView;
    if (!availableViews.includes(activeView)) {
      throw new ForbiddenException('Bạn không có quyền xem góc nhìn dashboard này.');
    }

    const hasPersonalSection = activeView !== 'SYSTEM'
      && (Boolean(user.employeeId) || availableViews.includes('MY_WORK'));
    const linkedEmployee = hasPersonalSection && user.employeeId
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

    const canCreateRequest = Boolean(user.employeeId) && Boolean(await this.workspaceModules
      .exists({ moduleKey: 'MY_REQUESTS', isEnabled: true }).exec());
    const [personal, governance] = await Promise.all([
      hasPersonalSection
        ? this.myWorkDashboard(user, permissions, actorScopeProfile, requestStatus, canCreateRequest)
        : Promise.resolve({
            metrics: [] as DashboardMetric[],
            recentRequests: [],
            approvalQueue: [],
            quickForms: [],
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
      activeView,
      hasPersonalSection,
      canCreateRequest,
      canApprove,
      ...personal,
      ...governance,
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
        'ROLE.VIEW',
        'AUDIT_LOG.VIEW',
        'WORKSPACE_MODULE.VIEW',
        'FORM_BUILDER.VIEW',
        'WORKFLOW_BUILDER.VIEW',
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
    requestStatus: DashboardRequestStatus = 'ALL',
    canCreateRequest = false,
  ) {
    const userObjectId = new Types.ObjectId(user.id);
    const canViewOwnRequests = Boolean(user.employeeId);
    const canViewApprovals = Boolean(user.employeeId && permissions.has(APPROVAL_HANDLE_PERMISSION));
    const now = new Date();
    const ownRequestFilter: QueryFilter<Request> = { requesterUserId: userObjectId };

    const [
      pendingApprovals,
      overdueApprovals,
      inProgressRequests,
      approvedRequests,
      revisionRequests,
      draftRequests,
      recentRequests,
      approvalRows,
      quickForms,
    ] = await Promise.all([
      canViewApprovals
        ? this.approvalTasks.countDocuments({ assigneeUserId: userObjectId, status: 'PENDING' }).exec()
        : 0,
      canViewApprovals
        ? this.approvalTasks.countDocuments({ assigneeUserId: userObjectId, status: 'PENDING', dueAt: { $lt: now } }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...ownRequestFilter, status: 'IN_PROGRESS' }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...ownRequestFilter, status: 'APPROVED' }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...ownRequestFilter, status: 'REVISION_REQUESTED' }).exec()
        : 0,
      canViewOwnRequests
        ? this.requests.countDocuments({ ...ownRequestFilter, status: 'DRAFT' }).exec()
        : 0,
      canViewOwnRequests
        ? requestStatus !== 'ALL'
          ? this.requests.find({ ...ownRequestFilter, status: requestStatus }).sort({ updatedAt: -1, _id: -1 }).limit(5).lean().exec()
          : canViewApprovals
            ? this.requests.find(ownRequestFilter).sort({ updatedAt: -1, _id: -1 }).limit(5).lean().exec()
            : this.prioritizedOwnRequests(userObjectId)
        : [],
      canViewApprovals
        ? this.pendingApprovalRows(userObjectId)
        : [],
      canCreateRequest ? this.quickForms(actorProfile) : [],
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
            label: 'Phiếu của tôi đang xử lý',
            value: inProgressRequests,
            description: 'Phiếu của bạn đang chạy quy trình.',
            tone: 'neutral',
            target: 'my-requests',
            filter: { status: 'IN_PROGRESS' },
          },
          {
            key: 'attention-requests',
            label: 'Phiếu của tôi cần bổ sung',
            value: revisionRequests,
            description: 'Phiếu đang chờ bạn bổ sung.',
            tone: revisionRequests ? 'warning' : 'neutral',
            target: 'my-requests',
            filter: { status: 'REVISION_REQUESTED' },
          },
        ]
      : [
          {
            key: 'attention-requests',
            label: 'Cần bổ sung',
            value: revisionRequests,
            description: 'Phiếu đang chờ bạn bổ sung.',
            tone: revisionRequests ? 'warning' : 'neutral',
            target: 'my-requests',
            filter: { status: 'REVISION_REQUESTED' },
          },
          {
            key: 'in-progress-requests',
            label: 'Đang xử lý',
            value: inProgressRequests,
            description: 'Phiếu của bạn đang chạy quy trình.',
            tone: 'neutral',
            target: 'my-requests',
            filter: { status: 'IN_PROGRESS' },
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
          {
            key: 'approved-requests',
            label: 'Đã phê duyệt',
            value: approvedRequests,
            description: 'Phiếu đã hoàn tất phê duyệt.',
            tone: approvedRequests ? 'success' : 'neutral',
            target: 'my-requests',
            filter: { status: 'APPROVED' },
          },
        ];

    return {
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
    };
  }

  private async pendingApprovalRows(userId: Types.ObjectId) {
    const filter = { assigneeUserId: userId, status: 'PENDING' as const };
    const scheduled = await this.approvalTasks
      .find({ ...filter, dueAt: { $ne: null } })
      .sort({ dueAt: 1, assignedAt: 1, _id: 1 })
      .limit(5).lean().exec();
    if (scheduled.length === 5) return scheduled;
    const undated = await this.approvalTasks
      .find({ ...filter, dueAt: null })
      .sort({ assignedAt: 1, _id: 1 })
      .limit(5 - scheduled.length).lean().exec();
    return [...scheduled, ...undated];
  }

  private async governanceSections(
    user: SafeUser,
    permissions: ReadonlySet<string>,
  ): Promise<{
    workflowGovernance?: DashboardWorkflowGovernance;
    hrSummary?: DashboardHrSummary;
    systemSummary?: DashboardSystemSummary;
    recentAuditEvents: DashboardAuditEvent[];
  }> {
    const hasManagementScope = Boolean(user.hasManagedScope) || permissions.has('REQUESTS.VIEW_ALL');
    const canViewManagedRequests = hasManagementScope || Boolean(user.hasFollowedRequests);
    const canViewForms = permissions.has('FORM_BUILDER.VIEW');
    const canViewWorkflows = permissions.has('WORKFLOW_BUILDER.VIEW');
    const hasWorkflowGovernance =
      canViewManagedRequests || canViewForms || canViewWorkflows;
    const canViewEmployees = permissions.has('EMPLOYEE.VIEW');
    const canViewUsers = permissions.has('USER.VIEW');
    const canViewRoles = permissions.has('ROLE.VIEW');
    const canViewAudit = permissions.has('AUDIT_LOG.VIEW');

    const [workflowGovernance, hrSummary, systemResult] = await Promise.all([
      hasWorkflowGovernance
        ? this.workflowGovernanceSection(
            user.id,
            canViewManagedRequests,
            permissions.has('REQUESTS.VIEW_ALL'),
            canViewForms,
            canViewWorkflows,
            Boolean(user.hasFollowedRequests),
          )
        : Promise.resolve(undefined),
      canViewEmployees ? this.hrSummarySection(user.id, permissions) : Promise.resolve(undefined),
      canViewUsers || canViewRoles || canViewAudit
        ? this.systemSummarySection(canViewUsers, canViewRoles, canViewAudit)
        : Promise.resolve({ systemSummary: undefined, recentAuditEvents: [] }),
    ]);

    return {
      ...(workflowGovernance ? {
        workflowGovernance: canViewManagedRequests && !hasManagementScope
          ? { ...workflowGovernance, followsOnly: true }
          : workflowGovernance,
      } : {}),
      ...(hrSummary ? { hrSummary } : {}),
      ...(systemResult.systemSummary ? { systemSummary: systemResult.systemSummary } : {}),
      recentAuditEvents: systemResult.recentAuditEvents,
    };
  }

  private async workflowGovernanceSection(
    userId: string,
    canViewRequests: boolean,
    hasViewAllRequests: boolean,
    canViewForms: boolean,
    canViewWorkflows: boolean,
    hasFollowedRequests = false,
  ): Promise<DashboardWorkflowGovernance> {
    const now = new Date();
    const managedRequestFilter = !canViewRequests
      ? { _id: { $in: [] } }
      : hasViewAllRequests
        ? {}
        : withWorkflowFollowers(userId, await this.organizationScope.managedRequestFilter(userId));
    const requestScope = canViewRequests
      ? await this.requestScopeLabel(userId, hasViewAllRequests, hasFollowedRequests)
      : { scopeLabel: 'Toàn hệ thống' };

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
      ...requestScope,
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

  private async requestScopeLabel(userId: string, hasViewAll: boolean, hasFollowedRequests = false) {
    if (hasViewAll) return { scopeLabel: 'Toàn hệ thống' };
    const scope = await this.organizationScope.resolve(userId, 'request');
    if (scope.fullAccess) return { scopeLabel: 'Toàn hệ thống' };
    const rootIds = scope.managedRootDepartmentIds ?? [];
    const roots = rootIds.length
      ? await this.departments.find({ _id: { $in: rootIds } }).select({ name: 1 }).sort({ name: 1 }).lean().exec()
      : [];
    const names = roots.map((unit) => unit.name).filter(Boolean);
    if (names.length) {
      return {
        scopeLabel: names.join(', ') + (hasFollowedRequests ? ' và phiếu được Workflow gửi theo dõi' : ''),
        scopeDescription: 'Bao gồm đơn vị trực thuộc và nhân viên thuộc tuyến quản lý theo phân quyền.',
      };
    }
    return { scopeLabel: scope.directReportEmployeeIds?.length
      ? 'Nhân viên thuộc tuyến quản lý' + (hasFollowedRequests ? ' và phiếu được Workflow gửi theo dõi' : '')
      : hasFollowedRequests ? 'Phiếu được Workflow gửi theo dõi' : 'Chưa có phạm vi quản lý phiếu' };
  }

  private async hrSummarySection(userId: string, permissions: ReadonlySet<string>): Promise<DashboardHrSummary | undefined> {
    const scope = await this.organizationScope.resolve(userId, 'employee');
    if (!scope.fullAccess && !scope.managedRootDepartmentIds?.length && !scope.directReportEmployeeIds?.length) {
      return undefined;
    }
    const employeeScope = await this.organizationScope.employeeFilter(userId);
    const activeEmployeeFilter: QueryFilter<Employee> = {
      $and: [employeeScope, { isActive: true }],
    };

    const [activeEmployees, activeDepartments, activePositions] =
      await Promise.all([
        this.employees.countDocuments(activeEmployeeFilter).exec(),
        permissions.has('DEPARTMENT.VIEW') && typeof this.departments?.countDocuments === 'function'
          ? this.departments.countDocuments({ isActive: { $ne: false }, ...(scope.fullAccess ? {} : { _id: { $in: scope.departmentIds } }) }).exec()
          : 0,
        !permissions.has('JOB_TITLE.VIEW')
          ? 0
          : scope.fullAccess
            ? this.positions.countDocuments({ isActive: { $ne: false } }).exec()
            : this.employees.distinct('positionId', activeEmployeeFilter).exec().then((ids) => ids.filter(Boolean).length),
      ]);

    return {
      activeEmployees,
      activeDepartments,
      activePositions,
    };
  }

  private async systemSummarySection(
    canViewUsers: boolean,
    canViewRoles: boolean,
    canViewAudit: boolean,
  ) {
    const since24Hours = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [activeUsers, activeRoles, failedLogins24h, rawAuditEvents] =
      await Promise.all([
        canViewUsers ? this.users.countDocuments({ isActive: true }).exec() : 0,
        canViewRoles && typeof this.roles?.countDocuments === 'function'
          ? this.roles.countDocuments({ isActive: { $ne: false } }).exec()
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
              .find({ $or: [
                { outcome: { $in: [AuditOutcome.FAILED, AuditOutcome.DENIED] } },
                { action: { $in: attentionAuditActions } },
                { action: { $in: ['USER.STATUS_CHANGED', 'USER.UPDATED'] }, 'changes.after.isActive': false },
                { action: 'USER.UPDATED', $expr: { $or: [
                  { $ne: [{ $ifNull: ['$changes.before.roleIds', []] }, { $ifNull: ['$changes.after.roleIds', []] }] },
                  { $ne: [{ $ifNull: ['$changes.before.role', null] }, { $ifNull: ['$changes.after.role', null] }] },
                ] } },
              ] })
              .sort({ occurredAt: -1, _id: -1 })
              .limit(5)
              .lean()
              .exec()
          : [],
      ]);

    const mapEvent = (event: (typeof rawAuditEvents)[number]): DashboardAuditEvent => {
      const target =
        readNonEmptyString(event.metadata?.attemptedEmail) ??
        readNonEmptyString(event.metadata?.email) ??
        readNonEmptyString(event.metadata?.username) ??
        readNonEmptyString(event.resource?.code) ??
        readNonEmptyString(event.actor?.email);

      const definition = ['FORM_DEFINITION', 'WORKFLOW_DEFINITION', 'DEFINITION_PACKAGE'].includes(event.resource?.type);
      const metadata = Object.fromEntries(['source', ...(definition ? definitionAuditMetadataKeys : [])]
        .filter((key) => event.metadata?.[key] !== undefined).map((key) => [key, event.metadata?.[key]]));
      const summary = (snapshot?: Record<string, unknown>) => snapshot ? {
        name: snapshot.name, version: snapshot.version, status: snapshot.status,
      } : undefined;
      return {
        id: event._id.toString(),
        action: event.action,
        description: event.description,
        actor: auditActorName(event.actor, event.metadata?.source),
        actorDetails: {
          userId: event.actor?.userId,
          fullName: event.actor?.fullName,
          employeeCode: event.actor?.employeeCode,
          ...(event.actor?.email ? { email: event.actor.email } : {}),
          ...(event.actor?.kind ? { kind: event.actor.kind } : {}),
        },
        ...(Object.keys(metadata).length ? { metadata } : {}),
        ...(definition && event.changes ? {
          changes: { before: summary(event.changes.before), after: summary(event.changes.after) },
        } : {}),
        ...(target ? { target } : {}),
        ...(event.resource?.type ? { resourceType: event.resource.type } : {}),
        ...(event.resource?.code ? { resourceCode: event.resource.code } : {}),
        ...(event.resource?.name ? { resourceName: event.resource.name } : {}),
        outcome: event.outcome,
        occurredAt: event.occurredAt,
      };
    };

    return {
      systemSummary: {
        canViewUsers,
        activeUsers,
        canViewRoles,
        activeRoles,
        canViewAudit,
        failedLogins24h,
      },
      recentAuditEvents: rawAuditEvents.map(mapEvent),
    };
  }

  private async quickForms(actorProfile?: FormAccessActorProfile) {
    const formIds = await publishedFormIds(this.workflows);
    if (!formIds.length) return [];
    const departments = actorProfile
      ? await this.departments.find({ isActive: true }).select({ _id: 1, parentId: 1 }).lean().exec()
      : [];
    const ancestors = buildDepartmentAncestorMap(departments);
    const actorUnitIds = [actorProfile?.departmentId, actorProfile?.workUnitId]
      .filter((id): id is NonNullable<typeof id> => Boolean(id))
      .flatMap((id) => [...(ancestors.get(id.toString()) ?? new Set([id.toString()]))]);
    const positionCode = actorProfile?.positionCode?.trim().toUpperCase();
    const forms = await this.forms
      .find({
        _id: { $in: formIds },
        status: 'PUBLISHED',
        $or: [
          { 'settings.accessScope': { $ne: 'RESTRICTED' } },
          ...(actorUnitIds.length && positionCode ? [{
            'settings.accessScope': 'RESTRICTED' as const,
            'settings.allowedDepartmentIds': { $in: actorUnitIds },
            'settings.allowedPositionCodes': positionCode,
          }] : []),
        ],
      })
      .select({ code: 1, name: 1, description: 1, category: 1, groupId: 1, settings: 1, updatedAt: 1 })
      .populate<{ groupId: Pick<FormGroup, 'name'> | null }>('groupId', 'name')
      .sort({ updatedAt: -1 })
      .limit(6)
      .lean()
      .exec();
    return forms
      .filter((form) => canActorAccessForm(form.settings, actorProfile, ancestors))
      .map((form) => ({
        id: form._id.toString(),
        code: form.code,
        name: form.name,
        ...(form.description ? { description: form.description } : {}),
        category: form.category,
        ...(form.groupId ? { groupName: form.groupId.name } : {}),
      }));
  }

  private prioritizedOwnRequests(userId: Types.ObjectId) {
    // Rank the entire personal queue before limiting it: an older revision must
    // not disappear behind five recently updated, completed requests.
    const priorityStatuses = ['REVISION_REQUESTED', 'DRAFT', 'IN_PROGRESS'];
    return this.requests.aggregate<Request & { _id: Types.ObjectId }>([
      { $match: { requesterUserId: userId } },
      { $set: { dashboardPriority: { $cond: [
        { $in: ['$status', priorityStatuses] },
        { $indexOfArray: [priorityStatuses, '$status'] },
        priorityStatuses.length,
      ] } } },
      { $sort: { dashboardPriority: 1, updatedAt: -1, _id: -1 } },
      { $limit: 5 },
      { $unset: 'dashboardPriority' },
    ]).exec();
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

}
