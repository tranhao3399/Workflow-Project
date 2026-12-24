import { useAuditHistory } from '../hooks/useAuditHistory'
import { AuditHistoryFeedback } from './ui/AuditHistoryFeedback'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../services/api-client'
import { createJobTitleFromApi, deleteJobTitleFromApi, getJobTitleAuditLogs, getJobTitleByIdFromApi, updateJobTitleFromApi } from '../services/master-data.service'
import type { JobTitleInput } from '../types/master-data'
import { auditChangeDetails as buildAuditChangeDetails, auditValue, formatAuditSentence } from '../utils/audit-display'
import { formatDateTime as dateTime } from '../utils/formatters'
import { ErrorState, LoadingState } from './DataStates'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { FilterSelect } from './ui/FilterSelect'
import { ActiveStatusBadge } from './ui/MasterDataStatusBadge'
import { SurfaceCard } from './ui/SurfaceCard'
import { UppercaseCodeInput } from './ui/UppercaseCodeInput'

interface JobTitleFormProps {
  jobTitleId?: string
  currentUserId?: string
  onBack: () => void
  onSaved: () => void
  onDeleted?: () => void
  canUpdateJobTitle?: boolean
  canDeleteJobTitle?: boolean
}

type JobTitleField = 'name' | 'code'
type FieldErrors = Partial<Record<JobTitleField, string>>

const initialForm: JobTitleInput = { name: '', code: '', isActive: true }

function validate(form: JobTitleInput): FieldErrors {
  const errors: FieldErrors = {}
  if (!form.name.trim()) errors.name = 'Tên chức danh là bắt buộc.'
  else if (form.name.trim().length > 120) errors.name = 'Tên chức danh không được vượt quá 120 ký tự.'

  if (!form.code.trim()) errors.code = 'Mã chức danh là bắt buộc.'
  else if (!/^[A-Z0-9_]+$/.test(form.code.trim())) errors.code = 'Mã chỉ gồm chữ in hoa, số và dấu gạch dưới.'
  else if (form.code.trim().length > 40) errors.code = 'Mã chức danh không được vượt quá 40 ký tự.'
  return errors
}

function auditChangeDetails(log: Awaited<ReturnType<typeof getJobTitleAuditLogs>>[number]): string[] {
  return buildAuditChangeDetails(log.changes, [
    { key: 'code', label: 'Mã chức danh' },
    { key: 'name', label: 'Tên chức danh' },
    { key: 'isActive', label: 'Trạng thái', format: (value) => value === true ? 'Hoạt động' : value === false ? 'Ngưng hoạt động' : auditValue(value) },
  ])
}

