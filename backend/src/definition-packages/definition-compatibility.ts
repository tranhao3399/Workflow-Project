import { isDeepStrictEqual } from 'node:util';
import { parseFormulaExpression, type FormulaAstNode } from '../form-definitions/form-calculation.helper.js';
import type { FormDefinition, FormField, FormTableColumn } from '../form-definitions/schemas/form-definition.schema.js';
import { hasBalanceDeductWorkflowStep } from '../requests/leave-deduction.helper.js';
import type { WorkflowStep } from '../workflow-definitions/schemas/workflow-definition.schema.js';
import type { WorkflowGraphValidationError } from '../workflow-definitions/workflow-graph-validator.service.js';

function formulaInputs(node: FormulaAstNode, resolve: (key: string, tableKey?: string) => string): string[] {
  switch (node.kind) {
    case 'NUMBER': return [];
    case 'REF': return [resolve(node.key, node.tableKey)];
    case 'SUM': return [`${node.tableKey}.${node.columnKey}`];
    case 'DAYS': return [
      resolve(node.startKey, node.startTableKey), resolve(node.endKey, node.endTableKey),
    ];
    case 'UNARY': return formulaInputs(node.operand, resolve);
    case 'BINARY': return [...formulaInputs(node.left, resolve), ...formulaInputs(node.right, resolve)];
  }
}

function fieldAt(form: FormDefinition, path: string): FormField | FormTableColumn | undefined {
  const [key, columnKey] = path.split('.');
  const field = form.fields.find((item) => item.key === key);
  return columnKey ? field?.tableConfig?.columns.find((column) => column.key === columnKey) : field;
}

const valueType = (type: string) => type === 'CURRENCY' ? 'NUMBER' : type;

function constraints(field: FormField | FormTableColumn) {
  const { min, max, step, minLength, maxLength, pattern, minDateFieldKey, maxDateFieldKey,
    minDateStrict, maxDateStrict } = field.validation ?? {};
  return { min, max, step, minLength, maxLength, pattern, minDateFieldKey, maxDateFieldKey, minDateStrict, maxDateStrict };
}

