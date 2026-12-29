import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { useFloatingPopup } from '../../hooks/useFloatingPopup'
import {
  createFilePreviewUrl,
  deleteFile,
  downloadFile,
  getFileMetadata,
  revokeFilePreviewUrl,
  uploadRequestFile,
} from '../../services/files.service'
import type {
  DynamicFormValidationResult,
  DynamicFormValidationError,
  FileMetadata,
  FormDefinition,
  FormDefinitionSnapshot,
  FormAutoFillSource,
  FormField,
} from '../../types/workflow'
import { currencyUnit, formatCurrency, formatFormDateValue, hasCurrencyUnit } from '../../utils/formatters'
import {
  resolveCurrencyCaret,
  resolveLocalizedNumberCaret,
  usePreservedCaret,
} from '../../utils/caret-input'
import {
  activeFieldOptions,
  dynamicFieldError,
  dynamicFieldVisibility,
  withFirstSubmissionDate,
  dynamicFileIds,
  humanFileSize,
  initialDynamicFormValues,
  supportedFormFields,
  validateDynamicFormData,
  type DynamicFormValidationMode,
} from '../../utils/dynamic-form'
import { autoFillFieldPlaceholder, defaultFieldPlaceholder, isSystemRequestField } from '../../utils/form-builder'
import { evaluateFormCalculations } from '../../utils/form-calculation'
import { DatePicker } from '../ui/DatePicker'
import { DateTimePicker } from '../ui/DateTimePicker'
import { FilePreviewDialog } from '../ui/FilePreviewDialog'
import { FilterSelect } from '../ui/FilterSelect'
import { SanitizedInput } from '../ui/SanitizedInput'

export type DynamicFormMode = 'edit' | 'readonly' | 'preview'

export const PENDING_FILE_PREFIX = '__pending__:'

export interface DynamicFormRendererHandle {
  getValues: () => Record<string, unknown>
  getPendingFiles: () => Readonly<Record<string, File>>
  hasPendingFileOperations: () => boolean
  validate: (options?: {
    mode?: DynamicFormValidationMode
    focus?: boolean
    firstSubmission?: boolean
    serverPreview?: { at: Date; errors: DynamicFormValidationError[] }
  }) => DynamicFormValidationResult
  focusFirstError: () => void
}

export interface DynamicFormRendererProps {
  formDefinition?: FormDefinition | null
  formSnapshot?: FormDefinitionSnapshot | null
  initialValues?: Record<string, unknown>
  systemAutoFillValues?: Partial<Record<FormAutoFillSource, unknown>>
  mode: DynamicFormMode
  requestId?: string
  allowFileDelete?: boolean
  firstSubmissionPreview?: boolean
  isLoading?: boolean
  loadError?: string
  onRetry?: () => void
  onChange?: (values: Record<string, unknown>) => void
  onValidationChange?: (validation: DynamicFormValidationResult) => void
  onFileOperationChange?: (busy: boolean) => void
  onFileRemoved?: (previousVersion: number, version: number) => void
}

interface TouchedState {
  sourceKey: string
  fields: Record<string, boolean>
}

interface ValueState {
  sourceKey: string
  values: Record<string, unknown>
}

const emptyValues: Record<string, unknown> = {}
const emptySystemAutoFillValues: Partial<Record<FormAutoFillSource, unknown>> = {}
const emptyTouched: Record<string, boolean> = {}

function mergeInputErrors(validation: DynamicFormValidationResult, inputErrors: DynamicFormValidationError[]): DynamicFormValidationResult {
  if (!inputErrors.length) return validation
  const paths = new Set(inputErrors.map((error) => error.fieldKey))
  const errors = [...validation.errors.filter((error) => !paths.has(error.fieldKey)), ...inputErrors]
  return { valid: false, errors }
}

function normalizePendingFiles(fields: readonly FormField[], values: Record<string, unknown>) {
  const normalized = { ...values }
  for (const field of fields) {
    if (field.type !== 'FILE') continue
    const current = normalized[field.key]
    if (typeof current === 'string' && current.startsWith(PENDING_FILE_PREFIX)) {
      normalized[field.key] = '000000000000000000000000'
    } else if (Array.isArray(current)) {
      normalized[field.key] = current.map((item) => (
        typeof item === 'string' && item.startsWith(PENDING_FILE_PREFIX) ? '000000000000000000000000' : item
      ))
    }
  }
  return normalized
}

