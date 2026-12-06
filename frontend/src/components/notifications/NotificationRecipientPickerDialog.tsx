import { useMemo, useState } from 'react'
import { ArrowLeft, Check, Search, X } from 'lucide-react'
import type { NotificationRecipientOption } from '../../types/notifications'

interface NotificationRecipientPickerDialogProps {
  recipients: NotificationRecipientOption[]
  isLoading: boolean
  selectedUserIds: string[]
  onBack: () => void
  onClose: () => void
  onConfirm: (nextSelectedUserIds: string[]) => void
}

function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
}

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'NV'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

export function NotificationRecipientPickerDialog({
  recipients,
  isLoading,
  selectedUserIds,
  onBack,
  onClose,
  onConfirm,
}: NotificationRecipientPickerDialogProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [draftIds, setDraftIds] = useState<string[]>(selectedUserIds)

  const selectedSet = useMemo(() => new Set(draftIds), [draftIds])

  const filteredRecipients = useMemo(() => {
    const keyword = normalizeText(searchQuery)
    if (!keyword) return recipients
    return recipients.filter((recipient) => {
      const haystack = normalizeText(
        [
          recipient.employeeCode ?? '',
          recipient.fullName,
          recipient.email,
          recipient.departmentName ?? '',
        ].join(' '),
      )
      return haystack.includes(keyword)
    })
  }, [recipients, searchQuery])

  const allFilteredSelected =
    filteredRecipients.length > 0 && filteredRecipients.every((item) => selectedSet.has(item.id))

  const toggleRecipient = (id: string) => {
    setDraftIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  const handleToggleAllFiltered = () => {
    const filteredIds = filteredRecipients.map((item) => item.id)
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredIds)
      setDraftIds((current) => current.filter((id) => !filteredSet.has(id)))
      return
    }
    setDraftIds((current) => {
      const merged = new Set(current)
      for (const id of filteredIds) {
        merged.add(id)
      }
      return recipients.filter((item) => merged.has(item.id)).map((item) => item.id)
    })
  }

  return (
    <>
      <div className="notification-create-header notification-picker-header">
        <div className="notification-picker-header-main">
          <button type="button" className="notification-picker-back" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Quay lại</span>
          </button>
          <div>
            <h3 id="notification-create-title">Tìm &amp; chọn nhân viên</h3>
            <p>Chọn các tài khoản nhận thông báo trực tiếp.</p>
          </div>
        </div>
        <button
          type="button"
          className="reassign-dialog-close"
          onClick={onClose}
          aria-label="Đóng hộp thoại"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="notification-create-body notification-picker-body">
        <div className="reassign-search-box">
          <Search size={16} aria-hidden="true" />
          <input
            type="text"
            className="reassign-search-input"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Tìm mã NV, họ tên hoặc email..."
            aria-label="Tìm mã nhân viên, họ tên hoặc email"
            autoFocus
          />
          {searchQuery ? (
            <button
              type="button"
              className="reassign-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <X size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="notification-picker-bulk">
          <span className="notification-picker-count">
            Đã chọn <strong>{draftIds.length}</strong> / {recipients.length} tài khoản
          </span>
          {filteredRecipients.length > 0 ? (
            <button type="button" className="text-action-button" onClick={handleToggleAllFiltered}>
              {allFilteredSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
            </button>
          ) : null}
        </div>

        <div className="reassign-candidate-container is-flat">
          {isLoading ? (
            <div className="reassign-empty-state">
              <p>Đang tải danh sách nhân viên...</p>
            </div>
          ) : filteredRecipients.length === 0 ? (
            <div className="reassign-empty-state">
              <strong>Không tìm thấy nhân viên phù hợp</strong>
              <p>Thử từ khóa khác theo mã NV, họ tên, đơn vị hoặc email.</p>
            </div>
          ) : (
            <div className="reassign-candidate-list" role="listbox" aria-multiselectable="true">
              {filteredRecipients.map((recipient) => {
                const isSelected = selectedSet.has(recipient.id)
                const subtitle = recipient.departmentName
                  ? `${recipient.departmentName} · ${recipient.email}`
                  : recipient.email
                return (
                  <button
                    key={recipient.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`reassign-candidate-item${isSelected ? ' is-selected' : ''}`}
                    onClick={() => toggleRecipient(recipient.id)}
                  >
                    <span className="reassign-candidate-avatar" aria-hidden="true">
                      {getInitials(recipient.fullName)}
                    </span>
                    <span className="reassign-candidate-info">
                      <span className="reassign-candidate-title-row">
                        <strong>{recipient.fullName}</strong>
                        {recipient.employeeCode ? (
                          <span className="reassign-candidate-code">{recipient.employeeCode}</span>
                        ) : null}
                      </span>
                      <span className="reassign-candidate-meta">{subtitle}</span>
                    </span>
                    <span
                      className={`reassign-candidate-check${isSelected ? ' is-selected' : ''}`}
                      aria-hidden="true"
                    >
                      {isSelected ? <Check size={13} strokeWidth={2.75} /> : null}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <div className="notification-picker-footer">
        <button type="button" className="secondary-button" onClick={onBack}>
          Quay lại
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => onConfirm(draftIds)}
        >
          Xác nhận
        </button>
      </div>
    </>
  )
}
