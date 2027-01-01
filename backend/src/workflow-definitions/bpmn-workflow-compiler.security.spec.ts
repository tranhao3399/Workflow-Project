import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { BpmnWorkflowCompilerService } from './bpmn-workflow-compiler.service.js';
import { WorkflowGraphValidatorService } from './workflow-graph-validator.service.js';
import { MAX_BPMN_XML_BYTES, WORKFLOW_BPMN_EXTENSION_NAMESPACE } from './schemas/workflow-definition.schema.js';
import type { FormField } from '../form-definitions/schemas/form-definition.schema.js';

const fields: FormField[] = [{ key: 'amount', label: 'Tổng tiền', type: 'NUMBER', required: true, order: 1 }];

function wrap(process: string): string {
  return `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}" id="Definitions"><bpmn:process id="Process">${process}</bpmn:process></bpmn:definitions>`;
}

function approvalXml(): string {
  return wrap(`
    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Task" name="Quản lý duyệt"><bpmn:extensionElements><wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowRevision="true" allowReassign="true" assigneeRuleType="REQUESTER_DIRECT_MANAGER" includeInactive="false" nextFlow="Flow_End" /></bpmn:extensionElements></bpmn:userTask>
    <bpmn:endEvent id="End" name="Hoàn tất"><bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="Start" targetRef="Task" />
    <bpmn:sequenceFlow id="Flow_End" sourceRef="Task" targetRef="End" />`);
}

function conditionXml(): string {
  return wrap(`
    <bpmn:startEvent id="Start" />
    <bpmn:exclusiveGateway id="Gateway" name="Kiểm tra hạn mức"><bpmn:extensionElements><wf:condition stepKey="CHECK_AMOUNT" source="FORM_FIELD" fieldKey="amount" operator="GREATER_THAN" valueJson="100" trueFlow="Flow_Yes" falseFlow="Flow_No" /></bpmn:extensionElements></bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Yes" name="Nhánh đúng"><bpmn:extensionElements><wf:end stepKey="END_YES" endResult="APPROVED" /></bpmn:extensionElements></bpmn:endEvent>
    <bpmn:endEvent id="End_No" name="Nhánh sai"><bpmn:extensionElements><wf:end stepKey="END_NO" endResult="REJECTED" /></bpmn:extensionElements></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="Start" targetRef="Gateway" />
    <bpmn:sequenceFlow id="Flow_Yes" sourceRef="Gateway" targetRef="End_Yes" />
    <bpmn:sequenceFlow id="Flow_No" sourceRef="Gateway" targetRef="End_No" />`);
}

