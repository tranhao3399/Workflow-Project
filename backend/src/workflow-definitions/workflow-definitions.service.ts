import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Connection, Model, Types } from 'mongoose';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { DefinitionActivityQueryDto } from '../audit-logs/dto/definition-activity-query.dto.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { findApproverEligibleRoleIds, findApproverEligibleUserIds } from '../common/authorization/approver-eligibility.helper.js';
import { isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import { createWithSession, queryWithSession } from '../common/database/serialized-transaction.js';
import { createPaginationMetadata } from '../common/http/pagination.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { escapeRegExp } from '../common/text/escape-reg-exp.js';
import { FormDefinition } from '../form-definitions/schemas/form-definition.schema.js';
import { Request } from '../requests/schemas/request.schema.js';
import {
  CloneWorkflowDefinitionDto,
  CreateWorkflowDefinitionDto,
  ListWorkflowDefinitionsDto,
  UpdateWorkflowDefinitionDto,
  ValidateWorkflowDefinitionDto,
} from './dto/workflow-definition.dto.js';
import { isPositionAssigneeRule, WorkflowDefinition, type WorkflowDefinitionDocument, type WorkflowStep } from './schemas/workflow-definition.schema.js';
import { APPROVAL_HANDLE_PERMISSION } from '../roles/permission-registry.js';
import { Role } from '../roles/schemas/role.schema.js';
import { Position } from '../positions/schemas/position.schema.js';
import { User } from '../users/schemas/user.schema.js';
import { Department } from '../departments/schemas/department.schema.js';
import { DepartmentPosition } from '../departments/schemas/department-position.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { UserRole } from '../users/enums/user-role.enum.js';
import { BpmnWorkflowCompilerService } from './bpmn-workflow-compiler.service.js';
import { removeRetiredBpmnAttributes, withoutRetiredStepMetadata } from './retired-workflow-metadata.js';
import type { WorkflowGraphValidationError } from './workflow-graph-validator.service.js';

type StoredWorkflow = WorkflowDefinition & { _id: Types.ObjectId; __v?: number };
type StoredForm = Pick<FormDefinition, 'code' | 'name' | 'version' | 'status'> & { _id: Types.ObjectId };
type StoredWorkflowForm = StoredForm & Pick<FormDefinition, 'fields'>;

@Injectable()
export class WorkflowDefinitionsService {
  constructor(
    @InjectModel(WorkflowDefinition.name) private readonly workflows: Model<WorkflowDefinition>,
    @InjectModel(FormDefinition.name) private readonly forms: Model<FormDefinition>,
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    @InjectModel(Role.name) private readonly roles: Model<Role>,
    @InjectModel(Position.name) private readonly positions: Model<Position>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Department.name) private readonly departments: Model<Department>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    private readonly bpmnCompiler: BpmnWorkflowCompilerService,
    private readonly auditLogs: AuditLogService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
    @InjectModel(DepartmentPosition.name) private readonly departmentPositions?: Model<DepartmentPosition>,
  ) {}

  async findAll(query: ListWorkflowDefinitionsDto) {
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    } else if (query.excludeArchived === 'true') {
      filter.status = { $ne: 'ARCHIVED' };
    }
    if (query.formDefinitionId) filter.formDefinitionId = new Types.ObjectId(query.formDefinitionId);
    if (query.search) {
      const pattern = new RegExp(escapeRegExp(query.search), 'i');
      const matchingForms = await this.forms.find({ $or: [{ code: pattern }, { name: pattern }] }).select({ _id: 1 }).lean().exec();
      filter.$or = [{ code: pattern }, { name: pattern }, { formDefinitionId: { $in: matchingForms.map((item) => item._id) } }];
    }
    const direction: 1 | -1 = query.sortOrder === 'asc' ? 1 : -1;
    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.workflows.find(filter).select({ bpmnXml: 0 }).sort({ [query.sortBy]: direction, _id: direction }).skip(skip).limit(query.limit).lean().exec(),
      this.workflows.countDocuments(filter).exec(),
    ]);
    const [forms, requestWorkflowIds] = await Promise.all([
      this.formMap(items as StoredWorkflow[]),
      this.resolveRequestWorkflowIds(items as StoredWorkflow[]),
    ]);
    return {
      data: items.map((item) => this.toResponse(item as StoredWorkflow, forms, false, requestWorkflowIds)),
      pagination: createPaginationMetadata(query.page, query.limit, total),
    };
  }

  async activity(id: string, query: DefinitionActivityQueryDto) {
    if (!await this.workflows.exists({ _id: id })) throw new NotFoundException('Không tìm thấy quy trình.');
    return this.auditLogs.findDefinitionActivity('WORKFLOW_DEFINITION', id, query);
  }

  async findOne(id: string) {
    const item = await this.workflows.findById(id).lean().exec();
    if (!item) throw new NotFoundException('Không tìm thấy Workflow Definition.');
    const [forms, requestWorkflowIds] = await Promise.all([
      this.formMap([item as StoredWorkflow]),
      this.resolveRequestWorkflowIds([item as StoredWorkflow]),
    ]);
    return this.toResponse(item as StoredWorkflow, forms, true, requestWorkflowIds);
  }

  async referenceData() {
    const [roles, positions, users, departments, activeEmployees, approverRoleIds, approverUserIds, departmentPositions] = await Promise.all([
      this.roles.find({ isActive: true, key: { $ne: UserRole.ADMIN } }).select({ key: 1, name: 1, permissionKeys: 1 }).sort({ name: 1 }).lean().exec(),
      this.positions.find({ isActive: true }).select({ code: 1, name: 1 }).sort({ name: 1 }).lean().exec(),
      this.users.find({ isActive: true }).select({ displayName: 1, email: 1, employeeId: 1 }).sort({ email: 1 }).lean().exec(),
      this.departments.find({ isActive: true }).select({ code: 1, name: 1, unitType: 1 }).sort({ sortOrder: 1, name: 1 }).lean().exec(),
      this.employees.find({ isActive: true }).select({ fullName: 1, employeeCode: 1 }).sort({ employeeCode: 1, fullName: 1 }).lean().exec(),
      findApproverEligibleRoleIds(this.roles),
      findApproverEligibleUserIds(this.roles, this.users, this.employees),
      this.departmentPositions?.find({}).select({ departmentId: 1, positionId: 1 }).lean().exec() ?? [],
    ]);
    const employeeMap = new Map(activeEmployees.map((employee) => [employee._id.toString(), employee]));
    const approverRoleIdSet = new Set(approverRoleIds.map((id) => id.toString()));
    const approverUserIdSet = new Set(approverUserIds.map((id) => id.toString()));
    const activePositionIds = new Set(positions.map((position) => position._id.toString()));
    const positionIdsByDepartment = new Map<string, Set<string>>();
    for (const mapping of departmentPositions) {
      const departmentId = mapping.departmentId?.toString();
      const positionId = mapping.positionId?.toString();
      if (!departmentId || !positionId || !activePositionIds.has(positionId)) continue;
      const assignedPositions = positionIdsByDepartment.get(departmentId) ?? new Set<string>();
      assignedPositions.add(positionId);
      positionIdsByDepartment.set(departmentId, assignedPositions);
    }
    const mappedRoles = roles.map((role) => ({ id: role._id.toString(), key: role.key, name: role.name }));
    const mappedUsers = users.flatMap((user) => {
      const employee = user.employeeId ? employeeMap.get(user.employeeId.toString()) : undefined;
      if (user.employeeId && !employee) return [];
      return [{ id: user._id.toString(), name: employee?.fullName ?? user.displayName ?? user.email, email: user.email, ...(employee ? { employeeCode: employee.employeeCode } : {}) }];
    });
    return {
      roles: mappedRoles,
      approverRoles: mappedRoles.filter((role) => approverRoleIdSet.has(role.id)),
      positions: positions.map((position) => ({ id: position._id.toString(), code: position.code, name: position.name })),
      departments: departments.map((department) => ({
        id: department._id.toString(),
        code: department.code,
        name: department.name,
        unitType: department.unitType,
        notificationPositionIds: [...(positionIdsByDepartment.get(department._id.toString()) ?? [])],
      })),
      employees: activeEmployees.map((employee) => ({
        id: employee._id.toString(),
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
      })),
      users: mappedUsers,
      approverUsers: mappedUsers.filter((user) => approverUserIdSet.has(user.id)),
    };
  }

  /** Verifies that roles/users explicitly selected in APPROVAL steps are active and hold APPROVALS.HANDLE. ACTION steps are left unrestricted for CC notifications. */
  async assertApprovalStepAssigneesAuthorized(steps: readonly WorkflowStep[], session?: ClientSession): Promise<void> {
    const errors = await this.validateApprovalStepAssigneesAuthorized(steps, session);
    if (!errors.length) return;
    throw new BadRequestException({
      code: errors[0]!.code,
      message: errors[0]!.message,
      field: errors[0]!.path,
      errors,
    });
  }

  async assertNotificationRecipientsValid(steps: readonly WorkflowStep[], session?: ClientSession): Promise<void> {
    const errors = await this.validateNotificationRecipients(steps, session);
    if (errors.length === 0) return;
    const [first] = errors;
    throw new BadRequestException({ code: first.code, message: first.message, field: first.path, errors });
  }

  private async validateNotificationRecipients(steps: readonly WorkflowStep[], session?: ClientSession): Promise<WorkflowGraphValidationError[]> {
    return this.validatePositionRules(steps, 'notification', session);
  }

  private async validatePositionRules(steps: readonly WorkflowStep[], kind: 'approval' | 'notification', session?: ClientSession): Promise<WorkflowGraphValidationError[]> {
    const targets = steps.flatMap((step) => {
      const rule = kind === 'approval'
        ? step.type === 'APPROVAL' ? step.assigneeRule : undefined
        : step.actionConfig?.actionType === 'SEND_NOTIFICATION' ? step.actionConfig.assigneeRule : undefined;
      if (!rule || !isPositionAssigneeRule(rule.type)) return [];
      return [{ step, departmentId: rule.type === 'POSITION_IN_DEPARTMENT' ? rule.departmentId : undefined, positionIds: rule.positionIds ?? [] }];
    });
    if (!targets.length) return [];

    const scoped = targets.filter((target) => target.departmentId);
    const departments = scoped.length ? await queryWithSession(this.departments.find({
      _id: { $in: scoped.map((target) => target.departmentId) }, isActive: true,
    }), session).select({ _id: 1 }).lean().exec() : [];
    const positions = await queryWithSession(this.positions.find({
      _id: { $in: targets.flatMap((target) => target.positionIds) }, isActive: true,
    }), session).select({ _id: 1 }).lean().exec();
    const assignments = scoped.length ? await queryWithSession(this.departmentPositions!.find({
      $or: scoped.map(({ departmentId, positionIds }) => ({ departmentId, positionId: { $in: positionIds } })),
    }), session).select({ departmentId: 1, positionId: 1 }).lean().exec() : [];
    const departmentIds = new Set(departments.map((department) => department._id.toString()));
    const positionIds = new Set(positions.map((position) => position._id.toString()));
    const assigned = new Set(assignments.map((mapping) => `${mapping.departmentId}:${mapping.positionId}`));
    const codePrefix = kind === 'notification' ? 'NOTIFICATION' : 'APPROVER';
    return targets.flatMap(({ step, departmentId, positionIds: selected }) => {
      const path = `steps.${step.stepKey}.${kind === 'notification' ? 'actionConfig.' : ''}assigneeRule`;
      if (departmentId && !departmentIds.has(departmentId.toString())) {
        return [{ code: `${codePrefix}_DEPARTMENT_INVALID`, path: `${path}.departmentId`, stepKey: step.stepKey,
          message: `Phòng ban ở bước "${step.name}" không tồn tại hoặc đã ngưng hoạt động.` }];
      }
      if (departmentId && selected.some((id) => !assigned.has(`${departmentId}:${id}`))) {
        return [{ code: `${codePrefix}_POSITION_INVALID`, path: `${path}.positionIds`, stepKey: step.stepKey,
          message: 'Chức danh đã chọn không còn thuộc phòng ban này. Vui lòng chọn lại.' }];
      }
      if (selected.some((id) => !positionIds.has(id.toString()))) {
        return [{ code: `${codePrefix}_POSITION_INVALID`, path: `${path}.positionIds`, stepKey: step.stepKey,
          message: `Chức danh ở bước "${step.name}" không tồn tại hoặc đã ngưng hoạt động.` }];
      }
      return [];
    });
  }

  async validateApprovalStepAssigneesAuthorized(steps: readonly WorkflowStep[], session?: ClientSession): Promise<WorkflowGraphValidationError[]> {
    const approvalSteps = steps.filter((step) => step.type === 'APPROVAL' && step.assigneeRule);
    if (!approvalSteps.length) return [];

    const roleIdsToCheck = new Set<string>();
    const userIdsToCheck = new Set<string>();
    for (const step of approvalSteps) {
      const rule = step.assigneeRule!;
      if (rule.type === 'ROLE' || rule.type === 'ROLE_IN_REQUESTER_DEPARTMENT') {
        for (const id of rule.roleIds ?? []) roleIdsToCheck.add(id.toString());
      } else if (rule.type === 'SPECIFIC_USER') {
        for (const id of rule.userIds ?? []) userIdsToCheck.add(id.toString());
      }
    }

    const errors = await this.validatePositionRules(approvalSteps, 'approval', session);
    if (roleIdsToCheck.size > 0 && typeof this.roles?.find === 'function') {
      const eligibleRoles = await queryWithSession(this.roles
        .find({
          _id: { $in: [...roleIdsToCheck].map((id) => new Types.ObjectId(id)) },
          isActive: true,
          permissionKeys: APPROVAL_HANDLE_PERMISSION,
        }), session)
        .select({ _id: 1 })
        .lean()
        .exec();
      const eligibleRoleSet = new Set(eligibleRoles.map((role) => role._id.toString()));
      for (const step of approvalSteps) {
        const rule = step.assigneeRule!;
        if (rule.type !== 'ROLE' && rule.type !== 'ROLE_IN_REQUESTER_DEPARTMENT') continue;
        const missingPermission = (rule.roleIds ?? []).some((id) => !eligibleRoleSet.has(id.toString()));
        if (missingPermission) {
          errors.push({
            code: 'APPROVER_ROLE_MISSING_PERMISSION',
            path: `steps.${step.stepKey}.assigneeRule.roleIds`,
            stepKey: step.stepKey,
            message: `Vai trò được gán tại bước "${step.name}" phải đang hoạt động và có quyền Phê duyệt phiếu (${APPROVAL_HANDLE_PERMISSION}).`,
          });
        }
      }
    }

    if (userIdsToCheck.size > 0 && typeof this.users?.find === 'function' && typeof this.roles?.find === 'function') {
      const eligibleUserSet = new Set((await findApproverEligibleUserIds(
        this.roles, this.users, this.employees, session,
        [...userIdsToCheck].map((id) => new Types.ObjectId(id)),
      )).map((id) => id.toString()));
      for (const step of approvalSteps) {
        const rule = step.assigneeRule!;
        if (rule.type !== 'SPECIFIC_USER') continue;
        const missingPermission = (rule.userIds ?? []).some((id) => !eligibleUserSet.has(id.toString()));
        if (missingPermission) {
          errors.push({
            code: 'APPROVER_USER_MISSING_PERMISSION',
            path: `steps.${step.stepKey}.assigneeRule.userIds`,
            stepKey: step.stepKey,
            message: `Người dùng được gán tại bước "${step.name}" phải có tài khoản và hồ sơ nhân viên đang hoạt động, đồng thời có quyền Phê duyệt phiếu (${APPROVAL_HANDLE_PERMISSION}).`,
          });
        }
      }
    }

    return errors;
  }

  async create(request: RequestWithContext, input: CreateWorkflowDefinitionDto) {
    return this.inOptionalTransaction(async (session) => {
      const form = await this.requireWorkflowForm(input.formDefinitionId, session);
      const code = input.code.trim().toUpperCase();
      const { version, previousVersionId } = await this.resolveCreateVersion(code, form, session);
      if (await queryWithSession(this.workflows.exists({ formDefinitionId: form._id, status: 'DRAFT' }), session)) {
        throw new ConflictException('Form này đã có một Workflow DRAFT đang được chỉnh sửa.');
      }
      const compiled = this.bpmnCompiler.compileOrThrow(input.bpmnXml, form.fields, { mode: 'draft', legacyRequesterDepartmentScope: 'deny' });
      await this.assertApprovalStepAssigneesAuthorized(compiled.steps, session);
      await this.assertNotificationRecipientsValid(compiled.steps, session);
      try {
        const item = await createWithSession<WorkflowDefinition>(this.workflows, {
          code,
          version,
          ...(previousVersionId ? { previousVersionId } : {}),
          name: input.name.trim(),
          description: input.description?.trim(),
          formDefinitionId: form._id,
          status: 'DRAFT',
          bpmnXml: removeRetiredBpmnAttributes(input.bpmnXml),
          startStepKey: compiled.startStepKey,
          steps: compiled.steps,
          createdBy: this.actorId(request),
          updatedBy: this.actorId(request),
        }, session);
        await this.auditLogs.record(request, {
          action: 'WORKFLOW.CREATED', description: 'Đã tạo Workflow nháp.', outcome: AuditOutcome.SUCCESS,
          resource: { type: 'WORKFLOW_DEFINITION', id: item._id.toString(), code: item.code, name: item.name },
          changes: { after: { code: item.code, name: item.name, version: item.version, status: item.status } },
        }, session);
        return this.toResponse(item, new Map([[form._id.toString(), form as StoredForm]]));
      } catch (error) {
        if (isMongoDuplicateKeyError(error)) throw this.duplicateError();
        throw error;
      }
    });
  }

  async update(request: RequestWithContext, id: string, input: UpdateWorkflowDefinitionDto) {
    return this.inOptionalTransaction(async (session) => {
      const current = await queryWithSession(this.workflows.findById(id), session).exec();
      if (!current) throw new NotFoundException('Không tìm thấy Workflow Definition.');
      this.requireDraft(current);
      const update: Record<string, unknown> = { updatedBy: this.actorId(request) };
      const isFirstVersionDraft = current.version === 1 && !current.previousVersionId;

      const nextCode = input.code?.trim().toUpperCase() ?? current.code;
      const codeChanged = nextCode !== current.code;
      if (codeChanged) {
        if (!isFirstVersionDraft) {
          throw new ConflictException({
            field: 'code',
            message: 'Chỉ bản nháp phiên bản 1 mới được chỉnh sửa mã quy trình.',
          });
        }
        if (await queryWithSession(this.workflows.exists({ code: nextCode, _id: { $ne: current._id } }), session)) {
          throw new ConflictException({
            field: 'code',
            message: 'Mã quy trình đã tồn tại.',
          });
        }
        update.code = nextCode;
      }

      const nextFormIdStr = input.formDefinitionId ?? current.formDefinitionId.toString();
      const formChanged = nextFormIdStr !== current.formDefinitionId.toString();
      if (formChanged) {
        if (!isFirstVersionDraft) {
          throw new ConflictException({
            field: 'formDefinitionId',
            message: 'Chỉ bản nháp phiên bản 1 mới được đổi biểu mẫu liên kết.',
          });
        }
        const targetForm = await this.requireWorkflowForm(nextFormIdStr, session);
        if (
          await queryWithSession(this.workflows.exists({
            formDefinitionId: targetForm._id,
            status: 'DRAFT',
            _id: { $ne: current._id },
          }), session)
        ) {
          throw new ConflictException({
            field: 'formDefinitionId',
            message: 'Biểu mẫu được chọn đã có một Quy trình DRAFT đang chỉnh sửa.',
          });
        }
        update.formDefinitionId = targetForm._id;
      }

      if (input.name !== undefined) update.name = input.name.trim();
      if (input.description !== undefined) update.description = input.description.trim();

      const xmlToCompile = input.bpmnXml ?? (formChanged ? current.bpmnXml : undefined);
      if (xmlToCompile !== undefined) {
        const effectiveFormId = formChanged ? nextFormIdStr : current.formDefinitionId.toString();
        const form = await queryWithSession(this.forms.findById(effectiveFormId), session).select({ fields: 1 }).lean().exec();
        if (!form) throw new NotFoundException('Không tìm thấy Form Definition của Workflow.');
        const compiled = this.bpmnCompiler.compileOrThrow(xmlToCompile, form.fields, {
          mode: 'draft', legacyRequesterDepartmentScope: current.steps,
        });
        await this.assertApprovalStepAssigneesAuthorized(compiled.steps, session);
        await this.assertNotificationRecipientsValid(compiled.steps, session);
        if (input.bpmnXml !== undefined) update.bpmnXml = removeRetiredBpmnAttributes(input.bpmnXml);
        update.startStepKey = compiled.startStepKey;
        update.steps = compiled.steps;
      } else {
        await this.assertApprovalStepAssigneesAuthorized(current.steps, session);
        await this.assertNotificationRecipientsValid(current.steps, session);
      }
      const item = await this.workflows.findOneAndUpdate(
        { _id: current._id, status: 'DRAFT', __v: input.expectedRevision },
        { $set: update, $inc: { __v: 1 } },
        { returnDocument: 'after', runValidators: true, session },
      ).exec();
      if (!item) await this.throwConcurrentOrState(current._id, 'DRAFT', session);
      const updated = item!;
      const changedLayout = input.bpmnXml === undefined ? undefined
        : this.bpmnCompiler.hasLayoutChange(current.bpmnXml, input.bpmnXml);
      await this.auditLogs.record(request, {
        action: 'WORKFLOW.UPDATED', description: 'Đã cập nhật Workflow nháp.', outcome: AuditOutcome.SUCCESS,
        resource: { type: 'WORKFLOW_DEFINITION', id: updated._id.toString(), code: updated.code, name: updated.name },
        changes: {
          before: {
            code: current.code,
            name: current.name,
            formDefinitionId: current.formDefinitionId.toString(),
            version: current.version,
            status: current.status,
            description: current.description ?? '',
            startStepKey: current.startStepKey,
            steps: current.steps,
          },
          after: {
            code: updated.code,
            name: updated.name,
            formDefinitionId: updated.formDefinitionId.toString(),
            version: updated.version,
            status: updated.status,
            description: updated.description ?? '',
            startStepKey: updated.startStepKey,
            steps: updated.steps,
          },
        },
        metadata: {
          changedCode: codeChanged,
          changedFormDefinition: formChanged,
          changedGraph: input.bpmnXml !== undefined,
          ...(changedLayout !== undefined ? { changedLayout } : {}),
          changedDescription: input.description !== undefined,
        },
      }, session);
      return this.toResponse(updated, await this.formMap([updated as StoredWorkflow], session));
    });
  }

  async revertToDraft(request: RequestWithContext, id: string) {
    const actorId = this.actorId(request);
    const updatedWorkflow = await this.inOptionalTransaction(async (session) => {
      const querySession = session ?? null;
      const workflow = await this.workflows.findById(id).session(querySession).exec();
      if (!workflow) throw new NotFoundException('Không tìm thấy Workflow Definition.');
      if (workflow.status !== 'PUBLISHED') {
        throw new ConflictException({
          code: 'WORKFLOW_NOT_PUBLISHED',
          message: 'Chỉ Workflow đang ở trạng thái PUBLISHED mới có thể thu hồi về nháp để sửa.',
        });
      }

      if (await this.requests.exists({
        $or: [{ workflowDefinitionId: workflow._id }, { formDefinitionId: workflow.formDefinitionId }],
      }).session(querySession).exec()) {
        throw new ConflictException({
          code: 'WORKFLOW_HAS_REQUESTS',
          message: 'Quy trình hoặc biểu mẫu liên kết đã phát sinh phiếu (bao gồm bản nháp), không thể thu hồi về nháp. Hãy tạo phiên bản mới.',
        });
      }

      if (await this.workflows.exists({
        $or: [{ code: workflow.code }, { formDefinitionId: workflow.formDefinitionId }],
        status: 'DRAFT',
        _id: { $ne: workflow._id },
      }).session(querySession).exec()) {
        throw new ConflictException({
          code: 'DRAFT_ALREADY_EXISTS',
          message: 'Quy trình hoặc biểu mẫu liên kết đã có một phiên bản DRAFT đang chỉnh sửa.',
        });
      }

      const form = await this.forms.findById(workflow.formDefinitionId).session(querySession).exec();
      if (form && form.status === 'PUBLISHED') {
        if (await this.forms.exists({ code: form.code, status: 'DRAFT', _id: { $ne: form._id } }).session(querySession).exec()) {
          throw new ConflictException({
            code: 'DRAFT_ALREADY_EXISTS',
            message: 'Biểu mẫu liên kết đã có một phiên bản DRAFT đang chỉnh sửa.',
          });
        }
        form.status = 'DRAFT';
        form.publishedAt = undefined;
        form.publishedBy = undefined;
        form.updatedBy = actorId;
        try {
          await form.save(session ? { session } : {});
        } catch (error) {
          if (isMongoDuplicateKeyError(error)) throw this.duplicateError();
          throw error;
        }
      }

      workflow.status = 'DRAFT';
      workflow.publishedAt = undefined;
      workflow.publishedBy = undefined;
      workflow.updatedBy = actorId;
      try {
        await workflow.save(session ? { session } : {});
      } catch (error) {
        if (isMongoDuplicateKeyError(error)) throw this.duplicateError();
        throw error;
      }

      await this.auditLogs.record(request, {
        action: 'WORKFLOW.REVERTED_TO_DRAFT',
        description: 'Đã thu hồi Workflow (và Form liên kết nếu đang PUBLISHED) về DRAFT để chỉnh sửa.',
        outcome: AuditOutcome.SUCCESS,
        resource: {
          type: 'WORKFLOW_DEFINITION',
          id: workflow._id.toString(),
          code: workflow.code,
          name: workflow.name,
        },
        changes: {
          before: { status: 'PUBLISHED' },
          after: { status: 'DRAFT' },
        },
        metadata: {
          version: workflow.version,
          formDefinitionId: workflow.formDefinitionId.toString(),
        },
      }, session);

      return workflow;
    });

    return this.toResponse(updatedWorkflow, await this.formMap([updatedWorkflow as StoredWorkflow]));
  }

  async clone(request: RequestWithContext, id: string, input: CloneWorkflowDefinitionDto) {
    return this.inOptionalTransaction(async (session) => {
      const source = await queryWithSession(this.workflows.findById(id), session).exec();
      if (!source) throw new NotFoundException('Không tìm thấy Workflow nguồn.');
      if (await queryWithSession(this.workflows.exists({ code: source.code, status: 'DRAFT' }), session)) {
        throw new ConflictException('Workflow này đã có một phiên bản DRAFT đang được chỉnh sửa.');
      }
      const targetForm = await this.requireWorkflowForm(input.formDefinitionId ?? source.formDefinitionId.toString(), session);
      if (await queryWithSession(this.workflows.exists({ formDefinitionId: targetForm._id, status: 'DRAFT' }), session)) {
        throw new ConflictException('Form đích đã có một Workflow DRAFT.');
      }
      const latest = await queryWithSession(this.workflows.findOne({ code: source.code }), session).sort({ version: -1 }).select({ version: 1 }).lean().exec();
      const compiled = this.bpmnCompiler.compileOrThrow(source.bpmnXml ?? '', targetForm.fields, { mode: 'draft' });
      await this.assertNotificationRecipientsValid(compiled.steps, session);
      try {
        const cloned = await createWithSession<WorkflowDefinition>(this.workflows, {
          code: source.code,
          version: (latest?.version ?? source.version) + 1,
          previousVersionId: source._id,
          name: input.name?.trim() ?? source.name,
          description: input.description === undefined ? source.description : input.description.trim(),
          formDefinitionId: targetForm._id,
          status: 'DRAFT',
          bpmnXml: removeRetiredBpmnAttributes(source.bpmnXml ?? ''),
          startStepKey: compiled.startStepKey,
          steps: compiled.steps,
          createdBy: this.actorId(request),
          updatedBy: this.actorId(request),
        }, session);
        await this.auditLogs.record(request, {
          action: 'WORKFLOW.CLONED', description: 'Đã sao chép Workflow thành phiên bản nháp mới.', outcome: AuditOutcome.SUCCESS,
          resource: { type: 'WORKFLOW_DEFINITION', id: cloned._id.toString(), code: cloned.code, name: cloned.name },
          changes: { after: { code: cloned.code, name: cloned.name, version: cloned.version, status: cloned.status } },
          metadata: { sourceWorkflowDefinitionId: source._id.toString(), targetFormDefinitionId: targetForm._id.toString() },
        }, session);
        return this.toResponse(cloned, new Map([[targetForm._id.toString(), targetForm as StoredForm]]));
      } catch (error) {
        if (isMongoDuplicateKeyError(error)) throw this.duplicateError();
        throw error;
      }
    });
  }

  async validate(id: string, input: ValidateWorkflowDefinitionDto = {}) {
    const item = await this.workflows.findById(id).lean().exec();
    if (!item) throw new NotFoundException('Không tìm thấy Workflow Definition.');
    const form = await this.forms.findById(item.formDefinitionId).select({ fields: 1 }).lean().exec();
    if (!form) throw new NotFoundException('Không tìm thấy Form Definition của Workflow.');
    const validatesPersistedXml = input.bpmnXml === undefined;
    const result = this.bpmnCompiler.compile(input.bpmnXml ?? item.bpmnXml ?? '', form.fields,
      item.status === 'DRAFT' || !validatesPersistedXml ? { legacyRequesterDepartmentScope: 'deny' } : undefined);
    if (!result.valid || !result.compiled) return result;
    const assigneePermissionErrors = [
      ...await this.validateApprovalStepAssigneesAuthorized(result.compiled.steps),
      ...await this.validateNotificationRecipients(result.compiled.steps),
    ];
    if (assigneePermissionErrors.length) {
      return {
        valid: false,
        errors: assigneePermissionErrors,
      };
    }
    if (validatesPersistedXml && (item.startStepKey !== result.compiled.startStepKey || this.stableSerialize(withoutRetiredStepMetadata(item.steps)) !== this.stableSerialize(result.compiled.steps))) {
      if (item.status === 'DRAFT') {
        await this.workflows.updateOne(
          { _id: item._id, status: 'DRAFT' },
          { $set: { startStepKey: result.compiled.startStepKey, steps: result.compiled.steps } },
        ).exec();
        return result;
      }
      return {
        valid: false,
        errors: [{
          code: 'BPMN_COMPILED_STEPS_OUT_OF_SYNC',
          path: 'steps',
          message: 'BPMN XML và steps đã biên dịch không đồng bộ. Hãy lưu lại Workflow DRAFT.',
        }],
      };
    }
    return result;
  }

  async remove(request: RequestWithContext, id: string): Promise<{ id: string }> {
    const item = await this.workflows.findById(id).exec();
    if (!item) throw new NotFoundException('Không tìm thấy Workflow Definition.');
    this.requireDraft(item);
    if (await this.requests.exists({ workflowDefinitionId: item._id })) throw new ConflictException('Không thể xóa Workflow đang được phiếu yêu cầu tham chiếu.');
    const result = await this.workflows.deleteOne({ _id: item._id, status: 'DRAFT', __v: item.get('__v') }).exec();
    if (result.deletedCount !== 1) await this.throwConcurrentOrState(item._id);
    await this.auditLogs.record(request, {
      action: 'WORKFLOW.DELETED', description: 'Đã xóa Workflow nháp.', outcome: AuditOutcome.SUCCESS,
      resource: { type: 'WORKFLOW_DEFINITION', id: item._id.toString(), code: item.code, name: item.name },
      changes: { before: { code: item.code, name: item.name, version: item.version, status: item.status } },
    });
    return { id: item._id.toString() };
  }

  private async resolveCreateVersion(
    code: string,
    form: StoredWorkflowForm,
    session?: ClientSession,
  ): Promise<{ version: number; previousVersionId?: Types.ObjectId }> {
    const existing = await queryWithSession(this.workflows
      .find({ code }), session)
      .select({ _id: 1, version: 1, status: 1, formDefinitionId: 1 })
      .sort({ version: -1 })
      .lean()
      .exec();
    if (!existing.length) return { version: 1 };
    if (existing.some((item) => item.status === 'DRAFT')) {
      throw new ConflictException({ field: 'code', message: 'Mã Workflow này đang có một phiên bản DRAFT.' });
    }
    const linkedFormIds = [...new Set(existing.map((item) => item.formDefinitionId.toString()))];
    const linkedForms = await queryWithSession(this.forms
      .find({ _id: { $in: linkedFormIds } }), session)
      .select({ code: 1 })
      .lean()
      .exec();
    if (linkedForms.length !== linkedFormIds.length || linkedForms.some((item) => item.code !== form.code)) {
      throw new ConflictException({ field: 'code', message: 'Mã Workflow đã tồn tại.' });
    }
    const latest = existing[0]!;
    return {
      version: Math.max(latest.version + 1, form.version),
      previousVersionId: latest._id,
    };
  }

  private async requireWorkflowForm(id: string, session?: ClientSession): Promise<StoredWorkflowForm> {
    // This real write conflicts with deletion, even though the workflow is a different document.
    // Keep it separate from __v/updatedAt so binding does not change the form editor revision.
    const query = session
      ? this.forms.findOneAndUpdate(
          { _id: id },
          { $inc: { referenceRevision: 1 } },
          { session, returnDocument: 'after', timestamps: false },
        )
      : this.forms.findById(id);
    const form = await query.select({ code: 1, name: 1, version: 1, status: 1, fields: 1 }).lean().exec();
    if (!form) throw new NotFoundException('Không tìm thấy Form Definition.');
    if (form.status !== 'DRAFT' && form.status !== 'PUBLISHED') {
      throw new ConflictException({
        code: 'WORKFLOW_FORM_STATUS_NOT_ALLOWED',
        message: 'Workflow DRAFT chỉ được liên kết với Form DRAFT hoặc PUBLISHED.',
      });
    }
    return form as StoredWorkflowForm;
  }

  private requireDraft(item: Pick<WorkflowDefinition, 'status'>): void {
    if (item.status !== 'DRAFT') throw new ConflictException({ code: 'WORKFLOW_NOT_EDITABLE', message: 'Chỉ Workflow DRAFT mới được chỉnh sửa hoặc xóa.' });
  }

  private async throwConcurrentOrState(
    id: Types.ObjectId,
    expectedStatus: WorkflowDefinition['status'] = 'DRAFT',
    session?: ClientSession,
  ): Promise<never> {
    const latest = await this.workflows.findById(id).select({ status: 1 }).session(session ?? null).lean().exec();
    if (!latest) throw new NotFoundException('Không tìm thấy Workflow Definition.');
    if (latest.status !== expectedStatus) throw new ConflictException({ code: 'WORKFLOW_NOT_EDITABLE', message: 'Trạng thái Workflow đã thay đổi.' });
    throw new ConflictException({ code: 'CONCURRENT_MODIFICATION', message: 'Workflow vừa được cập nhật ở nơi khác. Vui lòng tải lại.' });
  }

  private async formMap(items: readonly StoredWorkflow[], session?: ClientSession): Promise<Map<string, StoredForm>> {
    const ids = [...new Set(items.map((item) => item.formDefinitionId.toString()))];
    const forms = ids.length ? await queryWithSession(this.forms.find({ _id: { $in: ids } }), session).select({ code: 1, name: 1, version: 1, status: 1 }).lean().exec() : [];
    return new Map(forms.map((form) => [form._id.toString(), form as StoredForm]));
  }

  private toResponse(
    item: StoredWorkflow | WorkflowDefinitionDocument,
    forms: ReadonlyMap<string, StoredForm>,
    includeBpmnXml = true,
    requestWorkflowIds: ReadonlySet<string> = new Set(),
  ) {
    const formId = item.formDefinitionId.toString();
    const form = forms.get(formId);
    return {
      id: item._id.toString(), code: item.code, version: item.version, revision: this.documentRevision(item),
      ...(item.previousVersionId ? { previousVersionId: item.previousVersionId.toString() } : {}),
      name: item.name, ...(item.description ? { description: item.description } : {}),
      formDefinitionId: formId,
      ...(form ? { formDefinition: { id: form._id.toString(), code: form.code, name: form.name, version: form.version, status: form.status } } : {}),
      status: item.status,
      hasRequests: item.status === 'PUBLISHED' ? requestWorkflowIds.has(item._id.toString()) : false,
      ...(includeBpmnXml ? { bpmnXml: item.bpmnXml ?? '' } : {}), startStepKey: item.startStepKey, steps: withoutRetiredStepMetadata(item.steps),
      createdBy: item.createdBy.toString(),
      ...(item.updatedBy ? { updatedBy: item.updatedBy.toString() } : {}),
      ...(item.publishedBy ? { publishedBy: item.publishedBy.toString() } : {}),
      ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
      createdAt: item.createdAt, updatedAt: item.updatedAt,
    };
  }

  private async resolveRequestWorkflowIds(
    items: readonly Pick<StoredWorkflow, '_id' | 'formDefinitionId' | 'status'>[],
  ): Promise<Set<string>> {
    const published = items.filter((item) => item.status === 'PUBLISHED');
    if (!published.length) return new Set();
    const workflowIds = published.map((item) => item._id);
    const formIds = [...new Set(published.map((item) => item.formDefinitionId))];
    const [matchedWorkflows, matchedForms] = await Promise.all([
      this.requests.distinct('workflowDefinitionId', { workflowDefinitionId: { $in: workflowIds } }).exec(),
      this.requests.distinct('formDefinitionId', { formDefinitionId: { $in: formIds } }).exec(),
    ]);
    const wfSet = new Set(matchedWorkflows.map((id) => id.toString()));
    const formSet = new Set(matchedForms.map((id) => id.toString()));
    return new Set(
      published
        .filter((item) => wfSet.has(item._id.toString()) || formSet.has(item.formDefinitionId.toString()))
        .map((item) => item._id.toString()),
    );
  }

  private async inOptionalTransaction<T>(work: (session?: ClientSession) => Promise<T>): Promise<T> {
    if (!this.connection?.startSession) return work(undefined);
    const session = await this.connection.startSession();
    try {
      let result: T | undefined;
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result as T;
    } finally {
      await session.endSession();
    }
  }

  private actorId(request: RequestWithContext): Types.ObjectId {
    const id = request.user?.id;
    if (!id || !Types.ObjectId.isValid(id)) throw new UnauthorizedException('Không thể xác định người dùng hiện tại.');
    return new Types.ObjectId(id);
  }

  private documentRevision(item: StoredWorkflow | WorkflowDefinitionDocument): number {
    if ('get' in item && typeof item.get === 'function') {
      const revision = item.get('__v');
      return typeof revision === 'number' ? revision : 0;
    }
    return typeof item.__v === 'number' ? item.__v : 0;
  }

  private duplicateError(): ConflictException { return new ConflictException('Mã/version Workflow đã tồn tại hoặc Form đã có Workflow DRAFT.'); }

  private stableSerialize(value: unknown): string {
    if (value === null || value === undefined) return String(value);
    if (typeof value !== 'object') return JSON.stringify(value);
    if (value instanceof Types.ObjectId) return JSON.stringify(value.toString());
    if (Array.isArray(value)) return `[${value.map((item) => this.stableSerialize(item)).join(',')}]`;
    const record = value as Record<string, unknown>;
    const toJson = record.toJSON;
    if (typeof toJson === 'function') return this.stableSerialize(toJson.call(value));
    return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${this.stableSerialize(record[key])}`).join(',')}}`;
  }
}
