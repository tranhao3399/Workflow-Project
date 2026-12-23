import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, MessageSquareText, RotateCcw, X } from 'lucide-react'
import {
  addRequestComment,
  createRequest,
  deleteRequest,
  getRequest,
  getRequestComposeContext,
  getRequestHistory,
  recreateRequestFromDraft,
  resubmitRequest,
  submitRequest,
  updateRequest,
} from '../../services/requests.service'
import { uploadRequestFile } from '../../services/files.service'
import { approveTask, getApprovalTask, reassignApprovalTask, rejectTask, requestTaskRevision } from '../../services/approvals.service'
import { ApiError } from '../../services/api-client'
import {
  approvalTaskStatus,
  requestStatus,
  type ApprovalHistory,
  type ApprovalTask,
  type DraftMigrationReviewItem,
  type Request as RequestRecord,
  type RequestComposeContext,
} from '../../types/workflow'
import { isApiErrorCode, vietnameseToastMessage } from '../../utils/api-errors'
import { buildRequestTimeline, resolveHistoryStepName } from '../../utils/request-history-display'
import { emitNotificationUnreadDelta } from '../../utils/notification-events'
import { notifyRequestMutation } from '../../utils/request-events'
import { formatDateTime } from '../../utils/formatters'
import { workflowStatusLabel } from '../../utils/workflow-status'
import { DynamicFormRenderer, PENDING_FILE_PREFIX, type DynamicFormRendererHandle } from '../dynamic-form'
import { ErrorState, LoadingState, PermissionDeniedState } from '../DataStates'
import { RequestStatusBadge } from '../StatusBadge'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { SurfaceCard } from '../ui/SurfaceCard'
import { ReassignTaskDialog } from './ReassignTaskDialog'

interface RequestDetailPageProps {
  requestId?: string
  composeFormId?: string
  currentUserId: string
  taskId?: string
  viewContext?: 'requester' | 'approver' | 'monitoring'
  initialChatterTab?: 'COMMENT' | 'HISTORY'
  onBack: () => void
  onDeleted: () => void
  onOpenRequest: (requestId: string, replace?: boolean) => void
  onNotify: (message: string, tone?: 'success' | 'warning' | 'error') => void
}

type ConfirmAction = 'delete'
type DecisionAction = 'approve' | 'reject' | 'revision'
type AccessError = 'forbidden' | 'not-found' | 'general' | null

const REQUEST_TITLE_MAX_LENGTH = 150