describe('BpmnWorkflowCompilerService kiểm tra đầu vào và liên kết sơ đồ', () => {
  const compiler = new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService());

  it('distinguishes diagram size and waypoint edits from business changes for history', () => {
    const xml = approvalXml()
      .replace('<bpmn:definitions ', '<bpmn:definitions xmlns:d="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" ')
      .replace('</bpmn:definitions>', '<d:BPMNDiagram id="Diagram"><d:BPMNPlane bpmnElement="Process"><d:BPMNShape bpmnElement="Task"><dc:Bounds x="10" y="20" width="50" height="30"/></d:BPMNShape><d:BPMNEdge bpmnElement="Flow_End"><di:waypoint x="10" y="20"/></d:BPMNEdge></d:BPMNPlane></d:BPMNDiagram></bpmn:definitions>');
    expect(compiler.hasLayoutChange(xml, xml.replace('width="50"', 'width="60"'))).toBe(true);
    expect(compiler.hasLayoutChange(xml, xml.replace('<di:waypoint x="10"', '<di:waypoint x="40"'))).toBe(true);
    expect(compiler.hasLayoutChange(xml, xml.replace('approvalMode="ANY"', 'approvalMode="ALL"'))).toBe(false);
  });

  it('UT-BPMN-001 Biên dịch sơ đồ duyệt hợp lệ thành đúng điểm bắt đầu và bước tiếp theo', () => {
    const result = compiler.compileOrThrow(approvalXml(), []);
    expect(result.startStepKey).toBe('APPROVAL_1');
    expect(result.steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ stepKey: 'APPROVAL_1', type: 'APPROVAL', onNextStepKey: 'END_APPROVED', approvalMode: 'ANY' }),
      expect.objectContaining({ stepKey: 'END_APPROVED', type: 'END', endResult: 'APPROVED' }),
    ]));
  });

  it('UT-BPMN-002 Chấp nhận tiền tố XML khác khi vẫn dùng đúng namespace', () => {
    const xml = approvalXml().replaceAll('bpmn:', 'model:').replaceAll('xmlns:bpmn=', 'xmlns:model=').replaceAll('wf:', 'cfg:').replaceAll('xmlns:wf=', 'xmlns:cfg=');
    expect(compiler.compileOrThrow(xml, []).startStepKey).toBe('APPROVAL_1');
  });

  it.each(['&#10;', '&#xA;', '&#13;&#10;'])('Chuyển mã xuống dòng %s thành khoảng trắng trong tên bước', (lineBreak) => {
    const xml = approvalXml().replace('Quản lý duyệt', `Kế toán kiểm tra\u00a0${lineBreak}chứng từ`);
    const compiled = compiler.compileOrThrow(xml, []);
    expect(compiled.steps.find(step => step.stepKey === 'APPROVAL_1')).toMatchObject({
      name: 'Kế toán kiểm tra chứng từ',
    });
  });

  it('UT-BPMN-003 Giữ kiểu số của giá trị điều kiện và liên kết đủ hai nhánh', () => {
    const compiled = compiler.compileOrThrow(conditionXml(), fields);
    expect(compiled.steps.find(step => step.type === 'CONDITION')).toMatchObject({
      condition: { source: 'FORM_FIELD', fieldKey: 'amount', operator: 'GREATER_THAN', value: 100 },
      onTrueStepKey: 'END_YES', onFalseStepKey: 'END_NO',
    });
  });

  const invalidCases = [
    { id: '004', title: 'Từ chối XML rỗng', xml: '', code: 'BPMN_XML_REQUIRED' },
    { id: '005', title: 'Từ chối nội dung chỉ có khoảng trắng', xml: ' \r\n\t ', code: 'BPMN_XML_REQUIRED' },
    { id: '006', title: 'Từ chối XML không đóng thẻ', xml: '<bpmn:definitions>', code: 'BPMN_XML_INVALID' },
    { id: '007', title: 'Từ chối khai báo thực thể ngoài', xml: '<!DOCTYPE x [<!ENTITY external SYSTEM "file:///not-read">]>' + approvalXml(), code: 'BPMN_XML_UNSAFE_DECLARATION' },
    { id: '008', title: 'Tính giới hạn XML theo byte UTF-8', xml: 'ắ'.repeat(Math.ceil(MAX_BPMN_XML_BYTES / 3) + 1), code: 'BPMN_XML_TOO_LARGE' },
    { id: '009', title: 'Từ chối namespace BPMN sai', xml: approvalXml().replace('http://www.omg.org/spec/BPMN/20100524/MODEL', 'https://invalid.example/model'), code: 'BPMN_NAMESPACE_REQUIRED' },
    { id: '010', title: 'Từ chối thiếu namespace nghiệp vụ', xml: approvalXml().replace(` xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}"`, ''), code: 'BPMN_WORKFLOW_NAMESPACE_REQUIRED' },
    { id: '011', title: 'Từ chối nhiều Process trong cùng định nghĩa', xml: approvalXml().replace('</bpmn:definitions>', '<bpmn:process id="Other" /></bpmn:definitions>'), code: 'BPMN_PROCESS_COUNT_INVALID' },
    { id: '012', title: 'Từ chối hai sự kiện bắt đầu', xml: approvalXml().replace('<bpmn:startEvent id="Start" />', '<bpmn:startEvent id="Start" /><bpmn:startEvent id="Start_2" />'), code: 'BPMN_START_EVENT_COUNT_INVALID' },
    { id: '013', title: 'Từ chối node thiếu mã định danh', xml: approvalXml().replace('id="Task" name=', 'name='), code: 'BPMN_ELEMENT_ID_REQUIRED' },
    { id: '014', title: 'Từ chối mã định danh phần tử trùng', xml: approvalXml().replace('id="End" name=', 'id="Task" name='), code: 'BPMN_ELEMENT_ID_DUPLICATE' },
    { id: '015', title: 'Từ chối đường nối trỏ đến node không tồn tại', xml: approvalXml().replace('targetRef="End"', 'targetRef="Missing"'), code: 'BPMN_FLOW_TARGET_NOT_FOUND' },
    { id: '016', title: 'Từ chối đường nối có nguồn không tồn tại', xml: approvalXml().replace('sourceRef="Task"', 'sourceRef="Missing"'), code: 'BPMN_FLOW_SOURCE_NOT_FOUND' },
    { id: '017', title: 'Từ chối đường nối đi ra từ sự kiện kết thúc', xml: approvalXml().replace('</bpmn:process>', '<bpmn:sequenceFlow id="Illegal" sourceRef="End" targetRef="Task" /></bpmn:process>'), code: 'BPMN_END_HAS_OUTGOING' },
    { id: '018', title: 'Từ chối đường nối quay vào sự kiện bắt đầu', xml: approvalXml().replace('</bpmn:process>', '<bpmn:sequenceFlow id="Illegal" sourceRef="Task" targetRef="Start" /></bpmn:process>'), code: 'BPMN_START_HAS_INCOMING' },
    { id: '019', title: 'Từ chối cổng song song chưa được hỗ trợ', xml: approvalXml().replace('</bpmn:process>', '<bpmn:parallelGateway id="Parallel" /></bpmn:process>'), code: 'BPMN_ELEMENT_UNSUPPORTED' },
    { id: '020', title: 'Từ chối tác vụ chạy mã lệnh chưa được hỗ trợ', xml: approvalXml().replace('</bpmn:process>', '<bpmn:scriptTask id="Script" /></bpmn:process>'), code: 'BPMN_ELEMENT_UNSUPPORTED' },
    { id: '021', title: 'Từ chối metadata chứa thuộc tính ngoài danh sách', xml: approvalXml().replace('approvalMode="ANY"', 'approvalMode="ANY" executeCode="unsafe"'), code: 'BPMN_METADATA_ATTRIBUTE_UNSUPPORTED' },
    { id: '022', title: 'Từ chối giá trị boolean sai định dạng', xml: approvalXml().replace('allowReassign="true"', 'allowReassign="1"'), code: 'BPMN_METADATA_BOOLEAN_INVALID' },
    { id: '023', title: 'Từ chối mã bước không hợp lệ', xml: approvalXml().replace('stepKey="APPROVAL_1"', 'stepKey="1 INVALID"'), code: 'BPMN_STEP_KEY_INVALID' },
    { id: '024', title: 'Từ chối kiểu phân công không được hỗ trợ', xml: approvalXml().replace('REQUESTER_DIRECT_MANAGER', 'UNKNOWN_RULE'), code: 'BPMN_METADATA_ENUM_INVALID' },
    { id: '025', title: 'Phân công theo vai trò phải có vai trò nhận', xml: approvalXml().replace('REQUESTER_DIRECT_MANAGER', 'ROLE'), code: 'BPMN_ASSIGNEE_ROLE_REQUIRED' },
    { id: '026', title: 'Phân công cá nhân phải có người nhận', xml: approvalXml().replace('REQUESTER_DIRECT_MANAGER', 'SPECIFIC_USER'), code: 'BPMN_ASSIGNEE_USER_REQUIRED' },
    { id: '027', title: 'Từ chối ObjectId người nhận không hợp lệ', xml: approvalXml().replace('assigneeRuleType="REQUESTER_DIRECT_MANAGER"', 'assigneeRuleType="SPECIFIC_USER" userIds="not-an-id"'), code: 'BPMN_ASSIGNEE_ID_INVALID' },
    { id: '028', title: 'Từ chối người nhận bị khai báo trùng', xml: approvalXml().replace('assigneeRuleType="REQUESTER_DIRECT_MANAGER"', 'assigneeRuleType="SPECIFIC_USER" userIds="65f000000000000000000001,65f000000000000000000001"'), code: 'BPMN_ASSIGNEE_ID_DUPLICATE' },
    { id: '029', title: 'Từ chối nhánh tham chiếu đường nối không tồn tại', xml: approvalXml().replace('nextFlow="Flow_End"', 'nextFlow="Missing"'), code: 'BPMN_BRANCH_FLOW_NOT_FOUND' },
    { id: '030', title: 'Từ chối nhánh tham chiếu đường nối của node khác', xml: approvalXml().replace('nextFlow="Flow_End"', 'nextFlow="Flow_Start"'), code: 'BPMN_BRANCH_FLOW_SOURCE_INVALID' },
    { id: '031', title: 'Từ chối giá trị JSON điều kiện sai cú pháp', xml: conditionXml().replace('valueJson="100"', 'valueJson="{broken}"'), code: 'BPMN_CONDITION_VALUE_INVALID' },
    { id: '032', title: 'Từ chối hai nhánh điều kiện dùng cùng đường nối', xml: conditionXml().replace('falseFlow="Flow_No"', 'falseFlow="Flow_Yes"'), code: 'BPMN_CONDITION_BRANCH_DUPLICATE' },
    { id: '033', title: 'Từ chối đường nối ra chưa gán vào nhánh điều kiện', xml: conditionXml().replace('</bpmn:process>', '<bpmn:sequenceFlow id="Extra" sourceRef="Gateway" targetRef="End_Yes" /></bpmn:process>'), code: 'BPMN_OUTGOING_FLOW_UNMAPPED' },
  ];

  it.each(invalidCases)('UT-BPMN-$id $title', ({ xml, code }) => {
    const result = compiler.compile(xml, fields);
    expect(result.valid).toBe(false);
    expect(result.compiled).toBeUndefined();
    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code })]));
  });

  it('UT-BPMN-034 Trả lỗi kiểm tra có cấu trúc khi không thể biên dịch', () => {
    try {
      compiler.compileOrThrow('<broken>', []);
      expect.unreachable('XML sai không được biên dịch thành công');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'WORKFLOW_INVALID', field: 'bpmnXml', errors: expect.any(Array) });
    }
  });
});
