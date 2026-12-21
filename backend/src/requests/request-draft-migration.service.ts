import { Injectable } from '@nestjs/common';
import { DynamicFormValidatorService } from '../form-definitions/dynamic-form-validator.service.js';
import type { FormField } from '../form-definitions/schemas/form-definition.schema.js';
import { isRecord } from './request-data.helpers.js';
import type { DraftMigrationReviewItem } from './request.types.js';
import type { RequestDocument } from './schemas/request.schema.js';

export interface RequestDraftMigrationResult {
  formData: Record<string, unknown>;
  copiedFieldKeys: string[];
  reviewItems: DraftMigrationReviewItem[];
}

@Injectable()
export class RequestDraftMigrationService {
  constructor(private readonly dynamicFormValidator: DynamicFormValidatorService) {}

  migrate(
    source: RequestDocument,
    targetFields: readonly FormField[],
    sourceFieldFallback: readonly FormField[] = [],
  ): RequestDraftMigrationResult {
    const sourceFields = isRecord(source.formSnapshot) && Array.isArray(source.formSnapshot.fields)
      ? source.formSnapshot.fields.filter((field): field is Record<string, unknown> => isRecord(field))
      : sourceFieldFallback as unknown as readonly Record<string, unknown>[];
    const sourceByKey = new Map(sourceFields
      .filter((field) => typeof field.key === 'string')
      .map((field) => [String(field.key), field]));
    const targetRecords = targetFields as unknown as readonly Record<string, unknown>[];
    const targetByKey = new Map(targetRecords.map((field) => [String(field.key), field]));
    const formData: Record<string, unknown> = {};
    const reviewItems = new Map<string, DraftMigrationReviewItem>();
    const addReview = (item: DraftMigrationReviewItem) => {
      reviewItems.set(`${item.fieldKey}:${item.reason}`, item);
    };

    for (const [fieldKey, value] of Object.entries(source.formData)) {
      if (!this.hasFormValue(value)) continue;
      const sourceField = sourceByKey.get(fieldKey);
      const targetField = targetByKey.get(fieldKey);
      const label = this.fieldLabel(sourceField, fieldKey);
      if (!targetField) {
        addReview({ fieldKey, label, reason: 'FIELD_REMOVED', message: `${label} không còn trong biểu mẫu mới.` });
        continue;
      }
      if (!sourceField || sourceField.type !== targetField.type) {
        addReview({ fieldKey, label, reason: 'TYPE_CHANGED', message: `${label} đã đổi kiểu dữ liệu và cần nhập lại.` });
        continue;
      }
      if (targetField.type === 'FILE') {
        addReview({
          fieldKey,
          label,
          reason: 'FILE_REUPLOAD_REQUIRED',
          message: `${label} là tệp đính kèm và cần được tải lại trên phiếu mới.`,
        });
        continue;
      }
      formData[fieldKey] = targetField.type === 'TABLE' && Array.isArray(value)
        ? this.migrateTableRows(value, sourceField, targetField, addReview)
        : value;
    }

    let validation = this.dynamicFormValidator.validateFormData({ fields: targetFields }, formData);
    for (const error of validation.errors) {
      if (error.fieldKey === '$definition' || !this.removeMigratedValue(formData, error.fieldKey)) continue;
      const label = this.reviewLabel(error.fieldKey, targetByKey);
      addReview({
        fieldKey: error.fieldKey,
        label,
        reason: 'VALUE_INVALID',
        message: `${label} có giá trị không còn hợp lệ và cần kiểm tra lại.`,
      });
    }

    validation = this.dynamicFormValidator.validateFormData({ fields: targetFields }, formData);
    for (const error of validation.errors) {
      if (error.fieldKey === '$definition' || error.code !== 'REQUIRED') continue;
      if ([...reviewItems.values()].some((item) => item.fieldKey === error.fieldKey)) continue;
      const label = this.reviewLabel(error.fieldKey, targetByKey);
      addReview({
        fieldKey: error.fieldKey,
        label,
        reason: 'REQUIRED_VALUE_MISSING',
        message: `${label} là trường bắt buộc cần được bổ sung.`,
      });
    }

    return {
      formData,
      copiedFieldKeys: Object.keys(formData),
      reviewItems: [...reviewItems.values()],
    };
  }

  private tableColumns(field: Record<string, unknown>): Map<string, Record<string, unknown>> {
    const config = isRecord(field.tableConfig) ? field.tableConfig : undefined;
    const columns = Array.isArray(config?.columns) ? config.columns : [];
    return new Map(columns.filter((column): column is Record<string, unknown> =>
      isRecord(column) && typeof column.key === 'string',
    ).map((column) => [String(column.key), column]));
  }

