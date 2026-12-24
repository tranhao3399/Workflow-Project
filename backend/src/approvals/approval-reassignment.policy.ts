import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type ClientSession } from 'mongoose';
import { queryWithSession } from '../common/database/serialized-transaction.js';
import { OrganizationScopeService } from '../common/organization/organization-scope.service.js';
import { Department } from '../departments/schemas/department.schema.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { User } from '../users/schemas/user.schema.js';
import type { Request } from '../requests/schemas/request.schema.js';
import { AssigneeResolverService } from '../workflow-runtime/assignee-resolver.service.js';
import { evaluateWorkflowCondition } from '../workflow-runtime/condition-evaluator.service.js';
import { WorkflowRuntimeService } from '../workflow-runtime/workflow-runtime.service.js';
import type { ResolvedAssignee, RuntimeWorkflowSnapshot, RuntimeWorkflowStep } from '../workflow-runtime/workflow-runtime.types.js';
import { ApprovalTask } from './schemas/approval-task.schema.js';

type Task = ApprovalTask & { _id: Types.ObjectId };
type RequestContext = Pick<Request, 'status' | 'currentStepKey' | 'currentStepRunNo' | 'requesterUserId' | 'requesterEmployeeId' | 'requesterSnapshot' | 'workflowSnapshot' | 'formData'>;
const managerRules = new Set(['REQUESTER_DIRECT_MANAGER', 'REQUESTER_WORK_UNIT_MANAGER', 'REQUESTER_DEPARTMENT_MANAGER', 'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER', 'REQUESTER_PARENT_WORK_UNIT_MANAGER', 'REQUESTER_PARENT_DEPARTMENT_MANAGER', 'COMPANY_MANAGER']);
const MAX_HOPS = 100;

@Injectable()
export class ApprovalReassignmentPolicy {
  constructor(
    private readonly resolver: AssigneeResolverService,
    private readonly runtime: WorkflowRuntimeService,
    private readonly organization: OrganizationScopeService,
    @InjectModel(ApprovalTask.name) private readonly tasks: Model<ApprovalTask>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    @InjectModel(Department.name) private readonly departments: Model<Department>,
  ) {}

  /** Pure discovery: never assign, notify, add participants, or grant request access. */
  async findCandidates(request: RequestContext, task: Task, actorId: string, session?: ClientSession): Promise<ResolvedAssignee[]> {
    if (task.status !== 'PENDING' || request.status !== 'IN_PROGRESS'
      || request.currentStepKey !== task.stepKey || request.currentStepRunNo !== task.stepRunNo) return [];
    try {
      const snapshot = this.runtime.readSnapshot(request);
      const step = snapshot.steps.find(item => item.stepKey === task.stepKey);
      const storedSteps = request.workflowSnapshot as { steps?: Array<{ stepKey?: string; allowReassign?: boolean }> };
      if (!step || step.type !== 'APPROVAL' || !step.assigneeRule
        || storedSteps.steps?.find(item => item.stepKey === step.stepKey)?.allowReassign === false) return [];
      const candidates = await this.currentStepCandidates(request, step, session);
      if (!candidates.length) return [];
      const futureIds = await this.futureApproverIds(request, snapshot, step, session);
      const previous = await queryWithSession(this.tasks.find({
        requestId: task.requestId,
        $or: [{ stepKey: task.stepKey, stepRunNo: task.stepRunNo }, { status: { $in: ['PENDING', 'APPROVED'] } }],
      }).select({ assigneeUserId: 1, assigneeEmployeeId: 1 }), session).lean().exec();
      const excluded = new Set([actorId, task.assigneeUserId.toString(), request.requesterUserId?.toString(), ...futureIds, ...previous.map(item => item.assigneeUserId.toString())]);
      const excludedEmployees = new Set([request.requesterEmployeeId?.toString(), task.assigneeEmployeeId?.toString(), ...previous.map(item => item.assigneeEmployeeId?.toString())]);
      return candidates.filter(candidate => !excluded.has(candidate.userId.toString()) && (!candidate.employeeId || !excludedEmployees.has(candidate.employeeId.toString())));
    } catch (error) {
      // Missing/invalid business routing is not authority to widen the candidate pool.
      if (error instanceof BadRequestException || error instanceof ConflictException) return [];
      throw error;
    }
  }

  private async currentStepCandidates(request: RequestContext, step: RuntimeWorkflowStep, session?: ClientSession) {
    const rule = step.assigneeRule!;
    const exact = await this.resolver.resolveCandidates(request, rule, session);
    if (managerRules.has(rule.type)) {
      const managerIds = await this.managerAuthorityIds(request, rule.type, exact, session);
      if (!managerIds.size) return [];
      const users = await queryWithSession(this.users.find({ employeeId: { $in: [...managerIds] }, isActive: true }).select({ _id: 1 }), session).lean().exec();
      const managers = await this.resolver.resolveCandidates(request, { type: 'SPECIFIC_USER', userIds: users.map(user => user._id), includeInactive: false }, session);
      return this.withinDataScope(request, managers, session);
    }
    if (rule.type === 'ROLE_IN_REQUESTER_DEPARTMENT' || rule.type === 'POSITION_IN_REQUESTER_DEPARTMENT') {
      const workUnitId = request.requesterSnapshot.workUnitId?.toString();
      if (!workUnitId) return exact;
      const employees = await queryWithSession(this.employees.find({ _id: { $in: exact.flatMap(candidate => candidate.employeeId ? [candidate.employeeId] : []) } }).select({ workUnitId: 1 }), session).lean().exec();
      const localEmployees = new Set(employees.filter(employee => employee.workUnitId?.toString() === workUnitId).map(employee => employee._id.toString()));
      const allowed: ResolvedAssignee[] = [];
      for (const candidate of exact) {
        if ((candidate.employeeId && localEmployees.has(candidate.employeeId.toString())) || await this.organization.canAccessRequest(candidate.userId.toString(), request, session)) allowed.push(candidate);
      }
      return allowed;
    }
    // ROLE and SPECIFIC_USER are explicit BPMN authority, rather than an inferred peer match.
    return exact;
  }

