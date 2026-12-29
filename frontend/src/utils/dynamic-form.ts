import {
  conditionOperators,
  formFieldTypes,
  type ConditionOperator,
  type DynamicFormValidationError,
  type DynamicFormValidationResult,
  type FormField,
  type FormFieldOption,
  type FormFieldType,
} from '../types/workflow'
import { evaluateFormCalculations } from './form-calculation'

const textTypes = new Set<FormFieldType>(['TEXT', 'TEXTAREA', 'EMAIL', 'PHONE'])
const numberTypes = new Set<FormFieldType>(['NUMBER', 'CURRENCY'])
const objectIdPattern = /^[a-f\d]{24}$/i
const maxPatternLength = 200

const autoFillDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function formatAutoFillDate(type: FormFieldType, now: Date): string {
  const parts = autoFillDateFormatter.formatToParts(now)
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === name)?.value
  const date = `${part('year')}-${part('month')}-${part('day')}`
  return type === 'DATETIME' ? `${date}T${part('hour')}:${part('minute')}` : date
}

export function withFirstSubmissionDate(
  fields: readonly FormField[],
  values: Readonly<Record<string, unknown>>,
  now: Date,
): Record<string, unknown> {
  const next = { ...values }
  for (const field of fields) {
    if (field.autoFill?.source !== 'REQUEST_SUBMISSION_DATE' || !field.autoFill.readOnly) continue
    next[field.key] = formatAutoFillDate(field.type, now)
  }
  return next
}

export function supportedFormFields(fields: readonly FormField[]): FormField[] {
  return fields
    .filter((field) => formFieldTypes.includes(field.type))
    .toSorted((left, right) => left.order - right.order)
}

export function initialDynamicFormValues(
  fields: readonly FormField[],
  initialValues: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const values: Record<string, unknown> = { ...initialValues }
  for (const field of fields) {
    if (field.type === 'SECTION') continue
    if (!(field.key in values) && field.defaultValue !== undefined) values[field.key] = field.defaultValue
    else if (!(field.key in values) && field.type === 'TABLE' && (field.tableConfig?.minRows ?? 0) > 0) {
      values[field.key] = Array.from({ length: field.tableConfig!.minRows }, () => ({}))
    }
  }
  return evaluateFormCalculations(fields, values)
}

export function activeFieldOptions(field: FormField): FormFieldOption[] {
  return (field.options ?? [])
    .filter((option) => option.isActive !== false)
    .toSorted((left, right) => left.order - right.order)
}

export function dynamicFieldVisibility(
  fields: readonly FormField[],
  values: Readonly<Record<string, unknown>>,
): Map<string, boolean> {
  const fieldsByKey = new Map(fields.map((field) => [field.key, field]))
  const cache = new Map<string, boolean>()
  for (const field of fields) fieldVisible(field.key, fieldsByKey, values, cache, new Set())
  return cache
}

export type DynamicFormValidationMode = 'submit' | 'draft'

export function validateDynamicFormData(
  fields: readonly FormField[],
  values: Readonly<Record<string, unknown>>,
  options: { mode?: DynamicFormValidationMode } = {},
): DynamicFormValidationResult {
  const mode: DynamicFormValidationMode = options.mode ?? 'submit'
  const isDraft = mode === 'draft'
  const supported = supportedFormFields(fields)
  const effectiveValues = evaluateFormCalculations(supported, values)
  const inputFields = supported.filter((field) => field.type !== 'SECTION')
  const byKey = new Map(inputFields.map((field) => [field.key, field]))
  const visibility = dynamicFieldVisibility(supported, effectiveValues)
  const errors: DynamicFormValidationError[] = []

  for (const key of Object.keys(values)) {
    if (!byKey.has(key)) errors.push({ fieldKey: key, code: 'UNKNOWN_FIELD', message: `Trường ${key} không được khai báo trong biểu mẫu.` })
  }

  for (const field of supported) {
    if (field.type === 'SECTION') continue
    if (visibility.get(field.key) === false) continue
    const value = effectiveValues[field.key]
    if (!isDraft && field.required && !field.formula?.trim() && isEmptyValue(value)) {
      errors.push({ fieldKey: field.key, code: 'REQUIRED', message: `${field.label} là bắt buộc.` })
      continue
    }
    if (!isEmptyValue(value)) {
      validateFieldValue(field, value, errors, mode)
      if (!isDraft) {
        validateCrossFieldDateRules(field, value, byKey, visibility, effectiveValues, errors)
      }
    }
  }
  return { valid: errors.length === 0, errors }
}