export function RequestDetailPage({ requestId, composeFormId, currentUserId, taskId, viewContext = 'requester', initialChatterTab = 'HISTORY', onBack, onDeleted, onOpenRequest, onNotify }: RequestDetailPageProps) {
  const rendererRef = useRef<DynamicFormRendererHandle>(null)
  const titleInputRef = useRef<HTMLInputElement | null>(null)
  const [request, setRequest] = useState<RequestRecord | null>(null)
  const [composeContext, setComposeContext] = useState<RequestComposeContext | null>(null)
  const [history, setHistory] = useState<ApprovalHistory[]>([])
  const [approvalTask, setApprovalTask] = useState<ApprovalTask | null>(null)
  const [title, setTitle] = useState('')
  const [titleTouched, setTitleTouched] = useState(false)
  const [formData, setFormData] = useState<Record<string, unknown>>({})
  const [savedFingerprint, setSavedFingerprint] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [accessError, setAccessError] = useState<AccessError>(null)
  const [mutation, setMutation] = useState<string | null>(null)
  const [isFilesBusy, setIsFilesBusy] = useState(false)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [decisionAction, setDecisionAction] = useState<DecisionAction | null>(null)
  const [decisionComment, setDecisionComment] = useState('')
  const [decisionCommentTouched, setDecisionCommentTouched] = useState(false)
  const [isReassignOpen, setIsReassignOpen] = useState(false)
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false)
  const [chatterTab, setChatterTab] = useState<'COMMENT' | 'HISTORY'>(initialChatterTab)
  const focusedComments = useRef(false)
  const [commentInput, setCommentInput] = useState('')
  const actionMenuRef = useRef<HTMLDivElement | null>(null)
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null)
  const composedDraftIdRef = useRef<string | null>(null)
  const [migrationReview] = useState<DraftMigrationReviewItem[]>(() => (requestId ? readMigrationReview(requestId) : []))

  const isComposeMode = Boolean(!requestId && composeFormId)
  const isMonitoringView = !isComposeMode && viewContext === 'monitoring'
  const isApproverView = !isComposeMode && (viewContext === 'approver' || isMonitoringView || Boolean(taskId))
  const fingerprint = useMemo(() => canonicalRequestFingerprint(title, formData), [formData, title])
  const canEditActive = isComposeMode || Boolean(!isApproverView && request?.availableActions.canEdit)
  const isDirty = Boolean(canEditActive && savedFingerprint && fingerprint !== savedFingerprint)

  useEffect(() => {
    if (!isActionMenuOpen) return
    function handlePointerDown(event: MouseEvent) {
      if (actionMenuRef.current && !actionMenuRef.current.contains(event.target as Node)) {
        setIsActionMenuOpen(false)
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsActionMenuOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isActionMenuOpen])

  const applyRequest = useCallback((nextRequest: RequestRecord) => {
    const nextTitle = nextRequest.title || nextRequest.formSnapshot?.name || nextRequest.form?.name || ''
    const nextData = nextRequest.formData ?? {}
    setComposeContext(null)
    setRequest(nextRequest)
    setTitle(nextTitle)
    setTitleTouched(false)
    setFormData(nextData)
    setSavedFingerprint(canonicalRequestFingerprint(nextTitle, nextData))
  }, [])

  const applyComposeContext = useCallback((nextContext: RequestComposeContext) => {
    const nextTitle = nextContext.defaultTitle || nextContext.formSnapshot.name || ''
    const nextData = nextContext.formData ?? {}
    composedDraftIdRef.current = null
    setRequest(null)
    setHistory([])
    setApprovalTask(null)
    setComposeContext(nextContext)
    setTitle(nextTitle)
    setTitleTouched(false)
    setFormData(nextData)
    setSavedFingerprint(canonicalRequestFingerprint(nextTitle, nextData))
  }, [])

  const fetchBundle = useCallback(async () => {
    if (!requestId) return null
    const [nextRequest, nextHistory] = await Promise.all([
      getRequest(requestId),
      getRequestHistory(requestId),
    ])
    let nextTask: ApprovalTask | null = null
    const contextualTaskId = taskId ?? nextRequest.currentApprovalTaskId
    if (contextualTaskId) {
      try {
        nextTask = await getApprovalTask(contextualTaskId)
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error
      }
    }
    return { nextRequest, nextHistory, nextTask }
  }, [requestId, taskId])

  const applyBundle = useCallback((bundle: { nextRequest: RequestRecord; nextHistory: ApprovalHistory[]; nextTask: ApprovalTask | null }) => {
    applyRequest(bundle.nextRequest)
    setHistory(bundle.nextHistory)
    setApprovalTask(bundle.nextTask)
  }, [applyRequest])

  const load = useCallback(async () => {
    setIsLoading(true)
    try {
      if (requestId) {
        const bundle = await fetchBundle()
        if (bundle) {
          applyBundle(bundle)
          if (bundle.nextRequest.markedNotificationsRead && bundle.nextRequest.markedNotificationsRead > 0) {
            emitNotificationUnreadDelta(-bundle.nextRequest.markedNotificationsRead)
          }
        }
      } else if (composeFormId) {
        applyComposeContext(await getRequestComposeContext(composeFormId))
      }
      setAccessError(null)
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) setAccessError('forbidden')
      else if (error instanceof ApiError && error.status === 404) setAccessError('not-found')
      else setAccessError('general')
    } finally {
      setIsLoading(false)
    }
  }, [applyBundle, applyComposeContext, composeFormId, fetchBundle, requestId])

  // Route changes intentionally synchronize the detail state with the API.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (initialChatterTab !== 'COMMENT' || chatterTab !== 'COMMENT' || isLoading || accessError || !request || focusedComments.current) return
    const section = document.getElementById('request-comments')
    if (!section) return
    const frame = requestAnimationFrame(() => {
      section.scrollIntoView({ block: 'start', behavior: 'instant' })
      focusedComments.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [accessError, chatterTab, initialChatterTab, isLoading, request])

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: isDirty }))
    return () => { window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: false })) }
  }, [isDirty])

  useEffect(() => {
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      if (!isDirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [isDirty])

  function navigateBack() {
    if (!isDirty) return onBack()
    window.dispatchEvent(new CustomEvent('workflow:navigate-request', { detail: { onConfirm: onBack } }))
  }

  async function refreshAfterMutation(message: string) {
    const bundle = await fetchBundle()
    if (bundle) applyBundle(bundle)
    if (requestId) notifyRequestMutation(requestId)
    onNotify(message)
  }

  async function refreshAfterDecisionConflict(message: string) {
    setDecisionAction(null)
    setDecisionComment('')
    try {
      const bundle = await fetchBundle()
      if (bundle) applyBundle(bundle)
      if (requestId) notifyRequestMutation(requestId)
    } catch {
      // Preserve the conflict message even if the follow-up refresh also fails.
    } finally {
      onNotify(message, 'warning')
    }
  }

  function showMutationError(error: unknown, fallback: string) {
    if (error instanceof ApiError && error.status === 409) {
      onNotify(error.message || 'Dữ liệu vừa được thay đổi ở nơi khác. Hãy tải lại và thử lại.', 'error')
      return
    }
    if (error instanceof ApiError && error.status === 403) {
      onNotify('Bạn không còn quyền thực hiện thao tác này.', 'error')
      return
    }
    if (error instanceof ApiError && error.status === 404) {
      onNotify('Phiếu không còn tồn tại hoặc bạn không có quyền truy cập.', 'error')
      return
    }
    onNotify(error instanceof Error ? error.message : fallback, 'error')
  }

  function validateEditableTitle(options?: { focus?: boolean; notify?: boolean }): string | null {
    const shouldFocus = options?.focus !== false
    const shouldNotify = options?.notify !== false
    const trimmed = title.trim()
    if (!trimmed) {
      setTitleTouched(true)
      if (shouldNotify) onNotify('Tiêu đề phiếu là bắt buộc.', 'error')
      if (shouldFocus) {
        titleInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        titleInputRef.current?.focus()
      }
      return null
    }
    if (trimmed.length > REQUEST_TITLE_MAX_LENGTH) {
      setTitleTouched(true)
      if (shouldNotify) onNotify(`Tiêu đề phiếu không được vượt quá ${REQUEST_TITLE_MAX_LENGTH} ký tự.`, 'error')
      if (shouldFocus) {
        titleInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        titleInputRef.current?.focus()
      }
      return null
    }
    return trimmed
  }

  async function persistComposedRequest(submitAfterCreate: boolean): Promise<boolean> {
    if (!composeFormId || !composeContext || mutation) return false
    if (rendererRef.current?.hasPendingFileOperations()) {
      onNotify('Vui lòng chờ xử lý tệp hoàn tất trước khi lưu/gửi phiếu.', 'warning')
      return false
    }
    if (!submitAfterCreate && !isDirty) {
      onNotify('Vui lòng nhập ít nhất một thông tin trước khi lưu nháp.', 'warning')
      return false
    }
    const validatedTitle = validateEditableTitle({ focus: false, notify: false })
    const validation = rendererRef.current?.validate({
      mode: submitAfterCreate ? 'submit' : 'draft',
      focus: Boolean(validatedTitle),
    })
    const formInvalid = Boolean(validation && !validation.valid)
    if (!validatedTitle || formInvalid) {
      if (!validatedTitle) {
        titleInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        titleInputRef.current?.focus()
      }
      onNotify(
        !validatedTitle && !formInvalid
          ? (title.trim().length > REQUEST_TITLE_MAX_LENGTH
              ? `Tiêu đề phiếu không được vượt quá ${REQUEST_TITLE_MAX_LENGTH} ký tự.`
              : 'Tiêu đề phiếu là bắt buộc.')
          : submitAfterCreate
            ? 'Vui lòng kiểm tra các trường thông tin chưa hợp lệ.'
            : 'Vui lòng kiểm tra kiểu dữ liệu ở các trường đã nhập trước khi lưu nháp.',
        'error',
      )
      return false
    }
    setMutation(submitAfterCreate ? 'submit' : 'save')
    let targetRequestId = composedDraftIdRef.current
    let savedFilesReady = false
    try {
      const latestFormData = rendererRef.current?.getValues() ?? formData
      const pendingFiles = rendererRef.current?.getPendingFiles() ?? {}
      const { cleanData, pendingKeys } = stripPendingFiles(latestFormData)

      if (submitAfterCreate && pendingKeys.length === 0 && !targetRequestId) {
        const createdAndSubmitted = await createRequest(composeFormId, {
          title: title.trim(),
          formData: cleanData,
          submit: true,
        })
        notifyRequestMutation(createdAndSubmitted.id)
        onNotify('Gửi phiếu thành công.')
        onOpenRequest(createdAndSubmitted.id, true)
        return true
      }

      if (!targetRequestId) {
        const created = await createRequest(composeFormId, {
          title: title.trim(),
          formData: cleanData,
        })
        targetRequestId = created.id
        composedDraftIdRef.current = created.id
        notifyRequestMutation(created.id)
      } else {
        await updateRequest(targetRequestId, {
          title: title.trim(),
          formData: cleanData,
        })
      }

      if (pendingKeys.length > 0) {
        const resolvedData: Record<string, unknown> = { ...cleanData }
        for (const { fieldKey, multiple, entries } of pendingKeys) {
          const uploadedIds: string[] = Array.isArray(resolvedData[fieldKey])
            ? [...(resolvedData[fieldKey] as unknown[]).filter((item): item is string => typeof item === 'string')]
            : typeof resolvedData[fieldKey] === 'string' && resolvedData[fieldKey]
              ? [resolvedData[fieldKey] as string]
              : []
          for (const tempId of entries) {
            const file = pendingFiles[tempId]
            if (!file) continue
            const metadata = await uploadRequestFile(targetRequestId, file, fieldKey)
            uploadedIds.push(metadata.id)
          }
          if (uploadedIds.length > 0) {
            resolvedData[fieldKey] = multiple ? uploadedIds : uploadedIds[0]
          }
        }
        await updateRequest(targetRequestId, { formData: resolvedData })
      }
      savedFilesReady = true

      if (submitAfterCreate) await submitRequest(targetRequestId)
      notifyRequestMutation(targetRequestId)
      onNotify(
        submitAfterCreate
          ? 'Gửi phiếu thành công.'
          : 'Đã lưu bản nháp.',
      )
      onOpenRequest(targetRequestId, true)
      return true
    } catch (error) {
      showMutationError(error, submitAfterCreate ? 'Không thể gửi phiếu.' : 'Không thể lưu bản nháp.')
      if (submitAfterCreate && targetRequestId && savedFilesReady) {
        onOpenRequest(targetRequestId, true)
      }
      return false
    } finally {
      setMutation(null)
    }
  }

  async function saveDraft(showSuccess = true): Promise<boolean> {
    if (isComposeMode) return persistComposedRequest(false)
    if (!request || mutation) return false
    if (rendererRef.current?.hasPendingFileOperations()) {
      onNotify('Vui lòng chờ xử lý tệp hoàn tất trước khi lưu/gửi phiếu.', 'warning')
      return false
    }
    const validatedTitle = validateEditableTitle({ focus: false, notify: false })
    const validation = rendererRef.current?.validate({ mode: 'draft', focus: Boolean(validatedTitle) })
    const formInvalid = Boolean(validation && !validation.valid)
    if (!validatedTitle || formInvalid) {
      if (!validatedTitle) {
        titleInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        titleInputRef.current?.focus()
      }
      onNotify(
        !validatedTitle && !formInvalid
          ? (title.trim().length > REQUEST_TITLE_MAX_LENGTH
              ? `Tiêu đề phiếu không được vượt quá ${REQUEST_TITLE_MAX_LENGTH} ký tự.`
              : 'Tiêu đề phiếu là bắt buộc.')
          : 'Vui lòng kiểm tra kiểu dữ liệu ở các trường đã nhập trước khi lưu nháp.',
        'error',
      )
      return false
    }
    setMutation('save')
    try {
      const updated = await updateRequest(request.id, { title: validatedTitle, formData })
      applyRequest(updated)
      notifyRequestMutation(request.id)
      if (showSuccess) {
        onNotify(
          updated.status === requestStatus.draft
            ? 'Đã lưu bản nháp.'
            : 'Đã lưu thay đổi — bấm "Gửi lại phiếu" khi sẵn sàng gửi duyệt.',
        )
      }
      return true
    } catch (error) {
      showMutationError(error, 'Không thể lưu bản nháp.')
      return false
    } finally {
      setMutation(null)
    }
  }

  async function send(action: 'submit' | 'resubmit') {
    if (isComposeMode && action === 'submit') {
      await persistComposedRequest(true)
      return
    }
    if (!request || mutation) return
    if (rendererRef.current?.hasPendingFileOperations()) {
      onNotify('Vui lòng chờ xử lý tệp hoàn tất trước khi lưu/gửi phiếu.', 'warning')
      return
    }
    const validatedTitle = validateEditableTitle({ focus: false, notify: false })
    const validation = rendererRef.current?.validate({ mode: 'submit', focus: Boolean(validatedTitle) })
    const formInvalid = Boolean(validation && !validation.valid)
    if (!validatedTitle || formInvalid) {
      if (!validatedTitle) {
        titleInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        titleInputRef.current?.focus()
      }
      onNotify(
        !validatedTitle && !formInvalid
          ? (title.trim().length > REQUEST_TITLE_MAX_LENGTH
              ? `Tiêu đề phiếu không được vượt quá ${REQUEST_TITLE_MAX_LENGTH} ký tự.`
              : 'Tiêu đề phiếu là bắt buộc.')
          : 'Vui lòng kiểm tra các trường thông tin chưa hợp lệ.',
        'error',
      )
      return
    }
    setMutation(action)
    try {
      if (isDirty) {
        const updated = await updateRequest(request.id, { title: validatedTitle, formData })
        applyRequest(updated)
        notifyRequestMutation(request.id)
      }
      if (action === 'submit') await submitRequest(request.id)
      else await resubmitRequest(request.id)
      await refreshAfterMutation(action === 'submit' ? 'Gửi phiếu thành công.' : 'Gửi lại phiếu thành công.')
    } catch (error) {
      showMutationError(error, action === 'submit' ? 'Không thể gửi phiếu.' : 'Không thể gửi lại phiếu.')
    } finally {
      setMutation(null)
    }
  }

  async function recreateDraft() {
    if (!request || mutation || !request.availableActions.canRecreate) return
    setMutation('recreate')
    try {
      const result = await recreateRequestFromDraft(request.id)
      try {
        sessionStorage.setItem(migrationReviewKey(result.request.id), JSON.stringify(result.migration.reviewItems))
      } catch {
        // Navigation must still succeed when browser storage is unavailable.
      }
      notifyRequestMutation(request.id)
      notifyRequestMutation(result.request.id)
      onNotify('Đã tạo phiếu mới từ phiên bản hiện hành. Vui lòng kiểm tra dữ liệu trước khi gửi.')
      onOpenRequest(result.request.id)
    } catch (error) {
      showMutationError(error, 'Không thể tạo phiếu mới từ bản nháp này.')
      try {
        const bundle = await fetchBundle()
        if (bundle) applyBundle(bundle)
      } catch {
        // Keep the actionable API error when refreshing also fails.
      }
    } finally {
      setMutation(null)
    }
  }

  async function confirmCloseAction() {
    if (!request || !confirmAction || mutation) return
    const action = confirmAction
    setMutation(action)
    try {
      await deleteRequest(request.id)
      notifyRequestMutation(request.id)
      setConfirmAction(null)
      onNotify('Xóa phiếu nháp thành công.')
      onDeleted()
    } catch (error) {
      showMutationError(error, 'Không thể xóa phiếu nháp.')
    } finally {
      setMutation(null)
    }
  }

  async function confirmDecision() {
    if (!request || !approvalTask || !decisionAction || mutation) return
    if (decisionAction !== 'approve' && !decisionComment.trim()) return
    const action = decisionAction
    setMutation(`decision-${action}`)
    try {
      if (action === 'approve') await approveTask(approvalTask.id, decisionComment.trim() || undefined)
      else if (action === 'reject') await rejectTask(approvalTask.id, decisionComment.trim())
      else await requestTaskRevision(approvalTask.id, decisionComment.trim())
      setDecisionAction(null)
      setDecisionComment('')
      const message = action === 'approve'
        ? 'Phê duyệt phiếu thành công.'
        : action === 'reject'
          ? 'Từ chối phiếu thành công.'
          : 'Đã gửi yêu cầu bổ sung thông tin.'
      await refreshAfterMutation(message)
    } catch (error) {
      if (isApiErrorCode(error, 'TASK_ALREADY_PROCESSED') || (error instanceof ApiError && error.status === 409)) {
        const conflictMessage = error instanceof ApiError && error.message
          ? vietnameseToastMessage(error.message, 'Bước này đã được xử lý hoặc vừa thay đổi. Dữ liệu đã được tải lại.')
          : 'Bước này đã được xử lý hoặc vừa thay đổi. Dữ liệu đã được tải lại.'
        await refreshAfterDecisionConflict(conflictMessage)
      } else {
        showMutationError(error, 'Không thể xử lý bước phê duyệt.')
      }
    } finally {
      setMutation(null)
    }
  }

  async function confirmReassign(newAssigneeUserId: string, reassignReason: string) {
    if (!request || !approvalTask || mutation) return
    setMutation('reassign')
    try {
      await reassignApprovalTask(approvalTask.id, newAssigneeUserId, reassignReason)
      setIsReassignOpen(false)
      await refreshAfterMutation('Đã chuyển giao bước phê duyệt thành công.')
    } catch (error) {
      if (isApiErrorCode(error, 'TASK_ALREADY_PROCESSED') || (error instanceof ApiError && error.status === 409)) {
        setIsReassignOpen(false)
        const conflictMessage = error instanceof ApiError && error.message
          ? vietnameseToastMessage(error.message, 'Bước này đã được xử lý hoặc vừa thay đổi. Dữ liệu đã được tải lại.')
          : 'Bước này đã được xử lý hoặc vừa thay đổi. Dữ liệu đã được tải lại.'
        await refreshAfterDecisionConflict(conflictMessage)
      } else {
        showMutationError(error, 'Không thể chuyển giao bước phê duyệt.')
      }
    } finally {
      setMutation(null)
    }
  }

  function handleCommentChange(value: string) {
    setCommentInput(value)
    const textarea = commentInputRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 170)}px`
  }

  async function submitComment() {
    if (!request?.availableActions.canComment || mutation) return
    const trimmed = commentInput.trim()
    if (!trimmed) return
    setMutation('comment')
    try {
      const created = await addRequestComment(request.id, trimmed)
      setHistory((current) => (current.some((item) => item._id === created._id) ? current : [...current, created]))
      setCommentInput('')
      if (commentInputRef.current) commentInputRef.current.style.height = 'auto'
      onNotify('Đã gửi bình luận.')
    } catch (error) {
      showMutationError(error, 'Không thể gửi bình luận.')
    } finally {
      setMutation(null)
    }
  }

  if (isLoading) return <LoadingState />
  if (accessError === 'forbidden') return <PermissionDeniedState />
  if (accessError === 'not-found') return <RequestNotFound onBack={onBack} />
  if (accessError || (!request && !composeContext)) return <ErrorState onRetry={() => void load()} />

  const trimmedTitleLength = title.trim().length
  const titleError = titleTouched && trimmedTitleLength === 0
    ? 'Tiêu đề phiếu là bắt buộc.'
    : title.length > REQUEST_TITLE_MAX_LENGTH
      ? `Tiêu đề phiếu không được vượt quá ${REQUEST_TITLE_MAX_LENGTH} ký tự.`
      : undefined

  if (!request && composeContext) {
    const composeFormSnapshot = stripHeaderFieldsFromSnapshot(composeContext.formSnapshot)
    return <>
      <nav className="detail-breadcrumb" aria-label="Điều hướng phiếu">
        <button className="breadcrumb-link" type="button" onClick={navigateBack}>Phiếu của tôi</button>
        <span aria-hidden="true">/</span>
        <strong>{composeContext.formSnapshot.name}</strong>
      </nav>

      <section className="department-detail-summary request-detail-header">
        <div className="department-detail-summary-main request-summary-main">
          <div className="request-summary-title-row">
            <h1>Tạo phiếu mới</h1>
            <RequestStatusBadge status={requestStatus.draft} />
          </div>
          <p className="request-summary-meta">
            <span>{composeContext.formSnapshot.name}</span>
            <span>·</span>
            <span>{composeContext.requesterSnapshot.fullName}</span>
            {composeContext.requesterSnapshot.departmentName && (
              <>
                <span>·</span>
                <span>{composeContext.requesterSnapshot.departmentName}</span>
              </>
            )}
          </p>
        </div>
        <div className="department-detail-actions request-header-actions" aria-label="Thao tác phiếu">
          <button className="secondary-button compact-button" type="button" disabled={Boolean(mutation)} onClick={navigateBack}>← Quay lại</button>
          <button
            className="secondary-button compact-button"
            type="button"
            disabled={Boolean(mutation) || isFilesBusy || !isDirty}
            title={!isDirty ? 'Vui lòng nhập ít nhất một thông tin trước khi lưu nháp.' : undefined}
            onClick={() => void saveDraft()}
          >
            {mutation === 'save' ? 'Đang lưu...' : 'Lưu nháp'}
          </button>
          <button className="primary-button compact-button" type="button" disabled={Boolean(mutation) || isFilesBusy} onClick={() => void send('submit')}>{mutation === 'submit' ? 'Đang gửi...' : 'Gửi phiếu'}</button>
        </div>
      </section>

      <SurfaceCard className="request-detail-form-card request-preview-matched-sheet" inert={Boolean(mutation)} aria-busy={Boolean(mutation)}>
        <header className="request-sheet-header">
          <div className="request-sheet-heading-copy">
            <h2>Nội dung phiếu</h2>
            {composeContext.formSnapshot.description && <p>{composeContext.formSnapshot.description}</p>}
          </div>
        </header>
        <div className="request-sheet-dynamic-fields">
          <label className={`request-title-field${titleError ? ' has-error' : ''}`}>
            <span className="request-title-label-row">
              <span className="required-field-label">Tiêu đề</span>
              <small className="request-title-counter">{title.length}/{REQUEST_TITLE_MAX_LENGTH}</small>
            </span>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              maxLength={REQUEST_TITLE_MAX_LENGTH}
              disabled={Boolean(mutation)}
              aria-required="true"
              aria-invalid={Boolean(titleError)}
              aria-describedby={titleError ? 'request-title-error' : undefined}
              placeholder={`VD: ${composeContext.formSnapshot.name} - ${composeContext.requesterSnapshot.fullName}`}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => setTitleTouched(true)}
            />
            {titleError && (
              <small id="request-title-error" className="dynamic-form-error" role="alert">{titleError}</small>
            )}
          </label>
          <DynamicFormRenderer
            ref={rendererRef}
            formSnapshot={composeFormSnapshot}
            initialValues={composeContext.formData}
            systemAutoFillValues={composeContext.systemAutoFillValues}
            mode="edit"
            allowFileDelete
            onChange={setFormData}
            onFileOperationChange={setIsFilesBusy}
          />
        </div>
      </SurfaceCard>
    </>
  }

  if (!request) return <ErrorState onRetry={() => void load()} />

  const editable = !isApproverView && request.availableActions.canEdit
  const commentEntries = [...history].filter((item) => item.action === 'COMMENTED').reverse()
  const timelineEntries = buildRequestTimeline(history, {
    currentUserId,
    workflowSnapshot: request.workflowSnapshot,
    currentStepKey: request.currentStepKey,
    currentStepName: request.currentStepName,
  })
  const statusCallout = buildRequestStatusCallout(request, history)
  const progressFooter = buildRequestProgressFooter(request, history)
  const formName = request.formSnapshot?.name ?? request.form?.name ?? `Form v${request.formVersion}`
  const headerTitle = request.title?.trim() || formName
  const showFormNameInMeta =
    formName.trim().length > 0 &&
    headerTitle.trim().toLocaleLowerCase('vi') !== formName.trim().toLocaleLowerCase('vi')
  const isInitialDraft = request.status === requestStatus.draft && !isApproverView
  const showChatter = !isInitialDraft || commentEntries.length > 0 || timelineEntries.length > 1
  const ownsPendingTask = Boolean(
    request.status === requestStatus.inProgress
      && approvalTask?.status === approvalTaskStatus.pending
      && approvalTask.assigneeUserId === currentUserId
      && (!request.currentApprovalTaskId || approvalTask.id === request.currentApprovalTaskId),
  )
  const canApprove = Boolean(ownsPendingTask && request.availableActions.canApprove && approvalTask?.availableActions?.canApprove)
  const canReject = Boolean(ownsPendingTask && request.availableActions.canReject && approvalTask?.availableActions?.canReject)
  const canRequestRevision = Boolean(ownsPendingTask && request.availableActions.canRequestRevision && approvalTask?.availableActions?.canRequestRevision)
  const canReassign = Boolean(ownsPendingTask && (request.availableActions.canReassign ?? true) && approvalTask?.availableActions?.canReassign)
  const hasSecondaryActions = canReassign
  const detailFormSnapshot = stripHeaderFieldsFromSnapshot(request.formSnapshot)
  const currentApproverLabel = formatCurrentApproversLabel(request, approvalTask)
  const progressSteps = buildWorkflowProgressSteps(request, history, currentApproverLabel)
  const hasActiveApprovalSla = request.status === requestStatus.inProgress
  const activeDueAt = hasActiveApprovalSla && isApproverView ? approvalTask?.dueAt : undefined
  const showOverdueBadge = hasActiveApprovalSla && (isApproverView || ownsPendingTask) && Boolean(approvalTask?.isOverdue)

  return <>
    <nav className="detail-breadcrumb" aria-label="Điều hướng phiếu">
      <button className="breadcrumb-link" type="button" onClick={navigateBack}>
        {isMonitoringView ? 'Theo dõi phiếu' : isApproverView ? 'Phê duyệt' : 'Phiếu của tôi'}
      </button>
      <span aria-hidden="true">/</span>
      <strong>{request.requestNo}</strong>
    </nav>

    <section className="department-detail-summary request-detail-header">
      <div className="department-detail-summary-main request-summary-main">
        <div className="request-summary-title-row">
          <h1 className="break-words">{headerTitle}</h1>
          <RequestStatusBadge status={request.status} />
          {showOverdueBadge && (
            <span className="approval-overdue-badge">Quá hạn</span>
          )}
        </div>
        <p className="request-summary-meta">
          <span className="request-summary-code">{request.requestNo}</span>
          {showFormNameInMeta && (
            <>
              <span>·</span>
              <span>{formName}</span>
            </>
          )}
          <span>·</span>
          <span>{request.requesterSnapshot.fullName}</span>
        </p>
      </div>
      <div className="department-detail-actions request-header-actions" aria-label="Thao tác phiếu">
        <button className="secondary-button compact-button" type="button" disabled={Boolean(mutation)} onClick={navigateBack}>← Quay lại</button>
        {!isApproverView && request.availableActions.canDelete && <button className="danger-outline-button compact-button" type="button" disabled={Boolean(mutation)} onClick={() => setConfirmAction('delete')}>Xóa</button>}
        {editable && <button className="secondary-button compact-button" type="button" disabled={Boolean(mutation) || isFilesBusy || !isDirty} onClick={() => void saveDraft()}>{mutation === 'save' ? 'Đang lưu...' : request.status === requestStatus.draft ? 'Lưu nháp' : 'Lưu thay đổi'}</button>}
        {!isApproverView && request.availableActions.canSubmit && <button className="primary-button compact-button" type="button" disabled={Boolean(mutation) || isFilesBusy} onClick={() => void send('submit')}>{mutation === 'submit' ? 'Đang gửi...' : 'Gửi phiếu'}</button>}
        {!isApproverView && request.availableActions.canResubmit && <button className="primary-button compact-button" type="button" disabled={Boolean(mutation) || isFilesBusy} onClick={() => void send('resubmit')}>{mutation === 'resubmit' ? 'Đang gửi...' : 'Gửi lại phiếu'}</button>}
        {canRequestRevision && <button className="secondary-button compact-button" type="button" disabled={Boolean(mutation)} onClick={() => { setDecisionComment(''); setDecisionCommentTouched(false); setDecisionAction('revision') }}>Yêu cầu bổ sung</button>}
        {canReject && <button className="danger-outline-button compact-button" type="button" disabled={Boolean(mutation)} onClick={() => { setDecisionComment(''); setDecisionCommentTouched(false); setDecisionAction('reject') }}>Từ chối</button>}
        {canApprove && <button className="primary-button compact-button" type="button" disabled={Boolean(mutation)} onClick={() => { setDecisionComment(''); setDecisionCommentTouched(false); setDecisionAction('approve') }}>Phê duyệt</button>}
        {hasSecondaryActions && (
          <div className="user-action-menu" ref={actionMenuRef}>
            <button
              className="secondary-button compact-button"
              type="button"
              disabled={Boolean(mutation)}
              aria-haspopup="menu"
              aria-expanded={isActionMenuOpen}
              onClick={() => setIsActionMenuOpen((open) => !open)}
            >
              ⋯ Thao tác
            </button>
            {isActionMenuOpen && (
              <div className="user-action-menu-popover" role="menu">
                {canReassign && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={Boolean(mutation)}
                    onClick={() => {
                      setIsActionMenuOpen(false)
                      setIsReassignOpen(true)
                    }}
                  >
                    Chuyển người duyệt
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>

    {request.definitionVersion.status === 'OUTDATED' && (
      <section className="request-version-callout" role="alert">
        <div>
          <strong>Phiếu nháp đang dùng phiên bản cũ</strong>
          <p>Form hoặc Workflow của phiếu này không còn được phát hành. Bạn vẫn có thể xem hoặc xóa nháp, nhưng không thể sửa hay gửi nháp này.</p>
          {request.definitionVersion.currentForm && request.definitionVersion.currentWorkflow
            ? <span>Hiện hành: {request.definitionVersion.currentForm.name} v{request.definitionVersion.currentForm.version} · Workflow v{request.definitionVersion.currentWorkflow.version}</span>
            : <span>Hiện chưa có cặp Form–Workflow PUBLISHED thay thế.</span>}
        </div>
        {request.availableActions.canRecreate && <button className="primary-button" type="button" disabled={Boolean(mutation)} onClick={() => void recreateDraft()}>{mutation === 'recreate' ? 'Đang tạo...' : 'Tạo phiếu mới từ nháp cũ'}</button>}
      </section>
    )}

    {migrationReview.length > 0 && (
      <section className="request-migration-callout" role="status">
        <strong>Dữ liệu cần kiểm tra lại</strong>
        <p>Một số trường không thể sao chép tự động từ nháp cũ. Hãy bổ sung trước khi gửi phiếu.</p>
        <ul>{migrationReview.map((item) => <li key={`${item.fieldKey}:${item.reason}`}><b>{item.label}</b><span>{item.message}</span></li>)}</ul>
      </section>
    )}

    {progressSteps.length > 0 && (request.status !== requestStatus.draft || Boolean(isApproverView && approvalTask)) && (
      <section className="request-progress-strip" aria-label="Tiến độ xử lý phiếu">
        <div className="request-progress-track">
          {(Boolean(activeDueAt) || Boolean(progressFooter?.occurredAt)) && (
            <div className="request-progress-header">
              <span className="request-progress-heading">Tiến trình phê duyệt</span>
              <div className="request-progress-meta">
                {progressFooter?.occurredAt ? (
                  <span className="request-progress-due">
                    {progressFooter.timestampLabel} <strong>{progressFooter.occurredAt}</strong>
                  </span>
                ) : activeDueAt ? (
                  <span className={`request-progress-due${approvalTask?.isOverdue ? ' is-overdue' : ''}`}>
                    Hạn bước hiện tại: <strong>{formatDateTime(activeDueAt, 'date-first')}</strong>
                    {approvalTask?.isOverdue && <span className="approval-overdue-badge">Quá hạn</span>}
                  </span>
                ) : null}
              </div>
            </div>
          )}
          <ol className="request-progress-steps">
            {progressSteps.map((step, index) => (
              <li key={step.key} className={`request-progress-step is-${step.state}`}>
                <span className="request-progress-dot" aria-hidden="true">
                  {step.state === 'done'
                    ? <Check size={11} strokeWidth={2.8} />
                    : step.state === 'danger'
                      ? <X size={11} strokeWidth={2.8} />
                      : step.state === 'warning'
                        ? <RotateCcw size={11} strokeWidth={2.6} />
                        : index + 1}
                </span>
                <span className="request-progress-copy">
                  <strong>{step.label}</strong>
                  {step.sublabel && <small>{step.sublabel}</small>}
                </span>
              </li>
            ))}
          </ol>
          {progressFooter && (
            <footer className="request-progress-footer" role="status">
              <div className="request-progress-rejection-reason">
                <span
                  className={`request-progress-rejection-dot is-${progressFooter.tone}`}
                  aria-hidden="true"
                />
                <span>
                  <strong>{progressFooter.label}</strong> {progressFooter.message}
                </span>
              </div>
              {progressFooter.meta && (
                <span className="request-progress-rejection-meta">{progressFooter.meta}</span>
              )}
            </footer>
          )}
        </div>
      </section>
    )}

    {statusCallout && (
      <section className={`request-revision-callout${statusCallout.tone === 'danger' ? ' is-danger' : ''}`} role="status">
        <strong>{statusCallout.title}</strong>
        <p>
          {statusCallout.reasonLabel ? <strong>{statusCallout.reasonLabel}: </strong> : null}
          {statusCallout.message}
        </p>
        {statusCallout.meta && <span>{statusCallout.meta}</span>}
      </section>
    )}

    <SurfaceCard className="request-detail-form-card request-preview-matched-sheet" inert={Boolean(mutation)} aria-busy={Boolean(mutation)}>
      <header className="request-sheet-header">
        <div className="request-sheet-heading-copy">
          <h2>Nội dung phiếu</h2>
          {editable && request.formSnapshot?.description && <p>{request.formSnapshot.description}</p>}
        </div>
      </header>
      <div className="request-sheet-dynamic-fields">
        {editable && (
          <label className={`request-title-field${titleError ? ' has-error' : ''}`}>
            <span className="request-title-label-row">
              <span className="required-field-label">Tiêu đề</span>
              <small className="request-title-counter">{title.length}/{REQUEST_TITLE_MAX_LENGTH}</small>
            </span>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              maxLength={REQUEST_TITLE_MAX_LENGTH}
              disabled={Boolean(mutation)}
              aria-required="true"
              aria-invalid={Boolean(titleError)}
              aria-describedby={titleError ? 'request-title-error' : undefined}
              placeholder={`VD: ${formName} - ${request.requesterSnapshot.fullName}`}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => setTitleTouched(true)}
            />
            {titleError && (
              <small id="request-title-error" className="dynamic-form-error" role="alert">{titleError}</small>
            )}
          </label>
        )}
        <DynamicFormRenderer
          ref={rendererRef}
          formSnapshot={detailFormSnapshot}
          initialValues={request.formData}
          systemAutoFillValues={request.systemAutoFillValues ?? {
            REQUEST_CODE: request.requestNo,
            REQUEST_STATUS: workflowStatusLabel(request.status),
          }}
          mode={editable ? 'edit' : 'readonly'}
          requestId={request.id}
          allowFileDelete={editable}
          onChange={setFormData}
          onFileOperationChange={setIsFilesBusy}
        />
      </div>
    </SurfaceCard>

    {showChatter && (
      <SurfaceCard className="request-history-card" id="request-comments">
        <header className="request-chatter-heading">
          <div className="request-chatter-heading-title">
            <MessageSquareText size={16} aria-hidden="true" />
            <h2>Trao đổi &amp; Lịch sử</h2>
          </div>

          <div className="request-chatter-tabs" role="tablist" aria-label="Trao đổi và lịch sử thao tác">
            <button
              type="button"
              role="tab"
              aria-selected={chatterTab === 'HISTORY'}
              className={chatterTab === 'HISTORY' ? 'is-active' : undefined}
              onClick={() => setChatterTab('HISTORY')}
            >
              Lịch sử thao tác ({timelineEntries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chatterTab === 'COMMENT'}
              className={chatterTab === 'COMMENT' ? 'is-active' : undefined}
              onClick={() => setChatterTab('COMMENT')}
            >
              Bình luận ({commentEntries.length})
            </button>
          </div>
        </header>

        {chatterTab === 'COMMENT' ? (
          <div className="request-chatter-panel">
            {request.availableActions.canComment && <div className="request-comment-box">
              <textarea
                ref={commentInputRef}
                rows={2}
                value={commentInput}
                maxLength={2000}
                disabled={mutation !== null}
                placeholder="Nhập bình luận về phiếu..."
                onChange={(event) => handleCommentChange(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                    event.preventDefault()
                    void submitComment()
                  }
                }}
              />
              <div className="request-comment-box-actions">
                <button
                  type="button"
                  className="primary-button compact-button"
                  disabled={mutation !== null || !commentInput.trim()}
                  onClick={() => void submitComment()}
                >
                  {mutation === 'comment' ? 'Đang gửi...' : 'Gửi'}
                </button>
              </div>
            </div>}

            {commentEntries.length === 0 ? (
              <p className="request-history-empty">Chưa có bình luận nào.</p>
            ) : (
              <ol className="request-comment-list">
                {commentEntries.map((item) => {
                  const name = actorName(item)
                  const metaParts = [item.actorSnapshot?.employeeCode, item.actorSnapshot?.departmentName].filter(Boolean)
                  return (
                    <li key={item._id} className="request-comment-item">
                      <span className="request-comment-avatar" aria-hidden="true">{actorInitials(name)}</span>
                      <div className="request-comment-content">
                        <div className="request-comment-meta">
                          <div className="request-comment-author">
                            <strong>{name}</strong>
                            {metaParts.length > 0 && <span className="request-comment-submeta">{metaParts.join(' · ')}</span>}
                          </div>
                          <time className="request-comment-time" dateTime={item.occurredAt}>
                            {formatDateTime(item.occurredAt, 'date-first')}
                          </time>
                        </div>
                        {item.comment && <p className="request-comment-body">{item.comment}</p>}
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        ) : timelineEntries.length === 0 ? (
          <p className="request-history-empty">Chưa có lịch sử xử lý.</p>
        ) : (
          <ol className="request-timeline">
            {timelineEntries.map((entry) => (
              <li key={entry.id} className={`is-tone-${entry.tone}`}>
                <span className="request-timeline-marker" aria-hidden="true">
                  {entry.isCompletedSuccess && <Check size={9} strokeWidth={3} />}
                </span>
                <div>
                  <span className="request-timeline-summary">
                    <strong className="request-timeline-actor">{entry.actorLabel}</strong>
                    {entry.actionLabel ? ` ${entry.actionLabel}` : ''}
                    {entry.stepName && <span className="request-timeline-step"> (Bước: {entry.stepName})</span>}
                    {entry.revisionBadge && <span className="request-timeline-revision"> ({entry.revisionBadge})</span>}
                  </span>
                  <time>{formatDateTime(entry.occurredAt, 'date-first')}</time>
                  {entry.comment && (
                    <p>
                      {entry.commentLabel ? <strong>{entry.commentLabel}: </strong> : null}
                      {entry.comment}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </SurfaceCard>
    )}

    {confirmAction && <ConfirmDialog
      title={confirmTitle(confirmAction)}
      description={confirmDescription(confirmAction)}
      confirmLabel={confirmLabel(confirmAction)}
      tone="danger"
      isConfirming={mutation === confirmAction}
      onCancel={() => { if (!mutation) setConfirmAction(null) }}
      onConfirm={() => void confirmCloseAction()}
    />}

    {decisionAction && <ConfirmDialog
      title={decisionTitle(decisionAction)}
      description={decisionDescription(decisionAction)}
      confirmLabel={decisionLabel(decisionAction)}
      tone={decisionAction === 'reject' ? 'danger' : decisionAction === 'revision' ? 'warning' : 'primary'}
      isConfirming={mutation === `decision-${decisionAction}`}
      confirmDisabled={decisionAction !== 'approve' && decisionComment.trim().length === 0}
      onCancel={() => { if (!mutation) { setDecisionAction(null); setDecisionComment(''); setDecisionCommentTouched(false) } }}
      onConfirm={() => void confirmDecision()}
    ><label className="request-reason-field">
      <span>{decisionAction === 'approve' ? 'Ghi chú (không bắt buộc)' : decisionAction === 'reject' ? 'Lý do từ chối' : 'Nội dung cần bổ sung'} {decisionAction !== 'approve' && <b aria-hidden="true">*</b>}</span>
      <textarea
        rows={4}
        maxLength={2000}
        value={decisionComment}
        aria-invalid={decisionAction !== 'approve' && decisionCommentTouched && decisionComment.trim().length === 0}
        placeholder={decisionAction === 'approve' ? 'Nhập ghi chú phê duyệt (nếu có)...' : decisionAction === 'reject' ? 'Nhập lý do từ chối...' : 'Nêu rõ thông tin hoặc tài liệu người gửi cần bổ sung...'}
        onChange={(event) => setDecisionComment(event.target.value)}
        onBlur={() => { if (decisionAction !== 'approve') setDecisionCommentTouched(true) }}
        autoFocus
      />
      {decisionAction !== 'approve' && decisionCommentTouched && decisionComment.trim().length === 0 && (
        <small className="field-error" role="alert">
          {decisionAction === 'reject' ? 'Lý do từ chối là bắt buộc.' : 'Nội dung cần bổ sung là bắt buộc.'}
        </small>
      )}
    </label></ConfirmDialog>}

    {isReassignOpen && approvalTask && (
      <ReassignTaskDialog
        taskId={approvalTask.id}
        requestNo={request.requestNo}
        stepName={approvalTask.stepName}
        isSubmitting={mutation === 'reassign'}
        onCancel={() => { if (!mutation) setIsReassignOpen(false) }}
        onConfirm={(newAssigneeUserId, reassignReason) => void confirmReassign(newAssigneeUserId, reassignReason)}
      />
    )}
  </>
}

function RequestNotFound({ onBack }: { onBack: () => void }) {
  return <section className="data-state error-state" role="alert"><p className="state-kicker">KHÔNG TÌM THẤY PHIẾU</p><h2>Phiếu không tồn tại hoặc bạn không có quyền xem.</h2><p>Kiểm tra lại đường dẫn hoặc quay về danh sách phiếu của bạn.</p><button className="secondary-button" type="button" onClick={onBack}>Quay lại danh sách</button></section>
}

function stripHeaderFieldsFromSnapshot(snapshot?: RequestRecord['formSnapshot']): RequestRecord['formSnapshot'] {
  if (!snapshot) return snapshot
  const fields = snapshot.fields.filter((field) => (
    field.autoFill?.source !== 'REQUEST_CODE' && field.autoFill?.source !== 'REQUEST_STATUS'
  ))
  return { ...snapshot, fields }
}

interface ProgressStepItem {
  key: string
  label: string
  sublabel?: string
  state: 'done' | 'current' | 'warning' | 'danger' | 'pending'
}

function formatCurrentApproversLabel(request: RequestRecord, approvalTask: ApprovalTask | null): string | undefined {
  const names = request.currentApprovers?.length
    ? request.currentApprovers
    : approvalTask?.assigneeSnapshot?.fullName
      ? [approvalTask.assigneeSnapshot.fullName]
      : []
  if (!names.length) return undefined
  if (names.length <= 2) return names.join(', ')
  return `${names.slice(0, 2).join(', ')} (+${names.length - 2})`
}

function evaluateConditionResultForProgress(
  request: RequestRecord,
  step: NonNullable<RequestRecord['workflowSnapshot']>['steps'][number],
  evaluatedByStep: ReadonlyMap<string, boolean>,
): boolean | undefined {
  if (evaluatedByStep.has(step.stepKey)) return evaluatedByStep.get(step.stepKey)
  const condition = step.condition
  if (!condition) return undefined
  if (condition.source === 'APPROVAL_OUTCOME' && condition.fieldKey === 'decision') {
    const expected = String(condition.value ?? '').toUpperCase()
    if (condition.operator === 'EQUALS') {
      if (expected === 'APPROVED') return true
      if (expected === 'REJECTED') return false
    }
    if (condition.operator === 'NOT_EQUALS') {
      if (expected === 'REJECTED') return true
      if (expected === 'APPROVED') return false
    }
    return undefined
  }
  if (request.status === requestStatus.draft) return undefined
  const actual = condition.source === 'FORM_FIELD'
    ? request.formData?.[condition.fieldKey]
    : condition.source === 'REQUESTER_ATTRIBUTE'
      ? (request.requesterSnapshot as unknown as Record<string, unknown>)?.[condition.fieldKey]
      : undefined
  if (actual === undefined || actual === null) return undefined
  const target = condition.value
  if (condition.operator === 'EQUALS') return actual === target
  if (condition.operator === 'NOT_EQUALS') return actual !== target
  if (condition.operator === 'IN' && Array.isArray(target)) return target.includes(actual)
  const leftNum = typeof actual === 'number' ? actual : Number(actual)
  const rightNum = typeof target === 'number' ? target : Number(target)
  if (!Number.isFinite(leftNum) || !Number.isFinite(rightNum)) return undefined
  if (condition.operator === 'GREATER_THAN') return leftNum > rightNum
  if (condition.operator === 'GREATER_THAN_OR_EQUALS') return leftNum >= rightNum
  if (condition.operator === 'LESS_THAN') return leftNum < rightNum
  if (condition.operator === 'LESS_THAN_OR_EQUALS') return leftNum <= rightNum
  return undefined
}

function buildWorkflowProgressSteps(
  request: RequestRecord,
  history: readonly ApprovalHistory[],
  currentApproverLabel?: string,
): ProgressStepItem[] {
  const workflowSteps = request.workflowSnapshot?.steps ?? []
  const stepByKey = new Map(workflowSteps.map((step) => [step.stepKey, step]))
  const evaluatedByStep = new Map<string, boolean>()
  const lastDecisionByStep = new Map<string, ApprovalHistory['action']>()
  for (const item of history) {
    if (item.stepKey && item.action === 'CONDITION_EVALUATED' && typeof item.metadata?.result === 'boolean') {
      evaluatedByStep.set(item.stepKey, item.metadata.result)
    }
    if (item.stepKey && (item.action === 'APPROVED' || item.action === 'REJECTED' || item.action === 'REVISION_REQUESTED')) {
      lastDecisionByStep.set(item.stepKey, item.action)
    }
  }

  const orderedApprovals: Array<{ stepKey: string; name: string }> = []
  const seenKeys = new Set<string>()
  let hasUndeterminedBranch = false

  let cursorKey: string | undefined = request.workflowSnapshot?.startStepKey
  for (let guard = 0; guard < workflowSteps.length && cursorKey; guard += 1) {
    if (seenKeys.has(cursorKey)) break
    seenKeys.add(cursorKey)
    const step = stepByKey.get(cursorKey)
    if (!step) break
    if (step.type === 'APPROVAL') {
      orderedApprovals.push({ stepKey: step.stepKey, name: step.name || step.stepKey })
      cursorKey = step.onNextStepKey ?? step.onApproveStepKey
      continue
    }
    if (step.type === 'CONDITION') {
      const outcome = evaluateConditionResultForProgress(request, step, evaluatedByStep)
      if (outcome === undefined) {
        if (step.onTrueStepKey && step.onTrueStepKey === step.onFalseStepKey) {
          cursorKey = step.onTrueStepKey
          continue
        }
        hasUndeterminedBranch = true
        break
      }
      cursorKey = outcome ? step.onTrueStepKey : step.onFalseStepKey
      continue
    }
    if (step.type === 'END') break
    cursorKey = step.onNextStepKey
  }

  // Ensure any approval step already acted on or currently active is represented even if a non-default branch was taken.
  for (const step of workflowSteps) {
    if (step.type === 'APPROVAL' && !seenKeys.has(step.stepKey)) {
      if (step.stepKey === request.currentStepKey || lastDecisionByStep.has(step.stepKey)) {
        seenKeys.add(step.stepKey)
        orderedApprovals.push({ stepKey: step.stepKey, name: step.name || step.stepKey })
      }
    }
  }

  const isDraft = request.status === requestStatus.draft
  const steps: ProgressStepItem[] = [
    {
      key: '__SUBMIT__',
      label: 'Tạo & gửi phiếu',
      state: isDraft ? 'current' : 'done',
      ...(isDraft ? { sublabel: 'Bản nháp' } : {}),
    },
  ]

  for (const approval of orderedApprovals) {
    const isCurrent = request.currentStepKey === approval.stepKey
    const lastDecision = lastDecisionByStep.get(approval.stepKey)
    if (request.status === requestStatus.inProgress && isCurrent) {
      steps.push({
        key: approval.stepKey,
        label: approval.name,
        ...(currentApproverLabel ? { sublabel: currentApproverLabel } : {}),
        state: 'current',
      })
    } else if (request.status === requestStatus.revisionRequested && isCurrent) {
      steps.push({ key: approval.stepKey, label: approval.name, sublabel: 'Yêu cầu bổ sung', state: 'warning' })
    } else if (request.status === requestStatus.rejected && lastDecision === 'REJECTED') {
      steps.push({ key: approval.stepKey, label: approval.name, sublabel: 'Đã từ chối', state: 'danger' })
    } else if (request.status === requestStatus.approved || lastDecision === 'APPROVED') {
      steps.push({ key: approval.stepKey, label: approval.name, state: 'done' })
    } else {
      steps.push({ key: approval.stepKey, label: approval.name, state: 'pending' })
    }
  }

  const completionState: ProgressStepItem = request.status === requestStatus.approved
    ? { key: '__END__', label: 'Kết thúc', sublabel: 'Đã phê duyệt', state: 'done' }
    : request.status === requestStatus.rejected
      ? { key: '__END__', label: 'Kết thúc', state: 'pending' }
      : request.status === requestStatus.cancelled
        ? { key: '__END__', label: 'Kết thúc', sublabel: 'Đã hủy', state: 'danger' }
        : request.status === requestStatus.voided
          ? { key: '__END__', label: 'Kết thúc', sublabel: 'Đã vô hiệu hóa', state: 'danger' }
          : {
              key: '__END__',
              label: 'Kết thúc',
              ...(hasUndeterminedBranch ? { sublabel: 'Theo nhánh điều kiện' } : {}),
              state: 'pending',
            }
  steps.push(completionState)
  return steps
}

function actorName(item: ApprovalHistory): string {
  return item.actorSnapshot?.fullName || 'Hệ thống'
}

interface RequestStatusCallout {
  tone: 'warning' | 'danger'
  title: string
  reasonLabel?: string
  message: string
  meta: string
}

interface RequestProgressFooter {
  tone: 'danger' | 'warning'
  label: string
  message: string
  meta: string
  timestampLabel: string
  occurredAt?: string
}

function buildRequestProgressFooter(
  request: RequestRecord,
  history: readonly ApprovalHistory[],
): RequestProgressFooter | null {
  const stepOptions = {
    workflowSnapshot: request.workflowSnapshot,
    currentStepKey: request.currentStepKey,
    currentStepName: request.currentStepName,
  }
  if (request.status === requestStatus.rejected) {
    const latestRejection = [...history].reverse().find((item) => item.action === 'REJECTED')
    const occurredAtRaw = latestRejection?.occurredAt ?? request.completedAt
    if (!latestRejection && !occurredAtRaw) return null
    const stepName = latestRejection ? resolveHistoryStepName(latestRejection, stepOptions) : undefined
    const occurredAt = occurredAtRaw ? formatDateTime(occurredAtRaw, 'date-first') : undefined
    return {
      tone: 'danger',
      label: 'Lý do từ chối:',
      message: latestRejection?.comment?.trim() || 'Không có lý do cụ thể',
      meta: [
        latestRejection ? actorName(latestRejection) : 'Hệ thống',
        stepName,
        occurredAt,
      ].filter(Boolean).join(' · '),
      timestampLabel: 'Từ chối lúc:',
      occurredAt,
    }
  }
  if (request.status === requestStatus.revisionRequested) {
    const latestRevision = [...history].reverse().find((item) => item.action === 'REVISION_REQUESTED')
    if (!latestRevision) return null
    const stepName = resolveHistoryStepName(latestRevision, stepOptions)
    const occurredAt = formatDateTime(latestRevision.occurredAt, 'date-first')
    return {
      tone: 'warning',
      label: 'Yêu cầu bổ sung:',
      message: latestRevision.comment?.trim() || 'Người phê duyệt yêu cầu cập nhật lại thông tin trên phiếu.',
      meta: [
        actorName(latestRevision),
        stepName,
        occurredAt,
      ].filter(Boolean).join(' · '),
      timestampLabel: 'Yêu cầu lúc:',
      occurredAt,
    }
  }
  return null
}

function buildRequestStatusCallout(
  request: RequestRecord,
  history: readonly ApprovalHistory[],
): RequestStatusCallout | null {
  if (request.status === requestStatus.voided) {
    const latestVoid = [...history].reverse().find((item) => item.action === 'VOIDED')
    const reason = request.voidReason?.trim() || latestVoid?.comment?.trim()
    if (!reason) return null
    const occurredAt = latestVoid?.occurredAt ?? request.voidedAt
    return {
      tone: 'danger',
      title: 'Phiếu đã bị vô hiệu hóa',
      reasonLabel: 'Lý do',
      message: reason,
      meta: [
        latestVoid ? actorName(latestVoid) : 'Hệ thống',
        occurredAt ? formatDateTime(occurredAt, 'date-first') : undefined,
      ].filter(Boolean).join(' · '),
    }
  }
  return null
}

function actorInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'HT'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

function confirmTitle(_action: ConfirmAction): string {
  return 'Xóa phiếu nháp?'
}

function confirmDescription(_action: ConfirmAction): string {
  return 'Phiếu nháp sẽ bị xóa vĩnh viễn và không thể khôi phục.'
}

function confirmLabel(_action: ConfirmAction): string {
  return 'Xóa phiếu'
}

function decisionTitle(action: DecisionAction): string {
  if (action === 'approve') return 'Phê duyệt phiếu?'
  if (action === 'reject') return 'Từ chối phiếu?'
  return 'Yêu cầu bổ sung thông tin?'
}

function decisionDescription(action: DecisionAction): string {
  if (action === 'approve') return 'Xác nhận hoàn tất phần xử lý của bạn tại bước hiện tại.'
  if (action === 'reject') return 'Phiếu sẽ bị từ chối và thông báo kèm lý do sẽ được gửi đến người tạo phiếu.'
  return 'Phiếu sẽ được trả về cho người gửi để cập nhật nội dung.'
}

function decisionLabel(action: DecisionAction): string {
  if (action === 'approve') return 'Xác nhận phê duyệt'
  if (action === 'reject') return 'Xác nhận từ chối'
  return 'Gửi yêu cầu bổ sung'
}

function stripPendingFiles(formData: Record<string, unknown>): {
  cleanData: Record<string, unknown>
  pendingKeys: Array<{ fieldKey: string; multiple: boolean; entries: string[] }>
} {
  const cleanData: Record<string, unknown> = { ...formData }
  const pendingKeys: Array<{ fieldKey: string; multiple: boolean; entries: string[] }> = []

  for (const [fieldKey, value] of Object.entries(formData)) {
    if (typeof value === 'string' && value.startsWith(PENDING_FILE_PREFIX)) {
      pendingKeys.push({ fieldKey, multiple: false, entries: [value] })
      delete cleanData[fieldKey]
      continue
    }
    if (Array.isArray(value)) {
      const pendingEntries = value.filter((item): item is string => typeof item === 'string' && item.startsWith(PENDING_FILE_PREFIX))
      if (pendingEntries.length > 0) {
        pendingKeys.push({ fieldKey, multiple: true, entries: pendingEntries })
        const remaining = value.filter((item) => !(typeof item === 'string' && item.startsWith(PENDING_FILE_PREFIX)))
        if (remaining.length > 0) cleanData[fieldKey] = remaining
        else delete cleanData[fieldKey]
      }
    }
  }
  return { cleanData, pendingKeys }
}

function normalizeFingerprintValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeFingerprintValue)
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined && entryValue !== '')
      .toSorted(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
    return Object.fromEntries(entries.map(([key, entryValue]) => [key, normalizeFingerprintValue(entryValue)]))
  }
  return value
}

function canonicalRequestFingerprint(titleValue: string, data: Record<string, unknown>): string {
  return JSON.stringify({
    title: titleValue.trim(),
    formData: normalizeFingerprintValue(data),
  })
}

function migrationReviewKey(requestId: string): string {
  return `workflow:request-migration-review:${requestId}`
}

function readMigrationReview(requestId: string): DraftMigrationReviewItem[] {
  const key = migrationReviewKey(requestId)
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return []
    sessionStorage.removeItem(key)
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value.filter((item): item is DraftMigrationReviewItem => (
      typeof item === 'object'
      && item !== null
      && 'fieldKey' in item
      && typeof item.fieldKey === 'string'
      && 'label' in item
      && typeof item.label === 'string'
      && 'reason' in item
      && typeof item.reason === 'string'
      && 'message' in item
      && typeof item.message === 'string'
    ))
  } catch {
    return []
  }
}
