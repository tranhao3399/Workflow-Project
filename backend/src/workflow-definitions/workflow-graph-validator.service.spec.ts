import { describe, expect, it } from 'vitest';
import type { FormField } from '../form-definitions/schemas/form-definition.schema.js';
import { BpmnWorkflowCompilerService } from './bpmn-workflow-compiler.service.js';
import { WORKFLOW_BPMN_EXTENSION_NAMESPACE } from './schemas/workflow-definition.schema.js';
import { WorkflowGraphValidatorService } from './workflow-graph-validator.service.js';

function makeFormField(overrides: Partial<FormField> & Pick<FormField, 'key' | 'type'>): FormField {
  return {
    key: overrides.key,
    label: overrides.label ?? overrides.key,
    type: overrides.type,
    required: overrides.required ?? false,
    order: overrides.order ?? 1,
    ...(overrides.options ? { options: overrides.options } : {}),
  } as FormField;
}

describe('WorkflowGraphValidatorService', () => {
  it('rejects a published route that reads an approval outcome before any approval', () => {
    const validator = new WorkflowGraphValidatorService();
    const outcome = {
      stepKey: 'BRANCH', name: 'Decision', type: 'CONDITION' as const,
      condition: { source: 'APPROVAL_OUTCOME' as const, fieldKey: 'decision', operator: 'EQUALS' as const, value: 'APPROVED', caseSensitive: false },
      onTrueStepKey: 'ACCEPT', onFalseStepKey: 'REJECT',
    };
    const ends = [
      { stepKey: 'ACCEPT', name: 'Done', type: 'END' as const, endResult: 'APPROVED' as const },
      { stepKey: 'REJECT', name: 'Rejected', type: 'END' as const, endResult: 'REJECTED' as const },
    ];
    const steps = [outcome, ...ends];
    expect(validator.validate('BRANCH', steps, []).errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'APPROVAL_OUTCOME_UNAVAILABLE', stepKey: 'BRANCH' }),
    ]));
  });

  const validator = new WorkflowGraphValidatorService();

  it('allows onRevisionStepKey to loop back to an earlier approval step or self', () => {
    const result = validator.validate(
      'APPROVAL_1',
      [
        {
          stepKey: 'APPROVAL_1',
          name: 'Quản lý trực tiếp',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER' },
          onApproveStepKey: 'APPROVAL_2',
          onRejectStepKey: 'END_REJECTED',
          onRevisionStepKey: 'APPROVAL_1',
        },
        {
          stepKey: 'APPROVAL_2',
          name: 'Giám đốc duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'COMPANY_MANAGER' },
          onApproveStepKey: 'END_APPROVED',
          onRejectStepKey: 'END_REJECTED',
          onRevisionStepKey: 'APPROVAL_1',
        },
        {
          stepKey: 'END_APPROVED',
          name: 'Đã duyệt',
          type: 'END',
          endResult: 'APPROVED',
        },
        {
          stepKey: 'END_REJECTED',
          name: 'Từ chối',
          type: 'END',
          endResult: 'REJECTED',
        },
      ],
      [],
    );

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('rejects forward transition cycles via approve or condition branches', () => {
    const result = validator.validate(
      'APPROVAL_1',
      [
        {
          stepKey: 'APPROVAL_1',
          name: 'Bước 1',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER' },
          onApproveStepKey: 'APPROVAL_2',
          onRejectStepKey: 'END_REJECTED',
        },
        {
          stepKey: 'APPROVAL_2',
          name: 'Bước 2',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'COMPANY_MANAGER' },
          onApproveStepKey: 'APPROVAL_1',
          onRejectStepKey: 'END_REJECTED',
        },
        {
          stepKey: 'END_REJECTED',
          name: 'Từ chối',
          type: 'END',
          endResult: 'REJECTED',
        },
      ],
      [],
    );

    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.code === 'WORKFLOW_CYCLE')).toBe(true);
  });

  it('accepts workUnitId requester attribute condition and rejects SECTION form field condition', () => {
    const validResult = validator.validate(
      'CHECK_UNIT',
      [
        {
          stepKey: 'CHECK_UNIT',
          name: 'Kiểm tra đơn vị làm việc',
          type: 'CONDITION',
          condition: {
            source: 'REQUESTER_ATTRIBUTE',
            fieldKey: 'workUnitId',
            operator: 'IN',
            value: ['65f000000000000000000001'],
          },
          onTrueStepKey: 'END_APPROVED',
          onFalseStepKey: 'END_REJECTED',
        },
        { stepKey: 'END_APPROVED', name: 'Duyệt', type: 'END', endResult: 'APPROVED' },
        { stepKey: 'END_REJECTED', name: 'Từ chối', type: 'END', endResult: 'REJECTED' },
      ],
      [],
    );

    expect(validResult.valid).toBe(true);

    const sectionResult = validator.validate(
      'CHECK_SECTION',
      [
        {
          stepKey: 'CHECK_SECTION',
          name: 'Kiểm tra section',
          type: 'CONDITION',
          condition: {
            source: 'FORM_FIELD',
            fieldKey: 'sec_info',
            operator: 'EQUALS',
            value: 'x',
          },
          onTrueStepKey: 'END_APPROVED',
          onFalseStepKey: 'END_REJECTED',
        },
        { stepKey: 'END_APPROVED', name: 'Duyệt', type: 'END', endResult: 'APPROVED' },
        { stepKey: 'END_REJECTED', name: 'Từ chối', type: 'END', endResult: 'REJECTED' },
      ],
      [makeFormField({ key: 'sec_info', type: 'SECTION' })],
    );

    expect(sectionResult.valid).toBe(false);
    expect(sectionResult.errors.some((error) => error.code === 'CONDITION_FIELD_TYPE_UNSUPPORTED')).toBe(true);
  });

  it('compiles and validates bpmn:serviceTask ACTION steps for balance deduction and notification', () => {
    const compiler = new BpmnWorkflowCompilerService(validator);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}" id="Defs_1">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:serviceTask id="ServiceTask_Deduct" name="Trừ phép năm">
      <bpmn:extensionElements>
        <wf:action stepKey="ACTION_DEDUCT" actionType="BALANCE_DEDUCT" fieldKey="so_ngay_nghi" allowNegative="false" nextFlow="Flow_2" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:serviceTask id="ServiceTask_Notify" name="Báo phòng nhân sự">
      <bpmn:extensionElements>
        <wf:action stepKey="ACTION_NOTIFY" actionType="SEND_NOTIFICATION" assigneeRuleType="REQUESTER_DIRECT_MANAGER" includeInactive="false" notificationTitle="Đơn nghỉ phép mới" nextFlow="Flow_3" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_2</bpmn:incoming>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_1" name="Hoàn tất">
      <bpmn:extensionElements>
        <wf:end stepKey="END_APPROVED" endResult="APPROVED" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_3</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="ServiceTask_Deduct" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="ServiceTask_Deduct" targetRef="ServiceTask_Notify" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="ServiceTask_Notify" targetRef="End_1" />
  </bpmn:process>
</bpmn:definitions>`;

    const compiledResult = compiler.compile(xml, [
      makeFormField({ key: 'so_ngay_nghi', type: 'NUMBER' }),
    ]);

    expect(compiledResult.valid).toBe(true);
    expect(compiledResult.compiled?.steps).toHaveLength(3);
    const departmentId = '507f1f77bcf86cd799439011';
    const positionId = '507f1f77bcf86cd799439012';
    const numberFields = [makeFormField({ key: 'so_ngay_nghi', type: 'NUMBER' })];
    const scopedXml = xml.replace('assigneeRuleType="REQUESTER_DIRECT_MANAGER"',
      `assigneeRuleType="POSITION_IN_DEPARTMENT" departmentId="${departmentId}" positionIds="${positionId}"`);
    const scopedResult = compiler.compile(scopedXml, numberFields);
    expect(scopedResult.compiled?.steps[1].actionConfig?.assigneeRule).toMatchObject({
      type: 'POSITION_IN_DEPARTMENT',
      departmentId: expect.objectContaining({ toHexString: expect.any(Function) }),
    });
    expect(scopedResult.compiled?.steps[1].actionConfig?.assigneeRule?.positionIds?.map(String)).toEqual([positionId]);
    expect(compiler.compile(scopedXml.replace(`departmentId="${departmentId}"`, ''), numberFields).errors)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: 'NOTIFICATION_DEPARTMENT_REQUIRED' })]));
    expect(compiledResult.compiled?.steps[0]).toEqual(
      expect.objectContaining({
        stepKey: 'ACTION_DEDUCT',
        type: 'ACTION',
        actionConfig: {
          actionType: 'BALANCE_DEDUCT',
          fieldKey: 'so_ngay_nghi',
        },
        onNextStepKey: 'ACTION_NOTIFY',
      }),
    );
  });

  it('allows BALANCE_DEDUCT without fieldKey in draft mode, but blocks it in publish mode pointing to the ACTION element', () => {
    const compiler = new BpmnWorkflowCompilerService(validator);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}" id="Defs_DraftDeduct">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:serviceTask id="ServiceTask_Deduct" name="Trừ quỹ ngày phép năm">
      <bpmn:extensionElements>
        <wf:action stepKey="ACTION_DEDUCT" actionType="BALANCE_DEDUCT" nextFlow="Flow_2" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_1" name="Hoàn tất">
      <bpmn:extensionElements>
        <wf:end stepKey="END_APPROVED" endResult="APPROVED" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_2</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="ServiceTask_Deduct" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="ServiceTask_Deduct" targetRef="End_1" />
  </bpmn:process>
</bpmn:definitions>`;

    const draftResult = compiler.compile(xml, [], { mode: 'draft' });
    expect(draftResult.valid).toBe(true);

    const publishResult = compiler.compile(xml, [], { mode: 'publish' });
    expect(publishResult.valid).toBe(false);
    expect(publishResult.errors[0]).toEqual(
      expect.objectContaining({
        code: 'ACTION_FIELD_REQUIRED',
        elementId: 'ServiceTask_Deduct',
      }),
    );
  });

  it('given a BPMN 2.0 UserTask connected through an ExclusiveGateway checking APPROVAL_OUTCOME, when compiled, then single outgoing approval transition and decision gateway succeed', () => {
    const compiler = new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService());
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Bắt đầu">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_1" name="Phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" assigneeRuleType="REQUESTER_DIRECT_MANAGER" includeInactive="false" nextFlow="Flow_2" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_1" name="Kết quả duyệt?" default="Flow_4">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_1" source="APPROVAL_OUTCOME" fieldKey="decision" operator="EQUALS" valueJson="&quot;APPROVED&quot;" trueFlow="Flow_3" falseFlow="Flow_4" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_2</bpmn:incoming>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
      <bpmn:outgoing>Flow_4</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Approved" name="Đã phê duyệt">
      <bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_3</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:endEvent id="End_Rejected" name="Đã từ chối">
      <bpmn:extensionElements><wf:end stepKey="END_REJECTED" endResult="REJECTED" /></bpmn:extensionElements>
      <bpmn:incoming>Flow_4</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="Gateway_1" />
    <bpmn:sequenceFlow id="Flow_3" name="Duyệt" sourceRef="Gateway_1" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_4" name="Từ chối" sourceRef="Gateway_1" targetRef="End_Rejected" />
  </bpmn:process>
</bpmn:definitions>`;

    const result = compiler.compile(xml, []);

    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.compiled?.steps[0]).toEqual(
      expect.objectContaining({
        stepKey: 'APPROVAL_1',
        type: 'APPROVAL',
        onNextStepKey: 'CONDITION_1',
      }),
    );
    expect(result.compiled?.steps[1]).toEqual(
      expect.objectContaining({
        stepKey: 'CONDITION_1',
        type: 'CONDITION',
        condition: { source: 'APPROVAL_OUTCOME', fieldKey: 'decision', operator: 'EQUALS', value: 'APPROVED' },
        onTrueStepKey: 'END_APPROVED',
        onFalseStepKey: 'END_REJECTED',
      }),
    );
  });

  it('given a BPMN Approval node with allowRevision=false, when compiled without revisionFlow, then allowRevision=false is preserved and legacy statusLabel is omitted', () => {
    const compiler = new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService());
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Bắt đầu"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:userTask id="Task_1" name="Giám đốc duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="false" statusLabel="Chờ Giám đốc chốt" assigneeRuleType="COMPANY_MANAGER" includeInactive="false" nextFlow="Flow_2" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_1" name="Kết quả duyệt?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_1" source="APPROVAL_OUTCOME" fieldKey="decision" operator="EQUALS" valueJson="&quot;APPROVED&quot;" trueFlow="Flow_3" falseFlow="Flow_4" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_2</bpmn:incoming>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
      <bpmn:outgoing>Flow_4</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Approved" name="Đã phê duyệt"><bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements><bpmn:incoming>Flow_3</bpmn:incoming></bpmn:endEvent>
    <bpmn:endEvent id="End_Rejected" name="Đã từ chối"><bpmn:extensionElements><wf:end stepKey="END_REJECTED" endResult="REJECTED" /></bpmn:extensionElements><bpmn:incoming>Flow_4</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="Gateway_1" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Gateway_1" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_4" sourceRef="Gateway_1" targetRef="End_Rejected" />
  </bpmn:process>
</bpmn:definitions>`;

    const result = compiler.compile(xml, []);

    expect(result.valid).toBe(true);
    expect(result.compiled?.steps[0]).toEqual(
      expect.objectContaining({
        stepKey: 'APPROVAL_1',
        allowRevision: false,
      }),
    );
    expect(result.compiled?.steps[0]).not.toHaveProperty('statusLabel');
    expect(result.compiled?.steps[0]).not.toHaveProperty('allowSelfApproval');
    expect(result.compiled?.steps[0]?.assigneeRule).not.toHaveProperty('includeInactive');
  });

  it('given allowRevision=false together with revisionFlow, when compiled, then validation rejects the conflicting revisionFlow', () => {
    const compiler = new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService());
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Bắt đầu"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:userTask id="Task_1" name="Giám đốc duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="false" assigneeRuleType="COMPANY_MANAGER" includeInactive="false" nextFlow="Flow_2" revisionFlow="Flow_Rev" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:incoming>Flow_Rev</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
      <bpmn:outgoing>Flow_Rev</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_1" name="Kết quả duyệt?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_1" source="APPROVAL_OUTCOME" fieldKey="decision" operator="EQUALS" valueJson="&quot;APPROVED&quot;" trueFlow="Flow_3" falseFlow="Flow_4" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_2</bpmn:incoming>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
      <bpmn:outgoing>Flow_4</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Approved" name="Đã phê duyệt"><bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements><bpmn:incoming>Flow_3</bpmn:incoming></bpmn:endEvent>
    <bpmn:endEvent id="End_Rejected" name="Đã từ chối"><bpmn:extensionElements><wf:end stepKey="END_REJECTED" endResult="REJECTED" /></bpmn:extensionElements><bpmn:incoming>Flow_4</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="Gateway_1" />
    <bpmn:sequenceFlow id="Flow_Rev" sourceRef="Task_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Gateway_1" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_4" sourceRef="Gateway_1" targetRef="End_Rejected" />
  </bpmn:process>
</bpmn:definitions>`;

    const result = compiler.compile(xml, []);

    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.code === 'BPMN_REVISION_FLOW_NOT_ALLOWED')).toBe(true);
  });

  it('given dueInHours on a BPMN Approval node, when compiled with decimal or > 720 hours then rejected, and <= 720 integer succeeds', () => {
    const compiler = new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService());
    const buildXml = (dueInHours: string) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Bắt đầu"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:userTask id="Task_1" name="Duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="false" dueInHours="${dueInHours}" assigneeRuleType="COMPANY_MANAGER" includeInactive="false" nextFlow="Flow_2" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="End_Approved" name="Đã phê duyệt"><bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements><bpmn:incoming>Flow_2</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="End_Approved" />
  </bpmn:process>
</bpmn:definitions>`;

    const decimalResult = compiler.compile(buildXml('7.8'), []);
    expect(decimalResult.valid).toBe(false);
    expect(decimalResult.errors.some((error) => error.code === 'BPMN_METADATA_INTEGER_INVALID')).toBe(true);

    const overMaxResult = compiler.compile(buildXml('721'), []);
    expect(overMaxResult.valid).toBe(false);
    expect(overMaxResult.errors.some((error) => error.code === 'BPMN_METADATA_INTEGER_INVALID')).toBe(true);

    const validResult = compiler.compile(buildXml('720'), []);
    expect(validResult.valid).toBe(true);
    expect(validResult.compiled?.steps[0]).toEqual(expect.objectContaining({ dueInHours: 720 }));
  });

  it('given GREATER_THAN_OR_EQUALS and LESS_THAN_OR_EQUALS on a BPMN Condition gateway, when validated with NUMBER vs TEXT field, then ordered numeric field passes and text field fails', () => {
    const compiler = new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService());
    const buildXml = (operator: string, fieldKey: string) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="https://workflow-erp.local/schema/bpmn/1.0" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Bắt đầu"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:exclusiveGateway id="Gateway_1" name="Kiểm tra ngưỡng">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_1" source="FORM_FIELD" fieldKey="${fieldKey}" operator="${operator}" valueJson="10000000" trueFlow="Flow_2" falseFlow="Flow_3" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Approved" name="Đã phê duyệt"><bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements><bpmn:incoming>Flow_2</bpmn:incoming></bpmn:endEvent>
    <bpmn:endEvent id="End_Rejected" name="Đã từ chối"><bpmn:extensionElements><wf:end stepKey="END_REJECTED" endResult="REJECTED" /></bpmn:extensionElements><bpmn:incoming>Flow_3</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Gateway_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Gateway_1" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Gateway_1" targetRef="End_Rejected" />
  </bpmn:process>
</bpmn:definitions>`;
    const fields = [
      { key: 'amount', label: 'Số tiền', type: 'CURRENCY' as const, required: false, order: 1 },
      { key: 'reason', label: 'Lý do', type: 'TEXT' as const, required: false, order: 2 },
    ];

    const gteValid = compiler.compile(buildXml('GREATER_THAN_OR_EQUALS', 'amount'), fields);
    expect(gteValid.valid).toBe(true);

    const lteValid = compiler.compile(buildXml('LESS_THAN_OR_EQUALS', 'amount'), fields);
    expect(lteValid.valid).toBe(true);

    const gteInvalidText = compiler.compile(buildXml('GREATER_THAN_OR_EQUALS', 'reason'), fields);
    expect(gteInvalidText.valid).toBe(false);
    expect(gteInvalidText.errors.some((error) => error.code === 'CONDITION_OPERATOR_TYPE_MISMATCH')).toBe(true);
  });

  it('rejects onRevisionStepKey pointing to an END step in both graph validator and BPMN compiler', () => {
    const graphResult = validator.validate(
      'APPROVAL_1',
      [
        {
          stepKey: 'APPROVAL_1',
          name: 'Quản lý duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'REQUESTER_DIRECT_MANAGER' },
          onNextStepKey: 'CONDITION_1',
          onRevisionStepKey: 'END_APPROVED',
        },
        {
          stepKey: 'CONDITION_1',
          name: 'Kết quả duyệt?',
          type: 'CONDITION',
          condition: {
            source: 'APPROVAL_OUTCOME',
            fieldKey: 'decision',
            operator: 'EQUALS',
            value: 'APPROVED',
          },
          onTrueStepKey: 'END_APPROVED',
          onFalseStepKey: 'END_REJECTED',
        },
        { stepKey: 'END_APPROVED', name: 'Đã duyệt', type: 'END', endResult: 'APPROVED' },
        { stepKey: 'END_REJECTED', name: 'Từ chối', type: 'END', endResult: 'REJECTED' },
      ],
      [],
    );

    expect(graphResult.valid).toBe(false);
    expect(graphResult.errors.some((error) => error.code === 'REVISION_TARGET_END_NOT_ALLOWED')).toBe(true);

    const compiler = new BpmnWorkflowCompilerService(validator);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}" id="Defs_RevEnd">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Bắt đầu"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:userTask id="Task_1" name="Phê duyệt">
      <bpmn:extensionElements>
        <wf:approval stepKey="APPROVAL_1" approvalMode="ANY" allowSelfApproval="false" allowReassign="true" allowRevision="true" assigneeRuleType="COMPANY_MANAGER" includeInactive="false" nextFlow="Flow_2" revisionFlow="Flow_RevEnd" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
      <bpmn:outgoing>Flow_RevEnd</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_1" name="Kết quả duyệt?">
      <bpmn:extensionElements>
        <wf:condition stepKey="CONDITION_1" source="APPROVAL_OUTCOME" fieldKey="decision" operator="EQUALS" valueJson="&quot;APPROVED&quot;" trueFlow="Flow_3" falseFlow="Flow_4" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_2</bpmn:incoming>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
      <bpmn:outgoing>Flow_4</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Approved" name="Đã phê duyệt"><bpmn:extensionElements><wf:end stepKey="END_APPROVED" endResult="APPROVED" /></bpmn:extensionElements><bpmn:incoming>Flow_3</bpmn:incoming><bpmn:incoming>Flow_RevEnd</bpmn:incoming></bpmn:endEvent>
    <bpmn:endEvent id="End_Rejected" name="Đã từ chối"><bpmn:extensionElements><wf:end stepKey="END_REJECTED" endResult="REJECTED" /></bpmn:extensionElements><bpmn:incoming>Flow_4</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="Gateway_1" />
    <bpmn:sequenceFlow id="Flow_RevEnd" name="Gửi lại" sourceRef="Task_1" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Gateway_1" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_4" sourceRef="Gateway_1" targetRef="End_Rejected" />
  </bpmn:process>
</bpmn:definitions>`;

    const compiledResult = compiler.compile(xml, []);
    expect(compiledResult.valid).toBe(false);
    expect(compiledResult.errors.some((error) => error.code === 'REVISION_TARGET_END_NOT_ALLOWED')).toBe(true);
  });

  it('rejects publishing workflows that lack an END node or have dead-end branches not reaching END', () => {
    const missingEnd = validator.validate(
      'APPROVAL_1',
      [
        {
          stepKey: 'APPROVAL_1',
          name: 'Phê duyệt',
          type: 'APPROVAL',
          approvalMode: 'ANY',
          assigneeRule: { type: 'COMPANY_MANAGER' },
        },
      ],
      [],
      { mode: 'publish' },
    );

    expect(missingEnd.valid).toBe(false);
    expect(missingEnd.errors.some((error) => error.code === 'END_STEP_REQUIRED')).toBe(true);
    expect(missingEnd.errors.some((error) => error.code === 'PATH_DOES_NOT_REACH_END')).toBe(true);
  });

  it('emits field-specific paths and user-friendly messages for Exclusive Gateway condition and branch errors', () => {
    const compiler = new BpmnWorkflowCompilerService(validator);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}" id="Defs_Gateway_Errors" targetNamespace="http://workflow.internal/bpmn">
  <bpmn:process id="Process_Gateway_Errors" isExecutable="true">
    <bpmn:startEvent id="Start_1" name="Bắt đầu"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:exclusiveGateway id="Gateway_Amount" name="Số tiền vượt 10 triệu?">
      <bpmn:extensionElements>
        <wf:condition stepKey="COND_AMOUNT" source="FORM_FIELD" fieldKey="" operator="GREATER_THAN" valueJson="10000000" trueFlow="Flow_True" falseFlow="" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_True</bpmn:outgoing>
      <bpmn:outgoing>Flow_Unmapped</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Approved" name="Hoàn tất"><bpmn:extensionElements><wf:end stepKey="END_OK" endResult="APPROVED" /></bpmn:extensionElements><bpmn:incoming>Flow_True</bpmn:incoming><bpmn:incoming>Flow_Unmapped</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Gateway_Amount" />
    <bpmn:sequenceFlow id="Flow_True" sourceRef="Gateway_Amount" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_Unmapped" sourceRef="Gateway_Amount" targetRef="End_Approved" />
  </bpmn:process>
</bpmn:definitions>`;

    const result = compiler.compile(xml, [
      { key: 'amount', label: 'Số tiền', type: 'NUMBER', required: true, order: 1 },
    ]);

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPMN_METADATA_REQUIRED',
          path: 'bpmnXml.fieldKey',
          elementId: 'Gateway_Amount',
        }),
        expect.objectContaining({
          code: 'BPMN_METADATA_REQUIRED',
          path: 'bpmnXml.falseFlow',
          elementId: 'Gateway_Amount',
          message: 'Vui lòng chọn đường nối khi không thỏa điều kiện.',
        }),
        expect.objectContaining({
          code: 'BPMN_OUTGOING_FLOW_UNMAPPED',
          path: 'bpmnXml.outgoingFlow',
          elementId: 'Flow_Unmapped',
          message: 'Đường nối đi ra từ cổng rẽ nhánh chưa được gán nhánh điều kiện.',
        }),
      ]),
    );
    expect(result.errors.some((error) => error.path === 'bpmnXml.name')).toBe(false);
  });

  it('emits bpmnXml.trueFlow with user-friendly message when trueFlow is missing and bpmnXml.name when Gateway name is blank', () => {
    const compiler = new BpmnWorkflowCompilerService(validator);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}" id="Defs_Gateway_MissingTrue" targetNamespace="http://workflow.internal/bpmn">
  <bpmn:process id="Process_Gateway_MissingTrue" isExecutable="true">
    <bpmn:startEvent id="Start_1" name="Bắt đầu"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:exclusiveGateway id="Gateway_Amount" name="   ">
      <bpmn:extensionElements>
        <wf:condition stepKey="COND_AMOUNT" source="FORM_FIELD" fieldKey="amount" operator="GREATER_THAN" valueJson="10000000" trueFlow="" falseFlow="Flow_False" />
      </bpmn:extensionElements>
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_False</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Rejected" name="Từ chối"><bpmn:extensionElements><wf:end stepKey="END_NO" endResult="REJECTED" /></bpmn:extensionElements><bpmn:incoming>Flow_False</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Gateway_Amount" />
    <bpmn:sequenceFlow id="Flow_False" sourceRef="Gateway_Amount" targetRef="End_Rejected" />
  </bpmn:process>
</bpmn:definitions>`;

    const result = compiler.compile(xml, [
      { key: 'amount', label: 'Số tiền', type: 'NUMBER', required: true, order: 1 },
    ]);

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'BPMN_NODE_NAME_REQUIRED',
          path: 'bpmnXml.name',
          elementId: 'Gateway_Amount',
        }),
        expect.objectContaining({
          code: 'BPMN_METADATA_REQUIRED',
          path: 'bpmnXml.trueFlow',
          elementId: 'Gateway_Amount',
          message: 'Vui lòng chọn đường nối khi thỏa điều kiện.',
        }),
      ]),
    );
  });
});
