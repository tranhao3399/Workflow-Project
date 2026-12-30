import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { definitionStatuses, type DefinitionStatus } from '../../form-definitions/schemas/form-definition.schema.js';

export const workflowStepTypes = ['APPROVAL', 'CONDITION', 'ACTION', 'END'] as const;
export type WorkflowStepType = (typeof workflowStepTypes)[number];
export const workflowActionTypes = ['BALANCE_DEDUCT', 'SEND_NOTIFICATION'] as const;
export type WorkflowActionType = (typeof workflowActionTypes)[number];
export const workflowEndResults = ['APPROVED', 'REJECTED'] as const;
export type WorkflowEndResult = (typeof workflowEndResults)[number];
export const approvalModes = ['ANY', 'ALL', 'MAJORITY'] as const;
export type ApprovalMode = (typeof approvalModes)[number];
export const assigneeRuleTypes = [
  'REQUESTER_DIRECT_MANAGER',
  'REQUESTER_WORK_UNIT_MANAGER',
  'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER',
  'REQUESTER_PARENT_WORK_UNIT_MANAGER',
  // Kept for workflow snapshots created before work-unit and functional-department routing were split.
  'REQUESTER_DEPARTMENT_MANAGER',
  'REQUESTER_PARENT_DEPARTMENT_MANAGER',
  'COMPANY_MANAGER',
  'ROLE',
  'ROLE_IN_REQUESTER_DEPARTMENT',
  'POSITION',
  'POSITION_IN_REQUESTER_DEPARTMENT',
  'POSITION_IN_DEPARTMENT',
  'SPECIFIC_USER',
] as const;
export type AssigneeRuleType = (typeof assigneeRuleTypes)[number];
export const workflowConditionSources = ['FORM_FIELD', 'REQUESTER_ATTRIBUTE', 'APPROVAL_OUTCOME'] as const;
export type WorkflowConditionSource = (typeof workflowConditionSources)[number];
export const workflowConditionOperators = [
  'EQUALS',
  'NOT_EQUALS',
  'IN',
  'GREATER_THAN',
  'GREATER_THAN_OR_EQUALS',
  'LESS_THAN',
  'LESS_THAN_OR_EQUALS',
] as const;
export type WorkflowConditionOperator = (typeof workflowConditionOperators)[number];
export const MAX_BPMN_XML_BYTES = 1_000_000;
export const MAX_BPMN_XML_CHARACTERS = 1_000_000;
export const WORKFLOW_BPMN_EXTENSION_NAMESPACE = 'https://workflow-erp.local/schema/bpmn/1.0';

@Schema({ _id: false })
export class WorkflowUiPosition {
  @Prop({ required: true }) x: number;
  @Prop({ required: true }) y: number;
}
export const WorkflowUiPositionSchema = SchemaFactory.createForClass(WorkflowUiPosition);

@Schema({ _id: false })
export class WorkflowAssigneeRule {
  @Prop({ required: true, type: String, enum: assigneeRuleTypes }) type: AssigneeRuleType;
  @Prop({ type: [MongooseSchema.Types.ObjectId], ref: 'Role', required: false, default: undefined }) roleIds?: Types.ObjectId[];
  @Prop({ type: [MongooseSchema.Types.ObjectId], ref: 'Position', required: false, default: undefined }) positionIds?: Types.ObjectId[];
  @Prop({ type: [MongooseSchema.Types.ObjectId], ref: 'User', required: false, default: undefined }) userIds?: Types.ObjectId[];
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Department', required: false }) departmentId?: Types.ObjectId;
  @Prop({ required: true, default: false }) includeInactive: boolean;
}
export const WorkflowAssigneeRuleSchema = SchemaFactory.createForClass(WorkflowAssigneeRule);

@Schema({ _id: false })
export class WorkflowCondition {
  @Prop({ required: true, type: String, enum: workflowConditionSources }) source: WorkflowConditionSource;
  @Prop({ required: true, trim: true, maxlength: 80 }) fieldKey: string;
  @Prop({ required: true, type: String, enum: workflowConditionOperators }) operator: WorkflowConditionOperator;
  @Prop({ required: true, type: MongooseSchema.Types.Mixed }) value: unknown;
}
export const WorkflowConditionSchema = SchemaFactory.createForClass(WorkflowCondition);