export function JobTitleForm({ jobTitleId, currentUserId = '', onBack, onSaved, onDeleted, canUpdateJobTitle = false, canDeleteJobTitle = false }: JobTitleFormProps) {
  const isEdit = Boolean(jobTitleId)
  const [form, setForm] = useState<JobTitleInput>(initialForm)
  const [original, setOriginal] = useState<JobTitleInput>(initialForm)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [touched, setTouched] = useState<Partial<Record<JobTitleField, boolean>>>({})
  const [isEditing, setIsEditing] = useState(!isEdit)
  const [isLoading, setIsLoading] = useState(isEdit)
  const [hasLoadError, setHasLoadError] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [validationToast, setValidationToast] = useState('')
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const { logs: auditLogs, isLoading: auditLoading, error: auditError, forbidden: auditForbidden, reload: reloadAudit } = useAuditHistory(jobTitleId, getJobTitleAuditLogs)
  const [visibleLogs, setVisibleLogs] = useState(5)
  const codeInputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)

  const validation = useMemo(() => validate(form), [form])
  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(original), [form, original])

  async function load() {
    if (!jobTitleId) return
    setIsLoading(true)
    try {
      const record = await getJobTitleByIdFromApi(jobTitleId)
      const next = { name: record.name, code: record.code, isActive: record.isActive }
      setForm(next)
      setOriginal(next)
      setVisibleLogs(5)
      setHasLoadError(false)
    } catch {
      setHasLoadError(true)
    } finally {
      setIsLoading(false)
    }
  }

  // Reload detail state when the route identity changes.
  // oxlint-disable-next-line react/set-state-in-effect react-hooks/exhaustive-deps
  useEffect(() => { if (isEdit) void load() }, [isEdit, jobTitleId])
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: isEditing && isDirty }))
    return () => { window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: false })) }
  }, [isDirty, isEditing])
  useEffect(() => {
    if (!validationToast) return
    const timeoutId = window.setTimeout(() => setValidationToast(''), 4000)
    return () => window.clearTimeout(timeoutId)
  }, [validationToast])

  function updateText(field: JobTitleField, value: string) {
    const next = { ...form, [field]: field === 'code' ? value.toUpperCase() : value }
    setForm(next)
    setFormError('')
    if (touched[field]) setErrors((current) => ({ ...current, [field]: validate(next)[field] }))
  }

  function blurField(field: JobTitleField) {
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
    setFormError('')
    setIsEditing(false)
  }

  function requestBack() {
    if (isEditing && isDirty) setShowLeaveConfirm(true)
    else onBack()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isEdit && !canUpdateJobTitle) return
    const nextErrors = validate(form)
    setTouched({ name: true, code: true })
    setErrors(nextErrors)
    const hasErrors = Object.keys(nextErrors).length > 0
    setFormError(hasErrors ? 'Vui lòng nhập đầy đủ các thông tin bắt buộc.' : '')
    if (hasErrors) {
      setValidationToast('Vui lòng nhập đầy đủ các thông tin bắt buộc.')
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
      if (isEdit && jobTitleId) {
        await updateJobTitleFromApi(jobTitleId, {
          code: form.code,
          name: form.name,
          ...(form.isActive !== original.isActive ? { isActive: form.isActive } : {}),
        })
        const next = { ...form, code: form.code.trim().toUpperCase(), name: form.name.trim() }
        setForm(next)
        setOriginal(next)
        setIsEditing(false)
        await reloadAudit()
        setVisibleLogs(5)
      } else {
        await createJobTitleFromApi(form)
        onSaved()
      }
    } catch (error) {
      if (error instanceof ApiError && (error.field === 'name' || error.field === 'code')) {
        const field = error.field as JobTitleField
        setTouched((current) => ({ ...current, [field]: true }))
        setErrors((current) => ({ ...current, [field]: error.message }))
      } else {
        setFormError(error instanceof Error ? error.message : 'Không thể lưu chức danh. Vui lòng thử lại.')
      }
    } finally {
      setIsSaving(false)
    }
  }

  async function deleteJobTitle() {
    if (!jobTitleId || !canDeleteJobTitle) return
    setIsSaving(true)
    try {
      await deleteJobTitleFromApi(jobTitleId)
      if (onDeleted) onDeleted()
      else onSaved()
    } catch (error) {
      setShowDeleteConfirm(false)
      setValidationToast(error instanceof Error ? error.message : 'Không thể xóa chức danh. Vui lòng thử lại.')
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) return <LoadingState />
  if (hasLoadError) return <ErrorState onRetry={() => void load()} />

  const statusOptions = [{ value: 'true', label: 'Hoạt động' }, { value: 'false', label: 'Ngưng hoạt động' }]
  const title = isEdit ? original.name : 'Tạo chức danh'
  const breadcrumbLabel = isEdit ? original.name : 'Tạo chức danh'

  const actions = isEdit
    ? isEditing
      ? <><button className="secondary-button compact-button" type="button" disabled={isSaving} onClick={cancelEditing}>Hủy</button><button className="primary-button compact-button" type="submit" form="job-title-form" disabled={!isDirty || isSaving}>{isSaving ? 'Đang lưu...' : 'Lưu thay đổi'}</button></>
      : <><button className="secondary-button compact-button" type="button" onClick={requestBack} disabled={isSaving}>← Quay lại</button>{canUpdateJobTitle && <button className="secondary-button compact-button" type="button" onClick={() => setIsEditing(true)} disabled={isSaving}>Chỉnh sửa</button>}{canDeleteJobTitle && <button className="danger-outline-button compact-button" type="button" onClick={() => setShowDeleteConfirm(true)} disabled={isSaving}>Xóa</button>}</>
    : <><button className="secondary-button compact-button" type="button" onClick={requestBack} disabled={isSaving}>Hủy</button><button className="primary-button compact-button" type="submit" form="job-title-form" disabled={isSaving}>{isSaving ? 'Đang lưu...' : 'Lưu'}</button></>

  return <>
    <nav className="detail-breadcrumb" aria-label="Điều hướng chức danh"><button className="breadcrumb-link" type="button" onClick={requestBack}>Chức danh</button><span aria-hidden="true">/</span><strong>{breadcrumbLabel}</strong></nav>
    <section className="department-detail-summary job-title-detail-summary"><div className="department-detail-summary-main"><h1>{title}</h1></div><div className="department-detail-actions">{actions}</div></section>
    <SurfaceCard className={isEdit ? 'department-info-card job-title-form-card' : 'job-title-form-card'}>
      <div className={isEdit ? 'department-info-heading' : 'job-title-form-heading'}><h2>Thông tin chức danh</h2></div>
      <form id="job-title-form" className={isEdit ? 'job-title-form job-title-detail-form' : 'job-title-form'} onSubmit={(event) => void submit(event)} noValidate>
        {isEdit && !isEditing ? <div className="job-title-detail-grid"><div><span>Mã chức danh</span><strong>{original.code}</strong></div><div><span>Tên chức danh</span><strong>{original.name}</strong></div><div className="job-title-status-field"><span>Trạng thái</span><ActiveStatusBadge isActive={original.isActive} /></div></div> : <><label className="job-title-form-field"><span className="required-field-label">Mã chức danh</span><UppercaseCodeInput ref={codeInputRef} value={form.code} onValueChange={(value) => updateText('code', value)} onBlur={() => blurField('code')} aria-invalid={Boolean(touched.code && errors.code)} />{touched.code && errors.code && <small className="job-title-form-error">{errors.code}</small>}</label><label className="job-title-form-field"><span className="required-field-label">Tên chức danh</span><input ref={nameInputRef} value={form.name} onChange={(event) => updateText('name', event.target.value)} onBlur={() => blurField('name')} aria-invalid={Boolean(touched.name && errors.name)} />{touched.name && errors.name && <small className="job-title-form-error">{errors.name}</small>}</label><div className="job-title-form-field job-title-status-field"><span>Trạng thái</span><FilterSelect ariaLabel="Trạng thái chức danh" value={String(form.isActive)} options={statusOptions} onChange={(value) => { setForm((current) => ({ ...current, isActive: value === 'true' })); setFormError('') }} disabled={isSaving} /></div></>}
        {formError && <p className="job-title-form-server-error" role="alert">{formError}</p>}
      </form>
    </SurfaceCard>
    {isEdit && !auditForbidden && <section className="employee-activity-section job-title-audit-section"><div className="employee-activity-heading"><div><h2>Lịch sử</h2></div></div><SurfaceCard className="employee-activity-card">{auditLoading || auditError ? <AuditHistoryFeedback isLoading={auditLoading} error={auditError} onRetry={() => void reloadAudit()} /> : auditLogs.length === 0 ? <p className="employee-activity-empty">Chưa có lịch sử thay đổi</p> : <><div className="employee-activity-list">{auditLogs.slice(0, visibleLogs).map((log) => { const changeDetails = auditChangeDetails(log); return <article className="activity-log-row" key={log._id ?? log.id ?? `${log.occurredAt}-${log.action}`}><div><strong>{formatAuditSentence({ action: log.action, metadata: log.metadata, actor: log.actor, currentUserId, resourceType: 'POSITION', resourceName: original.name })}</strong>{changeDetails.length > 0 && <p>Thay đổi: {changeDetails.join(' · ')}</p>}</div><time>{dateTime(log.occurredAt)}</time></article> })}</div>{visibleLogs < auditLogs.length && <div className="employee-activity-more"><button className="secondary-button" type="button" onClick={() => setVisibleLogs((count) => count + 5)}>Xem thêm</button></div>}</>}</SurfaceCard></section>}
    {showDeleteConfirm && <ConfirmDialog title="Xóa chức danh" description="Bạn có chắc chắn muốn xóa chức danh này?" confirmLabel="Xóa" confirmingLabel="Đang xóa..." tone="danger" onCancel={() => setShowDeleteConfirm(false)} onConfirm={() => void deleteJobTitle()} isConfirming={isSaving} compact />}
    {validationToast && <div className="toast-message toast-error" role="alert">{validationToast}</div>}
      {showLeaveConfirm && <ConfirmDialog title="Chưa lưu thay đổi" description="Thông tin chức danh đang chỉnh sửa chưa được lưu. Bạn có chắc chắn muốn rời khỏi trang?" confirmLabel="Rời khỏi trang" variant="discard-changes" onCancel={() => setShowLeaveConfirm(false)} onConfirm={onBack} />}
  </>
}
