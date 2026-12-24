import { useAuditHistory } from '../../hooks/useAuditHistory'
import { AuditHistoryFeedback } from '../ui/AuditHistoryFeedback'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { ApiError } from '../../services/api-client'
import {
  createFormGroup,
  deleteFormGroup,
  getFormGroup,
  getFormGroupAuditLogs,
  updateFormGroup,
} from '../../services/form-definitions.service'
import { auditChangeDetails as buildAuditChangeDetails, auditValue, formatAuditSentence } from '../../utils/audit-display'
import { formatDateTime as dateTime } from '../../utils/formatters'
import { ErrorState, LoadingState, PermissionDeniedState } from '../DataStates'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { FilterSelect } from '../ui/FilterSelect'
import { ActiveStatusBadge } from '../ui/MasterDataStatusBadge'
import { SurfaceCard } from '../ui/SurfaceCard'
import { UppercaseCodeInput } from '../ui/UppercaseCodeInput'
import { FormGroupFormsSection } from './FormGroupFormsSection'

interface FormGroupFormProps {
  formGroupId?: string
  currentUserId?: string
  onBack: () => void
  onSaved: () => void
  onDeleted?: () => void
  onOpenForm?: (id: string) => void
  canUpdate?: boolean
  canDelete?: boolean
}

interface GroupFormValues {
  code: string
  name: string
  description: string
  isActive: boolean
}

type GroupField = 'code' | 'name'
type FieldErrors = Partial<Record<GroupField, string>>

const initialForm: GroupFormValues = { code: '', name: '', description: '', isActive: true }

function validate(form: GroupFormValues): FieldErrors {
  const errors: FieldErrors = {}
  if (!form.code.trim()) errors.code = 'Mã nhóm biểu mẫu là bắt buộc.'
  else if (!/^[A-Z][A-Z0-9_]*$/.test(form.code.trim().toUpperCase())) errors.code = 'Mã chỉ gồm A-Z, 0-9, gạch dưới và bắt đầu bằng chữ cái.'
  else if (form.code.trim().length > 80) errors.code = 'Mã nhóm biểu mẫu không được vượt quá 80 ký tự.'
  if (!form.name.trim()) errors.name = 'Tên nhóm biểu mẫu là bắt buộc.'
  else if (form.name.trim().length > 160) errors.name = 'Tên nhóm biểu mẫu không được vượt quá 160 ký tự.'
  return errors
}

function auditChangeDetails(log: Awaited<ReturnType<typeof getFormGroupAuditLogs>>[number]): string[] {
  return buildAuditChangeDetails(log.changes, [
    { key: 'code', label: 'Mã nhóm' },
    { key: 'name', label: 'Tên nhóm' },
    { key: 'description', label: 'Mô tả', format: (value) => value === undefined || value === null || value === '' ? 'Trống' : auditValue(value) },
    { key: 'isActive', label: 'Trạng thái', format: (value) => value === true ? 'Hoạt động' : value === false ? 'Ngưng hoạt động' : auditValue(value) },
  ])
}

