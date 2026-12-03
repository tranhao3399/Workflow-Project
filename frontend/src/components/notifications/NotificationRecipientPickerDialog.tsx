import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Search, X } from 'lucide-react'
import type { NotificationRecipientOption } from '../../types/notifications'
import { normalizeSearchText } from '../../utils/formatters'

interface NotificationRecipientPickerDialogProps {
  recipients: NotificationRecipientOption[]
  isLoading: boolean
  selectedUserIds: string[]
  onCancel: () => void
  onConfirm: (userIds: string[]) => void
}

function initialsOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'NV'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

export function NotificationRecipientPickerDialog({
  recipients,
  isLoading,
  selectedUserIds,
  onCancel,
  onConfirm,
}: NotificationRecipientPickerDialogProps) {
  const [search, setSearch] = useState('')
  const [draftSelectedIds, setDraftSelectedIds] = useState<string[]>(() => [...selectedUserIds])
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCancel()
      }
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.cancelAnimationFrame(frameId)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [onCancel])

  const filteredRecipients = useMemo(() => {
    const keyword = normalizeSearchText(search.trim())
    if (!keyword) return recipients
    return recipients.filter(
      (item) =>
        normalizeSearchText(item.employeeCode ?? '').includes(keyword) ||
        normalizeSearchText(item.fullName).includes(keyword) ||
        normalizeSearchText(item.email).includes(keyword),
    )
  }, [recipients, search])

  function toggleUser(userId: string) {
    setDraftSelectedIds((current) =>
      current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId],
    )
  }

  return createPortal(
    <div
      className="modal-backdrop notification-picker-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <section
        className="confirm-panel reassign-task-dialog notification-picker-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notification-picker-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="reassign-dialog-header">
          <div>
            <p className="state-kicker">NGƯỜI NHẬN THÔNG BÁO</p>
            <h2 id="notification-picker-title">Tìm &amp; chọn nhân viên</h2>
            <p className="reassign-dialog-subtitle">
              Tìm theo mã nhân viên, họ tên hoặc email để chọn người nhận cụ thể.
            </p>
          </div>
          <button
            className="reassign-dialog-close"
            type="button"
            aria-label="Đóng hộp thoại chọn người nhận"
            onClick={onCancel}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="reassign-toolbar">
          <div className="reassign-search-box">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              disabled={isLoading}
              placeholder="Tìm theo mã nhân viên (NV-...), họ tên hoặc email..."
              aria-label="Tìm kiếm nhân viên nhận thông báo"
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                className="reassign-search-clear"
                type="button"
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

          <div className="notification-picker-bulk">
            <span className="notification-picker-count">
              Đã chọn <strong>{draftSelectedIds.length}</strong> / {recipients.length}
            </span>
            <div className="notification-recipient-actions">
              {filteredRecipients.length > 0 && (
                <button
                  type="button"
                  className="text-action-button"
                  onClick={() => {
                    const visibleIds = filteredRecipients.map((item) => item.id)
                    setDraftSelectedIds((current) => Array.from(new Set([...current, ...visibleIds])))
                  }}
                >
                  Chọn tất cả
                </button>
              )}
              {draftSelectedIds.length > 0 && (
                <button
                  type="button"
                  className="text-action-button"
                  onClick={() => setDraftSelectedIds([])}
                >
                  Bỏ chọn
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="reassign-candidate-container" role="listbox" aria-multiselectable="true" aria-label="Danh sách nhân viên">
          {isLoading ? (
            <div className="reassign-empty-state">
              <span>Đang tải danh sách tài khoản...</span>
            </div>
          ) : recipients.length === 0 ? (
            <div className="reassign-empty-state">
              <strong>Chưa có tài khoản nào khả dụng</strong>
              <span>Không tìm thấy người dùng đang hoạt động để gửi thông báo.</span>
            </div>
          ) : filteredRecipients.length === 0 ? (
            <div className="reassign-empty-state">
              <strong>Không tìm thấy nhân viên phù hợp</strong>
              <span>Thử tìm lại với tên, mã nhân viên hoặc email khác.</span>
            </div>
          ) : (
            <div className="reassign-candidate-list">
              {filteredRecipients.map((recipient) => {
                const isSelected = draftSelectedIds.includes(recipient.id)
                return (
                  <button
                    key={recipient.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`reassign-candidate-item${isSelected ? ' is-selected' : ''}`}
                    onClick={() => toggleUser(recipient.id)}
                  >
                    <span className="reassign-candidate-avatar" aria-hidden="true">
                      {initialsOf(recipient.fullName)}
                    </span>
                    <span className="reassign-candidate-info">
                      <span className="reassign-candidate-title-row">
                        <strong>{recipient.fullName}</strong>
                        {recipient.employeeCode && (
                          <span className="reassign-candidate-code">{recipient.employeeCode}</span>
                        )}
                      </span>
                      <span className="reassign-candidate-meta">{recipient.email}</span>
                    </span>
                    <span
                      className={`reassign-candidate-check${isSelected ? ' is-selected' : ''}`}
                      aria-hidden="true"
                    >
                      {isSelected && <Check size={14} />}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="notification-picker-footer">
          <button className="secondary-button" type="button" onClick={onCancel}>
            Hủy
          </button>
          <button
            className="primary-button"
            type="button"
            onClick={() => onConfirm(draftSelectedIds)}
          >
            Xác nhận ({draftSelectedIds.length})
          </button>
        </div>
      </section>
    </div>,
    document.body,
  )
}
