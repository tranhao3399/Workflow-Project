import { describe, expect, it } from 'vitest';
import { DynamicFormValidatorService } from '../form-definitions/dynamic-form-validator.service.js';
import type { FormField, FormTableColumn } from '../form-definitions/schemas/form-definition.schema.js';
import { RequestDraftMigrationService } from './request-draft-migration.service.js';
import type { RequestDocument } from './schemas/request.schema.js';

const quantity: FormTableColumn = { key: 'qty', label: 'Số lượng', type: 'NUMBER', required: true, order: 1 };
const name: FormTableColumn = { key: 'name', label: 'Tên hàng', type: 'TEXT', required: false, order: 2 };
function table(columns: FormTableColumn[] = [quantity, name]): FormField {
  return { key: 'items', label: 'Hàng hóa', type: 'TABLE', required: true, order: 1,
    tableConfig: { columns, minRows: 1, maxRows: 10, allowAddRows: true, allowRemoveRows: false } };
}
const validator = new DynamicFormValidatorService();
const migration = new RequestDraftMigrationService(validator);
function migrate(rows: unknown[], source = table(), target = table()) {
  const request = { formSnapshot: { fields: [source] }, formData: { items: rows } } as unknown as RequestDocument;
  return migration.migrate(request, [target]);
}