export function FormGroupForm({
  formGroupId,
  currentUserId = '',
  onBack,
  onSaved,
  onDeleted,
  onOpenForm,
  canUpdate = false,
  canDelete = false,
}: FormGroupFormProps) {
  const isEdit = Boolean(formGroupId)
  const [form, setForm] = useState<GroupFormValues>(initialForm)
  const [original, setOriginal] = useState<GroupFormValues>(initialForm)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [touched, setTouched] = useState<Partial<Record<GroupField, boolean>>>({})
  const [isEditing, setIsEditing] = useState(!isEdit)
  const [isInfoCollapsed, setIsInfoCollapsed] = useState(false)
  const [isLoading, setIsLoading] = useState(isEdit)
  const [hasLoadError, setHasLoadError] = useState(false)
  const [loadStatus, setLoadStatus] = useState<number | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [errorToast, setErrorToast] = useState('')
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false)
  const [pendingFormId, setPendingFormId] = useState<string | null>(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const { logs: auditLogs, isLoading: auditLoading, error: auditError, forbidden: auditForbidden, reload: reloadAudit } = useAuditHistory(formGroupId, getFormGroupAuditLogs)
  const [visibleLogs, setVisibleLogs] = useState(5)
  const codeInputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)

  const canModifyGroup = canUpdate
  const canDeleteGroup = canDelete

  const validation = useMemo(() => validate(form), [form])
  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(original), [form, original])

  const load = useCallback(async () => {
    if (!formGroupId) return
    setIsLoading(true)
    try {
      const record = await getFormGroup(formGroupId)
      const next: GroupFormValues = {
        code: record.code,
        name: record.name,
        description: record.description ?? '',
        isActive: record.isActive,
      }
      setForm(next)
      setOriginal(next)
      setVisibleLogs(5)
      setIsInfoCollapsed(false)
      setHasLoadError(false)
      setLoadStatus(null)
    } catch (error) {
      setHasLoadError(true)
      setLoadStatus(error instanceof ApiError ? error.status : null)
    } finally {
      setIsLoading(false)
    }
  }, [formGroupId])

  // Initial server synchronization for form group detail mode.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { if (isEdit) void load() }, [isEdit, load])
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: isEditing && isDirty }))
    return () => { window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: false })) }
  }, [isDirty, isEditing])
  useEffect(() => {
    if (!errorToast) return
    const timeoutId = window.setTimeout(() => setErrorToast(''), 4000)
    return () => window.clearTimeout(timeoutId)
  }, [errorToast])

  function updateText(field: GroupField, value: string) {
    const next = { ...form, [field]: field === 'code' ? value.toUpperCase() : value }
    setForm(next)
    setErrorToast('')
    if (touched[field]) setErrors((current) => ({ ...current, [field]: validate(next)[field] }))
  }

  function blurField(field: GroupField) {
    setTouched((current) => ({ ...current, [field]: true }))
    setErrors((current) => ({ ...current, [field]: validation[field] }))
  }

  function cancelEditing() {
    if (!isEdit) {
      requestBack()
      return
    }
    setForm(original)
    setErrors({})
    setTouched({})
    setErrorToast('')
    setIsEditing(false)
  }

  function requestBack() {
    setPendingFormId(null)
    if (isEditing && isDirty) setShowLeaveConfirm(true)
    else onBack()
  }

  function openForm(id: string) {
    if (onOpenForm) onOpenForm(id)
    else window.location.assign(`/form-builder/${encodeURIComponent(id)}`)
  }

  function requestOpenForm(id: string) {
    if (isEditing && isDirty) {
      setPendingFormId(id)
      setShowLeaveConfirm(true)
    } else openForm(id)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isEdit && !canModifyGroup) return
    const nextErrors = validate(form)
    setTouched({ code: true, name: true })
    setErrors(nextErrors)
    setErrorToast('')
    const hasErrors = Object.keys(nextErrors).length > 0
    if (hasErrors) {
      setIsInfoCollapsed(false)
      setErrorToast('Vui lòng nhập đầy đủ các thông tin bắt buộc.')
      window.requestAnimationFrame(() => {
        const target = nextErrors.code ? codeInputRef.current : nameInputRef.current
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        target?.focus()
      })
      return
    }
    if (isSaving) return

    setIsSaving(true)
    try {
      const payload = {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        description: form.description.trim(),
        isActive: form.isActive,
      }
      if (isEdit && formGroupId) {
        const updated = await updateFormGroup(formGroupId, payload)
        const next: GroupFormValues = {
          code: updated.code,
          name: updated.name,
          description: updated.description ?? '',
          isActive: updated.isActive,
        }
        setForm(next)
        setOriginal(next)
        setIsEditing(false)
        await reloadAudit()
        setVisibleLogs(5)
        onSaved()
      } else {
        await createFormGroup(payload)
        onSaved()
      }
    } catch (error) {
      if (error instanceof ApiError && (error.field === 'name' || error.field === 'code')) {
        const field = error.field as GroupField
        setTouched((current) => ({ ...current, [field]: true }))
        setErrors((current) => ({ ...current, [field]: error.message }))
        setErrorToast(error.message)
      } else {
        setErrorToast(error instanceof Error ? error.message : 'Không thể lưu nhóm biểu mẫu. Vui lòng thử lại.')
      }
    } finally {
      setIsSaving(false)
    }
  }

  async function removeGroup() {
    if (!formGroupId || !canDeleteGroup) return
    setIsSaving(true)
    try {
      await deleteFormGroup(formGroupId)
      if (onDeleted) onDeleted()
      else onSaved()
    } catch (error) {
      setShowDeleteConfirm(false)
      setErrorToast(error instanceof Error ? error.message : 'Không thể xóa nhóm biểu mẫu. Vui lòng thử lại.')
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) return <LoadingState />
  if (hasLoadError && loadStatus === 404) return <section className="data-state" role="status">
    <h2>Không tìm thấy nhóm biểu mẫu</h2>
    <p>Nhóm biểu mẫu không tồn tại hoặc đã bị xóa.</p>
    <button className="secondary-button" type="button" onClick={onBack}>Quay lại danh sách nhóm</button>
  </section>
  if (hasLoadError && loadStatus === 403) return <PermissionDeniedState />
  if (hasLoadError) return <ErrorState onRetry={() => void load()} />

  const statusOptions = [
    { value: 'true', label: 'Hoạt động' },
    { value: 'false', label: 'Ngưng hoạt động' },
  ]
  const title = isEdit ? original.name : 'Tạo nhóm biểu mẫu'
  const breadcrumbLabel = isEdit ? original.name : 'Tạo nhóm biểu mẫu'

  const actions = isEdit
    ? isEditing
      ? (
        <>
          <button className="secondary-button compact-button" type="button" disabled={isSaving} onClick={cancelEditing}>Hủy</button>
          <button className="primary-button compact-button" type="submit" form="form-group-form" disabled={!isDirty || isSaving}>
            {isSaving ? 'Đang lưu...' : 'Lưu thay đổi'}
          </button>
        </>
      )
      : (
        <>
          <button className="secondary-button compact-button" type="button" onClick={requestBack} disabled={isSaving}>← Quay lại</button>
          {canUpdate && (
            <button
              className="secondary-button compact-button"
              type="button"
              onClick={() => { setIsInfoCollapsed(false); setIsEditing(true) }}
              disabled={isSaving}
            >
              Chỉnh sửa
            </button>
          )}
          {canDelete && (
            <button
              className="danger-outline-button compact-button"
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              disabled={isSaving}
            >
              Xóa
            </button>
          )}
        </>
      )
    : (
      <>
        <button className="secondary-button compact-button" type="button" onClick={requestBack} disabled={isSaving}>Hủy</button>
        <button className="primary-button compact-button" type="submit" form="form-group-form" disabled={isSaving}>
          {isSaving ? 'Đang lưu...' : 'Lưu'}
        </button>
      </>
    )

  return (
    <>
      <nav className="detail-breadcrumb" aria-label="Điều hướng nhóm biểu mẫu">
        <button className="breadcrumb-link" type="button" onClick={requestBack}>Nhóm biểu mẫu</button>
        <span aria-hidden="true">/</span>
        <strong>{breadcrumbLabel}</strong>
      </nav>

      <section className="department-detail-summary job-title-detail-summary">
        <div className="department-detail-summary-main">
          <h1>{title}</h1>
        </div>
        <div className="department-detail-actions">{actions}</div>
      </section>

      <SurfaceCard className={isEdit ? 'department-info-card job-title-form-card' : 'job-title-form-card'}>
        <div className={isEdit ? `department-info-heading${isInfoCollapsed ? ' is-collapsed' : ''}` : 'job-title-form-heading'}>
          <h2>Thông tin nhóm biểu mẫu</h2>
          {isEdit && <button
            className="department-card-toggle"
            type="button"
            aria-expanded={!isInfoCollapsed}
            aria-controls="form-group-info-content"
            disabled={isSaving}
            onClick={() => setIsInfoCollapsed((current) => !current)}
          >
            {isInfoCollapsed ? 'Mở rộng' : 'Thu gọn'}
            {isInfoCollapsed ? <ChevronDown size={15} strokeWidth={1.8} aria-hidden="true" /> : <ChevronUp size={15} strokeWidth={1.8} aria-hidden="true" />}
          </button>}
        </div>
        <div id="form-group-info-content" hidden={isInfoCollapsed}>
        <form id="form-group-form" className={isEdit ? 'job-title-form job-title-detail-form form-group-page-form' : 'job-title-form form-group-page-form'} onSubmit={(event) => void submit(event)} noValidate>
          {isEdit && !isEditing ? (
            <>
              <div className="job-title-detail-grid">
                <div><span>Mã nhóm</span><strong>{original.code}</strong></div>
                <div><span>Tên nhóm</span><strong>{original.name}</strong></div>
                <div className="job-title-status-field"><span>Trạng thái</span><ActiveStatusBadge isActive={original.isActive} /></div>
              </div>
              <div className="form-group-detail-description">
                <span>Mô tả</span>
                <p>{original.description || '—'}</p>
              </div>
            </>
          ) : (
            <>
              <label className="job-title-form-field">
                <span className="required-field-label">Mã nhóm</span>
                <UppercaseCodeInput
                  ref={codeInputRef}
                  value={form.code}
                  disabled={isSaving}
                  maxLength={80}
                  placeholder="VD: NHAN_SU"
                  onValueChange={(value) => updateText('code', value)}
                  onBlur={() => blurField('code')}
                  aria-invalid={Boolean(touched.code && errors.code)}
                />
                {touched.code && errors.code && <small className="job-title-form-error">{errors.code}</small>}
              </label>
              <label className="job-title-form-field">
                <span className="required-field-label">Tên nhóm</span>
                <input
                  ref={nameInputRef}
                  value={form.name}
                  disabled={isSaving}
                  maxLength={160}
                  placeholder="VD: Nhân sự"
                  onChange={(event) => updateText('name', event.target.value)}
                  onBlur={() => blurField('name')}
                  aria-invalid={Boolean(touched.name && errors.name)}
                />
                {touched.name && errors.name && <small className="job-title-form-error">{errors.name}</small>}
              </label>
              <div className="job-title-form-field job-title-status-field">
                <span>Trạng thái</span>
                <FilterSelect
                  ariaLabel="Trạng thái nhóm biểu mẫu"
                  value={String(form.isActive)}
                  options={statusOptions}
                  onChange={(value) => {
                    setForm((current) => ({ ...current, isActive: value === 'true' }))
                    setErrorToast('')
                  }}
                  disabled={isSaving}
                />
              </div>
              <label className="job-title-form-field form-group-page-description-field">
                <span>Mô tả</span>
                <textarea
                  value={form.description}
                  disabled={isSaving}
                  rows={3}
                  maxLength={1000}
                  placeholder="Mô tả ngắn mục đích sử dụng của nhóm biểu mẫu..."
                  onChange={(event) => {
                    setForm((current) => ({ ...current, description: event.target.value }))
                    setErrorToast('')
                  }}
                />
              </label>
            </>
          )}
        </form>
        </div>
      </SurfaceCard>

      {formGroupId && <FormGroupFormsSection key={formGroupId} groupId={formGroupId} onOpen={requestOpenForm} />}

      {isEdit && !auditForbidden && (
        <section className="employee-activity-section job-title-audit-section">
          <div className="employee-activity-heading"><div><h2>Lịch sử</h2></div></div>
          <SurfaceCard className="employee-activity-card">
            {auditLoading || auditError ? (
              <AuditHistoryFeedback isLoading={auditLoading} error={auditError} onRetry={() => void reloadAudit()} />
            ) : auditLogs.length === 0 ? (
              <p className="employee-activity-empty">Chưa có lịch sử thay đổi</p>
            ) : (
              <>
                <div className="employee-activity-list">
                  {auditLogs.slice(0, visibleLogs).map((log) => {
                    const changeDetails = auditChangeDetails(log)
                    return (
                      <article className="activity-log-row" key={log._id ?? log.id ?? `${log.occurredAt}-${log.action}`}>
                        <div>
                          <strong>
                            {formatAuditSentence({
                              action: log.action,
                            metadata: log.metadata,
                              actor: log.actor,
                              currentUserId,
                              resourceType: 'FORM_GROUP',
                              resourceName: original.name,
                            })}
                          </strong>
                          {changeDetails.length > 0 && <p>Thay đổi: {changeDetails.join(' · ')}</p>}
                        </div>
                        <time>{dateTime(log.occurredAt)}</time>
                      </article>
                    )
                  })}
                </div>
                {visibleLogs < auditLogs.length && (
                  <div className="employee-activity-more">
                    <button className="secondary-button" type="button" onClick={() => setVisibleLogs((count) => count + 5)}>
                      Xem thêm
                    </button>
                  </div>
                )}
              </>
            )}
          </SurfaceCard>
        </section>
      )}

      {showDeleteConfirm && (
        <ConfirmDialog
          title="Xóa nhóm biểu mẫu"
          description={`Bạn có chắc chắn muốn xóa nhóm ${original.name}?`}
          confirmLabel="Xóa"
          confirmingLabel="Đang xóa..."
          tone="danger"
          onCancel={() => setShowDeleteConfirm(false)}
          onConfirm={() => void removeGroup()}
          isConfirming={isSaving}
          compact
        />
      )}
      {errorToast && <div className="toast-message toast-error" role="alert">{errorToast}</div>}
      {showLeaveConfirm && (
        <ConfirmDialog
          title="Chưa lưu thay đổi"
          description="Thông tin nhóm biểu mẫu đang chỉnh sửa chưa được lưu. Bạn có chắc chắn muốn rời khỏi trang?"
          confirmLabel="Rời khỏi trang"
          variant="discard-changes"
          onCancel={() => setShowLeaveConfirm(false)}
          onConfirm={() => { if (pendingFormId) openForm(pendingFormId); else onBack() }}
        />
      )}
    </>
  )
}