export const DynamicFormRenderer = forwardRef<DynamicFormRendererHandle, DynamicFormRendererProps>(function DynamicFormRenderer({
  formDefinition,
  formSnapshot,
  initialValues = emptyValues,
  systemAutoFillValues = emptySystemAutoFillValues,
  mode,
  requestId,
  allowFileDelete = false,
  firstSubmissionPreview = false,
  isLoading = false,
  loadError,
  onRetry,
  onChange,
  onValidationChange,
  onFileOperationChange,
  onFileRemoved,
}, ref) {
  const source = formDefinition ?? formSnapshot
  const rawSupportedFields = useMemo(() => supportedFormFields(source?.fields ?? []), [source])
  const legacySystemFieldKeys = useMemo(
    () => new Set(rawSupportedFields.filter(isSystemRequestField).map((field) => field.key)),
    [rawSupportedFields],
  )
  const fields = useMemo(
    () => rawSupportedFields.filter((field) => !isSystemRequestField(field)),
    [rawSupportedFields],
  )
  const sanitizedInitialValues = useMemo(() => {
    if (legacySystemFieldKeys.size === 0) return initialValues
    return Object.fromEntries(
      Object.entries(initialValues).filter(([key]) => !legacySystemFieldKeys.has(key)),
    )
  }, [initialValues, legacySystemFieldKeys])
  const initialFingerprint = JSON.stringify(sanitizedInitialValues)
  const formKey = `${requestId ?? 'compose'}:${source?.id ?? 'empty'}:${source?.version ?? 0}`
  const sourceKey = `${formKey}:${initialFingerprint}`
  const seededValues = useMemo(
    () => initialDynamicFormValues(fields, sanitizedInitialValues),
    [fields, sanitizedInitialValues],
  )
  const [valueState, setValueState] = useState<ValueState>(() => ({ sourceKey, values: seededValues }))
  const [touchedState, setTouchedState] = useState<TouchedState>(() => ({ sourceKey, fields: {} }))
  const [inputErrorState, setInputErrorState] = useState<{ sourceKey: string; errors: Record<string, string> }>(() => ({ sourceKey, errors: {} }))
  const [pendingFiles, setPendingFiles] = useState<Record<string, File>>({})
  const [submissionPreview, setSubmissionPreview] = useState<{
    formKey: string
    at: Date
    offsetMs: number
    errors: DynamicFormValidationError[]
  } | null>(null)
  const preview = firstSubmissionPreview && submissionPreview?.formKey === formKey ? submissionPreview : null
  const values = valueState.sourceKey === sourceKey ? valueState.values : seededValues
  const fileOperations = useRef(new Map<symbol, { sourceKey: string; fieldKey: string }>())
  const [operationState, setOperationState] = useState<Array<{ sourceKey: string; fieldKey: string }>>([])
  const pendingOperations = operationState.filter((operation) => operation.sourceKey === sourceKey)
  const filesBusy = pendingOperations.length > 0
  const latestValueState = useRef<ValueState>({ sourceKey, values })
  useLayoutEffect(() => {
    latestValueState.current = { sourceKey, values }
  }, [sourceKey, values])
  const draftValues = useMemo(() => {
    const next = { ...values }
    for (const field of fields) {
      const source = field.autoFill?.source
      if (!source || systemAutoFillValues[source] === undefined) continue
      next[field.key] = systemAutoFillValues[source]
    }
    return evaluateFormCalculations(fields, next)
  }, [fields, systemAutoFillValues, values])
  const displayValues = useMemo(() => (
    preview ? evaluateFormCalculations(fields, withFirstSubmissionDate(fields, draftValues, preview.at)) : draftValues
  ), [draftValues, fields, preview])
  const touched = touchedState.sourceKey === sourceKey ? touchedState.fields : emptyTouched
  const visibility = useMemo(() => dynamicFieldVisibility(fields, displayValues), [displayValues, fields])
  const inputErrors = useMemo<DynamicFormValidationError[]>(() => {
    if (inputErrorState.sourceKey !== sourceKey || mode === 'readonly') return []
    return Object.entries(inputErrorState.errors).flatMap(([fieldKey, message]) => {
      const [root, rowIndex, columnKey] = fieldKey.split('.')
      const field = fields.find((item) => item.key === root)
      if (!field) return []
      if (field.type !== 'DATE' && field.type !== 'DATETIME' && field.type !== 'TABLE') return []
      if (field.type === 'TABLE' && (!tableRows(draftValues[root])[Number(rowIndex)] || !field.tableConfig?.columns.some((column) => column.key === columnKey && column.type === 'DATE'))) return []
      return [{ fieldKey, code: 'DATE_INPUT_INVALID', message }]
    })
  }, [draftValues, fields, inputErrorState, mode, sourceKey])
  const validateValues = useCallback((
    values: Record<string, unknown>,
    visibility: ReadonlyMap<string, boolean>,
    mode: DynamicFormValidationMode,
  ) => mergeInputErrors(
    validateDynamicFormData(fields, normalizePendingFiles(fields, values), { mode }),
    inputErrors.filter((error) => visibility.get(rootFieldKey(error.fieldKey)) !== false),
  ), [fields, inputErrors])
  const validation = useMemo(() => mergeInputErrors(
    validateValues(displayValues, visibility, 'submit'),
    preview?.errors.filter((error) => visibility.get(rootFieldKey(error.fieldKey)) !== false) ?? [],
  ), [displayValues, preview, validateValues, visibility])
  const interactive = mode !== 'readonly'

  useEffect(() => {
    onValidationChange?.(validation)
  }, [onValidationChange, validation])

  useEffect(() => { onFileOperationChange?.(filesBusy) }, [filesBusy, onFileOperationChange])
  useEffect(() => () => { onFileOperationChange?.(false) }, [onFileOperationChange])

  function beginFileOperation(fieldKey: string) {
    const token = Symbol(fieldKey)
    fileOperations.current.set(token, { sourceKey, fieldKey })
    setOperationState([...fileOperations.current.values()])
    return () => {
      if (fileOperations.current.delete(token)) setOperationState([...fileOperations.current.values()])
    }
  }

  function updateValue(fieldKey: string, value: unknown) {
    // Uploads may finish after other edits or after switching to another request.
    if (latestValueState.current.sourceKey !== sourceKey) return
    const nextValues = { ...latestValueState.current.values }
    const nextValue = typeof value === 'function'
      ? (value as (current: unknown) => unknown)(nextValues[fieldKey])
      : value
    if (nextValue === undefined || nextValue === '') delete nextValues[fieldKey]
    else nextValues[fieldKey] = nextValue

    const recalculated = evaluateFormCalculations(fields, nextValues)
    const nextState = { sourceKey, values: recalculated }
    latestValueState.current = nextState
    setValueState(nextState)
    if (preview?.errors.length) setSubmissionPreview({ ...preview, errors: [] })
    onChange?.(recalculated)
  }

  function touch(fieldKey: string) {
    setTouchedState({ sourceKey, fields: { ...touched, [fieldKey]: true } })
  }

  function clearTouchedPrefix(prefix: string) {
    const remaining = Object.fromEntries(
      Object.entries(touched).filter(([key]) => key !== prefix && !key.startsWith(`${prefix}.`)),
    )
    setTouchedState({ sourceKey, fields: remaining })
    setInputErrorState((current) => ({ sourceKey, errors: current.sourceKey === sourceKey
      ? Object.fromEntries(Object.entries(current.errors).filter(([key]) => key !== prefix && !key.startsWith(`${prefix}.`)))
      : {} }))
  }

  function reportInputError(fieldKey: string, message?: string) {
    if (latestValueState.current.sourceKey !== sourceKey) return
    setInputErrorState((current) => {
      const previous = current.sourceKey === sourceKey ? current.errors : {}
      if (previous[fieldKey] === message) return current
      const errors = { ...previous }
      if (message) errors[fieldKey] = message
      else delete errors[fieldKey]
      return { sourceKey, errors }
    })
  }

  function stagePendingFile(tempId: string, file: File) {
    setPendingFiles((current) => ({ ...current, [tempId]: file }))
  }

  function unstagePendingFile(tempId: string) {
    setPendingFiles((current) => {
      if (!(tempId in current)) return current
      const next = { ...current }
      delete next[tempId]
      return next
    })
  }

  const focusError = useCallback((result: DynamicFormValidationResult, currentVisibility = visibility) => {
    const firstVisibleError = result.errors.find((error) => currentVisibility.get(rootFieldKey(error.fieldKey)) !== false)
    if (!firstVisibleError) return
    window.requestAnimationFrame(() => {
      const field = document.querySelector<HTMLElement>(`[data-dynamic-field="${rootFieldKey(firstVisibleError.fieldKey)}"]`)
      field?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      field?.querySelector<HTMLElement>('input, textarea, button, select, [tabindex]:not([tabindex="-1"])')?.focus()
    })
  }, [visibility])

  useImperativeHandle(ref, () => ({
    getValues: () => evaluateFormCalculations(fields, values),
    getPendingFiles: () => pendingFiles,
    hasPendingFileOperations: () => [...fileOperations.current.values()].some((operation) => operation.sourceKey === sourceKey),
    validate: (options) => {
      const pending = [...fileOperations.current.values()].find((operation) => operation.sourceKey === sourceKey)
      if (pending && !options?.serverPreview) {
        const result = { valid: false, errors: [{ fieldKey: pending.fieldKey, code: 'FILE_OPERATION_PENDING', message: 'Vui lòng chờ tải lên hoặc xóa tệp hoàn tất trước khi lưu/gửi phiếu.' }] }
        if (options?.focus !== false) focusError(result)
        return result
      }
      const validationMode = options?.mode ?? 'submit'
      const firstSubmission = firstSubmissionPreview && options?.firstSubmission === true && validationMode === 'submit'
        && fields.some((field) => field.autoFill?.source === 'REQUEST_SUBMISSION_DATE' && field.autoFill.readOnly)
      const serverPreview = options?.serverPreview
      let validationValues = draftValues
      if (firstSubmission) {
        const now = Date.now()
        const offsetMs = serverPreview ? serverPreview.at.getTime() - now : preview?.offsetMs ?? 0
        const at = serverPreview?.at ?? new Date(now + offsetMs)
        validationValues = evaluateFormCalculations(fields, withFirstSubmissionDate(fields, draftValues, at))
        // This overlay is never returned by getValues or persisted as draft data.
        setSubmissionPreview({ formKey, at, offsetMs, errors: serverPreview?.errors ?? [] })
      }
      const submissionVisibility = dynamicFieldVisibility(fields, validationValues)
      const result = mergeInputErrors(
        validateValues(validationValues, submissionVisibility, validationMode),
        serverPreview?.errors ?? [],
      )
      const nextTouchedEntries: Array<[string, boolean]> = []
      for (const error of result.errors) {
        const rootKey = rootFieldKey(error.fieldKey)
        if (submissionVisibility.get(rootKey) === false) continue
        nextTouchedEntries.push([rootKey, true])
        if (error.fieldKey !== rootKey) nextTouchedEntries.push([error.fieldKey, true])
      }
      if (nextTouchedEntries.length > 0) {
        setTouchedState((current) => ({
          sourceKey,
          fields: {
            ...(current.sourceKey === sourceKey ? current.fields : {}),
            ...Object.fromEntries(nextTouchedEntries),
          },
        }))
        if (options?.focus !== false) focusError(result, submissionVisibility)
      }
      return result
    },
    focusFirstError: () => focusError(validation),
  }), [draftValues, fields, firstSubmissionPreview, focusError, formKey, pendingFiles, preview, sourceKey, validateValues, validation, values])

  if (isLoading) return <DynamicFormLoading />
  if (loadError) return <DynamicFormError message={loadError} onRetry={onRetry} />
  if (!source || fields.length === 0) return <DynamicFormEmpty />

  const hasIntroduction = Boolean(formDefinition?.description || source.settings.instructions)
  const visibleFields = fields.filter((field) => visibility.get(field.key) !== false)

  return (
    <section className={`dynamic-form-renderer dynamic-form-${mode}`} aria-label={source.name}>
      {hasIntroduction && (
        <header className="dynamic-form-introduction">
          {formDefinition?.description && <p>{formDefinition.description}</p>}
          {source.settings.instructions && <p>{source.settings.instructions}</p>}
        </header>
      )}
      <div className="dynamic-form-grid">
        {visibleFields.map((field) => {
          const serverError = preview?.errors.find((item) => rootFieldKey(item.fieldKey) === field.key)
          const error = interactive
            ? serverError ?? (field.type === 'TABLE'
              ? validation.errors.find((item) => (
                  item.fieldKey === field.key
                    ? touched[field.key]
                    : item.fieldKey.startsWith(`${field.key}.`) && (touched[item.fieldKey] || touched[field.key])
                ))
              : touched[field.key]
                ? dynamicFieldError(validation, field.key)
                : undefined)
            : undefined
          const span = layoutSpan(field)
          const startsNewRow = field.layout?.newRow === true && span < 12
          const style = { gridColumn: startsNewRow ? `1 / span ${span}` : `span ${span}` } satisfies CSSProperties
          if (field.type === 'SECTION') {
            return (
              <section
                className="dynamic-form-section form-section-heading"
                data-dynamic-field={field.key}
                key={field.key}
                style={{ gridColumn: '1 / -1' }}
              >
                <h3 className="form-section-title">{field.label}</h3>
              </section>
            )
          }
          const fieldValue = displayValues[field.key]
          const isFormulaField = Boolean(field.formula?.trim())
          const hasAutoFillValue = typeof fieldValue === 'number'
            ? Number.isFinite(fieldValue)
            : stringValue(fieldValue) !== ''
          const isAutoFillLocked = Boolean(
            field.autoFill?.readOnly && (mode === 'preview' || hasAutoFillValue || field.autoFill.source === 'REQUEST_CODE' || field.autoFill.source === 'REQUEST_STATUS'),
          )
          const tableCellErrors = field.type === 'TABLE' && interactive
            ? Object.fromEntries(
                validation.errors
                  .filter((item) => item.fieldKey.startsWith(`${field.key}.`) && (touched[item.fieldKey] || touched[field.key]))
                  .map((item) => [item.fieldKey, true]),
              )
            : undefined
          const isTemporalField = field.type === 'DATE' || field.type === 'DATETIME'
          const minDateFieldKey = isTemporalField
            ? (field.validation?.minDateFieldKey?.trim() || undefined)
            : undefined
          const maxDateFieldKey = isTemporalField
            ? (field.validation?.maxDateFieldKey?.trim() || undefined)
            : undefined
          const resolvedMinDate = minDateFieldKey && visibility.get(minDateFieldKey) !== false && typeof displayValues[minDateFieldKey] === 'string'
            ? (displayValues[minDateFieldKey] as string).slice(0, 10)
            : undefined
          const resolvedMaxDate = maxDateFieldKey && visibility.get(maxDateFieldKey) !== false && typeof displayValues[maxDateFieldKey] === 'string'
            ? (displayValues[maxDateFieldKey] as string).slice(0, 10)
            : undefined
          return (
            <div
              className={`dynamic-form-field dynamic-form-field-${field.type.toLowerCase()}${error && field.type !== 'TABLE' ? ' has-error' : ''}`}
              data-dynamic-field={field.key}
              key={field.key}
              style={style}
            >
              <div className="dynamic-form-label-row">
                <span className={interactive && field.required && !isFormulaField ? 'required-field-label' : undefined}>{field.label}</span>
                {mode === 'preview' && field.autoFill && (
                  <small className="dynamic-autofill-badge">
                    {field.autoFill.readOnly ? 'Tự động điền · Khóa sửa' : 'Tự động điền'}
                  </small>
                )}
                {mode === 'preview' && !field.autoFill && isFormulaField && (
                  <small className="dynamic-autofill-badge">
                    Tự động tính · Khóa sửa
                  </small>
                )}
              </div>
              {mode === 'readonly'
                ? <ReadonlyField field={field} value={fieldValue} requestId={requestId} pendingFiles={pendingFiles} />
                : <EditableField
                    field={field}
                    value={fieldValue}
                    mode={mode}
                    locked={isAutoFillLocked || isFormulaField}
                    minDate={resolvedMinDate}
                    maxDate={resolvedMaxDate}
                    requestId={requestId}
                    pendingFiles={pendingFiles}
                    allowFileDelete={allowFileDelete}
                    tableCellErrors={tableCellErrors}
                    errorId={error ? `${field.key}-error` : undefined}
                    onChange={(value) => updateValue(field.key, value)}
                    onBlur={() => touch(field.key)}
                    onInputError={(suffix, message) => reportInputError(`${field.key}${suffix}`, message)}
                    onTouchCell={(rowIndex, columnKey) => touch(`${field.key}.${rowIndex}.${columnKey}`)}
                    onRemoveTableRow={() => clearTouchedPrefix(field.key)}
                    onStagePendingFile={stagePendingFile}
                    onUnstagePendingFile={unstagePendingFile}
                    onFileRemoved={onFileRemoved}
                    onBeginFileOperation={() => beginFileOperation(field.key)}
                  />}
              {error && <small className="dynamic-form-error" id={`${field.key}-error`} role="alert">{error.message}</small>}
            </div>
          )
        })}
      </div>
    </section>
  )
})

