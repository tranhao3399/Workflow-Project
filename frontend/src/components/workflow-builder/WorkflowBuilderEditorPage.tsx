import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Trash2, X } from 'lucide-react'
import { ApiError } from '../../services/api-client'
import { publishDefinitionPackage } from '../../services/definition-packages.service'
import { listAllFormDefinitions } from '../../services/form-definitions.service'
import {
  cloneWorkflowDefinition,
  createWorkflowDefinition,
  deleteWorkflowDefinition,
  getWorkflowBuilderReferenceData,
  getWorkflowDefinition,
  getWorkflowFormOptions,
  type WorkflowFormOptions,
  revertWorkflowDefinitionToDraft,
  updateWorkflowDefinition,
  validateWorkflowDefinition,
} from '../../services/workflow-definitions.service'
import type { DefinitionPackagePublishMode, FormDefinition, WorkflowBuilderReferenceData, WorkflowDefinition, WorkflowGraphValidationError } from '../../types/workflow'
import { getDefinitionDraftConflict } from '../../utils/definition-draft'
import { workflowStatusLabel } from '../../utils/workflow-status'
import { isApiErrorCode } from '../../utils/api-errors'
import { DefinitionStatusBadge } from '../StatusBadge'
import { ErrorState, LoadingState } from '../DataStates'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { FilterSelect } from '../ui/FilterSelect'
import { SurfaceCard } from '../ui/SurfaceCard'
import { UppercaseCodeInput } from '../ui/UppercaseCodeInput'
import { defaultWorkflowBpmnXml, selectionKindTitle, type BpmnNodePatch, type BpmnNodeSelection } from './bpmn-workflow'
import { WorkflowGraphCanvas, type WorkflowGraphCanvasHandle } from './WorkflowGraphCanvas'
import { WorkflowPropertiesPanel } from './WorkflowPropertiesPanel'
import { DefinitionChangeHistory } from '../DefinitionChangeHistory'

