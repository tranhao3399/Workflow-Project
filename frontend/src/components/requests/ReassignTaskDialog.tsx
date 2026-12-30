import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useMotionTokens, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { motion } from 'motion/react'
import { ApiError } from '../../services/api-client'
import { listReassignCandidates } from '../../services/approvals.service'
import type { ApprovalReassignCandidate } from '../../types/workflow'
import { normalizeSearchText } from '../../utils/formatters'

interface ReassignTaskDialogProps {
  taskId: string
  stepName: string
  isSubmitting: boolean
  onCancel: () => void
  onConfirm: (newAssigneeUserId: string, reason: string) => void
}

type ScopeFilter = 'all' | 'peers'

export function ReassignTaskDialog({
  taskId,
  stepName,
  isSubmitting,
  onCancel,
  onConfirm,
}: ReassignTaskDialogProps) {
  const [candidates, setCandidates] = useState<ApprovalReassignCandidate[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<{ message: string; forbidden: boolean } | null>(null)
  const [search, setSearch] = useState('')
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all')
  const [selectedUserId, setSelectedUserId] = useState('')
  const [reason, setReason] = useState('')
  const [reasonTouched, setReasonTouched] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const candidateLoadRef = useRef<AbortController | null>(null)
  const shouldReduceMotion = useShouldReduceMotion()
  const { spring, transition } = useMotionTokens()

  const loadCandidates = useCallback(async () => {
    candidateLoadRef.current?.abort()
    const controller = new AbortController()
    candidateLoadRef.current = controller
    setIsLoading(true)
    setLoadError(null)
    setCandidates([])
    setSelectedUserId('')
    try {
      const result = await listReassignCandidates(taskId, controller.signal)
      if (!controller.signal.aborted) setCandidates(result)
    } catch (error) {
      if (controller.signal.aborted) return
      setLoadError({
        message: error instanceof Error ? error.message : 'Không thể tải danh sách nhân viên đủ điều kiện.',
        forbidden: error instanceof ApiError && error.status === 403,
      })
    } finally {
      if (!controller.signal.aborted) setIsLoading(false)
    }
  }, [taskId])

  // Initial candidate list fetch on dialog open.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void loadCandidates()
    return () => candidateLoadRef.current?.abort()
  }, [loadCandidates])

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !isSubmitting) onCancel()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.cancelAnimationFrame(frameId)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isSubmitting, onCancel])

  const peerCandidates = useMemo(
    () => candidates.filter((item) => item.isSamePosition || item.isSameDepartment),
    [candidates],
  )

  const filteredCandidates = useMemo(() => {
    const base = scopeFilter === 'peers' ? peerCandidates : candidates
    const query = normalizeSearchText(search)
    if (!query) return base
    return base.filter((item) =>
      [
        item.fullName,
        item.employeeCode ?? '',
        item.positionName ?? '',
        item.departmentName ?? '',
        item.workUnitName ?? '',
      ].some((field) => normalizeSearchText(field).includes(query)),
    )
  }, [candidates, peerCandidates, scopeFilter, search])

  const canSubmit = !isLoading && !loadError && !isSubmitting
    && reason.trim().length > 0 && candidates.some((candidate) => candidate.userId === selectedUserId)

  return (
    <motion.div
      className="modal-backdrop"
      role="presentation"
      initial={shouldReduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={transition.fade}
    >
      <motion.section
        className="confirm-panel reassign-task-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reassign-dialog-title"
        initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={spring.dialog}
      >
        <div className="reassign-dialog-header">
          <div>
            <h2 id="reassign-dialog-title">Chuyển giao phê duyệt</h2>
            <p className="reassign-dialog-subtitle">
              Bước hiện tại: <strong>{stepName}</strong>
            </p>
          </div>
          <button
            className="reassign-dialog-close"
            type="button"
            aria-label="Đóng hộp thoại"
            disabled={isSubmitting}
            onClick={onCancel}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="reassign-toolbar">
          <label className="reassign-recipient-label" id="reassign-recipient-label" htmlFor="reassign-recipient-search">Người nhận chuyển giao <b aria-hidden="true">*</b></label>
          <div className="reassign-search-box">
            <Search size={15} aria-hidden="true" />
            <input
              id="reassign-recipient-search"
              ref={searchInputRef}
              type="text"
              value={search}
              disabled={isLoading || isSubmitting || Boolean(loadError)}
              placeholder="Tìm theo tên, mã nhân viên (NV-...), chức danh, phòng ban..."
              aria-label="Tìm kiếm người nhận chuyển giao"
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                className="reassign-search-clear"
                type="button"
                disabled={isSubmitting}
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => {
                  setSearch('')
                  searchInputRef.current?.focus()
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>

          {peerCandidates.length > 0 && (
            <div className="reassign-scope-pills" role="tablist" aria-label="Bộ lọc nhanh nhân viên">
              <button
                className={scopeFilter === 'all' ? 'is-active' : ''}
                type="button"
                role="tab"
                disabled={isSubmitting}
                aria-selected={scopeFilter === 'all'}
                onClick={() => setScopeFilter('all')}
              >
                Tất cả ({candidates.length})
              </button>
              <button
                className={scopeFilter === 'peers' ? 'is-active' : ''}
                type="button"
                role="tab"
                disabled={isSubmitting}
                aria-selected={scopeFilter === 'peers'}
                onClick={() => setScopeFilter('peers')}
              >
                Cùng chức danh / Cùng phòng ban ({peerCandidates.length})
              </button>
            </div>
          )}
        </div>

        <div className="reassign-candidate-container" role="radiogroup" aria-labelledby="reassign-recipient-label" aria-required="true" aria-busy={isLoading}>
          {isLoading ? (
            <div className="reassign-empty-state">
              <span>Đang tải danh sách nhân viên đủ điều kiện...</span>
            </div>
          ) : loadError ? (
            <div className="reassign-empty-state is-error">
              <strong>Không thể tải danh sách nhân viên</strong>
              <span role="alert">{loadError.message}</span>
              {!loadError.forbidden && (
                <button className="secondary-button" type="button" onClick={() => void loadCandidates()}>
                  Thử lại
                </button>
              )}
            </div>
          ) : candidates.length === 0 ? (
            <div className="reassign-empty-state">
              <strong>Không có người nhận chuyển giao phù hợp</strong>
              <span>Người nhận chuyển giao cần đang hoạt động, có quyền phê duyệt phiếu và chưa tham gia tạo hoặc duyệt phiếu này.</span>
            </div>
          ) : filteredCandidates.length === 0 ? (
            <div className="reassign-empty-state">
              <strong>Không tìm thấy nhân viên phù hợp</strong>
              <span>Thử tìm theo tên, mã nhân viên hoặc chuyển về tab Tất cả.</span>
            </div>
          ) : (
            <div className="reassign-candidate-list">
              {filteredCandidates.map((candidate) => {
                const isSelected = candidate.userId === selectedUserId
                const metaParts = [
                  candidate.positionName,
                  candidate.departmentName || candidate.workUnitName,
                ].filter(Boolean)
                return (
                  <label
                    key={candidate.userId}
                    aria-disabled={isSubmitting}
                    className={`reassign-candidate-item${isSelected ? ' is-selected' : ''}`}
                  >
                    <span className="reassign-candidate-avatar" aria-hidden="true">
                      {initialsOf(candidate.fullName)}
                    </span>
                    <span className="reassign-candidate-info">
                      <span className="reassign-candidate-title-row">
                        <strong title={candidate.fullName}>{candidate.fullName}</strong>
                        {candidate.employeeCode && (
                          <span className="reassign-candidate-code">{candidate.employeeCode}</span>
                        )}
                        {candidate.isSamePosition && (
                          <span className="reassign-peer-badge is-position">Cùng chức danh</span>
                        )}
                        {candidate.isSameDepartment && (
                          <span className="reassign-peer-badge is-department">Cùng phòng ban</span>
                        )}
                      </span>
                      <span className="reassign-candidate-meta" title={metaParts.join(' · ')}>{metaParts.join(' · ')}</span>
                    </span>
                    <input className="reassign-candidate-radio" type="radio" name="reassign-recipient" value={candidate.userId} checked={isSelected} onChange={() => setSelectedUserId(candidate.userId)} disabled={isSubmitting} aria-label={`${candidate.fullName}${candidate.employeeCode ? ` (${candidate.employeeCode})` : ''}`} />
                  </label>
                )
              })}
            </div>
          )}
        </div>

        <label className="request-reason-field">
          <span>
            Lý do chuyển giao <b aria-hidden="true">*</b>
          </span>
          <textarea
            rows={3}
            maxLength={1000}
            value={reason}
            disabled={isSubmitting}
            aria-invalid={reasonTouched && reason.trim().length === 0}
            placeholder="Nhập lý do chuyển giao (VD: Đi công tác, nghỉ phép)..."
            onChange={(event) => setReason(event.target.value)}
            onBlur={() => setReasonTouched(true)}
          />
          {reasonTouched && reason.trim().length === 0 && (
            <small className="field-error" role="alert">
              Lý do chuyển giao là bắt buộc.
            </small>
          )}
        </label>

        <div className="modal-actions">
          <button
            className="secondary-button"
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Hủy
          </button>
          <button
            className="primary-button"
            type="button"
            disabled={!canSubmit}
            onClick={() => {
              if (canSubmit) onConfirm(selectedUserId, reason.trim())
            }}
          >
            {isSubmitting ? 'Đang chuyển giao...' : 'Xác nhận chuyển giao'}
          </button>
        </div>
      </motion.section>
    </motion.div>
  )
}

function initialsOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'NV'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}
