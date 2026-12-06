import mongoose from 'mongoose';
import { BpmnWorkflowCompilerService } from '../dist/workflow-definitions/bpmn-workflow-compiler.service.js';
import { WorkflowGraphValidatorService } from '../dist/workflow-definitions/workflow-graph-validator.service.js';

const args = new Set(process.argv.slice(2));
const isDryRun = args.has('--dry-run');
const shouldPublish = args.has('--publish');

function requireRoleId(roleByKey, key) {
  const roleId = roleByKey[key];
  if (!roleId) {
    throw new Error(`Missing active role in target DB: ${key}`);
  }
  return roleId;
}

function buildWorkflowSpecs({ directorRoleId, accountantRoleId }) {
  return [
    {
      code: 'WF_DE_XUAT_MUA_SAM',
      description:
        'Quản lý trực tiếp / Quản lý khu vực duyệt cấp 1; tổng giá trị trên 20.000.000 VNĐ trình Giám đốc duyệt cấp 2; sau đó chuyển tiếp bộ phận Kế toán / Mua hàng.',
      bpmnXml: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_Workflow" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Workflow" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_Start</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Manager" name="Quản lý khu vực / trực tiếp duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="true" assigneeRuleType="REQUESTER_DIRECT_MANAGER" includeInactive="false" dueInHours="24" nextFlow="Flow_To_Gateway" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Start</bpmn:incoming>
      <bpmn:outgoing>Flow_To_Gateway</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Budget" name="Tổng tiền vượt 20 triệu?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_BUDGET" source="FORM_FIELD" fieldKey="tong_tien" operator="GREATER_THAN" valueJson="20000000" trueFlow="Flow_Over_20M" falseFlow="Flow_UpTo_20M" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_To_Gateway</bpmn:incoming>
      <bpmn:outgoing>Flow_Over_20M</bpmn:outgoing>
      <bpmn:outgoing>Flow_UpTo_20M</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Director" name="Giám đốc phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_2" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="true" assigneeRuleType="ROLE" roleIds="${directorRoleId}" includeInactive="false" dueInHours="48" nextFlow="Flow_Director_Action" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Over_20M</bpmn:incoming>
      <bpmn:outgoing>Flow_Director_Action</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:serviceTask id="Action_NotifyPurchaseFinance" name="Chuyển tiếp bộ phận kế toán / mua hàng">
      <bpmn:extensionElements>
        <wf:action stepKey="ACTION_NOTIFY_FINANCE" actionType="SEND_NOTIFICATION" fieldKey="" assigneeRuleType="ROLE" roleIds="${accountantRoleId}" includeInactive="false" notificationTitle="Đề nghị mua sắm đã được phê duyệt" notificationMessage="Đề nghị mua sắm thiết bị đã hoàn tất phê duyệt. Bộ phận Kế toán / Mua hàng vui lòng tiếp nhận và xử lý bước tiếp theo." nextFlow="Flow_Action_End" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_UpTo_20M</bpmn:incoming>
      <bpmn:incoming>Flow_Director_Action</bpmn:incoming>
      <bpmn:outgoing>Flow_Action_End</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="EndEvent_1" name="Kết thúc">
      <bpmn:extensionElements>
        <wf:end stepKey="END_APPROVED" endResult="APPROVED" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Action_End</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="StartEvent_1" targetRef="Task_Manager" />
    <bpmn:sequenceFlow id="Flow_To_Gateway" sourceRef="Task_Manager" targetRef="Gateway_Budget" />
    <bpmn:sequenceFlow id="Flow_Over_20M" name="Trên 20 triệu" sourceRef="Gateway_Budget" targetRef="Task_Director" />
    <bpmn:sequenceFlow id="Flow_UpTo_20M" name="Tối đa 20 triệu" sourceRef="Gateway_Budget" targetRef="Action_NotifyPurchaseFinance" />
    <bpmn:sequenceFlow id="Flow_Director_Action" sourceRef="Task_Director" targetRef="Action_NotifyPurchaseFinance" />
    <bpmn:sequenceFlow id="Flow_Action_End" sourceRef="Action_NotifyPurchaseFinance" targetRef="EndEvent_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_Workflow">
    <bpmndi:BPMNPlane id="BPMNPlane_Workflow" bpmnElement="Process_Workflow">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1"><dc:Bounds x="100" y="242" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Manager_di" bpmnElement="Task_Manager"><dc:Bounds x="200" y="220" width="140" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Budget_di" bpmnElement="Gateway_Budget" isMarkerVisible="true"><dc:Bounds x="415" y="235" width="50" height="50" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Director_di" bpmnElement="Task_Director"><dc:Bounds x="540" y="100" width="130" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Action_NotifyPurchaseFinance_di" bpmnElement="Action_NotifyPurchaseFinance"><dc:Bounds x="740" y="220" width="150" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_1_di" bpmnElement="EndEvent_1"><dc:Bounds x="960" y="242" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_Start_di" bpmnElement="Flow_Start"><di:waypoint x="136" y="260" /><di:waypoint x="200" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_Gateway_di" bpmnElement="Flow_To_Gateway"><di:waypoint x="340" y="260" /><di:waypoint x="415" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Over_20M_di" bpmnElement="Flow_Over_20M"><di:waypoint x="440" y="235" /><di:waypoint x="440" y="140" /><di:waypoint x="540" y="140" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_UpTo_20M_di" bpmnElement="Flow_UpTo_20M"><di:waypoint x="465" y="260" /><di:waypoint x="740" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Director_Action_di" bpmnElement="Flow_Director_Action"><di:waypoint x="670" y="140" /><di:waypoint x="815" y="140" /><di:waypoint x="815" y="220" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Action_End_di" bpmnElement="Flow_Action_End"><di:waypoint x="890" y="260" /><di:waypoint x="960" y="260" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`,
    },
    {
      code: 'WF_DE_XUAT_THANH_TOAN',
      description:
        'Quản lý trực tiếp duyệt cấp 1; Kế toán kiểm tra chứng từ cấp 2; nếu tổng chi phí trên 10.000.000 VNĐ trình Giám đốc duyệt cấp 3; sau đó thông báo Kế toán chi tiền.',
      bpmnXml: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_Workflow" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Workflow" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_Start</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Manager" name="Quản lý trực tiếp phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="true" assigneeRuleType="REQUESTER_DIRECT_MANAGER" includeInactive="false" dueInHours="24" nextFlow="Flow_Manager_To_Accountant" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Start</bpmn:incoming>
      <bpmn:outgoing>Flow_Manager_To_Accountant</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Accountant" name="Kế toán kiểm tra chứng từ">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_2" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="true" assigneeRuleType="ROLE" roleIds="${accountantRoleId}" includeInactive="false" dueInHours="24" nextFlow="Flow_Accountant_To_Gateway" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Manager_To_Accountant</bpmn:incoming>
      <bpmn:outgoing>Flow_Accountant_To_Gateway</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Amount" name="Số tiền vượt 10 triệu?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_AMOUNT" source="FORM_FIELD" fieldKey="tong_chi_phi" operator="GREATER_THAN" valueJson="10000000" trueFlow="Flow_Over_10M" falseFlow="Flow_UpTo_10M" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Accountant_To_Gateway</bpmn:incoming>
      <bpmn:outgoing>Flow_Over_10M</bpmn:outgoing>
      <bpmn:outgoing>Flow_UpTo_10M</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Director" name="Giám đốc phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_3" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="true" assigneeRuleType="ROLE" roleIds="${directorRoleId}" includeInactive="false" dueInHours="48" nextFlow="Flow_Director_Action" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Over_10M</bpmn:incoming>
      <bpmn:outgoing>Flow_Director_Action</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:serviceTask id="Action_NotifyAccountant" name="Thông báo kế toán chi tiền">
      <bpmn:extensionElements>
        <wf:action stepKey="ACTION_NOTIFY_ACCOUNTANT" actionType="SEND_NOTIFICATION" fieldKey="" assigneeRuleType="ROLE" roleIds="${accountantRoleId}" includeInactive="false" notificationTitle="Phiếu tạm ứng / thanh toán đã được duyệt" notificationMessage="Phiếu đề xuất tạm ứng hoặc thanh toán chi phí đã hoàn tất phê duyệt. Bộ phận Kế toán vui lòng kiểm tra chứng từ và thực hiện chi trả." nextFlow="Flow_Action_End" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_UpTo_10M</bpmn:incoming>
      <bpmn:incoming>Flow_Director_Action</bpmn:incoming>
      <bpmn:outgoing>Flow_Action_End</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="EndEvent_1" name="Kết thúc">
      <bpmn:extensionElements>
        <wf:end stepKey="END_APPROVED" endResult="APPROVED" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Action_End</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="StartEvent_1" targetRef="Task_Manager" />
    <bpmn:sequenceFlow id="Flow_Manager_To_Accountant" sourceRef="Task_Manager" targetRef="Task_Accountant" />
    <bpmn:sequenceFlow id="Flow_Accountant_To_Gateway" sourceRef="Task_Accountant" targetRef="Gateway_Amount" />
    <bpmn:sequenceFlow id="Flow_Over_10M" name="Trên 10 triệu" sourceRef="Gateway_Amount" targetRef="Task_Director" />
    <bpmn:sequenceFlow id="Flow_UpTo_10M" name="Tối đa 10 triệu" sourceRef="Gateway_Amount" targetRef="Action_NotifyAccountant" />
    <bpmn:sequenceFlow id="Flow_Director_Action" sourceRef="Task_Director" targetRef="Action_NotifyAccountant" />
    <bpmn:sequenceFlow id="Flow_Action_End" sourceRef="Action_NotifyAccountant" targetRef="EndEvent_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_Workflow">
    <bpmndi:BPMNPlane id="BPMNPlane_Workflow" bpmnElement="Process_Workflow">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1"><dc:Bounds x="100" y="242" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Manager_di" bpmnElement="Task_Manager"><dc:Bounds x="200" y="220" width="140" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Accountant_di" bpmnElement="Task_Accountant"><dc:Bounds x="400" y="220" width="140" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Amount_di" bpmnElement="Gateway_Amount" isMarkerVisible="true"><dc:Bounds x="615" y="235" width="50" height="50" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Director_di" bpmnElement="Task_Director"><dc:Bounds x="740" y="100" width="130" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Action_NotifyAccountant_di" bpmnElement="Action_NotifyAccountant"><dc:Bounds x="940" y="220" width="140" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_1_di" bpmnElement="EndEvent_1"><dc:Bounds x="1150" y="242" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_Start_di" bpmnElement="Flow_Start"><di:waypoint x="136" y="260" /><di:waypoint x="200" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Manager_To_Accountant_di" bpmnElement="Flow_Manager_To_Accountant"><di:waypoint x="340" y="260" /><di:waypoint x="400" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Accountant_To_Gateway_di" bpmnElement="Flow_Accountant_To_Gateway"><di:waypoint x="540" y="260" /><di:waypoint x="615" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Over_10M_di" bpmnElement="Flow_Over_10M"><di:waypoint x="640" y="235" /><di:waypoint x="640" y="140" /><di:waypoint x="740" y="140" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_UpTo_10M_di" bpmnElement="Flow_UpTo_10M"><di:waypoint x="665" y="260" /><di:waypoint x="940" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Director_Action_di" bpmnElement="Flow_Director_Action"><di:waypoint x="870" y="140" /><di:waypoint x="1010" y="140" /><di:waypoint x="1010" y="220" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Action_End_di" bpmnElement="Flow_Action_End"><di:waypoint x="1080" y="260" /><di:waypoint x="1150" y="260" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`,
    },
    {
      code: 'WF_DON_XIN_NGHI_PHEP',
      description:
        'Quản lý trực tiếp duyệt cấp 1; đơn trên 3 ngày trình Giám đốc duyệt cấp 2 trước khi tự động khấu trừ quỹ phép năm.',
      bpmnXml: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_Workflow" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Workflow" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_Start</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Manager" name="Quản lý trực tiếp phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="true" assigneeRuleType="REQUESTER_DIRECT_MANAGER" includeInactive="false" dueInHours="24" nextFlow="Flow_To_Gateway" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Start</bpmn:incoming>
      <bpmn:outgoing>Flow_To_Gateway</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Days" name="Số ngày nghỉ &gt; 3 ngày?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_LEAVE_DAYS" source="FORM_FIELD" fieldKey="so_ngay_nghi" operator="GREATER_THAN" valueJson="3" trueFlow="Flow_Over_3Days" falseFlow="Flow_UpTo_3Days" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_To_Gateway</bpmn:incoming>
      <bpmn:outgoing>Flow_Over_3Days</bpmn:outgoing>
      <bpmn:outgoing>Flow_UpTo_3Days</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Director" name="Giám đốc phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_2" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="true" assigneeRuleType="ROLE" roleIds="${directorRoleId}" includeInactive="false" dueInHours="48" nextFlow="Flow_Director_Action" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Over_3Days</bpmn:incoming>
      <bpmn:outgoing>Flow_Director_Action</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:serviceTask id="Action_DeductLeave" name="Khấu trừ quỹ phép năm">
      <bpmn:extensionElements>
        <wf:action stepKey="ACTION_DEDUCT_LEAVE" actionType="BALANCE_DEDUCT" fieldKey="so_ngay_nghi" nextFlow="Flow_Action_End" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_UpTo_3Days</bpmn:incoming>
      <bpmn:incoming>Flow_Director_Action</bpmn:incoming>
      <bpmn:outgoing>Flow_Action_End</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="EndEvent_1" name="Kết thúc">
      <bpmn:extensionElements>
        <wf:end stepKey="END_APPROVED" endResult="APPROVED" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Action_End</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="StartEvent_1" targetRef="Task_Manager" />
    <bpmn:sequenceFlow id="Flow_To_Gateway" sourceRef="Task_Manager" targetRef="Gateway_Days" />
    <bpmn:sequenceFlow id="Flow_Over_3Days" name="Trên 3 ngày" sourceRef="Gateway_Days" targetRef="Task_Director" />
    <bpmn:sequenceFlow id="Flow_UpTo_3Days" name="Tối đa 3 ngày" sourceRef="Gateway_Days" targetRef="Action_DeductLeave" />
    <bpmn:sequenceFlow id="Flow_Director_Action" sourceRef="Task_Director" targetRef="Action_DeductLeave" />
    <bpmn:sequenceFlow id="Flow_Action_End" sourceRef="Action_DeductLeave" targetRef="EndEvent_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_Workflow">
    <bpmndi:BPMNPlane id="BPMNPlane_Workflow" bpmnElement="Process_Workflow">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1"><dc:Bounds x="100" y="242" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Manager_di" bpmnElement="Task_Manager"><dc:Bounds x="200" y="220" width="140" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Days_di" bpmnElement="Gateway_Days" isMarkerVisible="true"><dc:Bounds x="415" y="235" width="50" height="50" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Director_di" bpmnElement="Task_Director"><dc:Bounds x="540" y="100" width="130" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Action_DeductLeave_di" bpmnElement="Action_DeductLeave"><dc:Bounds x="740" y="220" width="140" height="80" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_1_di" bpmnElement="EndEvent_1"><dc:Bounds x="950" y="242" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_Start_di" bpmnElement="Flow_Start"><di:waypoint x="136" y="260" /><di:waypoint x="200" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_Gateway_di" bpmnElement="Flow_To_Gateway"><di:waypoint x="340" y="260" /><di:waypoint x="415" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Over_3Days_di" bpmnElement="Flow_Over_3Days"><di:waypoint x="440" y="235" /><di:waypoint x="440" y="140" /><di:waypoint x="540" y="140" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_UpTo_3Days_di" bpmnElement="Flow_UpTo_3Days"><di:waypoint x="465" y="260" /><di:waypoint x="740" y="260" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Director_Action_di" bpmnElement="Flow_Director_Action"><di:waypoint x="670" y="140" /><di:waypoint x="810" y="140" /><di:waypoint x="810" y="220" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Action_End_di" bpmnElement="Flow_Action_End"><di:waypoint x="880" y="260" /><di:waypoint x="950" y="260" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`,
    },
  ];
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is not configured');
  }

  await mongoose.connect(uri);
  try {
    const db = mongoose.connection.db;
    const now = new Date();
    const roles = await db.collection('roles').find({ isActive: true }).toArray();
    const roleByKey = Object.fromEntries(roles.map((r) => [r.key, r._id.toString()]));

    const directorRoleId = requireRoleId(roleByKey, 'DIRECTOR');
    const accountantRoleId = requireRoleId(roleByKey, 'ACCOUNTANT');

    const graphValidator = new WorkflowGraphValidatorService();
    const bpmnCompiler = new BpmnWorkflowCompilerService(graphValidator);
    const specs = buildWorkflowSpecs({ directorRoleId, accountantRoleId });

    for (const spec of specs) {
      const wf = await db
        .collection('workflow_definitions')
        .find({ code: spec.code })
        .sort({ version: -1 })
        .limit(1)
        .next();
      if (!wf) {
        console.log(`[SKIP] Workflow not found: ${spec.code}`);
        continue;
      }

      const form = await db.collection('form_definitions').findOne({ _id: wf.formDefinitionId });
      if (!form) {
        throw new Error(`Missing formDefinitionId=${wf.formDefinitionId} for ${spec.code}`);
      }

      const compiledResult = bpmnCompiler.compile(spec.bpmnXml, form.fields ?? [], { mode: 'publish' });
      if (!compiledResult.valid || !compiledResult.compiled) {
        throw new Error(`BPMN compile failed for ${spec.code}: ${JSON.stringify(compiledResult.errors)}`);
      }

      console.log(
        `[${isDryRun ? 'DRY-RUN' : 'UPDATE'}] ${spec.code} (v${wf.version}, status=${shouldPublish ? 'PUBLISHED' : wf.status}) -> ${compiledResult.compiled.steps.length} steps`,
      );

      if (!isDryRun) {
        await db.collection('workflow_definitions').updateOne(
          { _id: wf._id },
          {
            $set: {
              description: spec.description,
              bpmnXml: compiledResult.compiled.bpmnXml,
              startStepKey: compiledResult.compiled.startStepKey,
              steps: compiledResult.compiled.steps,
              ...(shouldPublish ? { status: 'PUBLISHED', publishedAt: wf.publishedAt ?? now } : {}),
              updatedAt: now,
            },
          },
        );
        if (shouldPublish && form.status !== 'PUBLISHED') {
          await db.collection('form_definitions').updateOne(
            { _id: form._id },
            {
              $set: {
                status: 'PUBLISHED',
                publishedAt: form.publishedAt ?? now,
                updatedAt: now,
              },
            },
          );
        }
      }
    }

    const deptManagerTargets = [
      { deptCode: 'HCM_STORE_01', empCode: 'NV-004' },
      { deptCode: 'HCM_STORE_02', empCode: 'NV-005' },
      { deptCode: 'NEXASPORT', empCode: 'NV-001' },
    ];
    for (const target of deptManagerTargets) {
      const emp = await db.collection('employees').findOne({ employeeCode: target.empCode });
      if (!emp) {
        console.log(`[SKIP] Employee not found: ${target.empCode}`);
        continue;
      }
      console.log(`[${isDryRun ? 'DRY-RUN' : 'UPDATE'}] Dept ${target.deptCode} manager -> ${target.empCode} (${emp.fullName})`);
      if (!isDryRun) {
        await db.collection('departments').updateOne(
          { code: target.deptCode },
          { $set: { managerEmployeeId: emp._id, updatedAt: now } },
        );
      }
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
