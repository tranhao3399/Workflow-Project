import { describe, expect, it } from 'vitest';
import { DynamicFormValidatorService } from '../form-definitions/dynamic-form-validator.service.js';
import type { FormField } from '../form-definitions/schemas/form-definition.schema.js';
import type { RequestDocument } from './schemas/request.schema.js';
import { RequestDraftMigrationService } from './request-draft-migration.service.js';

function field(key: string, type: FormField['type'] = 'TEXT', extra: Partial<FormField> = {}): FormField {
  return { key, label: key, type, required: false, order: 1, ...extra };
}
function source(fields: FormField[], formData: Record<string, unknown>): RequestDocument {
  return { formSnapshot: { fields }, formData } as unknown as RequestDocument;
}
const fileField = field('attachment', 'FILE', { required: true, fileConfig: { multiple: true, allowedMimeTypes: ['application/pdf'], maxFileSizeBytes: 1024, maxFiles: 1 } });

describe('RequestDraftMigrationService dữ liệu tương thích giữa các phiên bản', () => {
  const migration = new RequestDraftMigrationService(new DynamicFormValidatorService());

  it('UT-MIG-001 Sao chép giá trị khi mã trường và kiểu dữ liệu còn tương thích', () => {
    const fields = [field('reason'), field('days', 'NUMBER')];
    const result = migration.migrate(source(fields, { reason: 'Nội dung đã nhập', days: 2 }), fields);
    expect(result.formData).toEqual({ reason: 'Nội dung đã nhập', days: 2 });
    expect(result.copiedFieldKeys).toEqual(['reason', 'days']);
    expect(result.reviewItems).toEqual([]);
  });
  it('UT-MIG-002 Giữ lại số 0 và giá trị false hợp lệ', () => {
    const fields = [field('amount', 'NUMBER'), field('urgent', 'BOOLEAN')];
    const result = migration.migrate(source(fields, { amount: 0, urgent: false }), fields);
    expect(result.formData).toEqual({ amount: 0, urgent: false });
  });
  it('UT-MIG-003 Bỏ trường đã bị xóa và thông báo cần kiểm tra', () => {
    const result = migration.migrate(source([field('old')], { old: 'Có dữ liệu' }), [field('new')]);
    expect(result.formData).toEqual({});
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'old', reason: 'FIELD_REMOVED' }));
  });
  it('UT-MIG-004 Không chuyển giá trị khi trường thay đổi kiểu dữ liệu', () => {
    const result = migration.migrate(source([field('value', 'NUMBER')], { value: 12 }), [field('value', 'TEXT')]);
    expect(result.formData).toEqual({});
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'value', reason: 'TYPE_CHANGED' }));
  });
  it('UT-MIG-005 Dùng cấu trúc dự phòng khi phiếu cũ không có danh sách trường', () => {
    const fallback = [field('reason')];
    const request = { formData: { reason: 'Dữ liệu phiên bản cũ' } } as unknown as RequestDocument;
    expect(migration.migrate(request, fallback, fallback).formData).toEqual({ reason: 'Dữ liệu phiên bản cũ' });
  });
  it('UT-MIG-006 Không sao chép mã tệp sang chủ sở hữu phiếu mới', () => {
    const result = migration.migrate(source([fileField], { attachment: ['65f000000000000000000001'] }), [fileField]);
    expect(result.formData).not.toHaveProperty('attachment');
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'attachment', reason: 'FILE_REUPLOAD_REQUIRED' })]);
  });
  it('UT-MIG-007 Loại lựa chọn không còn hợp lệ trong phiên bản mới', () => {
    const oldField = field('choice', 'SELECT', { required: true, options: [{ value: 'OLD', label: 'Lựa chọn cũ', order: 1, isActive: true }] });
    const newField = field('choice', 'SELECT', { required: true, options: [{ value: 'NEW', label: 'Lựa chọn mới', order: 1, isActive: true }] });
    const result = migration.migrate(source([oldField], { choice: 'OLD' }), [newField]);
    expect(result.formData).not.toHaveProperty('choice');
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'choice', reason: 'VALUE_INVALID' })]);
  });
  it('UT-MIG-008 Thông báo trường bắt buộc mới chưa có dữ liệu', () => {
    const result = migration.migrate(source([], {}), [field('required_new', 'TEXT', { required: true })]);
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'required_new', reason: 'REQUIRED_VALUE_MISSING' })]);
  });
  it('UT-MIG-009 Không yêu cầu bổ sung trường mới không bắt buộc', () => {
    const result = migration.migrate(source([], {}), [field('optional_new')]);
    expect(result.formData).toEqual({});
    expect(result.reviewItems).toEqual([]);
  });
  it('UT-MIG-010 Loại số vượt giới hạn mới và yêu cầu kiểm tra lại', () => {
    const oldField = field('days', 'NUMBER');
    const newField = field('days', 'NUMBER', { required: true, validation: { min: 1, max: 5 } });
    const result = migration.migrate(source([oldField], { days: 8 }), [newField]);
    expect(result.formData).toEqual({});
    expect(result.reviewItems).toEqual([expect.objectContaining({ fieldKey: 'days', reason: 'VALUE_INVALID' })]);
  });
  it('UT-MIG-011 Bỏ qua những giá trị chưa được nhập trong phiếu cũ', () => {
    const fields = [field('empty'), field('missing'), field('null_value'), field('choices', 'MULTI_SELECT', { options: [{ value: 'A', label: 'A', order: 1, isActive: true }] })];
    expect(migration.migrate(source(fields, { empty: '', missing: undefined, null_value: null, choices: [] }), fields).formData).toEqual({});
  });
  it('UT-MIG-012 Không suy đoán kiểu dữ liệu khi thiếu định nghĩa trường gốc', () => {
    const result = migration.migrate(source([], { reason: 'Dữ liệu không có định nghĩa' }), [field('reason')]);
    expect(result.formData).toEqual({});
    expect(result.reviewItems).toContainEqual(expect.objectContaining({ fieldKey: 'reason', reason: 'TYPE_CHANGED' }));
  });
  it('UT-MIG-013 Sử dụng nhãn trường gốc trong thông báo trường bị xóa', () => {
    const result = migration.migrate(source([field('reason', 'TEXT', { label: 'Lý do đề nghị' })], { reason: 'Nội dung' }), []);
    expect(result.reviewItems[0]).toMatchObject({ label: 'Lý do đề nghị', reason: 'FIELD_REMOVED' });
    expect(result.reviewItems[0].message).toContain('Lý do đề nghị');
  });
  it('UT-MIG-014 Không làm thay đổi nội dung phiếu nguồn', () => {
    const original = source([field('reason'), fileField], { reason: 'Nội dung gốc', attachment: ['65f000000000000000000001'] });
    const before = structuredClone(original);
    migration.migrate(original, [field('reason', 'TEXT', { validation: { minLength: 100 } }), fileField]);
    expect(original).toEqual(before);
  });
});