export function compareWorkflowInputs(
  before: FormDefinition, after: FormDefinition, steps: readonly WorkflowStep[],
): WorkflowGraphValidationError[] {
  const issues: WorkflowGraphValidationError[] = [];
  const add = (path: string, detail: string, step?: WorkflowStep) => {
    const label = fieldAt(before, path)?.label ?? path;
    const suffix = step ? ` tại bước “${step.name}”` : '';
    issues.push({
      code: 'FORM_WORKFLOW_INPUT_CHANGED',
      path: `fields.${path}`,
      ...(step ? { stepKey: step.stepKey } : {}),
      message: `Trường “${label}” được sử dụng${suffix} ${detail}.`,
    });
  };

  function compare(path: string, seen: Set<string>, step?: WorkflowStep, comparedValues?: unknown[]) {
    if (seen.has(path)) return;
    seen.add(path);
    const oldField = fieldAt(before, path);
    const newField = fieldAt(after, path);
    if (!oldField || !newField) {
      add(path, 'không còn trong biểu mẫu hoặc thiếu thông tin để kiểm tra', step);
      return;
    }
    if (valueType(oldField.type) !== valueType(newField.type)) add(path, 'đã đổi sang kiểu dữ liệu không tương thích', step);
    if (oldField.required && !newField.required) add(path, 'đã chuyển thành không bắt buộc', step);
    if (!isDeepStrictEqual(constraints(oldField), constraints(newField))) {
      add(path, 'đã thay đổi giới hạn hoặc quy tắc kiểm tra dữ liệu', step);
    }
    const oldFormField = oldField as FormField;
    const newFormField = newField as FormField;
    if (newFormField.visibilityCondition && !isDeepStrictEqual(oldFormField.visibilityCondition, newFormField.visibilityCondition)) {
      add(path, 'có điều kiện hiển thị mới hoặc thay đổi nên có thể thiếu dữ liệu khi xử lý', step);
    }
    if (!isDeepStrictEqual(oldFormField.autoFill, newFormField.autoFill)
      || !isDeepStrictEqual(oldFormField.defaultValue, newFormField.defaultValue)) {
      add(path, 'đã đổi nguồn tự động điền hoặc giá trị mặc định', step);
    }
    if (oldFormField.tableConfig && (!newFormField.tableConfig ||
      (oldFormField.tableConfig.minRows ?? 0) > (newFormField.tableConfig.minRows ?? 0))) {
      add(path, 'đã thay đổi cấu trúc hoặc giảm số dòng tối thiểu trong bảng', step);
    }
    const choices = oldField.options?.filter((item) => item.isActive !== false).map((item) => item.value) ?? [];
    if ((comparedValues ?? choices).some((value) =>
      choices.includes(String(value)) && !newField.options?.some((item) => item.value === value && item.isActive !== false))) {
      add(path, 'không còn lựa chọn cần thiết', step);
    }
    const oldFormula = oldField.formula ? parseFormulaExpression(oldField.formula).ast : undefined;
    const newFormula = newField.formula ? parseFormulaExpression(newField.formula).ast : undefined;
    if ((oldField.formula && !oldFormula) || (newField.formula && !newFormula) || !isDeepStrictEqual(oldFormula, newFormula)) add(path, 'đã thay đổi công thức tính', step);
    if (oldFormula) {
      const tableKey = path.includes('.') ? path.split('.')[0] : undefined;
      const resolve = (form: FormDefinition) => (key: string, explicitTable?: string) => {
        if (explicitTable) return `${explicitTable}.${key}`;
        const column = `${tableKey}.${key}`;
        return tableKey && fieldAt(form, column) ? column : key;
      };
      const oldInputs = formulaInputs(oldFormula, resolve(before));
      if (newFormula && !isDeepStrictEqual(oldInputs, formulaInputs(newFormula, resolve(after)))) {
        add(path, 'đã thay đổi trường hoặc cột mà công thức sử dụng', step);
      }
      for (const key of oldInputs) compare(key, seen, step);
    }
    if (path.includes('.')) compare(path.split('.')[0], seen, step);
    const visibilityKey = newFormField.visibilityCondition?.fieldKey;
    if (visibilityKey) compare(visibilityKey, seen, step);
    const { minDateFieldKey, maxDateFieldKey } = newField.validation ?? {};
    // Date bounds can depend on another field in the same form.
    if (minDateFieldKey) compare(minDateFieldKey, seen, step);
    if (maxDateFieldKey) compare(maxDateFieldKey, seen, step);
  }

  for (const step of steps) {
    if (step.condition?.source === 'FORM_FIELD') {
      const { fieldKey, value } = step.condition;
      compare(fieldKey, new Set(), step, Array.isArray(value) ? value : [value]);
    }
    if (step.actionConfig?.actionType === 'BALANCE_DEDUCT' && step.actionConfig.fieldKey) {
      compare(step.actionConfig.fieldKey, new Set(), step);
    }
  }
  if (hasBalanceDeductWorkflowStep(steps)) return issues;
  const oldLeave = before.settings?.leaveDeduction;
  const newLeave = after.settings?.leaveDeduction;
  if ((oldLeave?.enabled || newLeave?.enabled) &&
    (oldLeave?.enabled !== newLeave?.enabled || oldLeave?.fieldKey !== newLeave?.fieldKey)) {
    issues.push({
      code: 'FORM_WORKFLOW_LEAVE_CHANGED', path: 'settings.leaveDeduction',
      message: 'Cấu hình trừ phép đã thay đổi. Vui lòng kiểm tra quy trình trước khi phát hành.',
    });
  }
  if (oldLeave?.enabled && oldLeave.fieldKey) compare(oldLeave.fieldKey, new Set());
  return issues;
}
