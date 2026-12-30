import type {
  ApprovalMode,
  AssigneeRuleType,
  ConditionOperator,
  WorkflowActionType,
  WorkflowAssigneeRule,
  WorkflowConditionSource,
  WorkflowEndResult,
} from '../../types/workflow'

export const workflowBpmnNamespace = 'https://workflow-erp.local/schema/bpmn/1.0'

export const workflowModdleDescriptor = {
  name: 'WorkflowERP',
  uri: workflowBpmnNamespace,
  prefix: 'wf',
  xml: { tagAlias: 'lowerCase' },
  types: [
    {
      name: 'Approval',
      superClass: ['Element'],
      meta: { allowedIn: ['bpmn:ExtensionElements'] },
      properties: [
        { name: 'stepKey', type: 'String', isAttr: true },
        { name: 'approvalMode', type: 'String', isAttr: true },
        { name: 'allowSelfApproval', type: 'Boolean', isAttr: true },
        { name: 'allowReassign', type: 'Boolean', isAttr: true },
        { name: 'allowRevision', type: 'Boolean', isAttr: true },
        { name: 'statusLabel', type: 'String', isAttr: true },
        { name: 'assigneeRuleType', type: 'String', isAttr: true },
        { name: 'roleIds', type: 'String', isAttr: true },
        { name: 'positionIds', type: 'String', isAttr: true },
        { name: 'userIds', type: 'String', isAttr: true },
        { name: 'departmentId', type: 'String', isAttr: true },
        { name: 'includeInactive', type: 'Boolean', isAttr: true },
        { name: 'dueInHours', type: 'String', isAttr: true },
        { name: 'nextFlow', type: 'String', isAttr: true },
        { name: 'approveFlow', type: 'String', isAttr: true },
        { name: 'rejectFlow', type: 'String', isAttr: true },
        { name: 'revisionFlow', type: 'String', isAttr: true },
      ],
    },
    {
      name: 'Condition',
      superClass: ['Element'],
      meta: { allowedIn: ['bpmn:ExtensionElements'] },
      properties: [
        { name: 'stepKey', type: 'String', isAttr: true },
        { name: 'source', type: 'String', isAttr: true },
        { name: 'fieldKey', type: 'String', isAttr: true },
        { name: 'operator', type: 'String', isAttr: true },
        { name: 'valueJson', type: 'String', isAttr: true },
        { name: 'trueFlow', type: 'String', isAttr: true },
        { name: 'falseFlow', type: 'String', isAttr: true },
      ],
    },
    {
      name: 'Action',
      superClass: ['Element'],
      meta: { allowedIn: ['bpmn:ExtensionElements'] },
      properties: [
        { name: 'stepKey', type: 'String', isAttr: true },
        { name: 'actionType', type: 'String', isAttr: true },
        { name: 'fieldKey', type: 'String', isAttr: true },
        { name: 'allowNegative', type: 'Boolean', isAttr: true },
        { name: 'assigneeRuleType', type: 'String', isAttr: true },
        { name: 'roleIds', type: 'String', isAttr: true },
        { name: 'positionIds', type: 'String', isAttr: true },
        { name: 'userIds', type: 'String', isAttr: true },
        { name: 'departmentId', type: 'String', isAttr: true },
        { name: 'includeInactive', type: 'Boolean', isAttr: true },
        { name: 'notificationTitle', type: 'String', isAttr: true },
        { name: 'notificationMessage', type: 'String', isAttr: true },
        { name: 'nextFlow', type: 'String', isAttr: true },
      ],
    },
    {
      name: 'End',
      superClass: ['Element'],
      meta: { allowedIn: ['bpmn:ExtensionElements'] },
      properties: [
        { name: 'stepKey', type: 'String', isAttr: true },
        { name: 'endResult', type: 'String', isAttr: true },
      ],
    },
  ],
}

export interface BpmnFlowOption {
  id: string
  label: string
  targetId: string
  targetKind?: BpmnSelectionKind | null
}

export type BpmnSelectionKind = 'START' | 'APPROVAL' | 'CONDITION' | 'ACTION' | 'END' | 'SEQUENCE_FLOW'

export interface BpmnNodeSelection {
  elementId: string
  kind: BpmnSelectionKind
  name: string
  stepKey: string
  outgoingFlows: BpmnFlowOption[]
  approvalMode: ApprovalMode
  allowReassign: boolean
  allowRevision: boolean
  assigneeRule: WorkflowAssigneeRule
  dueInHours?: number
  approveFlow: string
  rejectFlow: string
  revisionFlow: string
  conditionSource: WorkflowConditionSource
  conditionFieldKey: string
  conditionOperator: ConditionOperator
  conditionValue: unknown
  trueFlow: string
  falseFlow: string
  actionType: WorkflowActionType
  actionFieldKey: string
  actionAssigneeRule: WorkflowAssigneeRule
  actionNotificationTitle: string
  actionNotificationMessage: string
  nextFlow: string
  endResult: WorkflowEndResult
}