@Schema({ _id: false })
export class WorkflowActionConfig {
  @Prop({ required: true, type: String, enum: workflowActionTypes }) actionType: WorkflowActionType;
  @Prop({ required: false, trim: true, maxlength: 80 }) fieldKey?: string;
  @Prop({ type: WorkflowAssigneeRuleSchema, required: false }) assigneeRule?: WorkflowAssigneeRule;
  @Prop({ required: false, trim: true, maxlength: 160 }) notificationTitle?: string;
  @Prop({ required: false, trim: true, maxlength: 500 }) notificationMessage?: string;
}
export const WorkflowActionConfigSchema = SchemaFactory.createForClass(WorkflowActionConfig);

@Schema({ _id: false })
export class WorkflowStep {
  @Prop({ required: true, trim: true, uppercase: true, maxlength: 80, match: /^[A-Z][A-Z0-9_]*$/ }) stepKey: string;
  @Prop({ required: true, trim: true, maxlength: 160 }) name: string;
  @Prop({ required: true, type: String, enum: workflowStepTypes }) type: WorkflowStepType;
  @Prop({ type: WorkflowUiPositionSchema, required: false }) uiPosition?: WorkflowUiPosition;
  @Prop({ type: WorkflowAssigneeRuleSchema, required: false }) assigneeRule?: WorkflowAssigneeRule;
  @Prop({ type: String, enum: approvalModes, required: false }) approvalMode?: ApprovalMode;
  @Prop({ required: false })
  allowSelfApproval?: boolean;
  @Prop({
    required: false,
    default: function (this: { type?: WorkflowStepType }) {
      return this.type === 'APPROVAL' ? true : undefined;
    },
  })
  allowReassign?: boolean;
  @Prop({
    required: false,
    default: function (this: { type?: WorkflowStepType }) {
      return this.type === 'APPROVAL' ? true : undefined;
    },
  })
  allowRevision?: boolean;
  @Prop({ required: false, trim: true, maxlength: 50 }) statusLabel?: string;
  @Prop({ required: false, min: 1, max: 720 }) dueInHours?: number;
  @Prop({ type: WorkflowConditionSchema, required: false }) condition?: WorkflowCondition;
  @Prop({
    type: WorkflowActionConfigSchema,
    required: function (this: { type?: WorkflowStepType }) {
      return this.type === 'ACTION';
    },
  })
  actionConfig?: WorkflowActionConfig;
  @Prop({
    type: String,
    enum: workflowEndResults,
    required: function (this: { type?: WorkflowStepType }) {
      return this.type === 'END';
    },
  })
  endResult?: WorkflowEndResult;
  @Prop({ required: false, trim: true, uppercase: true, maxlength: 80 }) onApproveStepKey?: string;
  @Prop({ required: false, trim: true, uppercase: true, maxlength: 80 }) onRejectStepKey?: string;
  @Prop({ required: false, trim: true, uppercase: true, maxlength: 80 }) onRevisionStepKey?: string;
  @Prop({ required: false, trim: true, uppercase: true, maxlength: 80 }) onTrueStepKey?: string;
  @Prop({ required: false, trim: true, uppercase: true, maxlength: 80 }) onFalseStepKey?: string;
  @Prop({ required: false, trim: true, uppercase: true, maxlength: 80 }) onNextStepKey?: string;
}
export const WorkflowStepSchema = SchemaFactory.createForClass(WorkflowStep);

export type WorkflowDefinitionDocument = HydratedDocument<WorkflowDefinition>;

@Schema({ timestamps: true, collection: 'workflow_definitions' })
export class WorkflowDefinition {
  @Prop({ type: Number, default: 0, select: false })
  packageUsageVersion?: number;