  private migrateTableRows(
    rows: readonly unknown[],
    source: Record<string, unknown>,
    target: Record<string, unknown>,
    addReview: (item: DraftMigrationReviewItem) => void,
  ): Record<string, unknown>[] {
    const sourceColumns = this.tableColumns(source);
    const targetColumns = this.tableColumns(target);
    const tableKey = String(target.key);
    const tableLabel = this.fieldLabel(target, tableKey);
    const config = isRecord(target.tableConfig) ? target.tableConfig : {};
    const maxRows = typeof config.maxRows === 'number' ? config.maxRows : 100;
    const minRows = typeof config.minRows === 'number' ? config.minRows : 0;
    if (rows.length > maxRows) {
      addReview({
        fieldKey: tableKey, label: tableLabel, reason: 'VALUE_INVALID',
        message: `${tableLabel} chỉ cho phép tối đa ${maxRows} dòng. Đã sao chép ${maxRows} dòng đầu; ${rows.length - maxRows} dòng còn lại vẫn được giữ trong nháp cũ.`,
      });
    }
    const migratedRows = rows.slice(0, maxRows).map((row, index) => {
      const rowKey = `${tableKey}.${index}`;
      const rowLabel = `${tableLabel} — Dòng ${index + 1}`;
      // Preserve the row position, including tables whose rows cannot be removed.
      if (!isRecord(row) || Array.isArray(row)) {
        addReview({ fieldKey: rowKey, label: rowLabel, reason: 'VALUE_INVALID', message: `${rowLabel} không còn hợp lệ và cần nhập lại.` });
        return {};
      }
      const migrated: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(row)) {
        if (!this.hasFormValue(value)) continue;
        const sourceColumn = sourceColumns.get(key);
        const targetColumn = targetColumns.get(key);
        const fieldKey = `${rowKey}.${key}`;
        const label = `${rowLabel} — ${this.fieldLabel(targetColumn ?? sourceColumn, key)}`;
        if (!targetColumn) {
          addReview({ fieldKey, label, reason: 'FIELD_REMOVED', message: `${label} không còn trong biểu mẫu mới.` });
        } else if (!sourceColumn || sourceColumn.type !== targetColumn.type) {
          addReview({ fieldKey, label, reason: 'TYPE_CHANGED', message: `${label} đã đổi kiểu dữ liệu và cần nhập lại.` });
        } else {
          migrated[key] = value;
        }
      }
      return migrated;
    });
    if (migratedRows.length < minRows) {
      const missing = minRows - migratedRows.length;
      addReview({
        fieldKey: tableKey, label: tableLabel, reason: 'REQUIRED_VALUE_MISSING',
        message: `${tableLabel} cần ít nhất ${minRows} dòng. Đã giữ nguyên dữ liệu cũ và thêm ${missing} dòng trống để bổ sung.`,
      });
      while (migratedRows.length < minRows) migratedRows.push({});
    }
    return migratedRows;
  }

  private removeMigratedValue(formData: Record<string, unknown>, path: string): boolean {
    if (Object.prototype.hasOwnProperty.call(formData, path)) {
      delete formData[path];
      return true;
    }
    const [tableKey, index, columnKey, ...rest] = path.split('.');
    if (!index || !/^\d+$/.test(index) || !columnKey || rest.length) return false;
    const rows = formData[tableKey];
    const row: unknown = Array.isArray(rows) ? rows[Number(index)] : undefined;
    if (!isRecord(row) || !Object.prototype.hasOwnProperty.call(row, columnKey)) return false;
    delete row[columnKey];
    return true;
  }

  private reviewLabel(path: string, fields: Map<string, Record<string, unknown>>): string {
    const [tableKey, index, columnKey] = path.split('.');
    const field = fields.get(tableKey);
    if (field?.type === 'TABLE' && index !== undefined && /^\d+$/.test(index)) {
      const rowLabel = `${this.fieldLabel(field, tableKey)} — Dòng ${Number(index) + 1}`;
      return columnKey ? `${rowLabel} — ${this.fieldLabel(this.tableColumns(field).get(columnKey), columnKey)}` : rowLabel;
    }
    return this.fieldLabel(field, path);
  }

  private fieldLabel(field: Record<string, unknown> | undefined, fallback: string): string {
    return typeof field?.label === 'string' && field.label.trim() ? field.label : fallback;
  }

  private hasFormValue(value: unknown): boolean {
    if (value === undefined || value === null || value === '') return false;
    return !Array.isArray(value) || value.length > 0;
  }
}