export function normalizeBpmnStepKey(key?: string): string {
  return key?.trim().toUpperCase() ?? ''
}

export interface BpmnNodePatch {
  name?: string
  stepKey?: string
  approvalMode?: ApprovalMode
  allowReassign?: boolean
  allowRevision?: boolean
  assigneeRule?: WorkflowAssigneeRule
  dueInHours?: number
  approveFlow?: string
  rejectFlow?: string
  revisionFlow?: string
  conditionSource?: WorkflowConditionSource
  conditionFieldKey?: string
  conditionOperator?: ConditionOperator
  conditionValue?: unknown
  trueFlow?: string
  falseFlow?: string
  actionType?: WorkflowActionType
  actionFieldKey?: string
  actionAssigneeRule?: WorkflowAssigneeRule
  actionNotificationTitle?: string
  actionNotificationMessage?: string
  nextFlow?: string
  endResult?: WorkflowEndResult
}

export const defaultWorkflowBpmnXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:wf="${workflowBpmnNamespace}" id="Definitions_Workflow" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Workflow" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_Start</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="UserTask_Approval" name="Phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowReassign="true" allowRevision="true" assigneeRuleType="REQUESTER_DIRECT_MANAGER" includeInactive="false" nextFlow="Flow_End" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Start</bpmn:incoming>
      <bpmn:outgoing>Flow_End</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="EndEvent_Approved" name="Đã phê duyệt">
      <bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_End</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="StartEvent_1" targetRef="UserTask_Approval" />
    <bpmn:sequenceFlow id="Flow_End" sourceRef="UserTask_Approval" targetRef="EndEvent_Approved" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_Workflow">
    <bpmndi:BPMNPlane id="BPMNPlane_Workflow" bpmnElement="Process_Workflow">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="140" y="242" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="137" y="285" width="42" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="UserTask_Approval_di" bpmnElement="UserTask_Approval"><dc:Bounds x="260" y="220" width="120" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_Approved_di" bpmnElement="EndEvent_Approved">
        <dc:Bounds x="464" y="242" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="446" y="285" width="72" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_Start_di" bpmnElement="Flow_Start"><di:waypoint x="176" y="260" /><di:waypoint x="260" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_End_di" bpmnElement="Flow_End"><di:waypoint x="380" y="260" /><di:waypoint x="464" y="260" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`

export const assigneeRuleLabels: Record<AssigneeRuleType, string> = {
  REQUESTER_DIRECT_MANAGER: 'Quản lý trực tiếp của người gửi',
  REQUESTER_WORK_UNIT_MANAGER: 'Quản lý đơn vị làm việc',
  REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER: 'Trưởng phòng chuyên môn',
  REQUESTER_PARENT_WORK_UNIT_MANAGER: 'Quản lý đơn vị cấp trên',
  REQUESTER_DEPARTMENT_MANAGER: 'Quản lý đơn vị làm việc (quy tắc cũ)',
  REQUESTER_PARENT_DEPARTMENT_MANAGER: 'Quản lý đơn vị cấp trên (quy tắc cũ)',
  COMPANY_MANAGER: 'Lãnh đạo cấp công ty',
  ROLE: 'Theo vai trò',
  ROLE_IN_REQUESTER_DEPARTMENT: 'Vai trò trong phòng ban người gửi',
  POSITION: 'Theo chức danh',
  POSITION_IN_REQUESTER_DEPARTMENT: 'Chức danh trong phòng ban người gửi',
  POSITION_IN_DEPARTMENT: 'Theo chức danh',
  SPECIFIC_USER: 'Người dùng cụ thể',
}

export const workflowActionTypeLabels: Record<WorkflowActionType, string> = {
  BALANCE_DEDUCT: 'Trừ quỹ ngày phép năm',
  SEND_NOTIFICATION: 'Gửi thông báo tự động',
}

export function selectionKindTitle(kind: BpmnNodeSelection['kind']): string {
  if (kind === 'START') return 'Bắt đầu'
  if (kind === 'APPROVAL') return 'Bước phê duyệt'
  if (kind === 'ACTION') return 'Hành động tự động'
  if (kind === 'CONDITION') return 'Rẽ nhánh điều kiện'
  if (kind === 'END') return 'Kết thúc'
  return 'Đường nối'
}
