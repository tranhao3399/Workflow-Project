import { describe, expect, it } from 'vitest';
import { removeRetiredBpmnAttributes, withoutRetiredStepMetadata } from './retired-workflow-metadata.js';

describe('retired Workflow metadata', () => {
  it('removes only obsolete attributes from workflow extension tags and is idempotent', () => {
    const legacy = `<?xml version="1.0"?>
<bpmn:definitions xmlns:w="https://workflow-erp.local/schema/bpmn/1.0">
  <!-- <w:approval statusLabel="Keep comment" /> -->
  <bpmn:documentation><![CDATA[<w:action includeInactive="true"/>]]></bpmn:documentation>
  <w:approval statusLabel="Giám đốc &gt; 20" allowSelfApproval = 'true'
    includeInactive="true" allowReassign="false" stepKey="APPROVAL" />
  <w:action notificationMessage="Text includeInactive='true'" includeInactive="false" allowNegative='true' stepKey="ACTION"/>
  <w:condition statusLabel="Unrelated"/>
</bpmn:definitions>`;
    const expected = `<?xml version="1.0"?>
<bpmn:definitions xmlns:w="https://workflow-erp.local/schema/bpmn/1.0">
  <!-- <w:approval statusLabel="Keep comment" /> -->
  <bpmn:documentation><![CDATA[<w:action includeInactive="true"/>]]></bpmn:documentation>
  <w:approval allowReassign="false" stepKey="APPROVAL" />
  <w:action notificationMessage="Text includeInactive='true'" stepKey="ACTION"/>
  <w:condition statusLabel="Unrelated"/>
</bpmn:definitions>`;
    expect(removeRetiredBpmnAttributes(legacy)).toBe(expected);
    expect(removeRetiredBpmnAttributes(expected)).toBe(expected);
  });

  it('removes legacy step metadata without mutating owned snapshots or dynamic values', () => {
    const original = [
      { stepKey: 'APPROVAL', assigneeRule: { type: 'ROLE', roleIds: ['id'], includeInactive: true }, allowSelfApproval: true, statusLabel: 'legacy', uiPosition: { x: 7, y: 8 } },
      { stepKey: 'ACTION', actionConfig: { actionType: 'SEND_NOTIFICATION', assigneeRule: { type: 'POSITION_IN_REQUESTER_DEPARTMENT', includeInactive: true } } },
      { stepKey: 'END', condition: { value: { statusLabel: 'Keep dynamic value' } } },
    ];
    expect(withoutRetiredStepMetadata(original)).toEqual([
      { stepKey: 'APPROVAL', assigneeRule: { type: 'ROLE', roleIds: ['id'] }, uiPosition: { x: 7, y: 8 } },
      { stepKey: 'ACTION', actionConfig: { actionType: 'SEND_NOTIFICATION', assigneeRule: { type: 'POSITION_IN_REQUESTER_DEPARTMENT' } } },
      original[2],
    ]);
    expect(original[0]).toHaveProperty('allowSelfApproval', true);
    expect(original[1]).toHaveProperty('actionConfig.assigneeRule.includeInactive', true);
  });
});
