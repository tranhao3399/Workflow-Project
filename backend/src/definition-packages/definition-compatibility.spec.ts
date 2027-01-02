import type { FormDefinition, FormField } from '../form-definitions/schemas/form-definition.schema.js';
import type { WorkflowStep } from '../workflow-definitions/schemas/workflow-definition.schema.js';
import { compareWorkflowInputs } from './definition-compatibility.js';

const form = (fields: FormField[], settings?: FormDefinition['settings']) => ({ fields, settings }) as FormDefinition;
const amount: FormField = { key: 'total', label: 'Tổng tiền', type: 'CURRENCY', required: true, order: 1 };
const gateway: WorkflowStep = {
  stepKey: 'CHECK_TOTAL', name: 'Kiểm tra hạn mức', type: 'CONDITION',
  condition: { source: 'FORM_FIELD', fieldKey: 'total', operator: 'GREATER_THAN', value: 20_000_000 },
};

describe('form compatibility for workflow reuse', () => {
  it('allows label, order, layout and unrelated field changes with a compatible numeric type', () => {
    expect(compareWorkflowInputs(form([amount]), form([
      { ...amount, type: 'NUMBER', label: 'Số tiền đề nghị', order: 3, layout: { width: 6 } },
      { key: 'note', type: 'TEXT', label: 'Ghi chú', required: false, order: 2 },
    ]), [gateway])).toEqual([]);
  });

  it.each([
    { ...amount, key: 'renamed' }, { ...amount, type: 'TEXT' as const }, { ...amount, required: false },
    { ...amount, visibilityCondition: { fieldKey: 'show', operator: 'EQUALS' as const, value: true } },
    { ...amount, formula: '1 + 2' },
  ])('blocks input changes that alter the gateway contract: %o', (changed) => {
    expect(compareWorkflowInputs(form([amount]), form([changed]), [gateway]))
      .toEqual(expect.arrayContaining([expect.objectContaining({ stepKey: 'CHECK_TOTAL', path: 'fields.total' })]));
  });

  it('blocks inactive comparison options and missing leave action input', () => {
    const days: FormField = { ...amount, key: 'days', type: 'NUMBER' };
    const type: FormField = { ...amount, key: 'type', type: 'SELECT', options: [{ value: 'annual', label: 'Phép năm', order: 0, isActive: true }] };
    const step: WorkflowStep = { ...gateway, condition: { source: 'FORM_FIELD', fieldKey: 'type', operator: 'IN', value: ['annual'] } };
    const deduct: WorkflowStep = { stepKey: 'DEDUCT', name: 'Trừ phép', type: 'ACTION', actionConfig: { actionType: 'BALANCE_DEDUCT', fieldKey: 'days' } };
    expect(compareWorkflowInputs(form([type, days]), form([{ ...type, options: [] }]), [step, deduct]))
      .toMatchObject([{ path: 'fields.type', stepKey: step.stepKey }, { path: 'fields.days', stepKey: deduct.stepKey }]);
  });

  it('keeps a row formula that references a top-level input and rejects a shadowing column', () => {
    const total = { ...amount, formula: 'SUM(items.cost)' };
    const discount = { ...amount, key: 'discount' };
    const table: FormField = { ...amount, key: 'items', type: 'TABLE', tableConfig: {
      minRows: 1, maxRows: 10, allowAddRows: true, allowRemoveRows: true,
      columns: [{ key: 'cost', label: 'Chi phí', type: 'CURRENCY', formula: '[discount] * 2', required: true, order: 0 }],
    } };
    expect(compareWorkflowInputs(form([total, table, discount]), form([total, table, discount]), [gateway])).toEqual([]);
    const shadowed = { ...table, tableConfig: { ...table.tableConfig!, columns: [...table.tableConfig!.columns,
      { key: 'discount', label: 'Chiết khấu dòng', type: 'CURRENCY' as const, required: true, order: 1 },
    ] } };
    expect(compareWorkflowInputs(form([total, table, discount]), form([total, shadowed, discount]), [gateway]))
      .toMatchObject([{ path: 'fields.items.cost', stepKey: gateway.stepKey }]);
  });

  it('finds missing nested dependencies of a computed total', () => {
    const total = { ...amount, formula: 'SUM(items.cost)' };
    const table: FormField = { ...amount, key: 'items', type: 'TABLE', tableConfig: {
      minRows: 1, maxRows: 10, allowAddRows: true, allowRemoveRows: true,
      columns: [{ key: 'cost', label: 'Chi phí', type: 'CURRENCY', required: true, order: 0 }],
    } };
    expect(compareWorkflowInputs(form([total, table]), form([total, { ...table, tableConfig: { ...table.tableConfig!, columns: [] } }]), [gateway]))
      .toEqual(expect.arrayContaining([expect.objectContaining({ path: 'fields.items.cost', stepKey: gateway.stepKey })]));
  });
});