interface WorkflowBuilderEditorPageProps {
  currentUserId?: string
  workflowDefinitionId?: string
  initialFormDefinitionId?: string
  canViewForms: boolean
  canCreate: boolean
  canUpdate: boolean
  canDeleteDraft: boolean
  canPublishWorkflow: boolean
  canPublishPackage: boolean
  onBack: () => void
  onOpen: (id: string, replace?: boolean) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

interface WorkflowDraft {
  code: string
  name: string
  description: string
  formDefinitionId: string
}

const emptyReferenceData: WorkflowBuilderReferenceData = { roles: [], positions: [], departments: [], employees: [], users: [] }

export function WorkflowBuilderEditorPage({ currentUserId, workflowDefinitionId, initialFormDefinitionId, canViewForms, canCreate, canUpdate, canDeleteDraft, canPublishWorkflow, canPublishPackage, onBack, onOpen, onNotify }: WorkflowBuilderEditorPageProps) {
  const canvasRef = useRef<WorkflowGraphCanvasHandle>(null)
  const validationSequence = useRef(0)
  const actionPending = useRef(false)
  const savePending = useRef(false)
  const [formOptions, setFormOptions] = useState<WorkflowFormOptions>({ forms: [] })
  const [existingDraft, setExistingDraft] = useState<ReturnType<typeof getDefinitionDraftConflict>>()
  const [definition, setDefinition] = useState<WorkflowDefinition | null>(null)
  const [draft, setDraft] = useState<WorkflowDraft>(() => initialDraft(initialFormDefinitionId))
  const [originalFingerprint, setOriginalFingerprint] = useState(() => fingerprint(initialDraft(initialFormDefinitionId)))
  const [canvasXml, setCanvasXml] = useState(defaultWorkflowBpmnXml)
  const [diagramDirty, setDiagramDirty] = useState(false)
  const [forms, setForms] = useState<FormDefinition[]>([])
  const [referenceData, setReferenceData] = useState<WorkflowBuilderReferenceData>(emptyReferenceData)
  const [selection, setSelection] = useState<BpmnNodeSelection | null>(null)
  const [isInfoCollapsed, setIsInfoCollapsed] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  const [isSaving, setIsSaving] = useState(false)
  const [isPublishing, setIsPublishing] = useState(false)
  const [isCloning, setIsCloning] = useState(false)
  const [isReverting, setIsReverting] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [confirmAction, setConfirmAction] = useState<'DELETE' | 'DELETE_NODE' | 'CLONE' | 'PUBLISH' | 'REVERT' | null>(null)
  const [serverIssues, setServerIssues] = useState<WorkflowGraphValidationError[]>([])
  const [focusedIssue, setFocusedIssue] = useState<{ issue: WorkflowGraphValidationError } | null>(null)
  const [touchedMetadata, setTouchedMetadata] = useState<{
    code?: boolean
    name?: boolean
    formDefinitionId?: boolean
  }>({})
  const [generalError, setGeneralError] = useState('')

  useEffect(() => {
    let current = true
    const load = async () => {
      try {
        const [availableForms, references, workflow, options] = await Promise.all([
          canViewForms
            ? listAllFormDefinitions({ sortBy: 'updatedAt', sortOrder: 'desc' }).catch(() => [])
            : Promise.resolve([]),
          getWorkflowBuilderReferenceData(),
          workflowDefinitionId ? getWorkflowDefinition(workflowDefinitionId) : Promise.resolve(null),
          getWorkflowFormOptions(workflowDefinitionId),
        ])
        if (!current) return
        setForms(availableForms)
        setFormOptions(options)
        setReferenceData(references)
        if (workflow) {
          if (!workflow.bpmnXml) throw new Error('Workflow này chưa có BPMN XML hợp lệ.')
          const next = toDraft(workflow)
          setDefinition(workflow)
          setDraft(next)
          setOriginalFingerprint(fingerprint(next))
          setCanvasXml(workflow.bpmnXml)
        } else {
          const next = initialDraft(options.forms.some((form) => form.id === initialFormDefinitionId) ? initialFormDefinitionId : undefined)
          setDefinition(null)
          setDraft(next)
          setOriginalFingerprint(fingerprint(next))
          setCanvasXml(defaultWorkflowBpmnXml)
        }
        setSelection(null)
        setDiagramDirty(false)
        setServerIssues([])
        setFocusedIssue(null)
        setTouchedMetadata({})
        setGeneralError('')
        setLoadError(false)
      } catch {
        if (current) setLoadError(true)
      } finally {
        if (current) setIsLoading(false)
      }
    }
    void load()
    return () => { current = false }
  }, [canViewForms, initialFormDefinitionId, reloadVersion, workflowDefinitionId])

  const isNew = !definition
  const isDraft = isNew || definition.status === 'DRAFT'
  const canRevertToDraft = definition?.status === 'PUBLISHED' && definition.hasRequests === false && !definition.effectiveFormDefinition && canUpdate
  const isEditable = isDraft && (isNew ? canCreate : canUpdate)
  const canEditIdentity = isEditable && (isNew || (definition.version === 1 && !definition.previousVersionId))
  const isDirty = diagramDirty || fingerprint(draft) !== originalFingerprint
  const displayedFormId = !isEditable && definition?.effectiveFormDefinition
    ? definition.effectiveFormDefinition.id : draft.formDefinitionId
  const linkedForm = formOptions.forms.find((form) => form.id === displayedFormId) ?? definition?.effectiveFormDefinition
  const formChoices = formOptions.forms.filter((form) =>
    form.status === 'DRAFT' || form.status === 'PUBLISHED' || form.id === displayedFormId)
  if (linkedForm && !formChoices.some((form) => form.id === linkedForm.id)) formChoices.push(linkedForm)
  const linkedFormStatus = linkedForm?.status
  const publishMode: DefinitionPackagePublishMode = linkedFormStatus === 'PUBLISHED' ? 'WORKFLOW_ONLY' : 'FULL_PACKAGE'
  const canPublish = publishMode === 'WORKFLOW_ONLY' ? canPublishWorkflow : canPublishPackage
  const bpmnIssues = useMemo(() => serverIssues.filter((issue) => !isMetadataIssue(issue)), [serverIssues])

  useEffect(() => {
    if (!focusedIssue || !isMetadataIssue(focusedIssue.issue)) return
    const frame = window.requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(`[data-workflow-property="${focusedIssue.issue.path}"]`)
      target?.scrollIntoView({ block: 'center' })
      const focusable = target?.matches('input, textarea, button, select')
        ? target
        : target?.querySelector<HTMLElement>('input, textarea, button, select') ?? target
      focusable?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [focusedIssue])

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: isDirty }))
    const beforeUnload = (event: BeforeUnloadEvent) => { if (isDirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: false }))
    }
  }, [isDirty])

  function changeDraft(patch: Partial<WorkflowDraft>) {
    if (isSaving) return
    setDraft((current) => ({ ...current, ...patch }))
    clearValidation()
  }

  async function selectFormDefinition(nextFormDefinitionId: string) {
    if (!isEditable || isSaving || nextFormDefinitionId === draft.formDefinitionId) return
    setDraft((current) => ({ ...current, formDefinitionId: nextFormDefinitionId }))
    clearValidation()
    const sequence = validationSequence.current
    try {
      const xml = await canvasRef.current?.exportXml()
      if (!xml || sequence !== validationSequence.current) return
      const result = await validateWorkflowDefinition(definition?.id, xml, nextFormDefinitionId)
      if (sequence === validationSequence.current && !result.valid) showValidationIssues(result.errors)
    } catch (error) {
      if (sequence === validationSequence.current) handleApiError(error)
    }
  }

  function changeNode(patch: BpmnNodePatch) {
    if (isSaving) return
    canvasRef.current?.updateSelected(patch)
    clearValidation()
  }

  function diagramChanged() {
    setDiagramDirty(true)
    clearValidation()
  }

  function clearValidation() {
    validationSequence.current += 1
    setServerIssues([])
    setFocusedIssue(null)
    setGeneralError('')
  }

  function ensureValidMetadata(): boolean {
    const metadataIssues = validateMetadata(draft)
    if (!metadataIssues.length) return true
    setTouchedMetadata({ code: true, name: true, formDefinitionId: true })
    showValidationIssues(metadataIssues)
    return false
  }

  async function persist(): Promise<WorkflowDefinition | null> {
    if (savePending.current || !isEditable) return null
    if (!ensureValidMetadata()) return null
    if (!isDirty && definition) return definition
    savePending.current = true
    validationSequence.current += 1
    setIsSaving(true)
    setGeneralError('')
    try {
      const bpmnXml = await canvasRef.current?.exportXml()
      if (!bpmnXml) throw new Error('Không thể lấy BPMN XML từ trình thiết kế.')
      const saved = definition
        ? await updateWorkflowDefinition(definition.id, {
            expectedRevision: definition.revision,
            ...(canEditIdentity ? { code: draft.code.trim().toUpperCase() } : {}),
            ...(draft.formDefinitionId !== definition.formDefinitionId ? { formDefinitionId: draft.formDefinitionId } : {}),
            name: draft.name.trim(),
            description: draft.description.trim(),
            bpmnXml,
          })
        : await createWorkflowDefinition({
            code: draft.code.trim().toUpperCase(),
            name: draft.name.trim(),
            description: draft.description.trim(),
            formDefinitionId: draft.formDefinitionId,
            bpmnXml,
          })
      const next = toDraft(saved)
      setDefinition(saved)
      setDraft(next)
      setOriginalFingerprint(fingerprint(next))
      setCanvasXml(saved.bpmnXml ?? bpmnXml)
      setDiagramDirty(false)
      clearValidation()
      setTouchedMetadata({})
      window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: false }))
      return saved
    } catch (error) {
      handleApiError(error)
      return null
    } finally {
      savePending.current = false
      setIsSaving(false)
    }
  }

  async function save() {
    const wasNew = !definition
    const saved = await persist()
    if (!saved) return
    onNotify('Đã lưu quy trình.')
    if (wasNew) onOpen(saved.id, true)
  }

  async function publish() {
    if (actionPending.current) return
    actionPending.current = true
    setIsPublishing(true)
    try {
      const saved = await persist()
      if (!saved) {
        setConfirmAction(null)
        return
      }
      const validation = await validateWorkflowDefinition(saved.id)
      if (!validation.valid) {
        setConfirmAction(null)
        if (validation.errors.length) showValidationIssues(validation.errors)
        else setGeneralError('Quy trình còn lỗi cần xử lý.')
        onNotify('Quy trình còn lỗi cần xử lý.', 'error')
        return
      }
      clearValidation()
      const published = await publishDefinitionPackage({
        formDefinitionId: saved.formDefinitionId,
        workflowDefinitionId: saved.id,
        expectedWorkflowRevision: saved.revision,
        publishMode,
      })
      const refreshed: WorkflowDefinition = {
        ...saved,
        status: published.workflowDefinition.status,
        ...(saved.formDefinition ? {
          formDefinition: { ...saved.formDefinition, status: published.formDefinition.status },
        } : {}),
      }
      setFormOptions((current) => ({
        ...current,
        forms: current.forms.map((form) => form.id === published.formDefinition.id
          ? { ...form, status: published.formDefinition.status }
          : form),
      }))
      const next = toDraft(refreshed)
      setDefinition(refreshed)
      setDraft(next)
      setOriginalFingerprint(fingerprint(next))
      setCanvasXml(refreshed.bpmnXml ?? canvasXml)
      setDiagramDirty(false)
      setSelection(null)
      setConfirmAction(null)
      onNotify(published.publishMode === 'FULL_PACKAGE' ? 'Đã phát hành biểu mẫu và quy trình.' : 'Đã phát hành quy trình.')
      if (!workflowDefinitionId) onOpen(refreshed.id, true)
      else {
        // Refresh server metadata and history after the committed mutation.
        void getWorkflowDefinition(refreshed.id).then(setDefinition).catch(() => {})
      }
    } catch (error) {
      setConfirmAction(null)
      handleApiError(error)
    } finally {
      actionPending.current = false
      setIsPublishing(false)
    }
  }

  async function cloneVersion() {
    if (!definition || actionPending.current) return
    actionPending.current = true
    setIsCloning(true)
    try {
      const cloned = await cloneWorkflowDefinition(definition.id)
      onNotify(`Đã tạo bản nháp quy trình phiên bản ${cloned.version}.`)
      onOpen(cloned.id)
    } catch (error) {
      const existing = getDefinitionDraftConflict(error, 'WORKFLOW_DRAFT_EXISTS')
      if (existing) setExistingDraft(existing)
      else handleApiError(error)
    } finally {
      setConfirmAction(null)
      actionPending.current = false
      setIsCloning(false)
    }
  }

  async function revertToDraft() {
    if (!definition || isReverting) return
    setIsReverting(true)
    try {
      const reverted = await revertWorkflowDefinitionToDraft(definition.id)
      const next = toDraft(reverted)
      setDefinition(reverted)
      setDraft(next)
      setOriginalFingerprint(fingerprint(next))
      setCanvasXml(reverted.bpmnXml ?? canvasXml)
      setDiagramDirty(false)
      clearValidation()
      setConfirmAction(null)
      setForms((current) => current.map((form) => (
        form.id === reverted.formDefinitionId ? { ...form, status: 'DRAFT' } : form
      )))
      onNotify('Đã thu hồi quy trình về trạng thái nháp để chỉnh sửa.')
    } catch (error) {
      setConfirmAction(null)
      handleApiError(error)
    } finally {
      setIsReverting(false)
    }
  }

  async function remove() {
    if (!definition || isDeleting) return
    setIsDeleting(true)
    try {
      await deleteWorkflowDefinition(definition.id)
      window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: false }))
      onNotify('Đã xóa bản nháp quy trình.')
      onBack()
    } catch (error) {
      handleApiError(error)
    } finally {
      setIsDeleting(false)
      setConfirmAction(null)
    }
  }

  function handleApiError(error: unknown) {
    if (isApiErrorCode(error, 'WORKFLOW_HAS_REQUESTS')) {
      setDefinition((current) => (current ? { ...current, hasRequests: true } : current))
      setConfirmAction(null)
    }
    const message = error instanceof Error ? error.message : 'Không thể thực hiện thao tác quy trình.'
    if (isApiErrorCode(error, 'CONCURRENT_MODIFICATION')) {
      setGeneralError('Quy trình vừa được cập nhật ở nơi khác. Sơ đồ bạn đang chỉnh vẫn được giữ; hãy tải lại trước khi lưu tiếp.')
    } else if (error instanceof ApiError) {
      const issues = error.errors?.flatMap(toWorkflowIssue) ?? []
      if (issues.length) {
        showValidationIssues(issues)
        return
      }
      if (error.field) {
        showValidationIssues([{ code: error.code ?? 'API_VALIDATION', path: error.field, message }])
        return
      }
      setGeneralError(message)
    } else {
      setGeneralError(message)
    }
    onNotify(message, 'error')
  }

  function showValidationIssues(issues: WorkflowGraphValidationError[]) {
    const normalizedIssues = issues.map((issue) => ({
      ...issue,
      path: issue.path.replace(/^workflow\./, ''),
      message: issue.code === 'NOTIFICATION_POSITION_INVALID'
        ? 'Chức danh đã chọn không còn thuộc phòng ban này. Vui lòng chọn lại.'
        : issue.message,
    }))
    setServerIssues(normalizedIssues)
    setGeneralError('')
    focusIssue(normalizedIssues[0])
  }

  function focusIssue(issue?: WorkflowGraphValidationError) {
    if (issue && isMetadataIssue(issue)) {
      setIsInfoCollapsed(false)
      setSelection(null)
    }
    setFocusedIssue(issue ? { issue } : null)
  }

  function back() {
    if (!isDirty) { onBack(); return }
    window.dispatchEvent(new CustomEvent('workflow:navigate-request', { detail: { onConfirm: onBack } }))
  }

  if (isLoading) return <LoadingState />
  if (loadError) return <ErrorState onRetry={() => { setIsLoading(true); setLoadError(false); setReloadVersion((value) => value + 1) }} />

  const clientMetadataIssues = validateMetadata(draft)
  const pageTitle = definition?.name ?? 'Tạo quy trình'
  const metadataIssue = (path: 'code' | 'name' | 'formDefinitionId' | 'description') =>
    serverIssues.find((issue) => isMetadataIssue(issue) && issue.path === path)?.message ??
    (path !== 'description' && touchedMetadata[path]
      ? clientMetadataIssues.find((issue) => issue.path === path)?.message
      : undefined)
  const canCloneVersion = !isDraft && canCreate
  const canPublishLink = linkedFormStatus === 'DRAFT' || linkedFormStatus === 'PUBLISHED'
  const nextVersion = definition?.version ?? 1
  const currentRelease = formOptions.published
  const formVersionLabel = linkedForm ? `${linkedForm.name} (v${linkedForm.version})` : ''
  const workflowVersionLabel = `${draft.name.trim()} (v${nextVersion})`
  const replaces = currentRelease?.workflowVersion
  const publishDescription = publishMode === 'FULL_PACKAGE'
    ? `Biểu mẫu ${formVersionLabel} và quy trình ${workflowVersionLabel} sẽ được phát hành cùng nhau.${replaces === undefined ? '' : ' Các phiên bản được thay thế sẽ được lưu trữ. Phiếu đã gửi vẫn tiếp tục được xử lý theo phiên bản cũ.'}`
    : `Quy trình phiên bản ${nextVersion} ${replaces === undefined ? 'sẽ được phát hành và sử dụng' : `sẽ thay thế phiên bản ${replaces} và tiếp tục sử dụng`} biểu mẫu ${formVersionLabel}.${replaces === undefined ? '' : ' Các phiếu đã gửi vẫn được xử lý theo quy trình trước đó.'}`

  return <>
    <nav className="detail-breadcrumb" aria-label="Điều hướng quy trình">
      <button className="breadcrumb-link" type="button" onClick={back}>Quản lý quy trình</button>
      <span aria-hidden="true">/</span>
      <strong>{pageTitle}</strong>
    </nav>

    <section className="department-detail-summary form-builder-detail-summary">
      <div className="department-detail-summary-main form-builder-summary-main">
        <h1>{pageTitle}</h1>
        <div className="form-builder-summary-badges">
          {definition && <span className="form-builder-version-pill">Phiên bản {definition.version}</span>}
          <DefinitionStatusBadge status={definition?.status ?? 'DRAFT'} />
        </div>
      </div>
      <div className="department-detail-actions">
        <button className="secondary-button compact-button" type="button" onClick={back} disabled={isSaving || isPublishing || isReverting}>← Quay lại</button>
        {canRevertToDraft && <button className="secondary-button compact-button" type="button" disabled={isCloning || isReverting} onClick={() => setConfirmAction('REVERT')}>Thu hồi về nháp</button>}
        {canCloneVersion && (
          <button
            className="primary-button compact-button"
            type="button"
            disabled={isCloning || isReverting}
            onClick={() => setConfirmAction('CLONE')}
          >
            Tạo phiên bản mới
          </button>
        )}
        {definition?.status === 'DRAFT' && canDeleteDraft && <button className="danger-outline-button compact-button form-builder-delete-draft-button" type="button" disabled={isSaving} onClick={() => setConfirmAction('DELETE')}>Xóa bản nháp</button>}
        {isEditable && <button className="secondary-button compact-button" type="button" disabled={isSaving || isPublishing || !isDirty || clientMetadataIssues.length > 0} onClick={() => void save()}>{isSaving ? 'Đang lưu...' : 'Lưu'}</button>}
        {isEditable && canPublish && (
          <button
            className="primary-button compact-button"
            type="button"
            disabled={isSaving || isPublishing || Boolean(linkedForm && !canPublishLink)}
            onClick={() => {
              if (!ensureValidMetadata() || !canPublishLink) return
              setConfirmAction('PUBLISH')
            }}
          >
            {isPublishing ? 'Đang phát hành...' : 'Phát hành'}
          </button>
        )}
      </div>
    </section>

    {generalError && <div className="form-builder-server-error" role="alert">{generalError}</div>}
    {serverIssues.length > 0 && (
      <section className="workflow-validation-list" aria-label="Lỗi cấu hình quy trình" aria-live="polite">
        <ul>
          {serverIssues.map((issue, index) => (
            <li key={`${issue.elementId ?? issue.stepKey ?? ''}:${issue.path}:${issue.code}:${index}`}>
              {issue.elementId || issue.stepKey || isMetadataIssue(issue) ? (
                <button type="button" aria-current={focusedIssue?.issue === issue ? 'true' : undefined} onClick={() => focusIssue(issue)}>
                  {issue.message}
                  {(issue.stepKey || issue.elementId) && <small>{issue.stepKey ?? issue.elementId}</small>}
                </button>
              ) : <p>{issue.message}</p>}
            </li>
          ))}
        </ul>
      </section>
    )}

    <SurfaceCard className="form-builder-info-card workflow-builder-info-card form-builder-top-card" inert={isSaving} aria-busy={isSaving}>
      <div className={`form-builder-top-header form-builder-info-heading${isInfoCollapsed ? ' is-collapsed' : ''}`}>
        <div className="form-builder-info-title"><h2>Thông tin quy trình</h2></div>
        <button className="form-builder-info-toggle" type="button" aria-expanded={!isInfoCollapsed} aria-controls="workflow-builder-general-information" onClick={() => setIsInfoCollapsed((current) => !current)}>
          {isInfoCollapsed ? 'Mở rộng' : 'Thu gọn'}
          {isInfoCollapsed ? <ChevronDown size={15} strokeWidth={1.8} aria-hidden="true" /> : <ChevronUp size={15} strokeWidth={1.8} aria-hidden="true" />}
        </button>
      </div>
      {!isInfoCollapsed && <div id="workflow-builder-general-information" className="form-builder-info-grid">
        <label className="form-builder-top-field">
          <span className="required-field-label">Mã quy trình</span>
          <UppercaseCodeInput data-workflow-property="code" placeholder="VD: WF_DON_XIN_NGHI_PHEP" value={draft.code} disabled={!canEditIdentity || isSaving} maxLength={80} aria-invalid={Boolean(metadataIssue('code'))} onValueChange={(value) => changeDraft({ code: value })} onBlur={() => { if (canEditIdentity) setTouchedMetadata((current) => ({ ...current, code: true })) }} />
          {metadataIssue('code') && <small className="field-error">{metadataIssue('code')}</small>}
        </label>
        <label className="form-builder-top-field">
          <span className="required-field-label">Tên quy trình</span>
          <input data-workflow-property="name" placeholder="VD: Quy trình duyệt nghỉ phép" value={draft.name} disabled={!isEditable || isSaving} maxLength={160} aria-invalid={Boolean(metadataIssue('name'))} onChange={(event) => changeDraft({ name: event.target.value })} onBlur={() => setTouchedMetadata((current) => ({ ...current, name: true }))} />
          {metadataIssue('name') && <small className="field-error">{metadataIssue('name')}</small>}
        </label>
        <div
          className="form-builder-top-field"
          data-workflow-property="formDefinitionId"
          tabIndex={-1}
          data-invalid={metadataIssue('formDefinitionId') ? 'true' : undefined}
        >
          <span className="required-field-label">Biểu mẫu liên kết</span>
          <FilterSelect
            disabled={!canViewForms || !isEditable || isSaving}
            invalid={Boolean(metadataIssue('formDefinitionId'))}
            className="workflow-linked-form-select"
            menuPortal
            menuPlacement="auto"
            ariaLabel="Chọn biểu mẫu liên kết"
            placeholder="Chọn biểu mẫu"
            value={displayedFormId}
            searchLabel="Tìm theo tên hoặc mã biểu mẫu"
            options={formChoices.map((form) => ({
              value: form.id,
              label: `${form.name} (v${form.version}) · ${workflowStatusLabel(form.status)}`,
              searchText: form.code,
            }))}
            onChange={(id) => void selectFormDefinition(id)}
            onBlur={() => { if (isEditable) setTouchedMetadata((current) => ({ ...current, formDefinitionId: true })) }}
          />
          {!isEditable && definition?.formDefinition && displayedFormId !== definition.formDefinitionId &&
            <small>Biểu mẫu gốc khi phát hành quy trình: {definition.formDefinition.name} (v{definition.formDefinition.version})</small>}
          {metadataIssue('formDefinitionId') && <small className="field-error">{metadataIssue('formDefinitionId')}</small>}
          {isEditable && linkedForm && !canPublishLink && <small className="field-error">Chọn một phiên bản biểu mẫu ở bản nháp hoặc đã phát hành để tiếp tục phát hành quy trình.</small>}
        </div>
        <label className="form-builder-top-field form-builder-top-field-description">
          <span>Mô tả</span>
          <textarea data-workflow-property="description" placeholder="Mục đích hoặc phạm vi áp dụng của quy trình" value={draft.description} disabled={!isEditable || isSaving} rows={2} maxLength={2000} aria-invalid={Boolean(metadataIssue('description'))} onChange={(event) => changeDraft({ description: event.target.value })} />
          {metadataIssue('description') && <small className="field-error">{metadataIssue('description')}</small>}
        </label>
      </div>}
    </SurfaceCard>

    <SurfaceCard className="workflow-builder-editor-card form-builder-top-card" inert={isSaving} aria-busy={isSaving}>
      <div className="form-builder-editor-toolbar"><strong>Sơ đồ BPMN</strong>{bpmnIssues.length > 0 && <span>{`${bpmnIssues.length} lỗi cần xử lý`}</span>}</div>
      <div className="workflow-builder-editor-layout is-bpmn">
        <main className="workflow-builder-canvas-pane"><WorkflowGraphCanvas
          ref={canvasRef}
          xml={canvasXml}
          editable={isEditable}
          validationIssues={bpmnIssues}
          focusedIssue={focusedIssue}
          onSelectionChange={setSelection}
          onChanged={diagramChanged}
          onNotice={(message) => onNotify(message, 'error')}
          onError={(message) => { setGeneralError(message); onNotify(message, 'error') }}
        /></main>
        <aside className="workflow-builder-properties">
          <div className="workflow-inspector-header">
            {selection ? (
              <>
                <h2>{selectionKindTitle(selection.kind)}</h2>
                <div className="workflow-inspector-header-actions">
                  {isEditable && selection.kind !== 'START' && (
                    <>
                      <button
                        className="workflow-inspector-icon-btn is-danger"
                        type="button"
                        title="Xóa phần tử"
                        aria-label="Xóa phần tử"
                        onClick={() => setConfirmAction('DELETE_NODE')}
                      >
                        <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                      <span className="workflow-inspector-header-divider" aria-hidden="true" />
                    </>
                  )}
                  <button
                    className="workflow-inspector-icon-btn"
                    type="button"
                    title="Bỏ chọn"
                    aria-label="Bỏ chọn"
                    onClick={() => setSelection(null)}
                  >
                    <X size={16} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                </div>
              </>
            ) : (
              <div>
                <h2>Thuộc tính phần tử</h2>
                <p>Chọn một phần tử trên sơ đồ để cấu hình.</p>
              </div>
            )}
          </div>
          {selection ? (
            <WorkflowPropertiesPanel
              workflow={draft}
              definition={definition}
              forms={forms}
              selection={selection}
              issues={serverIssues}
              focusedIssue={focusedIssue}
              referenceData={referenceData}
              disabled={!isEditable || isSaving}
              onWorkflowChange={changeDraft}
              onNodeChange={changeNode}
            />
          ) : (
            <div className="workflow-properties-empty">
              <strong>Chưa chọn phần tử</strong>
              <p>Chọn bước phê duyệt, điều kiện hoặc điểm kết thúc trên sơ đồ để chỉnh sửa thuộc tính.</p>
            </div>
          )}
        </aside>
      </div>
    </SurfaceCard>
    {definition && <DefinitionChangeHistory key={definition.id} resourceType="WORKFLOW_DEFINITION" resourceId={definition.id} resourceName={definition.name} currentUserId={currentUserId} refreshKey={definition.updatedAt} />}
    {confirmAction === 'DELETE_NODE' && selection && (
      <ConfirmDialog
        title={selection.kind === 'SEQUENCE_FLOW' ? 'Xóa đường nối?' : 'Xóa bước khỏi sơ đồ?'}
        description={
          selection.kind === 'SEQUENCE_FLOW'
            ? 'Bạn có chắc chắn muốn xóa đường nối này khỏi sơ đồ quy trình?'
            : `Bạn có chắc chắn muốn xóa "${selection.name.trim() || selectionKindTitle(selection.kind)}" khỏi sơ đồ quy trình?`
        }
        confirmLabel="Xóa"
        tone="danger"
        compact
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          setConfirmAction(null)
          canvasRef.current?.deleteSelected()
        }}
      />
    )}
    {confirmAction === 'DELETE' && <ConfirmDialog title="Xóa bản nháp quy trình?" description={`Bản nháp ${definition?.name} (v${definition?.version}) sẽ bị xóa. Thao tác này không thể hoàn tác.`} confirmLabel="Xóa bản nháp" tone="danger" onCancel={() => setConfirmAction(null)} onConfirm={() => void remove()} isConfirming={isDeleting} confirmingLabel="Đang xóa..." compact />}
    {confirmAction === 'CLONE' && <ConfirmDialog title="Tạo phiên bản quy trình mới?" description={`Hệ thống sẽ sao chép quy trình phiên bản ${definition?.version} thành bản nháp mới và giữ nguyên biểu mẫu liên kết. Quy trình đang phát hành vẫn tiếp tục được sử dụng.`} confirmLabel="Tạo phiên bản mới" onCancel={() => setConfirmAction(null)} onConfirm={() => void cloneVersion()} isConfirming={isCloning} confirmingLabel="Đang tạo..." />}
    {existingDraft && <ConfirmDialog title="Đã có bản nháp" description={`${existingDraft.name} đã có bản nháp phiên bản ${existingDraft.version}. Bạn có muốn mở bản nháp này để tiếp tục chỉnh sửa?`} confirmLabel="Mở bản nháp" onCancel={() => setExistingDraft(undefined)} onConfirm={() => onOpen(existingDraft.id)} />}
    {confirmAction === 'PUBLISH' && <ConfirmDialog title={publishMode === 'FULL_PACKAGE' ? 'Phát hành biểu mẫu và quy trình?' : 'Phát hành quy trình?'} description={publishDescription + (currentRelease?.hasDraftRequests ? ' Một số phiếu nháp đang sử dụng phiên bản cũ sẽ cần được tạo lại theo phiên bản mới trước khi gửi.' : '')} confirmLabel="Phát hành" onCancel={() => setConfirmAction(null)} onConfirm={() => void publish()} isConfirming={isPublishing} confirmingLabel="Đang phát hành..." />}
    {confirmAction === 'REVERT' && <ConfirmDialog title="Thu hồi về nháp?" description={`Quy trình v${definition?.version} và biểu mẫu liên kết sẽ chuyển về trạng thái Nháp. Trong lúc chỉnh sửa, nhân viên sẽ tạm thời không thấy biểu mẫu này để tạo phiếu cho tới khi bạn phát hành lại.`} confirmLabel="Thu hồi về nháp" onCancel={() => { if (!isReverting) setConfirmAction(null) }} onConfirm={() => void revertToDraft()} isConfirming={isReverting} confirmingLabel="Đang thu hồi..." />}
  </>
}