  @Prop({ required: true, trim: true, uppercase: true, maxlength: 80, match: /^[A-Z][A-Z0-9_]*$/ }) code: string;
  @Prop({ required: true, min: 1 }) version: number;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'WorkflowDefinition', required: false }) previousVersionId?: Types.ObjectId;
  @Prop({ required: true, trim: true, maxlength: 160 }) name: string;
  @Prop({ required: false, trim: true, maxlength: 2000 }) description?: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'FormDefinition', required: true }) formDefinitionId: Types.ObjectId;
  @Prop({ required: true, type: String, enum: definitionStatuses, default: 'DRAFT' }) status: DefinitionStatus;
  @Prop({ required: false, type: String, maxlength: MAX_BPMN_XML_CHARACTERS }) bpmnXml?: string;
  @Prop({ required: true, trim: true, uppercase: true, maxlength: 80 }) startStepKey: string;
  @Prop({ type: [WorkflowStepSchema], required: true, validate: (steps: WorkflowStep[]) => steps.length > 0 }) steps: WorkflowStep[];
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true }) createdBy: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: false }) updatedBy?: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: false }) publishedBy?: Types.ObjectId;
  @Prop({ required: false }) publishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

function forwardTransitions(step: WorkflowStep): string[] {
  return [
    step.onApproveStepKey,
    step.onRejectStepKey,
    step.onTrueStepKey,
    step.onFalseStepKey,
    step.onNextStepKey,
  ].filter((value): value is string => Boolean(value));
}

function transitions(step: WorkflowStep): string[] {
  return [
    ...forwardTransitions(step),
    step.onRevisionStepKey,
  ].filter((value): value is string => Boolean(value));
}