interface EditableFieldProps {
  field: FormField
  value: unknown
  mode: DynamicFormMode
  locked?: boolean
  minDate?: string
  maxDate?: string
  requestId?: string
  pendingFiles: Readonly<Record<string, File>>
  allowFileDelete: boolean
  tableCellErrors?: Readonly<Record<string, boolean>>
  errorId?: string
  onChange: (value: unknown) => void
  onBlur: () => void
  onInputError: (suffix: string, message?: string) => void
  onTouchCell: (rowIndex: number, columnKey: string) => void
  onRemoveTableRow: () => void
  onStagePendingFile: (tempId: string, file: File) => void
  onUnstagePendingFile: (tempId: string) => void
  onFileRemoved?: (previousVersion: number, version: number) => void
  onBeginFileOperation: () => () => void
}

function EditableField({
  field,
  value,
  mode,
  locked = false,
  minDate,
  maxDate,
  requestId,
  pendingFiles,
  allowFileDelete,
  tableCellErrors,
  errorId,
  onChange,
  onBlur,
  onInputError,
  onTouchCell,
  onRemoveTableRow,
  onStagePendingFile,
  onUnstagePendingFile,
  onFileRemoved,
  onBeginFileOperation,
}: EditableFieldProps) {
  const effectivePlaceholder = field.autoFill
    ? (field.autoFill.source === 'REQUEST_CODE'
        ? 'Chưa cấp mã'
        : mode === 'preview'
          ? autoFillFieldPlaceholder
          : '')
    : defaultFieldPlaceholder(field.type)
  const common = {
    'aria-label': field.label,
    'aria-required': field.required,
    'aria-invalid': Boolean(errorId),
    'aria-describedby': errorId,
    placeholder: effectivePlaceholder,
    readOnly: locked,
    disabled: locked,
    className: locked ? 'is-autofill-locked' : undefined,
    onBlur,
  }
  if (field.type === 'TEXTAREA') {
    return <textarea {...common} rows={4} value={stringValue(value)} onChange={(event) => { if (!locked) onChange(event.target.value) }} />
  }
  if (field.type === 'PHONE') {
    return (
      <SanitizedInput
        {...common}
        type="tel"
        inputMode="tel"
        maxLength={16}
        value={stringValue(value)}
        sanitize={sanitizePhoneInput}
        onValueChange={(nextValue) => { if (!locked) onChange(nextValue) }}
      />
    )
  }
  if (field.type === 'TEXT' || field.type === 'EMAIL') {
    const type = field.type === 'EMAIL' ? 'email' : 'text'
    return <input {...common} type={type} value={stringValue(value)} onChange={(event) => { if (!locked) onChange(event.target.value) }} />
  }
  if (field.type === 'CURRENCY') {
    return <CurrencyInput ariaLabel={field.label} ariaDescribedBy={errorId} ariaInvalid={Boolean(errorId)} placeholder={effectivePlaceholder} value={value} locked={locked} onChange={onChange} onBlur={onBlur} />
  }
  if (field.type === 'NUMBER') {
    return <LocalizedNumberInput ariaLabel={field.label} ariaDescribedBy={errorId} ariaInvalid={Boolean(errorId)} placeholder={effectivePlaceholder} value={value} locked={locked} onChange={onChange} onBlur={onBlur} />
  }
  if (field.type === 'DATE') {
    return <DatePicker value={stringValue(value) || undefined} minDate={minDate} maxDate={maxDate} ariaLabel={field.label} ariaDescribedBy={errorId} ariaInvalid={Boolean(errorId)} placeholder={effectivePlaceholder} disabled={locked} onChange={(nextValue) => { if (!locked) onChange(nextValue); onBlur() }} onBlur={onBlur} onInputError={(message) => onInputError('', message)} />
  }
  if (field.type === 'DATETIME') {
    return <DateTimePicker value={stringValue(value) || undefined} minDate={minDate} maxDate={maxDate} placeholder={effectivePlaceholder} ariaLabel={field.label} ariaDescribedBy={errorId} ariaInvalid={Boolean(errorId)} disabled={locked} onChange={(nextValue) => { if (!locked) onChange(nextValue) }} onBlur={onBlur} onInputError={(message) => onInputError('', message)} />
  }
  if (field.type === 'SELECT') {
    return <FilterSelect menuPortal menuPlacement="auto" ariaLabel={field.label} value={stringValue(value)} placeholder={effectivePlaceholder || 'Chọn một giá trị'} options={activeFieldOptions(field)} disabled={locked} invalid={Boolean(errorId)} onChange={(nextValue) => { if (!locked) onChange(nextValue || undefined); onBlur() }} onBlur={onBlur} />
  }
  if (field.type === 'RADIO') {
    return <OptionGroup field={field} value={value} kind="radio" errorId={errorId} onChange={onChange} onBlur={onBlur} />
  }
  if (field.type === 'MULTI_SELECT') {
    return <MultiSelectControl field={field} value={value} errorId={errorId} onChange={onChange} onBlur={onBlur} />
  }
  if (field.type === 'CHECKBOX') {
    return <OptionGroup field={field} value={value} kind="checkbox" errorId={errorId} onChange={onChange} onBlur={onBlur} />
  }
  if (field.type === 'BOOLEAN') {
    return <label className="dynamic-boolean-control"><input type="checkbox" checked={value === true} disabled={locked} aria-label={field.label} aria-required={field.required} aria-invalid={Boolean(errorId)} aria-describedby={errorId} onChange={(event) => { if (!locked) onChange(event.target.checked) }} onBlur={onBlur} /><i aria-hidden="true"><span /></i><b>{value === true ? 'Có' : 'Không'}</b></label>
  }
  if (field.type === 'TABLE') {
    return (
      <EditableTableField
        field={field}
        value={value}
        mode={mode}
        tableCellErrors={tableCellErrors}
        errorId={errorId}
        onChange={onChange}
        onTouchCell={onTouchCell}
        onInputError={onInputError}
        onRemoveRow={onRemoveTableRow}
      />
    )
  }
  return (
    <DynamicFileField
      field={field}
      value={value}
      mode={mode}
      requestId={requestId}
      pendingFiles={pendingFiles}
      allowDelete={allowFileDelete}
      onFileRemoved={onFileRemoved}
      onBeginFileOperation={onBeginFileOperation}
      errorId={errorId}
      onChange={onChange}
      onBlur={onBlur}
      onStagePendingFile={onStagePendingFile}
      onUnstagePendingFile={onUnstagePendingFile}
    />
  )
}