function initialDraft(formDefinitionId = ''): WorkflowDraft {
  return {
    code: '',
    name: '',
    description: '',
    formDefinitionId,
  }
}

function toDraft(definition: WorkflowDefinition): WorkflowDraft {
  return { code: definition.code, name: definition.name, description: definition.description ?? '', formDefinitionId: definition.formDefinitionId }
}

function validateMetadata(draft: WorkflowDraft): WorkflowGraphValidationError[] {
  const issues: WorkflowGraphValidationError[] = []
  const normalizedCode = draft.code.trim().toUpperCase()
  if (!normalizedCode) {
    issues.push({
      code: 'WORKFLOW_CODE_REQUIRED',
      path: 'code',
      message: 'Mã quy trình là bắt buộc.',
    })
  } else if (!/^[A-Z][A-Z0-9_]*$/.test(normalizedCode)) {
    issues.push({
      code: 'INVALID_WORKFLOW_CODE',
      path: 'code',
      message: 'Mã chỉ gồm chữ in hoa, số và dấu gạch dưới.',
    })
  }
  if (!draft.name.trim()) {
    issues.push({
      code: 'WORKFLOW_NAME_REQUIRED',
      path: 'name',
      message: 'Tên quy trình là bắt buộc.',
    })
  }
  if (!draft.formDefinitionId) {
    issues.push({
      code: 'FORM_DEFINITION_REQUIRED',
      path: 'formDefinitionId',
      message: 'Vui lòng chọn biểu mẫu liên kết.',
    })
  }
  return issues
}

const topMetadataFieldPaths = new Set(['code', 'name', 'formDefinitionId', 'description'])

function isMetadataIssue(issue: WorkflowGraphValidationError): boolean {
  return !issue.elementId && !issue.stepKey && topMetadataFieldPaths.has(issue.path)
}

function fingerprint(draft: WorkflowDraft): string { return JSON.stringify(draft) }

function toWorkflowIssue(value: unknown): WorkflowGraphValidationError[] {
  if (typeof value !== 'object' || value === null) return []
  const issue = value as Record<string, unknown>
  if (typeof issue.code !== 'string' || typeof issue.path !== 'string' || typeof issue.message !== 'string') return []
  return [{
    code: issue.code,
    path: issue.path,
    message: issue.message,
    ...(typeof issue.stepKey === 'string' ? { stepKey: issue.stepKey } : {}),
    ...(typeof issue.elementId === 'string' ? { elementId: issue.elementId } : {}),
  }]
}
