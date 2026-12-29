import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model, QueryFilter } from 'mongoose';
import { Types } from 'mongoose';
import { ApprovalHistory } from '../approvals/schemas/approval-history.schema.js';
import { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import { createPaginationMetadata } from '../common/http/pagination.js';
import { escapeRegExp } from '../common/text/escape-reg-exp.js';
import { Department } from '../departments/schemas/department.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { FormDefinition } from '../form-definitions/schemas/form-definition.schema.js';
import { FormGroup } from '../form-definitions/schemas/form-group.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { Position } from '../positions/schemas/position.schema.js';
import { User } from '../users/schemas/user.schema.js';
import { WorkflowDefinition } from '../workflow-definitions/schemas/workflow-definition.schema.js';
import { WorkspaceModule } from '../workspace-modules/schemas/workspace-module.schema.js';
import type { ListRequestsDto } from './dto/request.dto.js';
import {
  buildDepartmentAncestorMap,
  canActorAccessForm,
  type FormAccessActorProfile,
} from './form-access-scope.helper.js';
import { RequestAccessPolicy } from './request-access.policy.js';
import { withWorkflowFollowers } from './request-monitoring-filter.js';
import { RequestActorContextService } from './request-actor-context.service.js';
import {
  buildInitialRequestFormData,
  hasAnnualLeaveAutoFillField,
  refreshAnnualLeaveAutoFillFormData,
} from './request-data.helpers.js';
import { RequestSnapshotFactory } from './request-snapshot.factory.js';
import type {
  AvailableActions,
  DefinitionSummary,
  RequestDefinitionVersion,
  RequestFormSummary,
  StoredRequest,
} from './request.types.js';
import { Request, type RequestStatus } from './schemas/request.schema.js';
import { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import {
  type ApprovalStepProgress,
  findWorkflowSnapshotStep,
  loadApprovalProgressMap,
  loadCurrentStepApproversMap,
  resolveRequestDisplayStatus,
} from './workflow-snapshot-step.helper.js';

const REQUEST_STATUS_GROUPS: Readonly<Record<NonNullable<ListRequestsDto['statusGroup']>, readonly RequestStatus[]>> = {
  DRAFT: ['DRAFT'],
  IN_PROGRESS: ['IN_PROGRESS'],
  REVISION_REQUESTED: ['REVISION_REQUESTED'],
  COMPLETED: ['APPROVED', 'REJECTED'],
  CANCELLED: ['CANCELLED', 'VOIDED'],
};

const REQUEST_STATUS_LABELS: Readonly<Record<RequestStatus, string>> = {
  DRAFT: 'Nháp',
  IN_PROGRESS: 'Đang xử lý',
  REVISION_REQUESTED: 'Yêu cầu bổ sung',
  APPROVED: 'Đã phê duyệt',
  REJECTED: 'Đã từ chối',
  CANCELLED: 'Đã hủy',
  VOIDED: 'Đã vô hiệu hóa',
};

@Injectable()
export class RequestQueryService {
  constructor(
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    @InjectModel(FormDefinition.name) private readonly forms: Model<FormDefinition>,
    @InjectModel(FormGroup.name) private readonly formGroups: Model<FormGroup>,
    @InjectModel(WorkflowDefinition.name) private readonly workflows: Model<WorkflowDefinition>,
    @InjectModel(WorkspaceModule.name) private readonly workspaceModules: Model<WorkspaceModule>,
    @InjectModel(ApprovalHistory.name) private readonly histories: Model<ApprovalHistory>,
    private readonly accessPolicy: RequestAccessPolicy,
    private readonly snapshots: RequestSnapshotFactory,
    private readonly organizationScope: OrganizationScopeService,
    @Optional() private readonly actorContext?: RequestActorContextService,
    @Optional() @InjectModel(Department.name) private readonly departments?: Model<Department>,
    @Optional() @InjectModel(Employee.name) private readonly employees?: Model<Employee>,
    @Optional() @InjectModel(User.name) private readonly users?: Model<User>,
    @Optional() @InjectModel(ApprovalTask.name) private readonly approvalTasks?: Model<ApprovalTask>,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() @InjectModel(Position.name) private readonly positions?: Model<Position>,
  ) {}

  async availableForms(userId?: string) {
    const moduleEnabled = await this.workspaceModules.exists({ moduleKey: 'MY_REQUESTS', isEnabled: true });
    if (!moduleEnabled) return [];

    const workflows = await this.workflows.find({ status: 'PUBLISHED' })
      .select({ _id: 1, code: 1, version: 1, formDefinitionId: 1 })
      .lean().exec();
    if (!workflows.length) return [];

    const workflowByForm = new Map(workflows.map((workflow) => [workflow.formDefinitionId.toString(), workflow]));
    const forms = await this.forms.find({
      _id: { $in: workflows.map((workflow) => workflow.formDefinitionId) },
      status: 'PUBLISHED',
    }).sort({ name: 1, code: 1 }).lean().exec();

    const hasRestrictedForms = Boolean(
      userId && forms.some((form) => form.settings?.accessScope === 'RESTRICTED'),
    );
    const [actorProfile, ancestorMap] = hasRestrictedForms && userId
      ? await Promise.all([
          this.resolveActorAccessProfile(userId),
          this.departmentAncestorMap(),
        ])
      : [undefined, undefined];

    const accessibleForms = hasRestrictedForms
      ? forms.filter((form) => canActorAccessForm(form.settings, actorProfile, ancestorMap))
      : forms;
    if (!accessibleForms.length) return [];

    const groupIds = [...new Set(accessibleForms.flatMap((form) => form.groupId ? [form.groupId.toString()] : []))];
    const groups = groupIds.length
      ? await this.formGroups.find({ _id: { $in: groupIds } })
        .select({ code: 1, name: 1, description: 1, isActive: 1, sortOrder: 1 }).lean().exec()
      : [];
    const groupById = new Map(groups.map((group) => [group._id.toString(), group]));

    return accessibleForms.flatMap((form) => {
      const workflow = workflowByForm.get(form._id.toString());
      if (!workflow) return [];
      const group = form.groupId ? groupById.get(form.groupId.toString()) : undefined;
      return [{
        id: form._id.toString(),
        code: form.code,
        version: form.version,
        name: form.name,
        ...(group ? { group: {
          id: group._id.toString(),
          code: group.code,
          name: group.name,
          ...(group.description ? { description: group.description } : {}),
          isActive: group.isActive,
          sortOrder: group.sortOrder,
        } } : {}),
        ...(form.category ? { category: form.category } : {}),
        description: form.description,
        fields: this.snapshots.normalizedFormFields(form.fields),
        settings: form.settings,
        workflow: {
          id: workflow._id.toString(),
          code: workflow.code,
          version: workflow.version,
        },
      }];
    });
  }

  async assertActorCanAccessForm(
    settings: unknown,
    actor: FormAccessActorProfile | null | undefined,
    session?: ClientSession,
  ): Promise<void> {
    if (!settings || (settings as { accessScope?: unknown }).accessScope !== 'RESTRICTED') {
      return;
    }
    const ancestorMap = await this.departmentAncestorMap(session);
    if (!canActorAccessForm(settings, actor, ancestorMap)) {
      throw new ForbiddenException({
        code: 'FORM_ACCESS_RESTRICTED',
        message: 'Bạn không thuộc phạm vi phòng ban hoặc chức danh được phép tạo phiếu từ biểu mẫu này.',
      });
    }
  }

  private async resolveActorAccessProfile(userId: string): Promise<FormAccessActorProfile | null> {
    if (!this.users || !this.employees) return null;
    const user = await this.users.findOne({ _id: userId, isActive: true })
      .select({ employeeId: 1 }).lean().exec();
    if (!user?.employeeId) return null;
    const employee = await this.employees.findOne({ _id: user.employeeId, isActive: true })
      .select({ departmentId: 1, workUnitId: 1, positionId: 1 }).lean().exec();
    if (!employee) return null;
    const position = employee.positionId && this.positions
      ? await this.positions.findById(employee.positionId).select({ code: 1 }).lean().exec()
      : null;
    return {
      departmentId: employee.departmentId,
      workUnitId: employee.workUnitId,
      positionId: employee.positionId,
      ...(position?.code ? { positionCode: position.code } : {}),
    };
  }

  private async departmentAncestorMap(session?: ClientSession) {
    if (!this.departments) return new Map<string, Set<string>>();
    const query = this.departments.find({ isActive: true }).select({ _id: 1, parentId: 1 });
    if (session) query.session(session);
    const items = await query.lean().exec();
    return buildDepartmentAncestorMap(items);
  }

  async isMyRequestsModuleEnabled(session?: ClientSession): Promise<boolean> {
    const query = this.workspaceModules.exists({ moduleKey: 'MY_REQUESTS', isEnabled: true });
    if (session) query.session(session);
    return Boolean(await query);
  }

  async composeDraftContext(userId: string, formDefinitionId: string) {
    const moduleEnabled = await this.isMyRequestsModuleEnabled();
    if (!moduleEnabled) {
      throw new ConflictException({ code: 'REQUESTS_MODULE_DISABLED', message: 'Module Phiếu của tôi đang tắt.' });
    }
    if (!this.actorContext) {
      throw new ConflictException({ code: 'ACTOR_CONTEXT_UNAVAILABLE', message: 'Không thể xác định thông tin người tạo phiếu.' });
    }
    const actor = await this.actorContext.resolve(userId);
    const form = await this.forms.findOne({ _id: formDefinitionId, status: 'PUBLISHED' }).lean().exec();
    if (!form) throw new NotFoundException('Không tìm thấy biểu mẫu đang được phát hành.');
    await this.assertActorCanAccessForm(form.settings, actor.requesterSnapshot);
    const workflow = await this.workflows.findOne({ formDefinitionId: form._id, status: 'PUBLISHED' }).lean().exec();
    if (!workflow) {
      throw new ConflictException({
        code: 'PUBLISHED_WORKFLOW_NOT_FOUND',
        message: 'Biểu mẫu chưa có Workflow đang được phát hành.',
      });
    }
    const snapshot = this.snapshots.createFormSnapshot(form as FormDefinition & { _id: Types.ObjectId });
    return {
      formDefinitionId: form._id.toString(),
      workflowDefinitionId: workflow._id.toString(),
      formVersion: form.version,
      workflowVersion: workflow.version,
      defaultTitle: form.name,
      requesterSnapshot: actor.requesterSnapshot,
      formData: buildInitialRequestFormData(form.fields, actor.autoFillProfile),
      systemAutoFillValues: {
        REQUEST_CODE: '',
        REQUEST_STATUS: REQUEST_STATUS_LABELS.DRAFT,
      },
      formSnapshot: this.snapshots.normalizeFormSnapshot(snapshot),
    };
  }

  findOwn(userId: string, query: ListRequestsDto) {
    return this.list(query, { requesterUserId: new Types.ObjectId(userId) });
  }

  findAll(userId: string, query: ListRequestsDto) {
    return this.list(query, {
      $or: [
        { status: { $ne: 'DRAFT' } },
        { requesterUserId: new Types.ObjectId(userId) },
      ],
    });
  }

  async findManaged(userId: string, query: ListRequestsDto, permissionKeys: readonly string[] = []) {
    const scope = await this.organizationScope.resolve(userId, 'request');
    const hasFullAccess = permissionKeys.includes('REQUESTS.VIEW_ALL') || scope.fullAccess;
    const hasUnitScope =
      scope.departmentIds.length > 0 || (scope.directReportEmployeeIds?.length ?? 0) > 0;
    if (!hasFullAccess && !hasUnitScope && !await this.requests.exists({ notifiedUserIds: userId, status: { $ne: 'DRAFT' } })) {
      throw new ForbiddenException('Bạn không có quyền theo dõi phiếu của đơn vị.');
    }

    const extraClauses: QueryFilter<Request>[] = [
      { status: { $ne: 'DRAFT' } },
    ];
    if (query.departmentId) {
      const targetUnitIds = await this.organizationScope.descendantUnitIds(query.departmentId);
      const targetObjectIds = targetUnitIds
        .filter((id) => Types.ObjectId.isValid(id))
        .map((id) => new Types.ObjectId(id));
      if (!targetObjectIds.length) {
        return {
          data: [],
          pagination: createPaginationMetadata(query.page, query.limit, 0),
        };
      }
      extraClauses.push({
        $or: [
          { 'requesterSnapshot.workUnitId': { $in: targetObjectIds } },
          { 'requesterSnapshot.departmentId': { $in: targetObjectIds } },
        ],
      });
    }

    const baseFilter = hasFullAccess
      ? {}
      : withWorkflowFollowers(userId, await this.organizationScope.managedRequestFilter(userId));
    return this.list(query, baseFilter, extraClauses);
  }

  async getManagedDepartments(userId: string, permissionKeys: readonly string[] = []) {
    const scope = await this.organizationScope.resolve(userId, 'request');
    const hasFullAccess = permissionKeys.includes('REQUESTS.VIEW_ALL') || scope.fullAccess;
    const hasUnitScope =
      scope.departmentIds.length > 0 || (scope.directReportEmployeeIds?.length ?? 0) > 0;
    if (!hasFullAccess && !hasUnitScope && !await this.requests.exists({ notifiedUserIds: userId, status: { $ne: 'DRAFT' } })) {
      throw new ForbiddenException('Bạn không có quyền theo dõi phiếu của đơn vị.');
    }
    if (!this.departments) {
      return [];
    }

    const followed = !hasFullAccess ? await this.requests.find({ notifiedUserIds: userId, status: { $ne: 'DRAFT' } })
      .select({ 'requesterSnapshot.departmentId': 1, 'requesterSnapshot.workUnitId': 1 }).lean().exec() : [];
    const visibleDepartmentIds = new Set([...scope.departmentIds, ...followed.flatMap(request =>
      [request.requesterSnapshot.departmentId, request.requesterSnapshot.workUnitId].filter(Boolean).map(id => String(id)))]);

    const rows = await this.departments
      .find({
        ...(hasFullAccess ? {} : { _id: { $in: [...visibleDepartmentIds] } }),
        isActive: { $ne: false },
      })
      .select({ code: 1, name: 1, unitType: 1, parentId: 1, sortOrder: 1 })
      .sort({ sortOrder: 1, name: 1 })
      .lean()
      .exec();

    const visibleIds = new Set(rows.map((item) => item._id.toString()));
    const childrenByParent = new Map<string, typeof rows>();
    for (const row of rows) {
      const parentId = row.parentId?.toString();
      const bucketKey = parentId && visibleIds.has(parentId) ? parentId : '__ROOT__';
      const bucket = childrenByParent.get(bucketKey) ?? [];
      bucket.push(row);
      childrenByParent.set(bucketKey, bucket);
    }

    const ordered: Array<{
      id: string;
      code: string;
      name: string;
      unitType?: string;
      parentId?: string;
      depth: number;
    }> = [];
    const visited = new Set<string>();
    const visit = (parentKey: string, depth: number) => {
      for (const item of childrenByParent.get(parentKey) ?? []) {
        const id = item._id.toString();
        if (visited.has(id)) continue;
        visited.add(id);
        const unitType = (item as { unitType?: string }).unitType;
        ordered.push({
          id,
          code: item.code,
          name: item.name,
          ...(unitType ? { unitType } : {}),
          ...(item.parentId ? { parentId: item.parentId.toString() } : {}),
          depth,
        });
        visit(id, depth + 1);
      }
    };
    visit('__ROOT__', 0);
    for (const item of rows) {
      const id = item._id.toString();
      if (!visited.has(id)) {
        const unitType = (item as { unitType?: string }).unitType;
        ordered.push({
          id,
          code: item.code,
          name: item.name,
          ...(unitType ? { unitType } : {}),
          ...(item.parentId ? { parentId: item.parentId.toString() } : {}),
          depth: 0,
        });
      }
    }
    return ordered;
  }

  async findOne(userId: string, id: string, permissionKeys: readonly string[]) {
    const request = await this.requests.findById(id).lean().exec();
    if (!request) throw this.accessPolicy.notFound();
    const stored = request as StoredRequest;
    if (!stored.formSnapshot) {
      const form = await this.forms.findOne({ _id: stored.formDefinitionId, version: stored.formVersion }).lean().exec();
      if (form) stored.formSnapshot = this.snapshots.createFormSnapshot(form as FormDefinition & { _id: Types.ObjectId });
    }
    await this.accessPolicy.requireReadAccess(stored, userId, permissionKeys);
    if (
      (stored.status === 'DRAFT' || stored.status === 'REVISION_REQUESTED') &&
      this.actorContext
    ) {
      const snapshotFields = Array.isArray((stored.formSnapshot as { fields?: unknown } | undefined)?.fields)
        ? ((stored.formSnapshot as { fields: unknown[] }).fields)
        : [];
      if (hasAnnualLeaveAutoFillField(snapshotFields)) {
        try {
          const actor = await this.actorContext.resolve(
            stored.requesterUserId.toString(),
            undefined,
            { excludeRequestId: stored._id },
          );
          stored.formData = refreshAnnualLeaveAutoFillFormData(
            snapshotFields,
            stored.formData ?? {},
            actor.autoFillProfile,
          );
        } catch {
          // Keep stored formData if requester profile is inactive or unresolvable on read.
        }
      }
    }
    const [currentApprovalTaskId, definitionVersion, progressByRequest, currentApprovers, canComment] = await Promise.all([
      this.accessPolicy.currentApprovalTaskId(stored, userId, permissionKeys),
      this.getDefinitionVersion(stored),
      loadApprovalProgressMap(this.approvalTasks, [stored]),
      this.loadCurrentStepApprovers(stored),
      this.accessPolicy.canComment(stored, userId),
    ]);
    let availableActions = this.accessPolicy.availableActions(
      stored,
      userId,
      permissionKeys,
      Boolean(currentApprovalTaskId),
      definitionVersion,
      canComment,
    );
    if (availableActions.canRecreate && definitionVersion.currentForm) {
      const currentForm = await this.forms
        .findById(definitionVersion.currentForm.id)
        .select({ settings: 1 })
        .lean()
        .exec();
      if (currentForm?.settings?.accessScope === 'RESTRICTED') {
        const [actorProfile, ancestorMap] = await Promise.all([
          this.resolveActorAccessProfile(userId),
          this.departmentAncestorMap(),
        ]);
        if (!canActorAccessForm(currentForm.settings, actorProfile, ancestorMap)) {
          availableActions = { ...availableActions, canRecreate: false };
        }
      }
    }
    const detail = this.toDetail(
      stored,
      availableActions,
      currentApprovalTaskId,
      definitionVersion,
      progressByRequest,
      currentApprovers,
    );
    if (this.notificationsService) {
      try {
        const marked = await this.notificationsService.markRequestNotificationsRead(
          userId,
          id,
          currentApprovalTaskId,
        );
        if (marked > 0) {
          return { ...detail, markedNotificationsRead: marked };
        }
      } catch {
        // Non-critical: failure to mark notifications read should not block viewing request details.
      }
    }
    return detail;
  }

  async history(userId: string, id: string, permissionKeys: readonly string[]) {
    const request = await this.requests
      .findById(id)
      .select({ requesterUserId: 1, requesterEmployeeId: 1, requesterSnapshot: 1, notifiedUserIds: 1, status: 1 })
      .lean()
      .exec();
    if (!request) throw this.accessPolicy.notFound();
    await this.accessPolicy.requireReadAccess(request as StoredRequest, userId, permissionKeys);
    return this.histories.find({ requestId: request._id })
      .sort({ sequenceNo: 1, _id: 1 })
      .lean().exec();
  }

  async getDefinitionVersion(
    request: StoredRequest,
    session?: ClientSession,
  ): Promise<RequestDefinitionVersion> {
    if (request.status !== 'DRAFT') return { status: 'SNAPSHOT_LOCKED' };

    const referencedFormQuery = this.forms.findById(request.formDefinitionId)
      .select({ code: 1, name: 1, version: 1, status: 1 });
    if (session) referencedFormQuery.session(session);
    const referencedForm = await referencedFormQuery.lean().exec();
    if (!referencedForm) return { status: 'OUTDATED' };

    const currentFormQuery = this.forms.findOne({ code: referencedForm.code, status: 'PUBLISHED' })
      .select({ code: 1, name: 1, version: 1 });
    if (session) currentFormQuery.session(session);
    const currentForm = await currentFormQuery.lean().exec();
    if (!currentForm) return { status: 'OUTDATED' };

    const currentWorkflowQuery = this.workflows.findOne({
      formDefinitionId: currentForm._id,
      status: 'PUBLISHED',
    }).select({ code: 1, name: 1, version: 1 });
    if (session) currentWorkflowQuery.session(session);
    const currentWorkflow = await currentWorkflowQuery.lean().exec();
    const currentFormSummary = this.definitionSummary(currentForm);
    const currentWorkflowSummary = currentWorkflow ? this.definitionSummary(currentWorkflow) : undefined;
    const isCurrent = currentForm._id.equals(request.formDefinitionId)
      && currentForm.version === request.formVersion
      && currentWorkflow?._id.equals(request.workflowDefinitionId) === true
      && currentWorkflow.version === request.workflowVersion;
    return {
      status: isCurrent ? 'CURRENT' : 'OUTDATED',
      currentForm: currentFormSummary,
      ...(currentWorkflowSummary ? { currentWorkflow: currentWorkflowSummary } : {}),
    };
  }

  definitionVersionOutdated(version: RequestDefinitionVersion): ConflictException {
    return new ConflictException({
      code: 'DEFINITION_VERSION_OUTDATED',
      message: version.currentForm && version.currentWorkflow
        ? 'Bản nháp đang dùng phiên bản Form–Workflow cũ. Hãy tạo phiếu mới từ phiên bản hiện hành.'
        : 'Bản nháp đang dùng phiên bản Form–Workflow không còn được phát hành và chưa có phiên bản thay thế.',
      details: { definitionVersion: version },
    });
  }

  private async list(
    query: ListRequestsDto,
    baseFilter: QueryFilter<Request>,
    extraClauses: readonly QueryFilter<Request>[] = [],
  ) {
    const andClauses: QueryFilter<Request>[] = [];
    if (Object.keys(baseFilter).length > 0) andClauses.push(baseFilter);
    for (const clause of extraClauses) {
      if (Object.keys(clause).length > 0) andClauses.push(clause);
    }
    if (query.status && query.statusGroup) {
      throw new BadRequestException('Chỉ được dùng status hoặc statusGroup trong một truy vấn.');
    }
    if (query.status) andClauses.push({ status: query.status });
    if (query.statusGroup) andClauses.push({ status: { $in: REQUEST_STATUS_GROUPS[query.statusGroup] } });
    if (query.overdue === true) {
      const overdueRequestIds = this.approvalTasks
        ? await this.approvalTasks.distinct('requestId', { status: 'PENDING', dueAt: { $lt: new Date() } }).exec()
        : [];
      andClauses.push({ status: 'IN_PROGRESS', _id: { $in: overdueRequestIds } });
    }
    if (query.formDefinitionId) andClauses.push({ formDefinitionId: new Types.ObjectId(query.formDefinitionId) });
    if (query.search) {
      const search = new RegExp(escapeRegExp(query.search), 'i');
      andClauses.push({
        $or: [
          { requestNo: search },
          { title: search },
          { 'requesterSnapshot.fullName': search },
          { 'requesterSnapshot.employeeCode': search },
        ],
      });
    }
    if (query.dateFrom || query.dateTo) {
      const from = query.dateFrom ? new Date(query.dateFrom) : undefined;
      const to = query.dateTo ? new Date(query.dateTo) : undefined;
      if (from && to && from > to) throw new BadRequestException('dateFrom không được sau dateTo.');
      andClauses.push({
        createdAt: {
          ...(from ? { $gte: from } : {}),
          ...(to ? { $lte: to } : {}),
        },
      });
    }
    const filter: QueryFilter<Request> =
      andClauses.length === 0 ? {} : andClauses.length === 1 ? andClauses[0] : { $and: andClauses };
    const direction: 1 | -1 = query.sortOrder === 'asc' ? 1 : -1;
    const sort: Record<string, 1 | -1> = { [query.sortBy]: direction, _id: direction };
    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.requests.find(filter).sort(sort).skip(skip).limit(query.limit).lean().exec(),
      this.requests.countDocuments(filter).exec(),
    ]);
    const storedItems = items as StoredRequest[];
    const [forms, progressByRequest, currentApproversByRequest] = await Promise.all([
      this.requestFormMap(storedItems),
      loadApprovalProgressMap(this.approvalTasks, storedItems),
      loadCurrentStepApproversMap(this.approvalTasks, storedItems),
    ]);
    return {
      data: storedItems.map((item) => this.toSummary(item, forms, progressByRequest, currentApproversByRequest)),
      pagination: createPaginationMetadata(query.page, query.limit, total),
    };
  }

  private definitionSummary(definition: {
    _id: Types.ObjectId;
    code: string;
    name: string;
    version: number;
  }): DefinitionSummary {
    return {
      id: definition._id.toString(),
      code: definition.code,
      name: definition.name,
      version: definition.version,
    };
  }

  private async requestFormMap(requests: readonly StoredRequest[]): Promise<Map<string, RequestFormSummary>> {
    const formIds = [...new Set(requests.map((request) => request.formDefinitionId.toString()))];
    if (!formIds.length) return new Map();
    const forms = await this.forms.find({ _id: { $in: formIds } })
      .select({ code: 1, name: 1, version: 1, groupId: 1 })
      .lean()
      .exec();
    const groupIds = [...new Set(forms.flatMap((form) => form.groupId ? [form.groupId.toString()] : []))];
    const groups = groupIds.length
      ? await this.formGroups.find({ _id: { $in: groupIds } }).select({ name: 1 }).lean().exec()
      : [];
    const groupNames = new Map(groups.map((group) => [group._id.toString(), group.name]));
    return new Map(forms.map((form) => {
      const groupName = form.groupId ? groupNames.get(form.groupId.toString()) : undefined;
      return [form._id.toString(), {
        id: form._id.toString(),
        code: form.code,
        name: form.name,
        version: form.version,
        ...(groupName ? { groupName } : {}),
      }];
    }));
  }

  private formSummaryFromSnapshot(snapshot: Record<string, unknown> | undefined): RequestFormSummary | undefined {
    if (!snapshot) return undefined;
    const { id, code, name, version } = snapshot;
    if (typeof id !== 'string' || typeof code !== 'string' || typeof name !== 'string' || typeof version !== 'number') return undefined;
    return { id, code, name, version };
  }

  private toSummary(
    request: StoredRequest,
    forms: ReadonlyMap<string, RequestFormSummary> = new Map(),
    progressByRequest: ReadonlyMap<string, ApprovalStepProgress> = new Map(),
    currentApproversByRequest: ReadonlyMap<string, readonly string[]> = new Map(),
  ) {
    const lookedUp = forms.get(request.formDefinitionId.toString());
    const fromSnapshot = this.formSummaryFromSnapshot(request.formSnapshot);
    const form = fromSnapshot
      ? { ...fromSnapshot, ...(lookedUp?.groupName ? { groupName: lookedUp.groupName } : {}) }
      : lookedUp;
    const approvalProgress = progressByRequest.get(request._id.toString());
    const currentApprovers = currentApproversByRequest.get(request._id.toString());
    const displayStatusLabel = resolveRequestDisplayStatus(request, approvalProgress);
    return {
      id: request._id.toString(),
      requestNo: request.requestNo,
      title: request.title,
      status: request.status,
      ...(displayStatusLabel ? { displayStatusLabel } : {}),
      ...(approvalProgress && approvalProgress.totalCount > 1 ? { approvalProgress } : {}),
      ...(currentApprovers?.length ? { currentApprovers } : {}),
      formDefinitionId: request.formDefinitionId.toString(),
      formVersion: request.formVersion,
      ...(form ? { form } : {}),
      requesterUserId: request.requesterUserId.toString(),
      requesterSnapshot: request.requesterSnapshot,
      submittedAt: request.submittedAt,
      completedAt: request.completedAt,
      currentStepKey: request.currentStepKey,
      currentStepName: this.currentStepName(request),
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
    };
  }

  private currentStepName(request: StoredRequest): string | undefined {
    return findWorkflowSnapshotStep(request.workflowSnapshot, request.currentStepKey)?.name;
  }

  private async loadCurrentStepApprovers(request: StoredRequest): Promise<string[] | undefined> {
    if (
      request.status !== 'IN_PROGRESS'
      || !request.currentStepKey
      || request.currentStepRunNo === undefined
      || !this.approvalTasks
      || typeof this.approvalTasks.find !== 'function'
    ) {
      return undefined;
    }
    const pendingTasks = await this.approvalTasks
      .find({
        requestId: request._id,
        stepKey: request.currentStepKey,
        stepRunNo: request.currentStepRunNo,
        status: 'PENDING',
      })
      .select({ assigneeSnapshot: 1 })
      .sort({ assignedAt: 1, _id: 1 })
      .lean()
      .exec();
    const names = [...new Set(
      pendingTasks
        .map((task) => task.assigneeSnapshot?.fullName?.trim())
        .filter((name): name is string => Boolean(name)),
    )];
    return names.length ? names : undefined;
  }

  private toDetail(
    request: StoredRequest,
    availableActions: AvailableActions,
    currentApprovalTaskId?: string,
    definitionVersion: RequestDefinitionVersion = { status: 'SNAPSHOT_LOCKED' },
    progressByRequest: ReadonlyMap<string, ApprovalStepProgress> = new Map(),
    currentApprovers?: readonly string[],
  ) {
    const summary = this.toSummary(request, undefined, progressByRequest);
    const statusLabel = REQUEST_STATUS_LABELS[request.status];
    return {
      ...summary,
      version: request.__v ?? 0,
      workflowDefinitionId: request.workflowDefinitionId.toString(),
      workflowVersion: request.workflowVersion,
      formData: request.formData,
      systemAutoFillValues: {
        REQUEST_CODE: request.requestNo,
        REQUEST_STATUS: statusLabel,
      },
      formSnapshot: this.snapshots.normalizeFormSnapshot(request.formSnapshot),
      workflowSnapshot: request.workflowSnapshot,
      currentStepKey: request.currentStepKey,
      currentStepRunNo: request.currentStepRunNo,
      ...(currentApprovers?.length ? { currentApprovers } : {}),
      revisionRound: request.revisionRound,
      historySequence: request.historySequence,
      cancelledAt: request.cancelledAt,
      cancelReason: request.cancelReason,
      voidedAt: request.voidedAt,
      voidReason: request.voidReason,
      ...(request.leaveDeductionApplied ? { leaveDeductionApplied: request.leaveDeductionApplied } : {}),
      currentApprovalTaskId,
      definitionVersion,
      availableActions,
    };
  }
}