export const WorkflowDefinitionSchema = SchemaFactory.createForClass(WorkflowDefinition);
WorkflowDefinitionSchema.pre('validate', function validateWorkflow() {
  if ((this.status === 'DRAFT' || this.status === 'PUBLISHED') && !this.bpmnXml?.trim()) {
    this.invalidate('bpmnXml', 'bpmnXml is required for DRAFT and PUBLISHED workflows');
  }
  const stepsByKey = new Map<string, WorkflowStep>();
  for (const [index, step] of this.steps.entries()) {
    if (stepsByKey.has(step.stepKey)) this.invalidate(`steps.${index}.stepKey`, `Duplicate workflow step key: ${step.stepKey}`);
    stepsByKey.set(step.stepKey, step);
    if (step.type !== 'APPROVAL' && step.allowSelfApproval !== undefined) {
      this.invalidate(`steps.${index}.allowSelfApproval`, 'allowSelfApproval is only allowed for APPROVAL steps');
    }
    if (step.type !== 'APPROVAL' && step.allowReassign !== undefined) {
      this.invalidate(`steps.${index}.allowReassign`, 'allowReassign is only allowed for APPROVAL steps');
    }
    if (step.type !== 'APPROVAL' && step.allowRevision !== undefined) {
      this.invalidate(`steps.${index}.allowRevision`, 'allowRevision is only allowed for APPROVAL steps');
    }
    if (step.type !== 'APPROVAL' && step.statusLabel !== undefined) {
      this.invalidate(`steps.${index}.statusLabel`, 'statusLabel is only allowed for APPROVAL steps');
    }
    if (step.type === 'APPROVAL' && step.allowRevision === false && step.onRevisionStepKey) {
      this.invalidate(`steps.${index}.onRevisionStepKey`, 'onRevisionStepKey is not allowed when allowRevision is false');
    }
    if (step.type !== 'ACTION' && step.actionConfig !== undefined) {
      this.invalidate(`steps.${index}.actionConfig`, 'actionConfig is only allowed for ACTION steps');
    }
    if (step.assigneeRule?.type === 'POSITION_IN_DEPARTMENT') {
      this.invalidate(`steps.${index}.assigneeRule.type`, 'POSITION_IN_DEPARTMENT is only allowed for notification actions');
    }
    const recipientRule = step.actionConfig?.assigneeRule;
    if (recipientRule?.type === 'POSITION') {
      this.invalidate(`steps.${index}.actionConfig.assigneeRule.type`, 'POSITION is only allowed for approval steps');
    }
    if (recipientRule?.type === 'POSITION_IN_DEPARTMENT' &&
        (step.actionConfig?.actionType !== 'SEND_NOTIFICATION' || !recipientRule.departmentId || !recipientRule.positionIds?.length)) {
      this.invalidate(`steps.${index}.actionConfig.assigneeRule`, 'POSITION_IN_DEPARTMENT requires a notification action, departmentId and positionIds');
    }
    if (step.type !== 'END' && step.endResult !== undefined) {
      this.invalidate(`steps.${index}.endResult`, 'endResult is only allowed for END steps');
    }
    if (step.type === 'END' && transitions(step).length) {
      this.invalidate(`steps.${index}`, 'END cannot have outgoing transitions');
    }
  }
  if (this.status !== 'PUBLISHED') return;

  for (const [index, step] of this.steps.entries()) {
    if (step.type === 'APPROVAL') {
      if (!step.assigneeRule) this.invalidate(`steps.${index}.assigneeRule`, 'APPROVAL requires assigneeRule');
      if (!step.approvalMode) this.invalidate(`steps.${index}.approvalMode`, 'APPROVAL requires approvalMode');
      const rule = step.assigneeRule;
      if (rule?.type === 'ROLE' || rule?.type === 'ROLE_IN_REQUESTER_DEPARTMENT') {
        if (!rule.roleIds?.length) this.invalidate(`steps.${index}.assigneeRule.roleIds`, `${rule.type} requires roleIds`);
      }
      if ((rule?.type === 'POSITION' || rule?.type === 'POSITION_IN_REQUESTER_DEPARTMENT') && !rule.positionIds?.length) {
        this.invalidate(`steps.${index}.assigneeRule.positionIds`, `${rule.type} requires positionIds`);
      }
      if (rule?.type === 'SPECIFIC_USER' && !rule.userIds?.length) {
        this.invalidate(`steps.${index}.assigneeRule.userIds`, 'SPECIFIC_USER requires userIds');
      }
    }
    if (step.type === 'CONDITION' && !step.condition) this.invalidate(`steps.${index}.condition`, 'CONDITION requires condition');
    if (step.type === 'ACTION') {
      if (!step.actionConfig) this.invalidate(`steps.${index}.actionConfig`, 'ACTION requires actionConfig');
      if (!step.onNextStepKey) this.invalidate(`steps.${index}.onNextStepKey`, 'ACTION requires onNextStepKey');
    }
  }
  if (!stepsByKey.has(this.startStepKey)) this.invalidate('startStepKey', 'startStepKey must reference an existing step');
  for (const [index, step] of this.steps.entries()) {
    for (const target of transitions(step)) {
      if (!stepsByKey.has(target)) this.invalidate(`steps.${index}`, `Transition target does not exist: ${target}`);
    }
  }

  const reachable = new Set<string>();
  const collectReachable = (stepKey: string) => {
    if (reachable.has(stepKey) || !stepsByKey.has(stepKey)) return;
    reachable.add(stepKey);
    const step = stepsByKey.get(stepKey)!;
    for (const target of transitions(step)) collectReachable(target);
  };
  collectReachable(this.startStepKey);
  if (reachable.size !== stepsByKey.size) this.invalidate('steps', 'Workflow contains orphan steps');

  const visited = new Set<string>();
  const visiting = new Set<string>();
  let reachesEnd = false;
  const visitForward = (stepKey: string) => {
    if (visiting.has(stepKey)) {
      this.invalidate('steps', `Workflow contains a cycle at step: ${stepKey}`);
      return;
    }
    if (visited.has(stepKey)) return;
    const step = stepsByKey.get(stepKey);
    if (!step) return;
    visiting.add(stepKey);
    if (step.type === 'END') reachesEnd = true;
    for (const target of forwardTransitions(step)) visitForward(target);
    visiting.delete(stepKey);
    visited.add(stepKey);
  };
  for (const key of reachable) visitForward(key);
  if (!reachesEnd) this.invalidate('steps', 'Workflow must contain a reachable END step');
  if (!this.publishedBy) this.invalidate('publishedBy', 'publishedBy is required for a published workflow');
  if (!this.publishedAt) this.invalidate('publishedAt', 'publishedAt is required for a published workflow');
});
WorkflowDefinitionSchema.index({ code: 1, version: 1 }, { unique: true });
WorkflowDefinitionSchema.index({ formDefinitionId: 1, status: 1 });
WorkflowDefinitionSchema.index(
  { code: 1 },
  { unique: true, partialFilterExpression: { status: 'PUBLISHED' }, name: 'uniq_published_workflow_code' },
);
WorkflowDefinitionSchema.index(
  { formDefinitionId: 1 },
  { unique: true, partialFilterExpression: { status: 'PUBLISHED' }, name: 'uniq_published_workflow_form' },
);
