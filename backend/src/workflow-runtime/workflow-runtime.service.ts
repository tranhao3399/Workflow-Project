import { BadRequestException, ConflictException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { ApprovalTask } from '../approvals/schemas/approval-task.schema.js';
import { isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import { Employee } from '../employees/schemas/employee.schema.js';
import { formatRequestNotificationSummary, RESUBMITTED_APPROVAL_ACTION } from '../notifications/notification-request-format.helper.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  extractLeaveDaysFromFormData,
  extractLeaveDeductionConfig,
  hasBalanceDeductWorkflowStep,
  roundLeaveDays,
} from '../requests/leave-deduction.helper.js';
import { Request, type RequestDocument } from '../requests/schemas/request.schema.js';
import { captureRevisionRoutingData } from '../requests/revision-routing.helper.js';
import {
  approvalModes,
  assigneeRuleTypes,
  workflowActionTypes,
  workflowConditionOperators,
  workflowConditionSources,
  workflowEndResults,
  workflowStepTypes,
  type ApprovalMode,
  type WorkflowEndResult,
} from '../workflow-definitions/schemas/workflow-definition.schema.js';
import { AssigneeResolverService } from './assignee-resolver.service.js';
import { ConditionEvaluatorService } from './condition-evaluator.service.js';
import { WorkflowHistoryService } from './workflow-history.service.js';
import type {
  ApprovalDecisionContext,
  ApprovalTransitionOutcome,
  RuntimeActionConfig,
  RuntimeAssigneeRule,
  RuntimeCondition,
  RuntimeWorkflowSnapshot,
  RuntimeWorkflowStep,
  ResubmissionNotificationContext,
  WorkflowRuntimeResult,
} from './workflow-runtime.types.js';

@Injectable()
export class WorkflowRuntimeService {
  constructor(
    @InjectModel(ApprovalTask.name) private readonly tasks: Model<ApprovalTask>,
    @InjectModel(Employee.name) private readonly employees: Model<Employee>,
    private readonly assigneeResolver: AssigneeResolverService,
    private readonly conditionEvaluator: ConditionEvaluatorService,
    private readonly history: WorkflowHistoryService,
    private readonly notifications: NotificationsService,
    @Optional() @InjectModel(Request.name) private readonly requests?: Model<Request>,
  ) {}

  async start(request: RequestDocument, session: ClientSession): Promise<WorkflowRuntimeResult> {
    if (request.status !== 'DRAFT') {
      throw this.runtimeConflict('WORKFLOW_ALREADY_STARTED', 'Chỉ có thể khởi chạy Workflow cho phiếu DRAFT.');
    }
    const snapshot = this.snapshot(request);
    request.status = 'IN_PROGRESS';
    request.currentStepKey = undefined;
    request.currentStepRunNo = undefined;
    return this.advanceWithSnapshot(request, snapshot, snapshot.startStepKey, session);
  }

  async advance(
    request: RequestDocument,
    stepKey: string,
    session: ClientSession,
    resubmission?: ResubmissionNotificationContext,
  ): Promise<WorkflowRuntimeResult> {
    if (request.status !== 'IN_PROGRESS') {
      throw this.runtimeConflict('WORKFLOW_NOT_IN_PROGRESS', 'Phiếu không ở trạng thái cho phép tiếp tục Workflow.');
    }
    return this.advanceWithSnapshot(request, this.snapshot(request), stepKey, session, undefined, undefined, resubmission);
  }

  async enterApprovalStep(
    request: RequestDocument,
    step: RuntimeWorkflowStep,
    session: ClientSession,
    actorUserId?: string,
    resubmission?: ResubmissionNotificationContext,
  ): Promise<WorkflowRuntimeResult> {
    if (step.type !== 'APPROVAL' || !step.assigneeRule || !step.approvalMode) {
      throw this.invalidSnapshot(`Bước ${step.stepKey} không có cấu hình phê duyệt hợp lệ.`);
    }
    const assignees = await this.assigneeResolver.resolve(
      request,
      step.assigneeRule,
      session,
      { allowSelfApproval: step.allowSelfApproval, directManagerEmployeeId: resubmission?.directManagerEmployeeId },
    );
    const requiredApprovals = this.requiredApprovals(step.approvalMode, assignees.length);
    const stepRunNo = (request.currentStepRunNo ?? 0) + 1;
    const assignedAt = new Date();
    const dueAt = step.dueInHours
      ? new Date(assignedAt.getTime() + step.dueInHours * 60 * 60 * 1000)
      : undefined;

    request.status = 'IN_PROGRESS';
    request.currentStepKey = step.stepKey;
    request.currentStepRunNo = stepRunNo;
    await request.save({ session });

    let tasks;
    try {
      tasks = await this.tasks.insertMany(assignees.map((assignee) => ({
        requestId: request._id,
        stepKey: step.stepKey,
        stepNameSnapshot: step.name,
        stepRunNo,
        assigneeUserId: assignee.userId,
        assigneeEmployeeId: assignee.employeeId,
        assigneeSnapshot: assignee.snapshot,
        assigneeRuleSnapshot: this.assigneeRuleSnapshot(step.assigneeRule!),
        approvalMode: step.approvalMode,
        requiredApprovals,
        revisionRound: request.revisionRound,
        status: 'PENDING',
        assignedAt,
        dueAt,
      })), { session, ordered: true });
    } catch (error) {
      if (isMongoDuplicateKeyError(error)) {
        throw this.runtimeConflict(
          'APPROVAL_TASK_ALREADY_EXISTS',
          'Nhiệm vụ phê duyệt cho bước chạy này đã tồn tại.',
        );
      }
      throw error;
    }

    for (const task of tasks) {
      const requesterName = request.requesterSnapshot?.fullName || 'Nhân viên';
      const requestSummary = formatRequestNotificationSummary(request.title, request.requestNo);
      await this.history.record(request, {
        taskId: task._id,
        stepKey: step.stepKey,
        stepRunNo,
        action: 'ASSIGNED',
        metadata: { approvalMode: step.approvalMode, requiredApprovals },
      }, session);
      const createdByUserId = actorUserId ?? request.requesterUserId;
      const combined = Boolean(resubmission?.revisionActorUserIds.has(task.assigneeUserId.toString()));
      await this.notifications.createPersonal({
        recipientUserId: task.assigneeUserId,
        type: 'APPROVAL',
        title: combined ? 'Phiếu đã được bổ sung và gửi lại' : 'Bạn có phiếu cần phê duyệt',
        message: combined
          ? `${requesterName} đã bổ sung và gửi lại ${requestSummary} — Cần phê duyệt tại bước ${step.name}.`
          : `${requesterName} vừa gửi ${requestSummary} — Bước: ${step.name}.`,
        link: combined
          ? `/requests/${request._id.toString()}?from=approval-inbox&taskId=${task._id.toString()}`
          : `/requests/${request._id.toString()}?from=approval-inbox`,
        resource: { type: 'APPROVAL_TASK', id: task._id },
        ...(createdByUserId ? { createdByUserId } : {}),
        data: {
          ...(resubmission ? { revisionRound: resubmission.revisionRound } : {}),
          ...(combined && resubmission ? { action: RESUBMITTED_APPROVAL_ACTION, resubmittedAt: resubmission.resubmittedAt.toISOString(), taskId: task._id.toString() } : {}),
          requestId: request._id.toString(),
          requestNo: request.requestNo,
          stepKey: step.stepKey,
          stepRunNo,
          assignedAt: assignedAt.toISOString(),
          ...(dueAt ? { dueAt: dueAt.toISOString() } : {}),
        },
        dedupeKey: this.notificationDedupeKey(
          request._id,
          step.stepKey,
          stepRunNo,
          resubmission ? `${combined ? RESUBMITTED_APPROVAL_ACTION : 'ASSIGNED'}:RESUBMISSION:${resubmission.revisionRound}` : 'ASSIGNED',
        ),
      }, session);
    }

    return {
      state: 'AWAITING_APPROVAL',
      requestStatus: request.status,
      currentStepKey: step.stepKey,
      stepRunNo,
      taskIds: tasks.map((task) => task._id.toString()),
      requiredApprovals,
    };
  }

  async continueTransition(
    request: RequestDocument,
    outcome: ApprovalTransitionOutcome,
    session: ClientSession,
    decisionContext?: ApprovalDecisionContext,
  ): Promise<WorkflowRuntimeResult> {
    if (request.status !== 'IN_PROGRESS' || !request.currentStepKey) {
      throw this.runtimeConflict('WORKFLOW_NOT_AT_APPROVAL', 'Phiếu không dừng tại một bước phê duyệt đang hoạt động.');
    }
    const snapshot = this.snapshot(request);
    const currentStep = snapshot.steps.find((step) => step.stepKey === request.currentStepKey);
    if (!currentStep || currentStep.type !== 'APPROVAL') {
      throw this.invalidSnapshot('Bước hiện tại của phiếu không phải là bước phê duyệt hợp lệ.');
    }

    const targetStepKey = outcome === 'REVISION_REQUESTED'
      ? (currentStep.onRevisionStepKey ?? currentStep.stepKey)
      : outcome === 'APPROVED'
        ? (currentStep.onNextStepKey ?? currentStep.onApproveStepKey)
        : (currentStep.onRejectStepKey ?? currentStep.onNextStepKey);
    if (!targetStepKey) {
      throw this.invalidSnapshot(`Bước ${currentStep.stepKey} thiếu transition cho kết quả ${outcome}.`);
    }

    const comment = decisionContext?.comment?.trim();
    const actorName = decisionContext?.actorName?.trim();

    if (outcome === 'REVISION_REQUESTED') {
      const stepRunNo = request.currentStepRunNo ?? 0;
      const requestSummary = formatRequestNotificationSummary(request.title, request.requestNo);
      request.status = 'REVISION_REQUESTED';
      request.currentStepKey = targetStepKey;
      request.revisionRoutingData = captureRevisionRoutingData(request.workflowSnapshot, request.formData);
      request.markModified('revisionRoutingData');
      await request.save({ session });
      await this.notifications.createPersonal({
        recipientUserId: request.requesterUserId,
        type: 'REVISION',
        title: 'Phiếu cần bổ sung thông tin',
        message: `${requestSummary} cần bổ sung thông tin tại bước ${currentStep.name}.`,
        link: `/requests/${request._id.toString()}`,
        resource: { type: 'REQUEST', id: request._id },
        ...(decisionContext?.actorUserId ? { createdByUserId: decisionContext.actorUserId } : {}),
        data: {
          requestId: request._id.toString(),
          requestNo: request.requestNo,
          stepKey: currentStep.stepKey,
          stepRunNo,
          result: 'REVISION_REQUESTED',
          ...(comment ? { comment } : {}),
          ...(actorName ? { actorName } : {}),
        },
        dedupeKey: this.notificationDedupeKey(
          request._id,
          currentStep.stepKey,
          stepRunNo,
          'REVISION_REQUESTED',
        ),
      }, session);
      return {
        state: 'REVISION_REQUESTED',
        requestStatus: request.status,
        currentStepKey: targetStepKey,
        stepRunNo: request.currentStepRunNo,
      };
    }
    if (outcome === 'REJECTED' && !currentStep.onRejectStepKey) {
      const nextStep = snapshot.steps.find((step) => step.stepKey === targetStepKey);
      if (!nextStep) {
        throw this.invalidSnapshot(`Không tìm thấy Workflow step: ${targetStepKey}`);
      }
      const routesApprovalOutcome = nextStep.type === 'CONDITION'
        && nextStep.condition?.source === 'APPROVAL_OUTCOME';
      if (!routesApprovalOutcome) {
        return this.complete(
          request,
          nextStep.type === 'END' ? nextStep : currentStep,
          session,
          decisionContext,
          'REJECTED',
        );
      }
    }
    return this.advanceWithSnapshot(
      request,
      snapshot,
      targetStepKey,
      session,
      outcome === 'APPROVED' || outcome === 'REJECTED' ? outcome : undefined,
      decisionContext,
    );
  }

  async complete(
    request: RequestDocument,
    step: RuntimeWorkflowStep,
    session: ClientSession,
    decisionContext?: ApprovalDecisionContext,
    endResultOverride?: WorkflowEndResult,
  ): Promise<WorkflowRuntimeResult> {
    const resolvedEndResult = endResultOverride ?? (step.type === 'END' ? step.endResult : undefined);
    if (!resolvedEndResult) {
      throw this.invalidSnapshot(`Bước ${step.stepKey} không có endResult hợp lệ.`);
    }
    const fromStatus = request.status;
    const stepRunNo = request.currentStepRunNo ?? 0;
    let leaveDeductionMetadata: Record<string, unknown> = {};
    const workflowSteps = (request.workflowSnapshot as { steps?: unknown } | undefined)?.steps;
    if (
      resolvedEndResult === 'APPROVED' &&
      (!request.leaveDeductionApplied || request.leaveDeductionApplied.refundedAt) &&
      !hasBalanceDeductWorkflowStep(workflowSteps)
    ) {
      const leaveConfig = extractLeaveDeductionConfig(
        (request.formSnapshot as { settings?: unknown } | undefined)?.settings,
      );
      if (leaveConfig?.enabled) {
        const days = extractLeaveDaysFromFormData(request.formData, leaveConfig.fieldKey);
        if (days === undefined || days < 0) {
          throw this.runtimeConflict(
            'INVALID_LEAVE_DEDUCTION_DAYS',
            'Số ngày nghỉ phép trên phiếu không hợp lệ để khấu trừ quỹ phép năm.',
          );
        }
        if (days > 0) {
          const updatedEmployee = await this.employees
            .findOneAndUpdate(
              {
                _id: request.requesterEmployeeId,
                annualLeaveDays: {
                  $gte: days,
                },
              },
              { $inc: { annualLeaveDays: -days } },
              { session, returnDocument: 'after' },
            )
            .select({ annualLeaveDays: 1 })
            .exec();
          if (!updatedEmployee) {
            throw await this.insufficientLeaveConflict(request.requesterEmployeeId, session);
          }
          request.leaveDeductionApplied = {
            fieldKey: leaveConfig.fieldKey!,
            days,
            deductedAt: new Date(),
          };
          request.markModified('leaveDeductionApplied');
          const remainingLeave = (updatedEmployee as unknown as { annualLeaveDays?: unknown }).annualLeaveDays;
          leaveDeductionMetadata = {
            leaveDeductedDays: days,
            ...(typeof remainingLeave === 'number'
              ? { remainingAnnualLeaveDays: roundLeaveDays(remainingLeave) }
              : {}),
          };
        }
      }
    } else if (
      resolvedEndResult === 'REJECTED' &&
      request.leaveDeductionApplied &&
      !request.leaveDeductionApplied.refundedAt
    ) {
      const refundDays = roundLeaveDays(request.leaveDeductionApplied.days);
      if (refundDays > 0) {
        const updatedEmployee = await this.employees
          .findOneAndUpdate(
            { _id: request.requesterEmployeeId },
            { $inc: { annualLeaveDays: refundDays } },
            { session, returnDocument: 'after' },
          )
          .select({ annualLeaveDays: 1 })
          .exec();
        request.leaveDeductionApplied = {
          ...request.leaveDeductionApplied,
          refundedAt: new Date(),
        };
        request.markModified('leaveDeductionApplied');
        const remainingLeave = (updatedEmployee as unknown as { annualLeaveDays?: unknown } | null)?.annualLeaveDays;
        leaveDeductionMetadata = {
          leaveRefundedDays: refundDays,
          ...(typeof remainingLeave === 'number'
            ? { remainingAnnualLeaveDays: roundLeaveDays(remainingLeave) }
            : {}),
        };
      }
    }
    request.status = resolvedEndResult;
    request.completedAt = new Date();
    request.currentStepKey = undefined;
    request.currentStepRunNo = undefined;
    await request.save({ session });
    await this.history.record(request, {
      stepKey: step.stepKey,
      action: 'COMPLETED',
      fromStatus,
      toStatus: request.status,
      metadata: {
        endResult: resolvedEndResult,
        ...leaveDeductionMetadata,
      },
    }, session);
    const requestSummary = formatRequestNotificationSummary(request.title, request.requestNo);
    const comment = decisionContext?.comment?.trim();
    const actorName = decisionContext?.actorName?.trim();
    const decisionStepKey = decisionContext?.decisionStepKey?.trim();
    await this.notifications.createPersonal({
      recipientUserId: request.requesterUserId,
      type: 'DECISION',
      title: resolvedEndResult === 'APPROVED' ? 'Phiếu đã được phê duyệt' : 'Phiếu đã bị từ chối',
      message: resolvedEndResult === 'REJECTED' && comment
        ? `${requestSummary} đã bị từ chối. Lý do: ${comment}`
        : `${requestSummary} đã ${resolvedEndResult === 'APPROVED' ? 'được phê duyệt' : 'bị từ chối'}.`,
      link: `/requests/${request._id.toString()}`,
      resource: { type: 'REQUEST', id: request._id },
      ...(decisionContext?.actorUserId ? { createdByUserId: decisionContext.actorUserId } : {}),
      data: {
        requestId: request._id.toString(),
        requestNo: request.requestNo,
        stepKey: step.stepKey,
        stepRunNo,
        result: resolvedEndResult,
        ...(comment ? { comment } : {}),
        ...(actorName ? { actorName } : {}),
        ...(decisionStepKey ? { decisionStepKey } : {}),
      },
      dedupeKey: this.notificationDedupeKey(
        request._id,
        step.stepKey,
        stepRunNo,
        resolvedEndResult,
      ),
    }, session);
    return { state: 'COMPLETED', requestStatus: request.status };
  }

  private async advanceWithSnapshot(
    request: RequestDocument,
    snapshot: RuntimeWorkflowSnapshot,
    initialStepKey: string,
    session: ClientSession,
    lastApprovalOutcome?: ApprovalTransitionOutcome,
    decisionContext?: ApprovalDecisionContext,
    resubmission?: ResubmissionNotificationContext,
  ): Promise<WorkflowRuntimeResult> {
    const steps = new Map(snapshot.steps.map((step) => [step.stepKey, step]));
    let stepKey = initialStepKey;
    for (let hop = 0; hop < snapshot.steps.length; hop += 1) {
      const step = steps.get(stepKey);
      if (!step) throw this.invalidSnapshot(`Không tìm thấy Workflow step: ${stepKey}`);
      if (step.type === 'APPROVAL') {
        return this.enterApprovalStep(request, step, session, decisionContext?.actorUserId, resubmission);
      }
      if (step.type === 'END') {
        const effectiveEndResult = step.endResult === 'REJECTED' || lastApprovalOutcome === 'REJECTED'
          ? 'REJECTED'
          : undefined;
        return this.complete(request, step, session, decisionContext, effectiveEndResult);
      }
      if (step.type === 'ACTION') {
        if (!step.actionConfig) {
          throw this.invalidSnapshot(`Bước hành động ${step.stepKey} thiếu cấu hình actionConfig.`);
        }
        if (!step.onNextStepKey) {
          throw this.invalidSnapshot(`Bước hành động ${step.stepKey} thiếu transition tiếp theo.`);
        }
        await this.executeActionStep(request, step, session);
        stepKey = step.onNextStepKey;
        continue;
      }
      if (!step.condition) throw this.invalidSnapshot(`Bước điều kiện ${step.stepKey} thiếu cấu hình condition.`);

      const result = this.conditionEvaluator.evaluate(request, step.condition, lastApprovalOutcome);
      await this.history.record(request, {
        stepKey: step.stepKey,
        action: 'CONDITION_EVALUATED',
        metadata: {
          source: step.condition.source,
          fieldKey: step.condition.fieldKey,
          operator: step.condition.operator,
          result,
        },
      }, session);
      const nextStepKey = result ? step.onTrueStepKey : step.onFalseStepKey;
      if (!nextStepKey) {
        throw this.invalidSnapshot(`Bước điều kiện ${step.stepKey} thiếu transition ${result ? 'TRUE' : 'FALSE'}.`);
      }
      stepKey = nextStepKey;
    }
    throw new BadRequestException({
      code: 'WORKFLOW_HOP_LIMIT_EXCEEDED',
      message: 'Workflow vượt quá giới hạn số bước cho phép. Có thể snapshot chứa vòng lặp.',
    });
  }

  /** Parse only the request's frozen version; this performs no runtime actions. */
  readSnapshot(request: Pick<Request, 'workflowSnapshot'>): RuntimeWorkflowSnapshot {
    return this.snapshot(request);
  }

  private snapshot(request: Pick<Request, 'workflowSnapshot'>): RuntimeWorkflowSnapshot {
    const value = request.workflowSnapshot;
    if (!this.isRecord(value)) throw this.invalidSnapshot('Phiếu chưa có workflowSnapshot hợp lệ.');
    const startStepKey = this.requiredString(value.startStepKey, 'startStepKey');
    if (!Array.isArray(value.steps) || value.steps.length === 0) {
      throw this.invalidSnapshot('workflowSnapshot phải có ít nhất một step.');
    }
    const steps = value.steps.map((step, index) => this.parseStep(step, index));
    const keys = new Set<string>();
    for (const step of steps) {
      if (keys.has(step.stepKey)) throw this.invalidSnapshot(`Workflow có stepKey trùng: ${step.stepKey}`);
      keys.add(step.stepKey);
    }
    if (!keys.has(startStepKey)) throw this.invalidSnapshot('startStepKey không tham chiếu đến step tồn tại.');
    return { startStepKey, steps };
  }

  private parseStep(value: unknown, index: number): RuntimeWorkflowStep {
    if (!this.isRecord(value)) throw this.invalidSnapshot(`Workflow step tại vị trí ${index} không hợp lệ.`);
    const stepKey = this.requiredString(value.stepKey, `steps.${index}.stepKey`).toUpperCase();
    const name = this.requiredString(value.name, `steps.${index}.name`);
    const type = this.enumValue(value.type, workflowStepTypes, `steps.${index}.type`);
    const base = {
      stepKey,
      name,
      type,
      ...this.optionalPositiveNumber(value.dueInHours, `steps.${index}.dueInHours`),
      ...this.optionalTransition(value, 'onApproveStepKey'),
      ...this.optionalTransition(value, 'onRejectStepKey'),
      ...this.optionalTransition(value, 'onRevisionStepKey'),
      ...this.optionalTransition(value, 'onTrueStepKey'),
      ...this.optionalTransition(value, 'onFalseStepKey'),
      ...this.optionalTransition(value, 'onNextStepKey'),
    };

    if (type === 'APPROVAL') {
      return {
        ...base,
        approvalMode: this.enumValue(value.approvalMode, approvalModes, `steps.${index}.approvalMode`),
        assigneeRule: this.parseAssigneeRule(value.assigneeRule, index),
      };
    }
    if (type === 'CONDITION') return { ...base, condition: this.parseCondition(value.condition, index) };
    if (type === 'ACTION') return { ...base, actionConfig: this.parseActionConfig(value.actionConfig, index) };
    return {
      ...base,
      endResult: this.enumValue(value.endResult, workflowEndResults, `steps.${index}.endResult`),
    };
  }

  private async executeActionStep(
    request: RequestDocument,
    step: RuntimeWorkflowStep,
    session: ClientSession,
  ): Promise<void> {
    const config = step.actionConfig!;
    const stepRunNo = (request.currentStepRunNo ?? 0) + 1;
    request.currentStepRunNo = stepRunNo;

    if (config.actionType === 'BALANCE_DEDUCT') {
      if (request.leaveDeductionApplied && !request.leaveDeductionApplied.refundedAt) {
        await this.history.record(request, {
          stepKey: step.stepKey,
          stepRunNo,
          action: 'ACTION_EXECUTED',
          comment: `Bước tự động "${step.name}" bỏ qua khấu trừ trùng (đã trừ ${request.leaveDeductionApplied.days} ngày phép).`,
          metadata: {
            actionType: config.actionType,
            skippedDuplicate: true,
            leaveDeductedDays: request.leaveDeductionApplied.days,
          },
        }, session);
        return;
      }
      const days = extractLeaveDaysFromFormData(request.formData, config.fieldKey);
      if (days === undefined || days < 0) {
        throw this.runtimeConflict(
          'INVALID_LEAVE_DEDUCTION_DAYS',
          'Số ngày nghỉ phép trên phiếu không hợp lệ để khấu trừ quỹ phép năm.',
        );
      }
      let remainingAnnualLeaveDays: number | undefined;
      if (days > 0) {
        const updatedEmployee = await this.employees
          .findOneAndUpdate(
            {
              _id: request.requesterEmployeeId,
              annualLeaveDays: {
                $gte: days,
              },
            },
            { $inc: { annualLeaveDays: -days } },
            { session, returnDocument: 'after' },
          )
          .select({ annualLeaveDays: 1 })
          .exec();
        if (!updatedEmployee) {
          throw await this.insufficientLeaveConflict(request.requesterEmployeeId, session);
        }
        request.leaveDeductionApplied = {
          fieldKey: config.fieldKey!,
          days,
          deductedAt: new Date(),
        };
        request.markModified('leaveDeductionApplied');
        await request.save({ session });
        const rawRemaining = (updatedEmployee as unknown as { annualLeaveDays?: unknown }).annualLeaveDays;
        if (typeof rawRemaining === 'number') {
          remainingAnnualLeaveDays = roundLeaveDays(rawRemaining);
        }
      }
      await this.history.record(request, {
        stepKey: step.stepKey,
        stepRunNo,
        action: 'ACTION_EXECUTED',
        comment: `Đã thực thi "${step.name}": khấu trừ ${days} ngày phép năm.`,
        metadata: {
          actionType: config.actionType,
          leaveDeductedDays: days,
          ...(remainingAnnualLeaveDays !== undefined ? { remainingAnnualLeaveDays } : {}),
        },
      }, session);
      return;
    }

    if (!config.assigneeRule) {
      throw this.invalidSnapshot(`Bước gửi thông báo ${step.stepKey} thiếu assigneeRule.`);
    }
    const recipients = await this.assigneeResolver.resolveNotificationRecipients(
      request,
      config.assigneeRule,
      session,
    );
    const recipientUserIds = Array.from(
      new Map(recipients.map((recipient) => [recipient.userId.toString(), recipient.userId])).values(),
    );
    if (recipientUserIds.length > 0) {
      if (this.requests) {
        await this.requests
          .updateOne(
            { _id: request._id },
            { $addToSet: { notifiedUserIds: { $each: recipientUserIds } } },
            { session },
          )
          .exec();
      }
      const existingIds = new Set((request.notifiedUserIds ?? []).map((id) => id.toString()));
      const addedIds = recipientUserIds.filter((id) => !existingIds.has(id.toString()));
      if (addedIds.length > 0) {
        request.notifiedUserIds = [...(request.notifiedUserIds ?? []), ...addedIds];
      }
    }
    const title = config.notificationTitle?.trim() || 'Thông báo theo dõi phiếu';
    const requestNo = request.requestNo?.trim();
    const requestTitle = request.title?.trim();
    const creatorName = request.requesterSnapshot?.fullName?.trim() || 'Nhân viên';
    const stepName = step.name?.trim();
    const requestLabel = requestTitle && requestNo
      ? `Phiếu ${requestTitle} (${requestNo})`
      : requestTitle
        ? `Phiếu ${requestTitle}`
        : requestNo
          ? `Phiếu ${requestNo}`
          : 'Phiếu yêu cầu';
    const customMessage = config.notificationMessage?.trim();
    const message = customMessage
      ? requestNo && !customMessage.toUpperCase().includes(requestNo.toUpperCase())
        ? `[${requestNo}] ${customMessage}`
        : customMessage
      : stepName && stepName !== 'Gửi thông báo tự động'
        ? `${requestLabel} của ${creatorName} đã qua bước "${stepName}".`
        : `${requestLabel} của ${creatorName} vừa được gửi thông tin đến bạn.`;
    for (const recipient of recipients) {
      await this.notifications.createPersonal({
        recipientUserId: recipient.userId,
        type: 'WORKFLOW',
        title,
        message,
        link: `/requests/${request._id.toString()}`,
        resource: { type: 'REQUEST', id: request._id },
        data: {
          requestId: request._id.toString(),
          requestNo: request.requestNo,
          stepKey: step.stepKey,
          stepRunNo,
          actionType: config.actionType,
        },
        dedupeKey: this.notificationDedupeKey(
          request._id,
          step.stepKey,
          stepRunNo,
          'ACTION_NOTIFICATION',
        ),
      }, session);
    }
    await this.history.record(request, {
      stepKey: step.stepKey,
      stepRunNo,
      action: 'ACTION_EXECUTED',
      comment: recipients.length > 0
        ? `Đã thực thi "${step.name}": gửi thông báo cho ${recipients.length} người nhận.`
        : `Bước "${step.name}" không tìm thấy người nhận thông báo hợp lệ. Quy trình tiếp tục.`,
      metadata: {
        actionType: config.actionType,
        recipientCount: recipients.length,
        ...(recipients.length === 0 && { warningCode: 'NO_NOTIFICATION_RECIPIENTS' }),
        recipientUserIds: recipientUserIds.map(id => id.toString()),
      },
    }, session);
  }

  private parseActionConfig(value: unknown, stepIndex: number): RuntimeActionConfig {
    if (!this.isRecord(value)) throw this.invalidSnapshot(`steps.${stepIndex}.actionConfig không hợp lệ.`);
    const actionType = this.enumValue(value.actionType, workflowActionTypes, `steps.${stepIndex}.actionConfig.actionType`);
    if (actionType === 'BALANCE_DEDUCT') {
      return {
        actionType,
        fieldKey: this.requiredString(value.fieldKey, `steps.${stepIndex}.actionConfig.fieldKey`),
      };
    }
    return {
      actionType,
      assigneeRule: this.parseAssigneeRule(value.assigneeRule, stepIndex),
      ...(typeof value.notificationTitle === 'string' && value.notificationTitle.trim()
        ? { notificationTitle: value.notificationTitle.trim() }
        : {}),
      ...(typeof value.notificationMessage === 'string' && value.notificationMessage.trim()
        ? { notificationMessage: value.notificationMessage.trim() }
        : {}),
    };
  }

  private parseAssigneeRule(value: unknown, stepIndex: number): RuntimeAssigneeRule {
    if (!this.isRecord(value)) throw this.invalidSnapshot(`steps.${stepIndex}.assigneeRule không hợp lệ.`);
    return {
      type: this.enumValue(value.type, assigneeRuleTypes, `steps.${stepIndex}.assigneeRule.type`),
      ...this.optionalObjectIdArray(value.roleIds, 'roleIds'),
      ...this.optionalObjectIdArray(value.positionIds, 'positionIds'),
      ...this.optionalObjectIdArray(value.userIds, 'userIds'),
      ...this.optionalObjectId(value.departmentId, 'departmentId'),
      includeInactive: value.includeInactive === true,
    };
  }

  private parseCondition(value: unknown, stepIndex: number): RuntimeCondition {
    if (!this.isRecord(value)) throw this.invalidSnapshot(`steps.${stepIndex}.condition không hợp lệ.`);
    if (value.value === undefined) {
      throw this.invalidSnapshot(`steps.${stepIndex}.condition.value là bắt buộc.`);
    }
    return {
      source: this.enumValue(value.source, workflowConditionSources, `steps.${stepIndex}.condition.source`),
      fieldKey: this.requiredString(value.fieldKey, `steps.${stepIndex}.condition.fieldKey`),
      operator: this.enumValue(value.operator, workflowConditionOperators, `steps.${stepIndex}.condition.operator`),
      value: value.value,
    };
  }

  private requiredApprovals(mode: ApprovalMode, assigneeCount: number): number {
    if (mode === 'ANY') return 1;
    if (mode === 'ALL') return assigneeCount;
    return Math.floor(assigneeCount / 2) + 1;
  }

  private assigneeRuleSnapshot(rule: RuntimeAssigneeRule): Record<string, unknown> {
    return {
      type: rule.type,
      ...(rule.roleIds ? { roleIds: rule.roleIds.map((id) => id.toString()) } : {}),
      ...(rule.positionIds ? { positionIds: rule.positionIds.map((id) => id.toString()) } : {}),
      ...(rule.userIds ? { userIds: rule.userIds.map((id) => id.toString()) } : {}),
      ...(rule.departmentId ? { departmentId: rule.departmentId.toString() } : {}),
      includeInactive: rule.includeInactive,
    };
  }

  private optionalObjectIdArray(value: unknown, field: 'roleIds' | 'positionIds' | 'userIds') {
    if (value === undefined) return {};
    if (!Array.isArray(value)) throw this.invalidSnapshot(`${field} phải là một mảng ObjectId.`);
    return { [field]: value.map((item) => this.objectId(item, field)) } as Pick<RuntimeAssigneeRule, typeof field>;
  }

  private optionalObjectId(value: unknown, field: 'departmentId') {
    if (value === undefined || value === null) return {};
    return { [field]: this.objectId(value, field) } as Pick<RuntimeAssigneeRule, typeof field>;
  }

  private objectId(value: unknown, field: string): Types.ObjectId {
    if (value instanceof Types.ObjectId) return value;
    if (typeof value !== 'string' || !Types.ObjectId.isValid(value)) {
      throw this.invalidSnapshot(`${field} chứa ObjectId không hợp lệ.`);
    }
    return new Types.ObjectId(value);
  }

  private optionalPositiveNumber(value: unknown, field: string): { dueInHours?: number } {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw this.invalidSnapshot(`${field} phải là số dương.`);
    }
    return { dueInHours: value };
  }

  private optionalTransition(record: Record<string, unknown>, field: keyof RuntimeWorkflowStep) {
    const value = record[field];
    if (value === undefined || value === null || value === '') return {};
    return { [field]: this.requiredString(value, field).toUpperCase() };
  }

  private requiredString(value: unknown, field: string): string {
    if (typeof value !== 'string' || !value.trim()) throw this.invalidSnapshot(`${field} phải là chuỗi không rỗng.`);
    return value.trim();
  }

  private enumValue<T extends string>(value: unknown, values: readonly T[], field: string): T {
    if (typeof value !== 'string' || !values.includes(value as T)) {
      throw this.invalidSnapshot(`${field} không thuộc tập giá trị cho phép.`);
    }
    return value as T;
  }

  private invalidSnapshot(message: string): BadRequestException {
    return new BadRequestException({ code: 'WORKFLOW_SNAPSHOT_INVALID', message });
  }

  private async insufficientLeaveConflict(
    employeeId: Types.ObjectId | undefined,
    session: ClientSession,
  ): Promise<ConflictException> {
    if (employeeId && typeof this.employees.findById === 'function') {
      const employee = await this.employees
        .findById(employeeId)
        .select({ annualLeaveDays: 1 })
        .session(session)
        .lean()
        .exec();
      const remaining = (employee as { annualLeaveDays?: unknown } | null)?.annualLeaveDays;
      if (typeof remaining === 'number' && Number.isFinite(remaining)) {
        return this.runtimeConflict(
          'INSUFFICIENT_ANNUAL_LEAVE',
          `Quỹ phép năm còn lại không đủ để trừ (còn ${roundLeaveDays(Math.max(0, remaining))} ngày).`,
        );
      }
    }
    return this.runtimeConflict(
      'INSUFFICIENT_ANNUAL_LEAVE',
      'Không đủ số ngày phép năm còn lại hoặc nhân viên chưa được cấu hình quỹ phép năm.',
    );
  }

  private runtimeConflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }

  private notificationDedupeKey(
    requestId: Types.ObjectId,
    stepKey: string,
    stepRunNo: number,
    action: string,
  ): string {
    return `REQUEST:${requestId.toString()}:STEP:${stepKey}:RUN:${stepRunNo}:${action}`;
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }
}