function EditableTableField({
  field,
  value,
  mode,
  tableCellErrors,
  errorId,
  onChange,
  onTouchCell,
  onRemoveRow,
  onInputError,
}: {
  field: FormField
  value: unknown
  mode: DynamicFormMode
  tableCellErrors?: Readonly<Record<string, boolean>>
  errorId?: string
  onChange: (value: unknown) => void
  onTouchCell: (rowIndex: number, columnKey: string) => void
  onRemoveRow: () => void
  onInputError: (suffix: string, message?: string) => void
}) {
  const config = field.tableConfig
  if (!config) return <p className="dynamic-form-error">Cấu hình bảng không hợp lệ.</p>
  const rows = tableRows(value)
  const columns = config.columns.toSorted((left, right) => left.order - right.order)
  const effectiveMinRows = Math.max(config.minRows, field.required ? 1 : 0)
  const isRemoveLocked = rows.length <= effectiveMinRows
  const updateCell = (rowIndex: number, columnKey: string, cellValue: unknown) => {
    onChange(rows.map((row, index) => index === rowIndex ? { ...row, [columnKey]: cellValue } : row))
  }
  const addRow = () => {
    if (rows.length >= config.maxRows) return
    onChange([...rows, Object.fromEntries(columns.map((column) => [column.key, column.type === 'BOOLEAN' ? false : undefined]))])
  }
  const removeRow = (rowIndex: number) => {
    if (rows.length <= effectiveMinRows) return
    onChange(rows.filter((_, index) => index !== rowIndex))
    onRemoveRow()
  }
  return <div className="dynamic-table-field" aria-describedby={errorId}>
    <div className="dynamic-table-scroll"><table><thead><tr><th className="dynamic-table-index">#</th>{columns.map((column) => {
      const headerClass = [
        column.required && !column.formula?.trim() ? 'required-field-label' : '',
        isNumericTableColumn(column) ? 'is-numeric' : '',
      ].filter(Boolean).join(' ') || undefined
      return <th key={column.key} className={headerClass}>{column.label}</th>
    })}{config.allowRemoveRows && <th className="dynamic-table-action">Thao tác</th>}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}><td className="dynamic-table-index">{rowIndex + 1}</td>{columns.map((column) => {
      const isFormulaColumn = Boolean(column.formula?.trim())
      const cellHasError = Boolean(!isFormulaColumn && tableCellErrors?.[`${field.key}.${rowIndex}.${column.key}`])
      const cellClass = [
        isNumericTableColumn(column) ? 'is-numeric' : '',
        cellHasError ? 'has-cell-error' : '',
      ].filter(Boolean).join(' ') || undefined
      return <td key={column.key} className={cellClass}><TableCell column={column} mode={mode} value={row[column.key]} invalid={cellHasError} onChange={(cellValue) => updateCell(rowIndex, column.key, cellValue)} onBlur={() => { if (!isFormulaColumn) onTouchCell(rowIndex, column.key) }} onInputError={(message) => onInputError(`.${rowIndex}.${column.key}`, message)} /></td>
    })}{config.allowRemoveRows && <td className="dynamic-table-action"><button type="button" className="text-action-button is-danger" disabled={isRemoveLocked} title={isRemoveLocked ? `Bảng yêu cầu tối thiểu ${effectiveMinRows} dòng` : undefined} onClick={() => removeRow(rowIndex)}>Xóa</button></td>}</tr>)}</tbody></table></div>
    {rows.length === 0 && <p className="dynamic-table-empty">Chưa có dòng dữ liệu.</p>}
    {config.allowAddRows && <button type="button" className="secondary-button dynamic-table-add" disabled={rows.length >= config.maxRows} onClick={addRow}>+ Thêm dòng</button>}
    <small className="dynamic-table-limit">{rows.length}/{config.maxRows} dòng</small>
  </div>
}

