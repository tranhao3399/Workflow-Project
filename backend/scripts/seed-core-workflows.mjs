import dotenv from 'dotenv';
import mongoose, { Types } from 'mongoose';
import { BpmnWorkflowCompilerService } from '../dist/workflow-definitions/bpmn-workflow-compiler.service.js';
import { WorkflowGraphValidatorService } from '../dist/workflow-definitions/workflow-graph-validator.service.js';
import { DynamicFormValidatorService } from '../dist/form-definitions/dynamic-form-validator.service.js';

dotenv.config();

const graphValidator = new WorkflowGraphValidatorService();
const bpmnCompiler = new BpmnWorkflowCompilerService(graphValidator);
const formValidator = new DynamicFormValidatorService();

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is not configured in .env');
  }
  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  const now = new Date();
  const adminUser = await db.collection('users').findOne({ email: 'tranchihao890@gmail.com' })
    ?? await db.collection('users').findOne({ isActive: true });
  const actorId = adminUser ? new Types.ObjectId(adminUser._id) : new Types.ObjectId('6abbe1b6540799615e3a9d25');

  // 1. Ensure roles have active approvers & permissions for seamless runtime demo
  const directorRole = await db.collection('roles').findOne({ key: 'DIRECTOR' });
  const managerRole = await db.collection('roles').findOne({ key: 'MANAGER' });
  const accountantRole = await db.collection('roles').findOne({ key: 'ACCOUNTANT' });

  const directorRoleId = directorRole ? directorRole._id.toString() : '6aa80eba1fca977ba962d37a';
  const managerRoleId = managerRole ? managerRole._id.toString() : '6aa80eba1fca977ba962d37b';
  const accountantRoleId = accountantRole ? accountantRole._id.toString() : '6aa80eba1fca977ba962d37c';

  if (accountantRole) {
    const requiredPerms = [
      'DASHBOARD.VIEW',
    ];
    const mergedPerms = Array.from(new Set([...(accountantRole.permissionKeys ?? []), ...requiredPerms]));
    await db.collection('roles').updateOne(
      { _id: accountantRole._id },
      { $set: { isActive: true, permissionKeys: mergedPerms, updatedAt: now } },
    );
  }

  // Ensure Dương Khánh Huy also has active MANAGER role & Trần Chí Hào also has ACCOUNTANT role
  if (managerRole) {
    await db.collection('users').updateOne(
      { email: 'huy.dk@nexasport.vn' },
      { $addToSet: { roleIds: managerRole._id } },
    );
  }
  if (accountantRole) {
    await db.collection('users').updateOne(
      { email: 'tranchihao890@gmail.com' },
      { $addToSet: { roleIds: accountantRole._id } },
    );
  }

  // Ensure all active employees have annualLeaveDays initialized (default 12)
  await db.collection('employees').updateMany(
    { annualLeaveDays: { $exists: false } },
    { $set: { annualLeaveDays: 12 } },
  );

  // 2. Ensure Form Groups: HR, FINANCE, PROCUREMENT
  let hrGroup = await db.collection('form_groups').findOne({ code: 'HR' });
  if (!hrGroup) {
    const res = await db.collection('form_groups').insertOne({
      code: 'HR',
      name: 'Nhân sự',
      nameNormalized: 'nhân sự',
      description: 'Đơn từ nhân sự, nghỉ phép, công tác và chế độ phúc lợi',
      isActive: true,
      sortOrder: 0,
      createdBy: actorId,
      updatedBy: actorId,
      createdAt: now,
      updatedAt: now,
    });
    hrGroup = { _id: res.insertedId };
  }

  let financeGroup = await db.collection('form_groups').findOne({ code: 'FINANCE' });
  if (!financeGroup) {
    const res = await db.collection('form_groups').insertOne({
      code: 'FINANCE',
      name: 'Tài chính – Kế toán',
      nameNormalized: 'tài chính – kế toán',
      description: 'Đề xuất tạm ứng, hoàn ứng và thanh toán chi phí vận hành',
      isActive: true,
      sortOrder: 1,
      createdBy: actorId,
      updatedBy: actorId,
      createdAt: now,
      updatedAt: now,
    });
    financeGroup = { _id: res.insertedId };
  }

  // ---------------------------------------------------------------------------
  // PROCESS 1: ĐƠN XIN NGHỈ PHÉP & CÔNG TÁC (DON_XIN_NGHI_PHEP)
  // ---------------------------------------------------------------------------
  const leaveFormFields = [
    {
      key: 'request_code',
      label: 'Mã phiếu',
      type: 'TEXT',
      required: false,
      order: 10,
      placeholder: 'Dữ liệu được tự động điền khi tạo phiếu',
      autoFill: { source: 'REQUEST_CODE', readOnly: true },
      layout: { columnSpan: 6 },
    },
    {
      key: 'request_status',
      label: 'Trạng thái',
      type: 'TEXT',
      required: false,
      order: 20,
      placeholder: 'Dữ liệu được tự động điền khi tạo phiếu',
      autoFill: { source: 'REQUEST_STATUS', readOnly: true },
      layout: { columnSpan: 6 },
    },
    {
      key: 'section_requester',
      label: 'Thông tin nhân sự',
      type: 'SECTION',
      required: false,
      order: 30,
      layout: { columnSpan: 12 },
    },
    {
      key: 'ma_nhan_vien',
      label: 'Mã nhân viên',
      type: 'TEXT',
      required: false,
      order: 40,
      autoFill: { source: 'REQUESTER_EMPLOYEE_CODE', readOnly: true },
      layout: { columnSpan: 4 },
    },
    {
      key: 'ho_ten',
      label: 'Họ và tên',
      type: 'TEXT',
      required: false,
      order: 50,
      autoFill: { source: 'REQUESTER_FULL_NAME', readOnly: true },
      layout: { columnSpan: 4 },
    },
    {
      key: 'phong_ban',
      label: 'Phòng ban',
      type: 'TEXT',
      required: false,
      order: 60,
      autoFill: { source: 'REQUESTER_DEPARTMENT_NAME', readOnly: true },
      layout: { columnSpan: 4 },
    },
    {
      key: 'ngay_tao_don',
      label: 'Ngày tạo đơn',
      type: 'DATE',
      required: false,
      order: 70,
      autoFill: { source: 'REQUEST_SUBMISSION_DATE', readOnly: true },
      layout: { columnSpan: 6 },
    },
    {
      key: 'quy_phep_con_lai',
      label: 'Số ngày phép năm hiện có',
      type: 'NUMBER',
      required: false,
      order: 80,
      autoFill: { source: 'REQUESTER_ANNUAL_LEAVE_DAYS', readOnly: true },
      layout: { columnSpan: 6 },
    },
    {
      key: 'section_leave_detail',
      label: 'Chi tiết thời gian & lý do nghỉ phép',
      type: 'SECTION',
      required: false,
      order: 90,
      layout: { columnSpan: 12 },
    },
    {
      key: 'loai_nghi_phep',
      label: 'Loại hình nghỉ / Công tác',
      type: 'SELECT',
      required: true,
      order: 100,
      defaultValue: 'PHEP_NAM',
      options: [
        { value: 'PHEP_NAM', label: 'Nghỉ phép năm hưởng lương', order: 1, isActive: true },
        { value: 'NGHI_OM', label: 'Nghỉ ốm / Khám chữa bệnh', order: 2, isActive: true },
        { value: 'VIEC_RIENG', label: 'Nghỉ việc riêng', order: 3, isActive: true },
        { value: 'CONG_TAC', label: 'Đi công tác theo phân công', order: 4, isActive: true },
      ],
      layout: { columnSpan: 6 },
    },
    {
      key: 'hinh_thuc_nghi',
      label: 'Thời lượng / Buổi nghỉ',
      type: 'SELECT',
      required: true,
      order: 105,
      defaultValue: 'CA_NGAY',
      options: [
        { value: 'CA_NGAY', label: 'Nghỉ cả ngày (Theo khoảng Từ ngày – Đến ngày)', order: 1, isActive: true },
        { value: 'NUA_NGAY_SANG', label: 'Nghỉ nửa ngày — Buổi sáng (0,5 ngày)', order: 2, isActive: true },
        { value: 'NUA_NGAY_CHIEU', label: 'Nghỉ nửa ngày — Buổi chiều (0,5 ngày)', order: 3, isActive: true },
        { value: 'TRU_NUA_NGAY_CUOI', label: 'Nghỉ nhiều ngày — Ngày cuối nghỉ nửa buổi (-0,5 ngày)', order: 4, isActive: true },
      ],
      layout: { columnSpan: 6 },
    },
    {
      key: 'tu_ngay',
      label: 'Từ ngày',
      type: 'DATE',
      required: true,
      order: 110,
      layout: { columnSpan: 4 },
    },
    {
      key: 'den_ngay',
      label: 'Đến ngày',
      type: 'DATE',
      required: true,
      order: 120,
      validation: { minDateFieldKey: 'tu_ngay' },
      layout: { columnSpan: 4 },
    },
    {
      key: 'so_ngay_nghi',
      label: 'Số ngày đăng ký nghỉ',
      type: 'NUMBER',
      required: true,
      order: 130,
      placeholder: 'Tự động tính hoặc nhập số ngày (vd: 0,5; 1; 2,5)',
      helpText: 'Tự động tính khi chọn Từ ngày – Đến ngày và Thời lượng nghỉ (hỗ trợ nghỉ nửa ngày 0,5).',
      validation: { min: 0.5, max: 30 },
      layout: { columnSpan: 4 },
    },
    {
      key: 'nguoi_ban_giao',
      label: 'Người nhận bàn giao công việc',
      type: 'TEXT',
      required: false,
      order: 140,
      placeholder: 'Nhập họ tên đồng nghiệp hỗ trợ trong thời gian vắng mặt...',
      layout: { columnSpan: 6 },
    },
    {
      key: 'so_dien_thoai_lien_he',
      label: 'Số điện thoại liên hệ khẩn cấp',
      type: 'PHONE',
      required: false,
      order: 150,
      placeholder: 'Nhập số điện thoại liên hệ khi cần...',
      layout: { columnSpan: 6 },
    },
    {
      key: 'ly_do_nghi',
      label: 'Lý do xin nghỉ & Nội dung bàn giao',
      type: 'TEXTAREA',
      required: true,
      order: 160,
      placeholder: 'Mô tả rõ lý do xin nghỉ hoặc lịch trình công tác và các đầu việc cần bàn giao...',
      layout: { columnSpan: 12 },
    },
    {
      key: 'chung_tu_dinh_kem',
      label: 'Giấy tờ / Chứng từ đính kèm (nếu có)',
      type: 'FILE',
      required: false,
      order: 170,
      layout: { columnSpan: 12 },
      fileConfig: {
        multiple: true,
        allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
        maxFileSizeBytes: 5242880,
        maxFiles: 3,
      },
    },
  ];

  const leaveFormSettings = {
    allowSaveDraft: true,
    allowCancelAfterSubmit: false,
    leaveDeduction: {
      enabled: true,
      fieldKey: 'so_ngay_nghi',
      allowNegative: false,
    },
  };

  formValidator.assertDefinitionValid(leaveFormFields, leaveFormSettings);

  const leaveBpmnXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_LeaveRequest" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_LeaveRequest" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_Start</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="UserTask_Manager" name="Quản lý phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" assigneeRuleType="ROLE" roleIds="${managerRoleId}" includeInactive="false" dueInHours="24" nextFlow="Flow_Manager_To_Gateway" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Start</bpmn:incoming>
      <bpmn:outgoing>Flow_Manager_To_Gateway</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Outcome1" name="Kết quả cấp 1?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_OUTCOME_1" source="APPROVAL_OUTCOME" fieldKey="decision" operator="EQUALS" valueJson="&quot;APPROVED&quot;" trueFlow="Flow_Mgr_Approved" falseFlow="Flow_Mgr_Rejected" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Manager_To_Gateway</bpmn:incoming>
      <bpmn:outgoing>Flow_Mgr_Approved</bpmn:outgoing>
      <bpmn:outgoing>Flow_Mgr_Rejected</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:exclusiveGateway id="Gateway_LeaveDays" name="Số ngày nghỉ &gt; 3 ngày?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_LEAVE_DAYS" source="FORM_FIELD" fieldKey="so_ngay_nghi" operator="GREATER_THAN" valueJson="3" trueFlow="Flow_Need_Director" falseFlow="Flow_Short_Leave" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Mgr_Approved</bpmn:incoming>
      <bpmn:outgoing>Flow_Short_Leave</bpmn:outgoing>
      <bpmn:outgoing>Flow_Need_Director</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="UserTask_Director" name="Giám đốc phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_2" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" assigneeRuleType="ROLE" roleIds="${directorRoleId}" includeInactive="false" dueInHours="48" nextFlow="Flow_Director_To_Gateway" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Need_Director</bpmn:incoming>
      <bpmn:outgoing>Flow_Director_To_Gateway</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Outcome2" name="Kết quả Giám đốc?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_OUTCOME_2" source="APPROVAL_OUTCOME" fieldKey="decision" operator="EQUALS" valueJson="&quot;APPROVED&quot;" trueFlow="Flow_Dir_Approved" falseFlow="Flow_Dir_Rejected" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Director_To_Gateway</bpmn:incoming>
      <bpmn:outgoing>Flow_Dir_Approved</bpmn:outgoing>
      <bpmn:outgoing>Flow_Dir_Rejected</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="ServiceTask_DeductLeave" name="Khấu trừ quỹ phép năm">
      <bpmn:extensionElements>
        <wf:action stepKey="ACTION_DEDUCT_LEAVE" actionType="BALANCE_DEDUCT" fieldKey="so_ngay_nghi" allowNegative="false" nextFlow="Flow_Deduct_To_Approved" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Short_Leave</bpmn:incoming>
      <bpmn:incoming>Flow_Dir_Approved</bpmn:incoming>
      <bpmn:outgoing>Flow_Deduct_To_Approved</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="EndEvent_Approved" name="Đã phê duyệt">
      <bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_Deduct_To_Approved</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:endEvent id="EndEvent_Rejected" name="Đã từ chối">
      <bpmn:extensionElements><wf:end stepKey="END_REJECTED" endResult="REJECTED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_Mgr_Rejected</bpmn:incoming>
      <bpmn:incoming>Flow_Dir_Rejected</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="StartEvent_1" targetRef="UserTask_Manager" />
    <bpmn:sequenceFlow id="Flow_Manager_To_Gateway" sourceRef="UserTask_Manager" targetRef="Gateway_Outcome1" />
    <bpmn:sequenceFlow id="Flow_Mgr_Approved" name="Duyệt" sourceRef="Gateway_Outcome1" targetRef="Gateway_LeaveDays" />
    <bpmn:sequenceFlow id="Flow_Mgr_Rejected" name="Từ chối" sourceRef="Gateway_Outcome1" targetRef="EndEvent_Rejected" />
    <bpmn:sequenceFlow id="Flow_Short_Leave" name="Tối đa 3 ngày" sourceRef="Gateway_LeaveDays" targetRef="ServiceTask_DeductLeave" />
    <bpmn:sequenceFlow id="Flow_Need_Director" name="Trên 3 ngày" sourceRef="Gateway_LeaveDays" targetRef="UserTask_Director" />
    <bpmn:sequenceFlow id="Flow_Director_To_Gateway" sourceRef="UserTask_Director" targetRef="Gateway_Outcome2" />
    <bpmn:sequenceFlow id="Flow_Dir_Approved" name="Duyệt" sourceRef="Gateway_Outcome2" targetRef="ServiceTask_DeductLeave" />
    <bpmn:sequenceFlow id="Flow_Dir_Rejected" name="Từ chối" sourceRef="Gateway_Outcome2" targetRef="EndEvent_Rejected" />
    <bpmn:sequenceFlow id="Flow_Deduct_To_Approved" sourceRef="ServiceTask_DeductLeave" targetRef="EndEvent_Approved" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_LeaveRequest">
    <bpmndi:BPMNPlane id="BPMNPlane_LeaveRequest" bpmnElement="Process_LeaveRequest">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="60" y="242" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="57" y="285" width="42" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="UserTask_Manager_di" bpmnElement="UserTask_Manager">
        <dc:Bounds x="150" y="220" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Outcome1_di" bpmnElement="Gateway_Outcome1" isMarkerVisible="true">
        <dc:Bounds x="340" y="235" width="50" height="50" />
        <bpmndi:BPMNLabel><dc:Bounds x="322" y="210" width="86" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_LeaveDays_di" bpmnElement="Gateway_LeaveDays" isMarkerVisible="true">
        <dc:Bounds x="460" y="235" width="50" height="50" />
        <bpmndi:BPMNLabel><dc:Bounds x="418" y="293" width="134" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="UserTask_Director_di" bpmnElement="UserTask_Director">
        <dc:Bounds x="580" y="220" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Outcome2_di" bpmnElement="Gateway_Outcome2" isMarkerVisible="true">
        <dc:Bounds x="770" y="235" width="50" height="50" />
        <bpmndi:BPMNLabel><dc:Bounds x="828" y="253" width="106" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="ServiceTask_DeductLeave_di" bpmnElement="ServiceTask_DeductLeave">
        <dc:Bounds x="850" y="80" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_Approved_di" bpmnElement="EndEvent_Approved">
        <dc:Bounds x="1040" y="102" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="1020" y="145" width="76" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_Rejected_di" bpmnElement="EndEvent_Rejected">
        <dc:Bounds x="920" y="402" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="909" y="445" width="58" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_Start_di" bpmnElement="Flow_Start">
        <di:waypoint x="96" y="260" /><di:waypoint x="150" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Manager_To_Gateway_di" bpmnElement="Flow_Manager_To_Gateway">
        <di:waypoint x="280" y="260" /><di:waypoint x="340" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Mgr_Approved_di" bpmnElement="Flow_Mgr_Approved">
        <di:waypoint x="390" y="260" /><di:waypoint x="460" y="260" />
        <bpmndi:BPMNLabel><dc:Bounds x="408" y="242" width="34" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Mgr_Rejected_di" bpmnElement="Flow_Mgr_Rejected">
        <di:waypoint x="365" y="285" /><di:waypoint x="365" y="420" /><di:waypoint x="920" y="420" />
        <bpmndi:BPMNLabel><dc:Bounds x="610" y="402" width="44" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Short_Leave_di" bpmnElement="Flow_Short_Leave">
        <di:waypoint x="485" y="235" /><di:waypoint x="485" y="120" /><di:waypoint x="850" y="120" />
        <bpmndi:BPMNLabel><dc:Bounds x="630" y="102" width="76" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Need_Director_di" bpmnElement="Flow_Need_Director">
        <di:waypoint x="510" y="260" /><di:waypoint x="580" y="260" />
        <bpmndi:BPMNLabel><dc:Bounds x="514" y="242" width="62" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Director_To_Gateway_di" bpmnElement="Flow_Director_To_Gateway">
        <di:waypoint x="710" y="260" /><di:waypoint x="770" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Dir_Approved_di" bpmnElement="Flow_Dir_Approved">
        <di:waypoint x="795" y="235" /><di:waypoint x="795" y="140" /><di:waypoint x="850" y="140" />
        <bpmndi:BPMNLabel><dc:Bounds x="802" y="175" width="34" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Dir_Rejected_di" bpmnElement="Flow_Dir_Rejected">
        <di:waypoint x="795" y="285" /><di:waypoint x="795" y="360" /><di:waypoint x="938" y="360" /><di:waypoint x="938" y="402" />
        <bpmndi:BPMNLabel><dc:Bounds x="845" y="342" width="44" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Deduct_To_Approved_di" bpmnElement="Flow_Deduct_To_Approved">
        <di:waypoint x="980" y="120" /><di:waypoint x="1040" y="120" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

  const compiledLeaveWf = bpmnCompiler.compileOrThrow(leaveBpmnXml, leaveFormFields);

  // Upsert DON_XIN_NGHI_PHEP Form
  let leaveForm = await db.collection('form_definitions').findOne({ code: 'DON_XIN_NGHI_PHEP', version: 1 });
  const leaveFormId = leaveForm ? leaveForm._id : new Types.ObjectId();
  await db.collection('form_definitions').updateOne(
    { _id: leaveFormId },
    {
      $set: {
        code: 'DON_XIN_NGHI_PHEP',
        version: 1,
        name: 'Đơn xin nghỉ phép & công tác',
        groupId: new Types.ObjectId(hrGroup._id),
        category: 'HR',
        description:
          'Đăng ký nghỉ phép năm, nghỉ việc riêng hoặc đi công tác. Tích hợp tra cứu số dư phép năm tự động, rẽ nhánh phê duyệt theo số ngày nghỉ (> 3 ngày cần Giám đốc duyệt) và tự động khấu trừ quỹ phép năm khi hoàn tất.',
        status: 'PUBLISHED',
        fields: leaveFormFields,
        settings: leaveFormSettings,
        createdBy: actorId,
        updatedBy: actorId,
        publishedBy: actorId,
        publishedAt: now,
        updatedAt: now,
      },
      $setOnInsert: {
        createdAt: now,
      },
    },
    { upsert: true },
  );

  // Upsert WF_DON_XIN_NGHI_PHEP Workflow
  let leaveWf = await db.collection('workflow_definitions').findOne({ code: 'WF_DON_XIN_NGHI_PHEP', version: 1 });
  const leaveWfId = leaveWf ? leaveWf._id : new Types.ObjectId();
  await db.collection('workflow_definitions').updateOne(
    { _id: leaveWfId },
    {
      $set: {
        code: 'WF_DON_XIN_NGHI_PHEP',
        version: 1,
        name: 'Quy trình duyệt đơn xin nghỉ phép',
        description:
          'Quản lý phê duyệt cấp 1; nếu số ngày nghỉ > 3 ngày sẽ chuyển Giám đốc phê duyệt cấp 2, sau đó hệ thống tự động khấu trừ quỹ phép năm.',
        formDefinitionId: leaveFormId,
        status: 'PUBLISHED',
        bpmnXml: leaveBpmnXml,
        startStepKey: compiledLeaveWf.startStepKey,
        steps: compiledLeaveWf.steps,
        createdBy: actorId,
        updatedBy: actorId,
        publishedBy: actorId,
        publishedAt: now,
        updatedAt: now,
      },
      $setOnInsert: {
        createdAt: now,
      },
    },
    { upsert: true },
  );

  // ---------------------------------------------------------------------------
  // PROCESS 2: ĐỀ XUẤT TẠM ỨNG & THANH TOÁN CHI PHÍ (DE_XUAT_THANH_TOAN)
  // ---------------------------------------------------------------------------
  const expenseFormFields = [
    {
      key: 'request_code',
      label: 'Mã phiếu',
      type: 'TEXT',
      required: false,
      order: 10,
      placeholder: 'Dữ liệu được tự động điền khi tạo phiếu',
      autoFill: { source: 'REQUEST_CODE', readOnly: true },
      layout: { columnSpan: 6 },
    },
    {
      key: 'request_status',
      label: 'Trạng thái',
      type: 'TEXT',
      required: false,
      order: 20,
      placeholder: 'Dữ liệu được tự động điền khi tạo phiếu',
      autoFill: { source: 'REQUEST_STATUS', readOnly: true },
      layout: { columnSpan: 6 },
    },
    {
      key: 'section_requester',
      label: 'Thông tin người đề nghị',
      type: 'SECTION',
      required: false,
      order: 30,
      layout: { columnSpan: 12 },
    },
    {
      key: 'ma_nhan_vien',
      label: 'Mã nhân viên',
      type: 'TEXT',
      required: false,
      order: 40,
      autoFill: { source: 'REQUESTER_EMPLOYEE_CODE', readOnly: true },
      layout: { columnSpan: 4 },
    },
    {
      key: 'ho_ten',
      label: 'Họ và tên',
      type: 'TEXT',
      required: false,
      order: 50,
      autoFill: { source: 'REQUESTER_FULL_NAME', readOnly: true },
      layout: { columnSpan: 4 },
    },
    {
      key: 'phong_ban',
      label: 'Phòng ban',
      type: 'TEXT',
      required: false,
      order: 60,
      autoFill: { source: 'REQUESTER_DEPARTMENT_NAME', readOnly: true },
      layout: { columnSpan: 4 },
    },
    {
      key: 'ngay_de_nghi',
      label: 'Ngày đề nghị',
      type: 'DATE',
      required: false,
      order: 70,
      autoFill: { source: 'REQUEST_SUBMISSION_DATE', readOnly: true },
      layout: { columnSpan: 4 },
    },
    {
      key: 'loai_de_nghi',
      label: 'Loại nghiệp vụ',
      type: 'SELECT',
      required: true,
      order: 80,
      defaultValue: 'THANH_TOAN',
      options: [
        { value: 'TAM_UNG', label: 'Tạm ứng chi phí công tác / vận hành', order: 1, isActive: true },
        { value: 'THANH_TOAN', label: 'Thanh toán / Hoàn ứng chi phí thực tế', order: 2, isActive: true },
      ],
      layout: { columnSpan: 4 },
    },
    {
      key: 'hinh_thuc_chi_tra',
      label: 'Hình thức nhận tiền',
      type: 'SELECT',
      required: true,
      order: 90,
      defaultValue: 'CHUYEN_KHOAN',
      options: [
        { value: 'CHUYEN_KHOAN', label: 'Chuyển khoản ngân hàng', order: 1, isActive: true },
        { value: 'TIEN_MAT', label: 'Tiền mặt tại quỹ', order: 2, isActive: true },
      ],
      layout: { columnSpan: 4 },
    },
    {
      key: 'thong_tin_tai_khoan',
      label: 'Thông tin tài khoản thụ hưởng (Ngân hàng - Số tài khoản - Chủ tài khoản)',
      type: 'TEXT',
      required: false,
      order: 100,
      placeholder: 'Ví dụ: Vietcombank - 0071001234567 - NGUYEN VAN A',
      visibilityCondition: {
        fieldKey: 'hinh_thuc_chi_tra',
        operator: 'EQUALS',
        value: 'CHUYEN_KHOAN',
      },
      layout: { columnSpan: 12 },
    },
    {
      key: 'section_expense_items',
      label: 'Bảng kê chi tiết khoản mục chi phí',
      type: 'SECTION',
      required: false,
      order: 110,
      layout: { columnSpan: 12 },
    },
    {
      key: 'bang_ke_chi_phi',
      label: 'Danh sách khoản mục đề nghị',
      type: 'TABLE',
      required: true,
      order: 120,
      layout: { columnSpan: 12 },
      tableConfig: {
        columns: [
          {
            key: 'noi_dung_chi',
            label: 'Nội dung khoản chi / Số hóa đơn',
            type: 'TEXT',
            required: true,
            order: 10,
          },
          {
            key: 'so_luong',
            label: 'Số lượng',
            type: 'NUMBER',
            required: true,
            order: 20,
            validation: { min: 1 },
          },
          {
            key: 'don_gia',
            label: 'Đơn giá (VNĐ)',
            type: 'CURRENCY',
            required: true,
            order: 30,
            validation: { min: 0 },
          },
          {
            key: 'thanh_tien',
            label: 'Thành tiền (VNĐ)',
            type: 'CURRENCY',
            required: false,
            order: 40,
            formula: 'so_luong * don_gia',
          },
        ],
        minRows: 1,
        maxRows: 20,
        allowAddRows: true,
        allowRemoveRows: true,
      },
    },
    {
      key: 'tong_chi_phi',
      label: 'Tổng số tiền đề nghị (VNĐ)',
      type: 'CURRENCY',
      required: false,
      order: 130,
      formula: 'SUM(bang_ke_chi_phi.thanh_tien)',
      layout: { columnSpan: 6 },
    },
    {
      key: 'dien_giai_chi_phi',
      label: 'Diễn giải & Mục đích chi phí',
      type: 'TEXTAREA',
      required: true,
      order: 140,
      placeholder: 'Giải trình mục đích khoản tạm ứng/thanh toán và bộ phận thụ hưởng...',
      layout: { columnSpan: 6 },
    },
    {
      key: 'chung_tu_hoa_don',
      label: 'Hóa đơn VAT / Chứng từ đính kèm',
      type: 'FILE',
      required: false,
      order: 150,
      layout: { columnSpan: 12 },
      fileConfig: {
        multiple: true,
        allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
        maxFileSizeBytes: 5242880,
        maxFiles: 5,
      },
    },
  ];

  const expenseFormSettings = {
    allowSaveDraft: true,
    allowCancelAfterSubmit: false,
  };

  formValidator.assertDefinitionValid(expenseFormFields, expenseFormSettings);

  const expenseBpmnXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_ExpensePayment" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_ExpensePayment" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_Start</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="UserTask_Accountant" name="Quản lý / Kế toán thẩm định">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" assigneeRuleType="ROLE" roleIds="${accountantRoleId},${managerRoleId}" includeInactive="false" dueInHours="24" nextFlow="Flow_Accountant_To_Gateway" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Start</bpmn:incoming>
      <bpmn:outgoing>Flow_Accountant_To_Gateway</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Outcome1" name="Kết quả thẩm định?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_OUTCOME_1" source="APPROVAL_OUTCOME" fieldKey="decision" operator="EQUALS" valueJson="&quot;APPROVED&quot;" trueFlow="Flow_Acc_Approved" falseFlow="Flow_Acc_Rejected" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Accountant_To_Gateway</bpmn:incoming>
      <bpmn:outgoing>Flow_Acc_Approved</bpmn:outgoing>
      <bpmn:outgoing>Flow_Acc_Rejected</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:exclusiveGateway id="Gateway_Amount" name="Số tiền vượt 10 triệu?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_AMOUNT" source="FORM_FIELD" fieldKey="tong_chi_phi" operator="GREATER_THAN" valueJson="10000000" trueFlow="Flow_Need_Director" falseFlow="Flow_Within_Limit" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Acc_Approved</bpmn:incoming>
      <bpmn:outgoing>Flow_Within_Limit</bpmn:outgoing>
      <bpmn:outgoing>Flow_Need_Director</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="UserTask_Director" name="Giám đốc phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_2" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" assigneeRuleType="ROLE" roleIds="${directorRoleId}" includeInactive="false" dueInHours="48" nextFlow="Flow_Director_To_Gateway" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Need_Director</bpmn:incoming>
      <bpmn:outgoing>Flow_Director_To_Gateway</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Outcome2" name="Kết quả Giám đốc?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_OUTCOME_2" source="APPROVAL_OUTCOME" fieldKey="decision" operator="EQUALS" valueJson="&quot;APPROVED&quot;" trueFlow="Flow_Dir_Approved" falseFlow="Flow_Dir_Rejected" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Director_To_Gateway</bpmn:incoming>
      <bpmn:outgoing>Flow_Dir_Approved</bpmn:outgoing>
      <bpmn:outgoing>Flow_Dir_Rejected</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="ServiceTask_NotifyAccountant" name="Thông báo kế toán chi tiền">
      <bpmn:extensionElements>
        <wf:action stepKey="ACTION_NOTIFY_ACCOUNTANT" actionType="SEND_NOTIFICATION" assigneeRuleType="ROLE" roleIds="${accountantRoleId}" includeInactive="false" notificationTitle="Phiếu tạm ứng / thanh toán đã được duyệt" notificationMessage="Phiếu đề xuất tạm ứng hoặc thanh toán chi phí đã hoàn tất phê duyệt. Bộ phận Kế toán vui lòng kiểm tra chứng từ và thực hiện chi trả." nextFlow="Flow_Notify_To_Approved" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_Within_Limit</bpmn:incoming>
      <bpmn:incoming>Flow_Dir_Approved</bpmn:incoming>
      <bpmn:outgoing>Flow_Notify_To_Approved</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="EndEvent_Approved" name="Đã phê duyệt">
      <bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_Notify_To_Approved</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:endEvent id="EndEvent_Rejected" name="Đã từ chối">
      <bpmn:extensionElements><wf:end stepKey="END_REJECTED" endResult="REJECTED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_Acc_Rejected</bpmn:incoming>
      <bpmn:incoming>Flow_Dir_Rejected</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="StartEvent_1" targetRef="UserTask_Accountant" />
    <bpmn:sequenceFlow id="Flow_Accountant_To_Gateway" sourceRef="UserTask_Accountant" targetRef="Gateway_Outcome1" />
    <bpmn:sequenceFlow id="Flow_Acc_Approved" name="Duyệt" sourceRef="Gateway_Outcome1" targetRef="Gateway_Amount" />
    <bpmn:sequenceFlow id="Flow_Acc_Rejected" name="Từ chối" sourceRef="Gateway_Outcome1" targetRef="EndEvent_Rejected" />
    <bpmn:sequenceFlow id="Flow_Within_Limit" name="Tối đa 10 triệu" sourceRef="Gateway_Amount" targetRef="ServiceTask_NotifyAccountant" />
    <bpmn:sequenceFlow id="Flow_Need_Director" name="Trên 10 triệu" sourceRef="Gateway_Amount" targetRef="UserTask_Director" />
    <bpmn:sequenceFlow id="Flow_Director_To_Gateway" sourceRef="UserTask_Director" targetRef="Gateway_Outcome2" />
    <bpmn:sequenceFlow id="Flow_Dir_Approved" name="Duyệt" sourceRef="Gateway_Outcome2" targetRef="ServiceTask_NotifyAccountant" />
    <bpmn:sequenceFlow id="Flow_Dir_Rejected" name="Từ chối" sourceRef="Gateway_Outcome2" targetRef="EndEvent_Rejected" />
    <bpmn:sequenceFlow id="Flow_Notify_To_Approved" sourceRef="ServiceTask_NotifyAccountant" targetRef="EndEvent_Approved" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_ExpensePayment">
    <bpmndi:BPMNPlane id="BPMNPlane_ExpensePayment" bpmnElement="Process_ExpensePayment">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="60" y="242" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="57" y="285" width="42" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="UserTask_Accountant_di" bpmnElement="UserTask_Accountant">
        <dc:Bounds x="150" y="220" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Outcome1_di" bpmnElement="Gateway_Outcome1" isMarkerVisible="true">
        <dc:Bounds x="340" y="235" width="50" height="50" />
        <bpmndi:BPMNLabel><dc:Bounds x="317" y="210" width="96" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Amount_di" bpmnElement="Gateway_Amount" isMarkerVisible="true">
        <dc:Bounds x="460" y="235" width="50" height="50" />
        <bpmndi:BPMNLabel><dc:Bounds x="417" y="293" width="136" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="UserTask_Director_di" bpmnElement="UserTask_Director">
        <dc:Bounds x="580" y="220" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Outcome2_di" bpmnElement="Gateway_Outcome2" isMarkerVisible="true">
        <dc:Bounds x="770" y="235" width="50" height="50" />
        <bpmndi:BPMNLabel><dc:Bounds x="828" y="253" width="106" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="ServiceTask_NotifyAccountant_di" bpmnElement="ServiceTask_NotifyAccountant">
        <dc:Bounds x="850" y="80" width="140" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_Approved_di" bpmnElement="EndEvent_Approved">
        <dc:Bounds x="1050" y="102" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="1030" y="145" width="76" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_Rejected_di" bpmnElement="EndEvent_Rejected">
        <dc:Bounds x="920" y="402" width="36" height="36" />
        <bpmndi:BPMNLabel><dc:Bounds x="909" y="445" width="58" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_Start_di" bpmnElement="Flow_Start">
        <di:waypoint x="96" y="260" /><di:waypoint x="150" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Accountant_To_Gateway_di" bpmnElement="Flow_Accountant_To_Gateway">
        <di:waypoint x="280" y="260" /><di:waypoint x="340" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Acc_Approved_di" bpmnElement="Flow_Acc_Approved">
        <di:waypoint x="390" y="260" /><di:waypoint x="460" y="260" />
        <bpmndi:BPMNLabel><dc:Bounds x="408" y="242" width="34" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Acc_Rejected_di" bpmnElement="Flow_Acc_Rejected">
        <di:waypoint x="365" y="285" /><di:waypoint x="365" y="420" /><di:waypoint x="920" y="420" />
        <bpmndi:BPMNLabel><dc:Bounds x="610" y="402" width="44" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Within_Limit_di" bpmnElement="Flow_Within_Limit">
        <di:waypoint x="485" y="235" /><di:waypoint x="485" y="110" /><di:waypoint x="850" y="110" />
        <bpmndi:BPMNLabel><dc:Bounds x="625" y="92" width="84" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Need_Director_di" bpmnElement="Flow_Need_Director">
        <di:waypoint x="510" y="260" /><di:waypoint x="580" y="260" />
        <bpmndi:BPMNLabel><dc:Bounds x="512" y="242" width="66" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Director_To_Gateway_di" bpmnElement="Flow_Director_To_Gateway">
        <di:waypoint x="710" y="260" /><di:waypoint x="770" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Dir_Approved_di" bpmnElement="Flow_Dir_Approved">
        <di:waypoint x="795" y="235" /><di:waypoint x="795" y="140" /><di:waypoint x="850" y="140" />
        <bpmndi:BPMNLabel><dc:Bounds x="802" y="175" width="34" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Dir_Rejected_di" bpmnElement="Flow_Dir_Rejected">
        <di:waypoint x="795" y="285" /><di:waypoint x="795" y="360" /><di:waypoint x="938" y="360" /><di:waypoint x="938" y="402" />
        <bpmndi:BPMNLabel><dc:Bounds x="845" y="342" width="44" height="14" /></bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Notify_To_Approved_di" bpmnElement="Flow_Notify_To_Approved">
        <di:waypoint x="990" y="120" /><di:waypoint x="1050" y="120" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

  const compiledExpenseWf = bpmnCompiler.compileOrThrow(expenseBpmnXml, expenseFormFields);

  // Upsert DE_XUAT_THANH_TOAN Form
  let expenseForm = await db.collection('form_definitions').findOne({ code: 'DE_XUAT_THANH_TOAN', version: 1 });
  const expenseFormId = expenseForm ? expenseForm._id : new Types.ObjectId();
  await db.collection('form_definitions').updateOne(
    { _id: expenseFormId },
    {
      $set: {
        code: 'DE_XUAT_THANH_TOAN',
        version: 1,
        name: 'Đề xuất tạm ứng & thanh toán chi phí',
        groupId: new Types.ObjectId(financeGroup._id),
        category: 'FINANCE',
        description:
          'Đề xuất tạm ứng công tác hoặc thanh toán chi phí vận hành có bảng kê hóa đơn tự động tính tổng tiền, đính kèm chứng từ VAT và quy trình 2 cấp rẽ nhánh theo hạn mức (> 10 triệu đồng cần Giám đốc phê duyệt).',
        status: 'PUBLISHED',
        fields: expenseFormFields,
        settings: expenseFormSettings,
        createdBy: actorId,
        updatedBy: actorId,
        publishedBy: actorId,
        publishedAt: now,
        updatedAt: now,
      },
      $setOnInsert: {
        createdAt: now,
      },
    },
    { upsert: true },
  );

  // Upsert WF_DE_XUAT_THANH_TOAN Workflow
  let expenseWf = await db.collection('workflow_definitions').findOne({ code: 'WF_DE_XUAT_THANH_TOAN', version: 1 });
  const expenseWfId = expenseWf ? expenseWf._id : new Types.ObjectId();
  await db.collection('workflow_definitions').updateOne(
    { _id: expenseWfId },
    {
      $set: {
        code: 'WF_DE_XUAT_THANH_TOAN',
        version: 1,
        name: 'Quy trình duyệt tạm ứng & thanh toán chi phí',
        description:
          'Quản lý / Kế toán thẩm định cấp 1; nếu tổng số tiền đề nghị > 10.000.000 VNĐ sẽ chuyển Giám đốc phê duyệt cấp 2, sau đó gửi thông báo tự động cho bộ phận Kế toán thực hiện chi trả.',
        formDefinitionId: expenseFormId,
        status: 'PUBLISHED',
        bpmnXml: expenseBpmnXml,
        startStepKey: compiledExpenseWf.startStepKey,
        steps: compiledExpenseWf.steps,
        createdBy: actorId,
        updatedBy: actorId,
        publishedBy: actorId,
        publishedAt: now,
        updatedAt: now,
      },
      $setOnInsert: {
        createdAt: now,
      },
    },
    { upsert: true },
  );

  console.log(
    JSON.stringify(
      {
        leaveProcess: {
          groupId: hrGroup._id.toString(),
          formId: leaveFormId.toString(),
          formCode: 'DON_XIN_NGHI_PHEP',
          workflowId: leaveWfId.toString(),
          workflowCode: 'WF_DON_XIN_NGHI_PHEP',
          startStepKey: compiledLeaveWf.startStepKey,
          stepCount: compiledLeaveWf.steps.length,
        },
        expenseProcess: {
          groupId: financeGroup._id.toString(),
          formId: expenseFormId.toString(),
          formCode: 'DE_XUAT_THANH_TOAN',
          workflowId: expenseWfId.toString(),
          workflowCode: 'WF_DE_XUAT_THANH_TOAN',
          startStepKey: compiledExpenseWf.startStepKey,
          stepCount: compiledExpenseWf.steps.length,
        },
      },
      null,
      2,
    ),
  );

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