function parseTemporalTimestamp(value: unknown, fieldType: FormFieldType): number | undefined {
  if (fieldType === 'DATE' && validDate(value)) {
    const [year, month, day] = (value as string).split('-').map(Number)
    return new Date(year, month - 1, day, 0, 0, 0, 0).getTime()
  }
  if (fieldType === 'DATETIME' && typeof value === 'string' && value.includes('T')) {
    const localMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim())
    if (localMatch) {
      const [, year, month, day, hour, minute, second = '0'] = localMatch
      return new Date(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute),
        Number(second),
        0,
      ).getTime()
    }
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? undefined : parsed
  }
  return undefined
}

function validateCrossFieldDateRules(
  field: FormField,
  value: unknown,
  byKey: ReadonlyMap<string, FormField>,
  visibility: ReadonlyMap<string, boolean>,
  values: Readonly<Record<string, unknown>>,
  errors: DynamicFormValidationError[],
): void {
  const valueTime = parseTemporalTimestamp(value, field.type)
  if (valueTime !== undefined) {
    const minDateFieldKey = field.validation?.minDateFieldKey?.trim() || undefined
    if (minDateFieldKey && visibility.get(minDateFieldKey) !== false) {
      const minField = byKey.get(minDateFieldKey)
      const minTime = minField ? parseTemporalTimestamp(values[minDateFieldKey], minField.type) : undefined
      const minStrict = field.validation?.minDateStrict === true
      if (minField && minTime !== undefined && (minStrict ? valueTime <= minTime : valueTime < minTime)) {
        errors.push({
          fieldKey: field.key,
          code: 'DATE_BEFORE_MIN_FIELD',
          message: minStrict
            ? `${field.label} phải sau ${minField.label}.`
            : `${field.label} phải bằng hoặc sau ${minField.label}.`,
        })
      }
    }
    const maxDateFieldKey = field.validation?.maxDateFieldKey?.trim()
    if (maxDateFieldKey && visibility.get(maxDateFieldKey) !== false) {
      const maxField = byKey.get(maxDateFieldKey)
      const maxTime = maxField ? parseTemporalTimestamp(values[maxDateFieldKey], maxField.type) : undefined
      const maxStrict = field.validation?.maxDateStrict === true
      if (maxField && maxTime !== undefined && (maxStrict ? valueTime >= maxTime : valueTime > maxTime)) {
        errors.push({
          fieldKey: field.key,
          code: 'DATE_AFTER_MAX_FIELD',
          message: maxStrict
            ? `${field.label} phải trước ${maxField.label}.`
            : `${field.label} phải bằng hoặc trước ${maxField.label}.`,
        })
      }
    }
  }
}

export function dynamicFieldError(
  validation: DynamicFormValidationResult,
  fieldKey: string,
): DynamicFormValidationError | undefined {
  return validation.errors.find((error) => error.fieldKey === fieldKey || error.fieldKey.startsWith(`${fieldKey}.`))
}

export function dynamicFileIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  return typeof value === 'string' && value ? [value] : []
}