  private async withinDataScope(request: RequestContext, candidates: ResolvedAssignee[], session?: ClientSession) {
    const allowed: ResolvedAssignee[] = [];
    for (const candidate of candidates) {
      if (await this.organization.canAccessRequest(candidate.userId.toString(), request, session)) allowed.push(candidate);
    }
    return allowed;
  }

  private async managerAuthorityIds(request: RequestContext, type: string, exact: ResolvedAssignee[], session?: ClientSession) {
    const managers = new Set(exact.flatMap(candidate => candidate.employeeId ? [candidate.employeeId.toString()] : []));
    const unitId = request.requesterSnapshot.workUnitId ?? request.requesterSnapshot.departmentId;
    const roots = type === 'REQUESTER_DIRECT_MANAGER'
      ? [unitId, request.requesterSnapshot.departmentId]
      : [type === 'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER' ? request.requesterSnapshot.departmentId : unitId];
    for (const root of roots) {
      let id: string | undefined = root?.toString();
      const visited = new Set<string>();
      for (let hop = 0; id; hop++) {
        if (visited.has(id) || hop >= MAX_HOPS) throw new ConflictException('Cấu trúc tổ chức không hợp lệ.');
        visited.add(id);
        const unit = await queryWithSession(this.departments.findOne({ _id: id, isActive: true }).select({ parentId: 1, managerEmployeeId: 1, unitType: 1 }), session).lean().exec();
        if (!unit) break;
        const eligibleLevel = type === 'COMPANY_MANAGER' ? unit.unitType === 'COMPANY'
          : ['REQUESTER_PARENT_WORK_UNIT_MANAGER', 'REQUESTER_PARENT_DEPARTMENT_MANAGER'].includes(type) ? hop > 0 : true;
        if (eligibleLevel && unit.managerEmployeeId) managers.add(unit.managerEmployeeId.toString());
        id = unit.parentId?.toString();
      }
    }
    const managementRoots = [...managers];
    for (const root of managementRoots) {
      let id: string | undefined = root;
      const visited = new Set<string>();
      for (let hop = 0; id; hop++) {
        if (visited.has(id) || hop >= MAX_HOPS) throw new ConflictException('Tuyến quản lý không hợp lệ.');
        visited.add(id);
        const employee = await queryWithSession(this.employees.findOne({ _id: id, isActive: true }).select({ managerId: 1 }), session).lean().exec();
        if (!employee) break;
        managers.add(id);
        id = employee.managerId?.toString();
      }
    }
    return managers;
  }

  private async futureApproverIds(request: RequestContext, snapshot: RuntimeWorkflowSnapshot, current: RuntimeWorkflowStep, session?: ClientSession) {
    const steps = new Map(snapshot.steps.map(step => [step.stepKey, step]));
    const queue: Array<{ key: string; outcome: 'APPROVED' | 'REJECTED' }> = [];
    const nextDecisions = (step: RuntimeWorkflowStep) => {
      const approved = step.onNextStepKey ?? step.onApproveStepKey;
      if (!approved) throw new BadRequestException('Thiếu nhánh phê duyệt trong snapshot.');
      queue.push({ key: approved, outcome: 'APPROVED' });
      const rejected = step.onRejectStepKey ?? step.onNextStepKey;
      // Match runtime: without an explicit rejection path or decision gateway, rejection ends processing.
      if (rejected && (step.onRejectStepKey || (steps.get(rejected)?.type === 'CONDITION' && steps.get(rejected)?.condition?.source === 'APPROVAL_OUTCOME'))) queue.push({ key: rejected, outcome: 'REJECTED' });
    };
    nextDecisions(current);
    const visited = new Set<string>();
    const reserved = new Set<string>();
    while (queue.length) {
      const item = queue.shift()!;
      const state = `${item.key}:${item.outcome}`;
      if (item.key === current.stepKey || visited.has(state)) continue;
      visited.add(state);
      const step = steps.get(item.key);
      if (!step) throw new BadRequestException('Nhánh tiếp theo không tồn tại trong snapshot.');
      if (step.type === 'END') continue;
      if (step.type === 'APPROVAL') {
        if (!step.assigneeRule) throw new BadRequestException('Thiếu quy tắc người phê duyệt tiếp theo.');
        for (const candidate of await this.resolver.resolveCandidates(request, step.assigneeRule, session)) reserved.add(candidate.userId.toString());
        nextDecisions(step);
      } else if (step.type === 'ACTION') {
        if (!step.onNextStepKey) throw new BadRequestException('Thiếu bước sau tác vụ tự động.');
        queue.push({ key: step.onNextStepKey, outcome: item.outcome });
      } else {
        if (!step.condition) throw new BadRequestException('Thiếu điều kiện rẽ nhánh.');
        const matched = evaluateWorkflowCondition({ formData: request.formData, requesterSnapshot: request.requesterSnapshot, lastApprovalOutcome: item.outcome }, step.condition);
        const key = matched ? step.onTrueStepKey : step.onFalseStepKey;
        if (!key) throw new BadRequestException('Thiếu nhánh điều kiện.');
        queue.push({ key, outcome: item.outcome });
      }
    }
    return reserved;
  }
}