function TableCell({
  column,
  mode,
  value,
  invalid = false,
  onChange,
  onBlur,
  onInputError,
}: {
  column: NonNullable<FormField['tableConfig']>['columns'][number]
  mode: DynamicFormMode
  value: unknown
  invalid?: boolean
  onChange: (value: unknown) => void
  onBlur: () => void
  onInputError: (message?: string) => void
}) {
  const label = column.label
  const isFormulaColumn = Boolean(column.formula?.trim())
  const placeholder = isFormulaColumn ? (mode === 'preview' ? 'Tự động tính' : '') : defaultFieldPlaceholder(column.type)
  if (column.type === 'CURRENCY') return <CurrencyInput ariaLabel={label} ariaInvalid={invalid} placeholder={placeholder} value={value} locked={isFormulaColumn} onChange={onChange} onBlur={onBlur} />
  if (column.type === 'NUMBER') return <LocalizedNumberInput ariaLabel={label} ariaInvalid={invalid} placeholder={placeholder} value={value} locked={isFormulaColumn} onChange={onChange} onBlur={onBlur} />
  if (column.type === 'DATE') return <DatePicker ariaLabel={label} ariaInvalid={invalid} placeholder={placeholder} value={stringValue(value) || undefined} onChange={(nextValue) => { onChange(nextValue); onBlur() }} onBlur={onBlur} onInputError={onInputError} />
  if (column.type === 'SELECT') return <FilterSelect menuPortal menuPlacement="auto" ariaLabel={label} value={stringValue(value)} placeholder={placeholder || 'Chọn một giá trị'} options={(column.options ?? []).filter((option) => option.isActive !== false).toSorted((left, right) => left.order - right.order).map((option) => ({ value: option.value, label: option.label }))} invalid={invalid} onChange={(nextValue) => { onChange(nextValue || undefined); onBlur() }} onBlur={onBlur} />
  if (column.type === 'BOOLEAN') return <label className="dynamic-table-boolean"><input aria-label={label} type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} onBlur={onBlur} /><span>{value === true ? 'Có' : 'Không'}</span></label>
  return <input aria-label={label} aria-invalid={invalid} type="text" value={stringValue(value)} placeholder={placeholder} minLength={column.validation?.minLength} maxLength={column.validation?.maxLength} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} />
}

interface OptionGroupProps {
  field: FormField
  value: unknown
  kind: 'radio' | 'checkbox'
  errorId?: string
  onChange: (value: unknown) => void
  onBlur: () => void
}

function OptionGroup({ field, value, kind, errorId, onChange, onBlur }: OptionGroupProps) {
  const selected = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  return (
    <div className="dynamic-option-group" role={kind === 'radio' ? 'radiogroup' : 'group'} aria-label={field.label} aria-required={field.required} aria-invalid={Boolean(errorId)} aria-describedby={errorId}>
      {activeFieldOptions(field).map((option) => {
        const checked = kind === 'radio' ? value === option.value : selected.includes(option.value)
        return <label className="dynamic-option" key={option.value}><input type={kind} name={kind === 'radio' ? field.key : undefined} checked={checked} value={option.value} onChange={() => {
          if (kind === 'radio') onChange(option.value)
          else onChange(checked ? selected.filter((item) => item !== option.value) : [...selected, option.value])
        }} onBlur={onBlur} /><span>{option.label}</span></label>
      })}
    </div>
  )
}