export function humanFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = sizeBytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(value)} ${units[unitIndex]}`
}

function fieldVisible(
  key: string,
  fieldsByKey: ReadonlyMap<string, FormField>,
  values: Readonly<Record<string, unknown>>,
  cache: Map<string, boolean>,
  visiting: Set<string>,
): boolean {
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  if (visiting.has(key)) return false
  visiting.add(key)
  const condition = fieldsByKey.get(key)?.visibilityCondition
  let visible = true
  if (condition && conditionOperators.includes(condition.operator) && fieldsByKey.has(condition.fieldKey)) {
    visible = fieldVisible(condition.fieldKey, fieldsByKey, values, cache, visiting)
      && evaluateCondition(values[condition.fieldKey], condition.operator, condition.value)
  }
  visiting.delete(key)
  cache.set(key, visible)
  return visible
}

function evaluateCondition(actual: unknown, operator: ConditionOperator, expected: unknown): boolean {
  if (operator === 'EQUALS') return valuesEqual(actual, expected)
  if (operator === 'NOT_EQUALS') return !valuesEqual(actual, expected)
  if (operator === 'IN') return Array.isArray(expected) && expected.some((candidate) => valuesEqual(actual, candidate))
  if (operator === 'GREATER_THAN') return compareValues(actual, expected, (left, right) => left > right)
  if (operator === 'GREATER_THAN_OR_EQUALS') return compareValues(actual, expected, (left, right) => left >= right)
  if (operator === 'LESS_THAN') return compareValues(actual, expected, (left, right) => left < right)
  return compareValues(actual, expected, (left, right) => left <= right)
}

function valuesEqual(first: unknown, second: unknown): boolean {
  if (Array.isArray(first) && !Array.isArray(second)) return first.some((value) => Object.is(value, second))
  return Object.is(first, second)
}

function compareValues(actual: unknown, expected: unknown, compare: (left: number, right: number) => boolean): boolean {
  if (typeof actual === 'number' && typeof expected === 'number') return compare(actual, expected)
  if (typeof actual === 'string' && typeof expected === 'string') {
    const left = Date.parse(actual)
    const right = Date.parse(expected)
    return !Number.isNaN(left) && !Number.isNaN(right) && compare(left, right)
  }
  return false
}

function validateFieldValue(
  field: FormField,
  value: unknown,
  errors: DynamicFormValidationError[],
  mode: DynamicFormValidationMode = 'submit',
): void {
  const isDraft = mode === 'draft'
  if (field.type === 'SECTION') {
    errors.push({ fieldKey: field.key, code: 'INVALID_TYPE', message: `${field.label} không nhận dữ liệu nhập.` })
    return
  }
  let validType = true
  if (textTypes.has(field.type)) {
    validType = typeof value === 'string'
    if (!isDraft && field.type === 'EMAIL' && validType && !validEmail(value as string)) {
      errors.push({ fieldKey: field.key, code: 'INVALID_EMAIL', message: `${field.label} không phải email hợp lệ.` })
    }
    if (!isDraft && field.type === 'PHONE' && validType && !validPhone(value as string)) {
      errors.push({ fieldKey: field.key, code: 'INVALID_PHONE', message: `${field.label} chỉ được gồm tối đa 15 chữ số và có thể bắt đầu bằng dấu +.` })
    }
  } else if (numberTypes.has(field.type)) {
    validType = typeof value === 'number' && Number.isFinite(value)
  } else if (field.type === 'DATE') {
    validType = validDate(value)
  } else if (field.type === 'DATETIME') {
    const match = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/.exec(value) : null
    validType = Boolean(match && validDate(match[1]) && Number.isFinite(Date.parse(value as string)))
  } else if (field.type === 'SELECT' || field.type === 'RADIO') {
    validType = typeof value === 'string' && optionValueSet(field).has(value)
  } else if (field.type === 'MULTI_SELECT' || field.type === 'CHECKBOX') {
    const allowed = optionValueSet(field)
    validType = Array.isArray(value)
      && value.every((item) => typeof item === 'string' && allowed.has(item))
      && new Set(value).size === value.length
  } else if (field.type === 'BOOLEAN') {
    validType = typeof value === 'boolean'
  } else if (field.type === 'FILE') {
    const fileIds = dynamicFileIds(value)
    validType = field.fileConfig?.multiple
      ? Array.isArray(value) && fileIds.length === value.length && fileIds.length <= field.fileConfig.maxFiles && fileIds.every((id) => objectIdPattern.test(id))
      : typeof value === 'string' && objectIdPattern.test(value)
  } else if (field.type === 'TABLE') {
    validateTableValue(field, value, errors, mode)
    return
  }

  if (!validType) {
    errors.push({ fieldKey: field.key, code: 'INVALID_TYPE', message: `${field.label} không đúng định dạng.` })
    return
  }
  const hasFormula = Boolean(field.formula?.trim())
  if (numberTypes.has(field.type) && !hasFormula && typeof value === 'number' && value < 0) {
    errors.push({ fieldKey: field.key, code: 'NON_NEGATIVE_REQUIRED', message: `${field.label} phải lớn hơn hoặc bằng 0.` })
    return
  }
  if (field.type === 'CURRENCY' && typeof value === 'number' && !Number.isInteger(value)) {
    errors.push({ fieldKey: field.key, code: 'CURRENCY_INTEGER_REQUIRED', message: `${field.label} phải là số nguyên.` })
    return
  }
  if (!isDraft) validateRules(field, value, errors)
}

function validPhone(value: string): boolean {
  return /^\+?\d{1,15}$/.test(value)
}

function validateTableValue(
  field: FormField,
  value: unknown,
  errors: DynamicFormValidationError[],
  mode: DynamicFormValidationMode = 'submit',
): void {
  const isDraft = mode === 'draft'
  const config = field.tableConfig
  if (!Array.isArray(value) || !config) {
    errors.push({ fieldKey: field.key, code: 'INVALID_TYPE', message: `${field.label} không đúng định dạng bảng.` })
    return
  }
  if (!isDraft && value.length < config.minRows) errors.push({ fieldKey: field.key, code: 'TABLE_MIN_ROWS', message: `${field.label} cần ít nhất ${config.minRows} dòng.` })
  if (value.length > config.maxRows) errors.push({ fieldKey: field.key, code: 'TABLE_MAX_ROWS', message: `${field.label} chỉ được có tối đa ${config.maxRows} dòng.` })
  const columnKeys = new Set(config.columns.map((column) => column.key))
  value.forEach((row, rowIndex) => {
    if (!isRecord(row)) {
      errors.push({ fieldKey: `${field.key}.${rowIndex}`, code: 'INVALID_TABLE_ROW', message: `Dòng ${rowIndex + 1} của ${field.label} không hợp lệ.` })
      return
    }
    Object.keys(row).forEach((key) => {
      if (!columnKeys.has(key)) errors.push({ fieldKey: `${field.key}.${rowIndex}.${key}`, code: 'UNKNOWN_TABLE_COLUMN', message: `Cột ${key} không được khai báo trong ${field.label}.` })
    })
    config.columns.forEach((column) => {
      const cellKey = `${field.key}.${rowIndex}.${column.key}`
      const cellValue = row[column.key]
      if (!isDraft && column.required && !column.formula?.trim() && isEmptyValue(cellValue)) {
        errors.push({ fieldKey: cellKey, code: 'REQUIRED', message: `Dòng ${rowIndex + 1} - ${column.label} là bắt buộc.` })
      } else if (!isEmptyValue(cellValue)) {
        validateFieldValue({ ...column, key: cellKey, label: `Dòng ${rowIndex + 1} - ${column.label}` }, cellValue, errors, mode)
      }
    })
  })
}

function validateRules(field: FormField, value: unknown, errors: DynamicFormValidationError[]): void {
  const rules = field.validation
  if (!rules) return
  if (typeof value === 'number') {
    if (rules.min !== undefined && value < rules.min) errors.push({ fieldKey: field.key, code: 'MIN', message: `${field.label} phải lớn hơn hoặc bằng ${rules.min}.` })
    if (rules.max !== undefined && value > rules.max) errors.push({ fieldKey: field.key, code: 'MAX', message: `${field.label} phải nhỏ hơn hoặc bằng ${rules.max}.` })
    if (rules.step !== undefined && rules.step > 0) {
      const ratio = value / rules.step
      if (Math.abs(Math.round(ratio) - ratio) >= 1e-6) {
        const formattedStep = String(rules.step).replace('.', ',')
        errors.push({ fieldKey: field.key, code: 'STEP', message: `${field.label} phải là bội số của ${formattedStep}.` })
      }
    }
  }
  if (typeof value !== 'string') return
  if (rules.minLength !== undefined && value.length < rules.minLength) errors.push({ fieldKey: field.key, code: 'MIN_LENGTH', message: `${field.label} phải có ít nhất ${rules.minLength} ký tự.` })
  if (rules.maxLength !== undefined && value.length > rules.maxLength) errors.push({ fieldKey: field.key, code: 'MAX_LENGTH', message: `${field.label} không được vượt quá ${rules.maxLength} ký tự.` })
  if (rules.pattern && safePattern(rules.pattern) && !new RegExp(rules.pattern).test(value)) {
    errors.push({ fieldKey: field.key, code: 'PATTERN', message: rules.errorMessage?.trim() || `${field.label} không đúng định dạng.` })
  }
}

function safePattern(pattern: string): boolean {
  if (!pattern || pattern.length > maxPatternLength) return false
  try {
    new RegExp(pattern)
  } catch {
    return false
  }
  const groups: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [{ hasQuantifier: false, hasAlternation: false }]
  let escaped = false
  let inCharacterClass = false
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index]
    if (escaped) {
      if (/^[1-9]$/.test(character)) return false
      escaped = false
      continue
    }
    if (character === '\\') { escaped = true; continue }
    if (character === '[') { inCharacterClass = true; continue }
    if (character === ']' && inCharacterClass) { inCharacterClass = false; continue }
    if (inCharacterClass) continue
    if (character === '(') {
      if (pattern[index + 1] === '?') return false
      groups.push({ hasQuantifier: false, hasAlternation: false })
      continue
    }
    if (character === '|') { groups.at(-1)!.hasAlternation = true; continue }
    if (character === ')') {
      if (groups.length === 1) return false
      const group = groups.pop()!
      const followedByQuantifier = quantifierStart(pattern[index + 1])
      if (followedByQuantifier && (group.hasQuantifier || group.hasAlternation)) return false
      groups.at(-1)!.hasQuantifier ||= group.hasQuantifier || followedByQuantifier
      continue
    }
    if (quantifierStart(character)) groups.at(-1)!.hasQuantifier = true
  }
  return !escaped && !inCharacterClass && groups.length === 1
}

function quantifierStart(character: string | undefined): boolean {
  return character === '*' || character === '+' || character === '?' || character === '{'
}

function optionValueSet(field: FormField): Set<string> {
  return new Set(activeFieldOptions(field).map((option) => option.value))
}

function validEmail(value: string): boolean {
  if (value.length > 254) return false
  const at = value.indexOf('@')
  return at > 0 && at === value.lastIndexOf('@') && at < value.length - 3 && value.slice(at + 1).includes('.') && !value.includes(' ')
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export const conditionOperatorLabels: Record<ConditionOperator, string> = {
  EQUALS: 'Bằng',
  NOT_EQUALS: 'Khác',
  IN: 'Thuộc danh sách',
  GREATER_THAN: 'Lớn hơn',
  GREATER_THAN_OR_EQUALS: 'Lớn hơn hoặc bằng',
  LESS_THAN: 'Nhỏ hơn',
  LESS_THAN_OR_EQUALS: 'Nhỏ hơn hoặc bằng',
}

export function operatorOptionsForField(field?: Pick<FormField, 'type'>): readonly ConditionOperator[] {
  if (!field) return ['EQUALS', 'NOT_EQUALS', 'IN']
  if (field.type === 'BOOLEAN') return ['EQUALS', 'NOT_EQUALS']
  if (field.type === 'NUMBER' || field.type === 'CURRENCY' || field.type === 'DATE' || field.type === 'DATETIME') {
    return conditionOperators
  }
  return ['EQUALS', 'NOT_EQUALS', 'IN']
}