describe('Draft migration of table rows and columns', () => {
  it('given a higher minimum and fixed rows, when migrating, then retain old rows and append empty rows for review', () => {
    const target = table();
    target.tableConfig!.minRows = 3;
    const rows = [{ qty: 1, name: 'A' }, { qty: 2, name: 'B' }];
    const result = migrate(rows, table(), target);
    expect(result.formData).toEqual({ items: [...rows, {}] });
    expect(rows).toHaveLength(2);
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'items', reason: 'REQUIRED_VALUE_MISSING' }));
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'items.2.qty', reason: 'REQUIRED_VALUE_MISSING' }));
    expect(validator.validateFormData({ fields: [target] }, result.formData, { mode: 'draft' }).valid).toBe(true);
  });

  it('given a lower maximum, when migrating, then retain allowed rows and explain how many rows remain only in the old draft', () => {
    const target = table();
    target.tableConfig!.maxRows = 1;
    const rows = [{ qty: 1, name: 'A' }, { qty: 2, name: 'B' }];
    const result = migrate(rows, table(), target);
    expect(result.formData).toEqual({ items: [rows[0]] });
    expect(rows).toHaveLength(2);
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'items', reason: 'VALUE_INVALID', message: expect.stringContaining('1 dòng còn lại') })]);
    expect(validator.validateFormData({ fields: [target] }, result.formData).valid).toBe(true);
  });

  it('given changed row and cell limits, when migrating, then clear only invalid cells within retained rows', () => {
    const target = table([{ ...quantity, validation: { max: 5 } }, name]);
    target.tableConfig!.maxRows = 1;
    const result = migrate([{ qty: 8, name: 'A' }, { qty: 2, name: 'B' }], table(), target);
    expect(result.formData).toEqual({ items: [{ name: 'A' }] });
    expect(result.reviewItems.map((item) => item.fieldKey)).toEqual(['items', 'items.0.qty']);
  });

  it('given a tightened numeric maximum, when migrating, then clear only invalid cells and retain other rows with a readable warning', () => {
    const target = table([{ ...quantity, validation: { max: 5 } }, name]);
    const result = migrate([{ qty: 8, name: 'A' }, { qty: 2, name: 'B' }], table(), target);
    expect(result.formData).toEqual({ items: [{ name: 'A' }, { qty: 2, name: 'B' }] });
    expect(result.copiedFieldKeys).toEqual(['items']);
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'items.0.qty', label: 'Hàng hóa — Dòng 1 — Số lượng', reason: 'VALUE_INVALID' })]);
    expect(validator.validateFormData({ fields: [target] }, result.formData).errors).toEqual([
      expect.objectContaining({ fieldKey: 'items.0.qty', code: 'REQUIRED' }),
    ]);
  });

  it('given a removed column, when migrating, then drop its hidden values and retain all compatible cells', () => {
    const target = table([name]);
    const result = migrate([{ qty: 8, name: 'A' }], table(), target);
    expect(result.formData).toEqual({ items: [{ name: 'A' }] });
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'items.0.qty', label: 'Hàng hóa — Dòng 1 — Số lượng', reason: 'FIELD_REMOVED' })]);
    expect(validator.validateFormData({ fields: [target] }, result.formData).valid).toBe(true);
  });

  it('given a renamed column, when migrating, then remove the old key and label the new required cell for review', () => {
    const target = table([{ ...quantity, key: 'units', label: 'Số lượng mới' }, name]);
    const result = migrate([{ qty: 8, name: 'A' }], table(), target);
    expect(result.formData).toEqual({ items: [{ name: 'A' }] });
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'items.0.qty', reason: 'FIELD_REMOVED' }));
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'items.0.units', label: 'Hàng hóa — Dòng 1 — Số lượng mới', reason: 'REQUIRED_VALUE_MISSING' }));
    expect(validator.validateFormData({ fields: [target] }, result.formData).errors.some((error) => error.code === 'UNKNOWN_TABLE_COLUMN')).toBe(false);
  });

  it('given a changed column type, when migrating, then request reentry even when the old value is valid for the new type', () => {
    const result = migrate([{ qty: 8 }], table(), table([{ ...quantity, type: 'CURRENCY' }]));
    expect(result.formData).toEqual({ items: [{}] });
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'items.0.qty', reason: 'TYPE_CHANGED' })]);
  });

  it('given a newly required column, when migrating, then keep existing rows and report each missing cell with its row number', () => {
    const result = migrate([{ qty: 1 }, { qty: 2 }], table([quantity]), table([quantity, { ...name, required: true }]));
    expect(result.formData).toEqual({ items: [{ qty: 1 }, { qty: 2 }] });
    expect(result.reviewItems.map((item) => item.label)).toEqual(['Hàng hóa — Dòng 1 — Tên hàng', 'Hàng hóa — Dòng 2 — Tên hàng']);
    expect(result.reviewItems.every((item) => item.reason === 'REQUIRED_VALUE_MISSING')).toBe(true);
  });

  it('given a removed selection option, when migrating, then clear that cell and preserve valid selections', () => {
    const choice: FormTableColumn = { ...name, type: 'SELECT', options: ['A', 'B'].map((value, order) => ({ value, label: value, isActive: true, order })) };
    const target = table([{ ...choice, options: choice.options!.slice(1) }]);
    const result = migrate([{ name: 'A' }, { name: 'B' }], table([choice]), target);
    expect(result.formData).toEqual({ items: [{}, { name: 'B' }] });
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'items.0.name', reason: 'VALUE_INVALID' })]);
    expect(validator.validateFormData({ fields: [target] }, result.formData).valid).toBe(true);
  });

  it('given a malformed row, when migrating, then preserve row positions and keep subsequent valid rows', () => {
    const result = migrate([null, { qty: 2, name: 'B' }]);
    expect(result.formData).toEqual({ items: [{}, { qty: 2, name: 'B' }] });
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'items.0', label: 'Hàng hóa — Dòng 1', reason: 'VALUE_INVALID' }));
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'items.0.qty', label: 'Hàng hóa — Dòng 1 — Số lượng', reason: 'REQUIRED_VALUE_MISSING' }));
  });

  it('given false, zero and a cell removed by validation, when migrating, then preserve falsy values without modifying the source', () => {
    const flag: FormTableColumn = { key: 'flag', label: 'Xác nhận', type: 'BOOLEAN', required: false, order: 3 };
    const fields = table([quantity, name, flag]);
    const target = table([quantity, { ...name, validation: { maxLength: 1 } }, flag]);
    const rows = [{ qty: 0, name: 'Long', flag: false }];
    const before = structuredClone(rows);
    const result = migrate(rows, fields, target);
    expect(rows).toEqual(before);
    expect(result.formData).toEqual({ items: [{ qty: 0, flag: false }] });
    expect(validator.validateFormData({ fields: [target] }, result.formData).valid).toBe(true);
  });
});