function MultiSelectControl({ field, value, errorId, onChange, onBlur }: Omit<OptionGroupProps, 'kind'>) {
  const [isOpen, setIsOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const selected = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
  const options = activeFieldOptions(field)
  const popup = useFloatingPopup(rootRef, menuRef, isOpen, { estimatedHeight: Math.min(240, options.length * 38 + 10) })

  useEffect(() => {
    if (!isOpen) return
    const close = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node) || menuRef.current?.contains(event.target as Node)) return
      setIsOpen(false)
      onBlur()
    }
    document.addEventListener('mousedown', close)
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setIsOpen(false); rootRef.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus(); onBlur() }
    }
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape) }
  }, [isOpen, onBlur])

  return (
    <div className={isOpen ? 'dynamic-multi-select is-open' : 'dynamic-multi-select'} ref={rootRef}>
      <div
        className="dynamic-multi-select-trigger"
        role="combobox"
        tabIndex={0}
        aria-label={field.label}
        aria-expanded={isOpen}
        aria-invalid={Boolean(errorId)}
        aria-describedby={errorId}
        onClick={() => setIsOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setIsOpen((current) => !current)
          }
          if (event.key === 'Escape') setIsOpen(false)
        }}
      >
        <span className={selected.length ? 'dynamic-multi-select-values' : 'dynamic-multi-select-placeholder'}>
          {selected.length
            ? selected.map((item) => (
                <span className="dynamic-multi-select-chip" key={item}>
                  <em>{optionLabel(field, item)}</em>
                  <button
                    type="button"
                    aria-label={`Bỏ lựa chọn ${optionLabel(field, item)}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      onChange(selected.filter((value) => value !== item))
                      onBlur()
                    }}
                  >
                    ×
                  </button>
                </span>
              ))
            : defaultFieldPlaceholder('MULTI_SELECT')}
        </span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
      </div>
      {isOpen && createPortal(
        <div ref={menuRef} style={popup.style} className="dynamic-multi-select-menu" role="listbox" aria-label={field.label} aria-multiselectable="true">
          {options.map((option) => {
            const checked = selected.includes(option.value)
            return (
              <button
                className={checked ? 'dynamic-multi-select-option is-selected' : 'dynamic-multi-select-option'}
                type="button"
                role="option"
                aria-selected={checked}
                key={option.value}
                onClick={() => onChange(checked ? selected.filter((item) => item !== option.value) : [...selected, option.value])}
              >
                <span>{option.label}</span>
                {checked && (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                )}
              </button>
            )
          })}
        </div>
      , document.body)}
    </div>
  )
}

function ReadonlyField({
  field,
  value,
  requestId,
  pendingFiles = {},
}: {
  field: FormField
  value: unknown
  requestId?: string
  pendingFiles?: Readonly<Record<string, File>>
}) {
  if (field.type === 'FILE') {
    return (
      <DynamicFileField
        field={field}
        value={value}
        mode="readonly"
        requestId={requestId}
        pendingFiles={pendingFiles}
        allowDelete={false}
        onChange={() => undefined}
        onBlur={() => undefined}
        onStagePendingFile={() => undefined}
        onUnstagePendingFile={() => undefined}
      />
    )
  }
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return <p className="dynamic-readonly-value is-empty">Chưa cập nhật</p>
  if (field.type === 'TABLE') return <ReadonlyTableField field={field} value={value} />
  if (field.type === 'SELECT' || field.type === 'RADIO') return <p className="dynamic-readonly-value">{optionLabel(field, value)}</p>
  if (field.type === 'MULTI_SELECT' || field.type === 'CHECKBOX') {
    return <div className="dynamic-readonly-options">{(Array.isArray(value) ? value : []).map((item) => <span key={String(item)}>{optionLabel(field, item)}</span>)}</div>
  }
  if (field.type === 'BOOLEAN') return <p className="dynamic-readonly-value">{value === true ? 'Có' : 'Không'}</p>
  if (field.type === 'NUMBER') return <p className="dynamic-readonly-value is-numeric">{typeof value === 'number' ? formatLocalizedNumber(value) : String(value)}</p>
  if (field.type === 'CURRENCY') return <p className="dynamic-readonly-value is-numeric">{typeof value === 'number' ? formatCurrency(value, { withUnit: !hasCurrencyUnit(field.label) }) : String(value)}</p>
  if (field.type === 'DATE' || field.type === 'DATETIME') return <p className="dynamic-readonly-value">{formatFormDateValue(value, field.type === 'DATETIME')}</p>
  return <p className="dynamic-readonly-value preserve-lines">{String(value)}</p>
}

function ReadonlyTableField({ field, value }: { field: FormField; value: unknown }) {
  const rows = tableRows(value)
  const columns = field.tableConfig?.columns.toSorted((left, right) => left.order - right.order) ?? []
  return <div className="dynamic-table-field is-readonly"><div className="dynamic-table-scroll"><table><thead><tr><th className="dynamic-table-index">#</th>{columns.map((column) => <th key={column.key} className={isNumericTableColumn(column) ? 'is-numeric' : undefined}>{column.label}</th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}><td className="dynamic-table-index">{rowIndex + 1}</td>{columns.map((column) => <td key={column.key} className={isNumericTableColumn(column) ? 'is-numeric' : undefined}>{formatTableCell(column, row[column.key])}</td>)}</tr>)}</tbody></table></div></div>
}

function isNumericTableColumn(column: NonNullable<FormField['tableConfig']>['columns'][number]): boolean {
  return column.type === 'NUMBER' || column.type === 'CURRENCY'
}

function formatTableCell(column: NonNullable<FormField['tableConfig']>['columns'][number], value: unknown): string {
  if (value === undefined || value === null || value === '') return '—'
  if (column.type === 'BOOLEAN') return value === true ? 'Có' : 'Không'
  if (column.type === 'SELECT') return column.options?.find((option) => option.value === value)?.label ?? String(value)
  if (column.type === 'NUMBER') return typeof value === 'number' ? formatLocalizedNumber(value) : String(value)
  if (column.type === 'CURRENCY') return typeof value === 'number' ? formatCurrency(value, { withUnit: !hasCurrencyUnit(column.label) }) : String(value)
  if (column.type === 'DATE') return formatFormDateValue(value, false)
  return String(value)
}

function tableRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null && !Array.isArray(row)) : []
}

function CurrencyInput({
  value,
  ariaLabel,
  ariaDescribedBy,
  ariaInvalid = false,
  placeholder,
  locked = false,
  showUnit = !hasCurrencyUnit(ariaLabel),
  onChange,
  onBlur,
}: {
  value: unknown
  ariaLabel: string
  ariaDescribedBy?: string
  ariaInvalid?: boolean
  placeholder?: string
  locked?: boolean
  showUnit?: boolean
  onChange: (value: unknown) => void
  onBlur: () => void
}) {
  const { setRef, preserveSelection } = usePreservedCaret()
  const formattedValue = typeof value === 'number' && Number.isFinite(value)
    ? formatCurrency(value, { withUnit: false })
    : ''
  const controlClass = [
    'dynamic-currency-control',
    locked ? 'is-locked' : '',
    !showUnit ? 'no-unit' : '',
  ].filter(Boolean).join(' ')
  return (
    <span className={controlClass}>
      <input
        ref={setRef}
        className="dynamic-currency-input"
        type="text"
        inputMode="numeric"
        value={formattedValue}
        placeholder={placeholder}
        readOnly={locked}
        disabled={locked}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        onChange={(event) => {
          if (locked) return
          const digits = event.target.value.replace(/\D/g, '').slice(0, 15)
          const numericValue = digits ? Number(digits) : undefined
          const nextFormatted = numericValue === undefined ? '' : formatCurrency(numericValue, { withUnit: false })
          preserveSelection(event, nextFormatted, resolveCurrencyCaret)
          onChange(numericValue)
        }}
        onBlur={onBlur}
      />
      {showUnit && <span aria-hidden="true">{currencyUnit}</span>}
    </span>
  )
}

function sanitizePhoneInput(value: string): string {
  const international = value.trimStart().startsWith('+')
  const digits = value.replace(/\D/g, '').slice(0, 15)
  return `${international ? '+' : ''}${digits}`
}

function LocalizedNumberInput({
  value,
  ariaLabel,
  ariaDescribedBy,
  ariaInvalid = false,
  placeholder,
  locked = false,
  onChange,
  onBlur,
}: {
  value: unknown
  ariaLabel: string
  ariaDescribedBy?: string
  ariaInvalid?: boolean
  placeholder?: string
  locked?: boolean
  onChange: (value: unknown) => void
  onBlur: () => void
}) {
  const { setRef, preserveSelection } = usePreservedCaret()
  const initialValue = typeof value === 'number' && Number.isFinite(value) ? value : undefined
  const [editState, setEditState] = useState<{
    sourceValue?: number
    draft: string
  }>(() => ({ sourceValue: initialValue, draft: initialValue === undefined ? '' : formatLocalizedNumber(initialValue) }))
  const state = Object.is(editState.sourceValue, initialValue)
    ? editState
    : { sourceValue: initialValue, draft: initialValue === undefined ? '' : formatLocalizedNumber(initialValue) }

  return (
    <input
      ref={setRef}
      className={locked ? 'dynamic-number-input is-autofill-locked' : 'dynamic-number-input'}
      type="text"
      inputMode="decimal"
      value={state.draft}
      placeholder={placeholder}
      readOnly={locked}
      disabled={locked}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      onChange={(event) => {
        if (locked) return
        const { draft, numericValue } = formatLiveNumericDraft(event.target.value, state.draft)
        if (numericValue !== undefined && (!Number.isFinite(numericValue) || numericValue < 0)) return
        preserveSelection(
          event,
          draft,
          (rawBeforeCaret, rawValue, nextDraft) =>
            resolveLocalizedNumberCaret(rawBeforeCaret, rawValue, state.draft, nextDraft),
        )
        setEditState({ sourceValue: numericValue, draft })
        onChange(numericValue)
      }}
      onBlur={() => {
        if (locked) {
          onBlur()
          return
        }
        const nextValue = parseLiveNumericDraft(state.draft)
        setEditState({ sourceValue: nextValue, draft: nextValue === undefined ? '' : formatLocalizedNumber(nextValue) })
        onChange(nextValue)
        onBlur()
      }}
    />
  )
}

function formatLiveNumericDraft(rawInput: string, previousDraft: string): { draft: string; numericValue?: number } {
  const trimmed = rawInput.trim()
  if (!trimmed) return { draft: '', numericValue: undefined }

  if (trimmed.includes(',')) {
    const commaIndex = trimmed.indexOf(',')
    const wholeDigits = trimmed.slice(0, commaIndex).replace(/\D/g, '').slice(0, 15)
    const fractionDigits = trimmed.slice(commaIndex + 1).replace(/\D/g, '').slice(0, 6)
    const wholeNumber = wholeDigits ? Number(wholeDigits) : 0
    const formattedWhole = formatLocalizedNumber(wholeNumber)
    const draft = `${formattedWhole},${fractionDigits}`
    const numericValue = wholeDigits || fractionDigits
      ? Number(`${wholeDigits || '0'}.${fractionDigits || '0'}`)
      : undefined
    return { draft, numericValue }
  }

  const nextDotCount = (trimmed.match(/\./g) ?? []).length
  const prevDotCount = (previousDraft.match(/\./g) ?? []).length
  const looksLikeGroupedPaste = /^\d{1,3}(\.\d{3})+$/.test(trimmed) && (nextDotCount >= 2 || trimmed.length > 5)

  if (nextDotCount > prevDotCount && !looksLikeGroupedPaste) {
    const lastDotIndex = trimmed.lastIndexOf('.')
    const wholeDigits = trimmed.slice(0, lastDotIndex).replace(/\D/g, '').slice(0, 15)
    const fractionDigits = trimmed.slice(lastDotIndex + 1).replace(/\D/g, '').slice(0, 6)
    const wholeNumber = wholeDigits ? Number(wholeDigits) : 0
    const draft = `${formatLocalizedNumber(wholeNumber)},${fractionDigits}`
    const numericValue = wholeDigits || fractionDigits
      ? Number(`${wholeDigits || '0'}.${fractionDigits || '0'}`)
      : undefined
    return { draft, numericValue }
  }

  const digits = trimmed.replace(/\D/g, '').slice(0, 15)
  if (!digits) return { draft: '', numericValue: undefined }
  const numericValue = Number(digits)
  return { draft: formatLocalizedNumber(numericValue), numericValue }
}

function parseLiveNumericDraft(draft: string): number | undefined {
  const trimmed = draft.trim()
  if (!trimmed) return undefined
  const normalized = trimmed.replaceAll('.', '').replace(',', '.')
  const parsed = Number(normalized)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

function formatLocalizedNumber(value: number): string {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 }).format(value)
}

function rootFieldKey(fieldKey: string): string {
  return fieldKey.split('.')[0] ?? fieldKey
}

interface DynamicFileFieldProps {
  field: FormField
  value: unknown
  mode: DynamicFormMode
  requestId?: string
  pendingFiles: Readonly<Record<string, File>>
  allowDelete: boolean
  onFileRemoved?: (previousVersion: number, version: number) => void
  onBeginFileOperation?: () => () => void
  errorId?: string
  onChange: (value: unknown) => void
  onBlur: () => void
  onStagePendingFile: (tempId: string, file: File) => void
  onUnstagePendingFile: (tempId: string) => void
}

function DynamicFileField({
  field,
  value,
  mode,
  requestId,
  pendingFiles,
  allowDelete,
  onFileRemoved,
  onBeginFileOperation,
  errorId,
  onChange,
  onBlur,
  onStagePendingFile,
  onUnstagePendingFile,
}: DynamicFileFieldProps) {
  const fileIds = dynamicFileIds(value)
  const config = field.fileConfig ?? { multiple: true, allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'], maxFileSizeBytes: 5 * 1024 * 1024, maxFiles: 5 }
  const [uploadedFiles, setUploadedFiles] = useState<Record<string, FileMetadata>>({})
  const [uploadState, setUploadState] = useState<{ fileName: string; progress: number } | null>(null)
  const [uploadError, setUploadError] = useState('')
  const [previewState, setPreviewState] = useState<{
    fileId: string
    url: string | null
    fileName: string
    mimeType: string
    fileSize?: string
    isLoading: boolean
    error?: string
  } | null>(null)
  const previewUrlRef = useRef<string | null>(null)
  const canUpload = mode === 'edit' && fileIds.length < config.maxFiles

  function revokeActivePreviewUrl() {
    if (previewUrlRef.current) {
      revokeFilePreviewUrl(previewUrlRef.current)
      previewUrlRef.current = null
    }
  }

  useEffect(() => () => revokeActivePreviewUrl(), [])

  const registerMetadata = useCallback((id: string, metadata: FileMetadata) => {
    setUploadedFiles((current) => (current[id] ? current : { ...current, [id]: metadata }))
  }, [])

  const previewableIds = useMemo(
    () => fileIds.filter((id) => {
      if (id.startsWith(PENDING_FILE_PREFIX)) {
        const staged = pendingFiles[id]
        return Boolean(staged && (staged.type === 'application/pdf' || staged.type.startsWith('image/')))
      }
      const meta = uploadedFiles[id]
      return Boolean(meta && (meta.detectedMimeType === 'application/pdf' || meta.detectedMimeType.startsWith('image/')))
    }),
    [fileIds, pendingFiles, uploadedFiles],
  )

  async function openPreviewForId(targetId: string, overrideMeta?: FileMetadata) {
    revokeActivePreviewUrl()
    const staged = targetId.startsWith(PENDING_FILE_PREFIX) ? pendingFiles[targetId] : undefined
    if (staged) {
      const nextUrl = URL.createObjectURL(staged)
      previewUrlRef.current = nextUrl
      setPreviewState({
        fileId: targetId,
        url: nextUrl,
        fileName: staged.name,
        mimeType: staged.type,
        fileSize: humanFileSize(staged.size),
        isLoading: false,
      })
      return
    }

    const meta = overrideMeta ?? uploadedFiles[targetId]
    setPreviewState({
      fileId: targetId,
      url: null,
      fileName: meta?.originalName ?? 'Đang tải...',
      mimeType: meta?.detectedMimeType ?? 'image/png',
      fileSize: meta ? humanFileSize(meta.sizeBytes) : undefined,
      isLoading: true,
    })

    try {
      const [resolvedMeta, blobUrl] = await Promise.all([
        meta ? Promise.resolve(meta) : getFileMetadata(targetId),
        createFilePreviewUrl(targetId),
      ])
      if (!meta) registerMetadata(targetId, resolvedMeta)
      revokeActivePreviewUrl()
      previewUrlRef.current = blobUrl
      setPreviewState({
        fileId: targetId,
        url: blobUrl,
        fileName: resolvedMeta.originalName,
        mimeType: resolvedMeta.detectedMimeType,
        fileSize: humanFileSize(resolvedMeta.sizeBytes),
        isLoading: false,
      })
    } catch (error) {
      setPreviewState((current) => (current && current.fileId === targetId
        ? { ...current, isLoading: false, error: error instanceof Error ? error.message : 'Không thể tải xem trước tệp.' }
        : current))
    }
  }

  function closePreview() {
    revokeActivePreviewUrl()
    setPreviewState(null)
  }

  function downloadActivePreview() {
    if (!previewState) return
    const staged = previewState.fileId.startsWith(PENDING_FILE_PREFIX) ? pendingFiles[previewState.fileId] : undefined
    if (staged) {
      const url = URL.createObjectURL(staged)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = staged.name
      anchor.click()
      URL.revokeObjectURL(url)
      return
    }
    void downloadFile(previewState.fileId, previewState.fileName)
  }

  async function selectFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    onBlur()
    if (mode !== 'edit' || selected.length === 0) return
    if (fileIds.length + selected.length > config.maxFiles) {
      setUploadError(`Chỉ được tải tối đa ${config.maxFiles} tệp.`)
      return
    }
    const allowedMimeTypes = config.allowedMimeTypes.map(normalizeMimeType)
    const invalidType = selected.find((file) => !allowedMimeTypes.includes(normalizeMimeType(file.type)))
    if (invalidType) {
      setUploadError(`Tệp ${invalidType.name} không đúng định dạng được cho phép.`)
      return
    }
    const oversized = selected.find((file) => file.size > config.maxFileSizeBytes)
    if (oversized) {
      setUploadError(`Tệp ${oversized.name} vượt quá ${humanFileSize(config.maxFileSizeBytes)}.`)
      return
    }

    setUploadError('')
    if (!requestId) {
      for (const file of selected) {
        const tempId = `${PENDING_FILE_PREFIX}${crypto.randomUUID()}`
        onStagePendingFile(tempId, file)
        onChange((current: unknown) => config.multiple ? [...dynamicFileIds(current), tempId] : tempId)
      }
      return
    }
    const finish = onBeginFileOperation?.()
    try {
      for (const [index, file] of selected.entries()) {
        setUploadState({ fileName: file.name, progress: Math.round((index / selected.length) * 100) })
        const metadata = await uploadRequestFile(requestId, file, field.key, (fileProgress) => {
          setUploadState({ fileName: file.name, progress: Math.round(((index + fileProgress / 100) / selected.length) * 100) })
        })
        setUploadedFiles((current) => ({ ...current, [metadata.id]: metadata }))
        onChange((current: unknown) => config.multiple ? [...dynamicFileIds(current), metadata.id] : metadata.id)
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Không thể tải tệp lên. Vui lòng thử lại.')
    } finally {
      setUploadState(null)
      finish?.()
    }
  }

  function removeValue(fileId: string) {
    if (previewState?.fileId === fileId) closePreview()
    if (fileId.startsWith(PENDING_FILE_PREFIX)) {
      onUnstagePendingFile(fileId)
    }
    onChange((current: unknown) => config.multiple ? dynamicFileIds(current).filter((id) => id !== fileId) : undefined)
  }

  const activePreviewIndex = previewState ? previewableIds.indexOf(previewState.fileId) : -1
  const canGoPrev = activePreviewIndex > 0
  const canGoNext = activePreviewIndex >= 0 && activePreviewIndex < previewableIds.length - 1

  return (
    <div className="dynamic-file-field" aria-describedby={errorId}>
      {fileIds.length > 0 && <div className="dynamic-file-list">{fileIds.map((fileId) => (
        <DynamicFileItem
          fileId={fileId}
          initialMetadata={uploadedFiles[fileId]}
          stagedFile={pendingFiles[fileId]}
          canDelete={mode === 'edit' && (allowDelete || fileId.startsWith(PENDING_FILE_PREFIX)) && (Boolean(requestId) || fileId.startsWith(PENDING_FILE_PREFIX))}
          key={fileId}
          onMetadataLoaded={(metadata) => registerMetadata(fileId, metadata)}
          onPreview={(metadata) => void openPreviewForId(fileId, metadata)}
          onDeleted={() => removeValue(fileId)}
          onFileRemoved={onFileRemoved}
          onBeginFileOperation={onBeginFileOperation}
        />
      ))}</div>}
      {mode !== 'readonly' && (
        <div className="dynamic-file-upload">
          <label className={`secondary-button dynamic-file-picker${canUpload ? '' : ' is-disabled'}`}>
            <span>{field.placeholder?.trim() || defaultFieldPlaceholder('FILE')}</span>
            <input type="file" aria-label={`Chọn tệp cho ${field.label}`} aria-required={field.required} accept={config.allowedMimeTypes.join(',')} multiple={config.multiple} disabled={!canUpload || Boolean(uploadState)} onChange={(event) => void selectFiles(event)} />
          </label>
          <span className="dynamic-file-policy">Tối đa {config.maxFiles} tệp, {humanFileSize(config.maxFileSizeBytes)}/tệp</span>
        </div>
      )}
      {uploadState && <div className="dynamic-upload-progress" aria-live="polite"><div><span>{uploadState.fileName}</span><strong>{uploadState.progress}%</strong></div><progress max={100} value={uploadState.progress} /></div>}
      {uploadError && <small className="dynamic-form-error" role="alert">{uploadError}</small>}
      {fileIds.length === 0 && mode === 'readonly' && <p className="dynamic-readonly-value is-empty">Chưa có tệp đính kèm</p>}
      {previewState && (
        <FilePreviewDialog
          key={previewState.fileId}
          fileName={previewState.fileName}
          mimeType={previewState.mimeType}
          url={previewState.url}
          isLoading={previewState.isLoading}
          error={previewState.error}
          fileSize={previewState.fileSize}
          currentIndex={activePreviewIndex >= 0 ? activePreviewIndex + 1 : undefined}
          totalCount={previewableIds.length > 1 ? previewableIds.length : undefined}
          onPrev={canGoPrev ? () => void openPreviewForId(previewableIds[activePreviewIndex - 1]) : undefined}
          onNext={canGoNext ? () => void openPreviewForId(previewableIds[activePreviewIndex + 1]) : undefined}
          onDownload={downloadActivePreview}
          onClose={closePreview}
        />
      )}
    </div>
  )
}

function DynamicFileItem({
  fileId,
  initialMetadata,
  stagedFile,
  canDelete,
  onMetadataLoaded,
  onPreview,
  onDeleted,
  onFileRemoved,
  onBeginFileOperation,
}: {
  fileId: string
  initialMetadata?: FileMetadata
  stagedFile?: File
  canDelete: boolean
  onMetadataLoaded: (metadata: FileMetadata) => void
  onPreview: (metadata?: FileMetadata) => void
  onDeleted: () => void
  onFileRemoved?: (previousVersion: number, version: number) => void
  onBeginFileOperation?: () => () => void
}) {
  const [state, setState] = useState<{ metadata?: FileMetadata; error?: string }>(() => initialMetadata ? { metadata: initialMetadata } : {})
  const [activeAction, setActiveAction] = useState<'download' | 'delete' | null>(null)
  const isPending = fileId.startsWith(PENDING_FILE_PREFIX)

  function load() {
    if (isPending) return
    setState({})
    void getFileMetadata(fileId)
      .then((metadata) => {
        setState({ metadata })
        onMetadataLoaded(metadata)
      })
      .catch((error) => setState({ error: error instanceof Error ? error.message : 'Không thể tải thông tin tệp.' }))
  }

  useEffect(() => {
    if (isPending || initialMetadata) return
    let current = true
    void getFileMetadata(fileId)
      .then((metadata) => {
        if (!current) return
        setState({ metadata })
        onMetadataLoaded(metadata)
      })
      .catch((error) => { if (current) setState({ error: error instanceof Error ? error.message : 'Không thể tải thông tin tệp.' }) })
    return () => { current = false }
  }, [fileId, initialMetadata, isPending, onMetadataLoaded])

  if (isPending && stagedFile) {
    const previewable = stagedFile.type === 'application/pdf' || stagedFile.type.startsWith('image/')
    return (
      <div className="dynamic-file-item">
        <div className="dynamic-file-information"><strong>{stagedFile.name}</strong><span>{humanFileSize(stagedFile.size)}</span></div>
        <div className="dynamic-file-actions">
          {previewable && (
            <button type="button" onClick={() => onPreview()}>Xem</button>
          )}
          <button
            type="button"
            onClick={() => {
              const url = URL.createObjectURL(stagedFile)
              const anchor = document.createElement('a')
              anchor.href = url
              anchor.download = stagedFile.name
              anchor.click()
              URL.revokeObjectURL(url)
            }}
          >
            Tải xuống
          </button>
          {canDelete && <button className="is-danger" type="button" onClick={onDeleted}>Xóa</button>}
        </div>
      </div>
    )
  }

  const metadata = initialMetadata ?? state.metadata
  async function run(action: 'download' | 'delete') {
    if (!metadata) return
    const finish = action === 'delete' ? onBeginFileOperation?.() : undefined
    setActiveAction(action)
    setState((current) => ({ ...current, error: undefined }))
    try {
      if (action === 'download') {
        await downloadFile(fileId, metadata.originalName)
      } else {
        const result = await deleteFile(fileId)
        if (result.previousVersion !== undefined && result.version !== undefined) {
          onFileRemoved?.(result.previousVersion, result.version)
        }
        onDeleted()
      }
    } catch (error) {
      setState((current) => ({ ...current, error: error instanceof Error ? error.message : 'Không thể xử lý tệp.' }))
    } finally {
      setActiveAction(null)
      finish?.()
    }
  }

  if (!metadata && !state.error) return <div className="dynamic-file-item is-loading" aria-live="polite"><span className="dynamic-file-skeleton" /><span>Đang tải thông tin tệp...</span></div>
  if (!metadata) return <div className="dynamic-file-item has-error"><span>{state.error}</span><button type="button" onClick={load}>Thử lại</button></div>
  const previewable = metadata.detectedMimeType === 'application/pdf' || metadata.detectedMimeType.startsWith('image/')
  return (
    <div className="dynamic-file-item">
      <div className="dynamic-file-information"><strong>{metadata.originalName}</strong><span>{humanFileSize(metadata.sizeBytes)}</span></div>
      <div className="dynamic-file-actions">
        {previewable && <button type="button" disabled={activeAction !== null} onClick={() => onPreview(metadata)}>Xem</button>}
        <button type="button" disabled={activeAction !== null} onClick={() => void run('download')}>{activeAction === 'download' ? 'Đang tải...' : 'Tải xuống'}</button>
        {canDelete && <button className="is-danger" type="button" disabled={activeAction !== null} onClick={() => void run('delete')}>{activeAction === 'delete' ? 'Đang xóa...' : 'Xóa'}</button>}
      </div>
      {state.error && <small className="dynamic-form-error" role="alert">{state.error}</small>}
    </div>
  )
}

function DynamicFormLoading() {
  return <section className="dynamic-form-state" aria-live="polite"><span className="dynamic-form-state-bar" /><span className="dynamic-form-state-bar is-short" /><span className="dynamic-form-state-bar" /><p>Đang tải biểu mẫu...</p></section>
}

function DynamicFormEmpty() {
  return <section className="dynamic-form-state"><strong>Biểu mẫu chưa có trường dữ liệu.</strong><p>Không có nội dung để hiển thị.</p></section>
}

function DynamicFormError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <section className="dynamic-form-state is-error" role="alert"><strong>Không thể tải biểu mẫu</strong><p>{message}</p>{onRetry && <button className="secondary-button" type="button" onClick={onRetry}>Tải lại</button>}</section>
}

function layoutSpan(field: FormField): number {
  if (field.type === 'TABLE' || field.type === 'SECTION') return 12
  const layout = field.layout ?? {}
  if (layout.fullWidth === true || layout.width === 'full') return 12
  if (layout.width === 'half') return 6
  if (layout.width === 'third') return 4
  if (layout.width === 'quarter') return 3
  const requested = typeof layout.columnSpan === 'number' ? layout.columnSpan : layout.colSpan
  if (typeof requested === 'number' && Number.isFinite(requested)) return Math.min(12, Math.max(1, Math.round(requested)))
  return 12
}

function optionLabel(field: FormField, value: unknown): string {
  return field.options?.find((option) => option.value === value)?.label ?? String(value)
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function normalizeMimeType(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (normalized === 'application/x-pdf') return 'application/pdf'
  if (normalized === 'image/jpg' || normalized === 'image/pjpeg') return 'image/jpeg'
  return normalized
}
