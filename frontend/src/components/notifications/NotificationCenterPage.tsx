import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Pencil, Send, User, UserPlus, Users, X } from 'lucide-react'
import { createNotification, listNotificationRecipients, listNotifications, markAllNotificationsRead, setNotificationRead, toSystemNotification } from '../../services/notifications.service'
import type { NotificationRecipientOption, NotificationRecord, SystemNotification } from '../../types/notifications'
import { useVisiblePolling } from '../../hooks/useVisiblePolling'
import { formatDateTime } from '../../utils/formatters'
import { workflowNotificationText } from '../../utils/workflow-display'
import {
  emitNotificationUnreadDelta,
  emitNotificationsRefresh,
} from '../../utils/notification-events'
import { commentNotificationCount, notificationTypeLabel, resolveNotificationTarget } from '../../utils/notification-target'
import { ErrorState, LoadingState } from '../DataStates'
import { PageHeader } from '../ui/PageHeader'
import { SurfaceCard } from '../ui/SurfaceCard'
import { TablePagination } from '../ui/TablePagination'
import { NotificationRecipientPickerDialog } from './NotificationRecipientPickerDialog'

type NotificationTab = 'all' | 'unread' | 'read'
type RecipientScopeMode = 'BROADCAST' | 'PERSONAL'

interface NotificationCenterPageProps {
  canCreate?: boolean
  hasFullRecipientScope?: boolean
  onOpenNotification: (notification: SystemNotification) => void
  onNotify: (message: string, tone?: 'success' | 'warning' | 'error') => void
}

const tabs: Array<{ value: NotificationTab; label: string; isRead?: boolean }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'unread', label: 'Chưa đọc', isRead: false },
  { value: 'read', label: 'Đã đọc', isRead: true },
]

export function NotificationCenterPage({ canCreate = false, hasFullRecipientScope = false, onOpenNotification, onNotify }: NotificationCenterPageProps) {
  const [items, setItems] = useState<NotificationRecord[]>([])
  const [tab, setTab] = useState<NotificationTab>('all')
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(10)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [unreadCount, setUnreadCount] = useState<number | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [isMarkingAll, setIsMarkingAll] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  const requestVersion = useRef(0)
  const latestLoad = useRef<(() => Promise<void>) | null>(null)
  const createAttempt = useRef<{ signature: string; key: string } | null>(null)

  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isRecipientPickerOpen, setIsRecipientPickerOpen] = useState(false)
  const [recipientScope, setRecipientScope] = useState<RecipientScopeMode>('BROADCAST')
  const [recipients, setRecipients] = useState<NotificationRecipientOption[]>([])
  const [isRecipientsLoading, setIsRecipientsLoading] = useState(false)
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([])
  const [createTitle, setCreateTitle] = useState('')
  const [createDescription, setCreateDescription] = useState('')
  const [isSubmittingCreate, setIsSubmittingCreate] = useState(false)
  const createModalRef = useRef<HTMLElement | null>(null)
  const recipientPickerTriggerRef = useRef<HTMLButtonElement | null>(null)
  const createTitleInputRef = useRef<HTMLInputElement | null>(null)
  const createDescriptionInputRef = useRef<HTMLTextAreaElement | null>(null)
  const [createTouched, setCreateTouched] = useState<{
    title?: boolean
    description?: boolean
    recipients?: boolean
  }>({})

  const load = useCallback(async () => {
    const version = ++requestVersion.current
    setIsLoading(true)
    const selectedTab = tabs.find((item) => item.value === tab)
    try {
      const [result, unreadResult] = await Promise.all([
        listNotifications({ page, limit, isRead: selectedTab?.isRead }),
        selectedTab?.value === 'unread'
          ? Promise.resolve(null)
          : listNotifications({ page: 1, limit: 1, isRead: false }),
      ])
      if (version !== requestVersion.current) return
      setItems(result.data)
      setTotal(result.pagination.total)
      setTotalPages(Math.max(1, result.pagination.totalPages))
      setUnreadCount(selectedTab?.value === 'unread' ? result.pagination.total : (unreadResult?.pagination.total ?? 0))
      setHasError(false)
      if (page > Math.max(1, result.pagination.totalPages)) setPage(Math.max(1, result.pagination.totalPages))
    } catch {
      if (version === requestVersion.current) setHasError(true)
    } finally {
      if (version === requestVersion.current) setIsLoading(false)
    }
  }, [limit, page, tab])

  // Data fetching intentionally synchronizes the page with the server-side read filter.
  useEffect(() => {
    latestLoad.current = load
    // oxlint-disable-next-line react/set-state-in-effect
    void load()
    return () => { requestVersion.current += 1; latestLoad.current = null }
  }, [load, reloadVersion])

  const poll = useCallback(() => { void load() }, [load])
  useVisiblePolling(poll, 45_000)

  useEffect(() => {
    const refresh = () => { void load() }
    window.addEventListener('workflow:notifications-refresh', refresh)
    return () => window.removeEventListener('workflow:notifications-refresh', refresh)
  }, [load])

  useEffect(() => {
    if (!isCreateOpen) return
    createModalRef.current?.focus()
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || isSubmittingCreate) return
      if (isRecipientPickerOpen) {
        setIsRecipientPickerOpen(false)
        return
      }
      setIsCreateOpen(false)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isCreateOpen, isRecipientPickerOpen, isSubmittingCreate])

  const canSubmitCreate =
    createTitle.trim().length > 0 &&
    createDescription.trim().length > 0 &&
    (recipientScope === 'BROADCAST' || selectedUserIds.length > 0)

  const selectedRecipients = useMemo(() => {
    if (!selectedUserIds.length) return []
    const byId = new Map(recipients.map((item) => [item.id, item]))
    return selectedUserIds.map((id) => byId.get(id)).filter((item): item is NotificationRecipientOption => Boolean(item))
  }, [recipients, selectedUserIds])

  const remainingRecipientsTooltip = useMemo(() => {
    if (selectedRecipients.length <= 3) return ''
    return selectedRecipients
      .slice(3)
      .map((recipient) => (recipient.employeeCode ? `${recipient.employeeCode} — ${recipient.fullName}` : recipient.fullName))
      .join('\n')
  }, [selectedRecipients])

  const loadRecipientsIfNeeded = useCallback(async () => {
    if (recipients.length > 0 || isRecipientsLoading) return
    setIsRecipientsLoading(true)
    try {
      const list = await listNotificationRecipients()
      setRecipients(list)
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể tải danh sách người nhận.', 'error')
    } finally {
      setIsRecipientsLoading(false)
    }
  }, [isRecipientsLoading, onNotify, recipients.length])

  async function openCreateModal(trigger?: HTMLButtonElement | null) {
    createAttempt.current = null
    trigger?.blur()
    setRecipientScope('BROADCAST')
    setIsRecipientPickerOpen(false)
    setSelectedUserIds([])
    setCreateTitle('')
    setCreateDescription('')
    setCreateTouched({})
    setIsCreateOpen(true)
    void loadRecipientsIfNeeded()
  }

  function removeRecipient(userId: string) {
    setSelectedUserIds((current) => current.filter((id) => id !== userId))
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmittingCreate) return
    const trimmedTitle = createTitle.trim()
    const trimmedDescription = createDescription.trim()
    const missingRecipients = recipientScope === 'PERSONAL' && selectedUserIds.length === 0
    if (!trimmedTitle || !trimmedDescription || missingRecipients) {
      setCreateTouched({
        title: true,
        description: true,
        ...(recipientScope === 'PERSONAL' ? { recipients: true } : {}),
      })
      onNotify(
        missingRecipients && trimmedTitle && trimmedDescription
          ? 'Vui lòng chọn ít nhất một người dùng nhận thông báo.'
          : 'Vui lòng nhập đầy đủ các thông tin bắt buộc.',
        'error',
      )
      window.requestAnimationFrame(() => {
        const target = missingRecipients
          ? recipientPickerTriggerRef.current
          : !trimmedTitle
            ? createTitleInputRef.current
            : createDescriptionInputRef.current
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        target?.focus()
      })
      return
    }

    setIsSubmittingCreate(true)
    try {
      const signature = JSON.stringify([recipientScope, [...selectedUserIds].sort(), trimmedTitle, trimmedDescription])
      if (createAttempt.current?.signature !== signature) createAttempt.current = { signature, key: crypto.randomUUID() }
      await createNotification({
        dedupeKey: createAttempt.current.key,
        ...(recipientScope === 'PERSONAL' ? { userIds: selectedUserIds } : {}),
        type: 'SYSTEM',
        title: trimmedTitle,
        description: trimmedDescription,
        link: null,
      })
      setIsRecipientPickerOpen(false)
      setIsCreateOpen(false)
      await latestLoad.current?.()
      emitNotificationsRefresh()
      onNotify(
        recipientScope === 'BROADCAST'
          ? (hasFullRecipientScope
              ? 'Đã tạo và gửi thông báo đến tất cả người dùng.'
              : 'Đã gửi thông báo đến toàn bộ nhân sự thuộc phạm vi của bạn.')
          : `Đã gửi thông báo đến ${selectedUserIds.length} người dùng.`,
      )
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể gửi thông báo.', 'error')
    } finally {
      setIsSubmittingCreate(false)
    }
  }

  async function markRead(item: NotificationRecord, openAfter = false) {
    if (busyId) return
    if (item.isRead) {
      const systemNotification = toSystemNotification(item)
      if (openAfter && resolveNotificationTarget(systemNotification)) {
        onOpenNotification(systemNotification)
      }
      return
    }
    setBusyId(item._id)
    try {
      const updated = await setNotificationRead(item._id, true, commentNotificationCount(item))
      setItems((current) => current.map((entry) => entry._id === updated._id ? updated : entry))
      if (updated.isRead) {
        setUnreadCount((current) => (current === null ? null : Math.max(0, current - 1)))
        emitNotificationUnreadDelta(-1, [updated._id])
      } else emitNotificationsRefresh()
      const systemNotification = toSystemNotification(updated)
      if (openAfter && resolveNotificationTarget(systemNotification)) {
        onOpenNotification(systemNotification)
      } else {
        await latestLoad.current?.()
      }
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể cập nhật thông báo.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function markAllRead() {
    if (isMarkingAll) return
    setIsMarkingAll(true)
    try {
      const result = await markAllNotificationsRead()
      await latestLoad.current?.()
      emitNotificationsRefresh()
      onNotify(result.updatedCount > 0 ? `Đã đánh dấu ${result.updatedCount} thông báo là đã đọc.` : 'Không có thông báo nào được cập nhật.')
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể cập nhật thông báo.', 'error')
    } finally {
      setIsMarkingAll(false)
    }
  }

  const rangeStart = total ? (page - 1) * limit + 1 : 0
  const rangeEnd = Math.min(page * limit, total)

  return <>
    <PageHeader
      title="Thông báo"
      description="Theo dõi các cập nhật và công việc liên quan đến bạn."
      actions={
        <div className="notification-header-actions">
          <button className="secondary-button compact-button" type="button" disabled={isMarkingAll || total === 0} onClick={() => void markAllRead()}>{isMarkingAll ? 'Đang cập nhật...' : 'Đánh dấu tất cả đã đọc'}</button>
          {canCreate && (
            <button className="primary-button compact-button" type="button" onClick={(event) => void openCreateModal(event.currentTarget)}>
              <span>Tạo thông báo</span>
            </button>
          )}
        </div>
      }
    />
    <SurfaceCard className="notification-center">
      <div className="notification-center-tabs" role="tablist" aria-label="Lọc thông báo">{tabs.map((item) => <button className={tab === item.value ? 'is-active' : ''} type="button" role="tab" aria-selected={tab === item.value} key={item.value} onClick={() => { if (tab === item.value && page === 1) return; setTab(item.value); setPage(1) }}><span>{item.label}</span>{item.value === 'unread' && unreadCount !== null && <span className="notification-tab-count">{unreadCount}</span>}</button>)}</div>
      {isLoading && !items.length ? <LoadingState /> : hasError ? <ErrorState onRetry={() => { setIsLoading(true); setHasError(false); setReloadVersion((value) => value + 1) }} /> : <>
        <div className="notification-center-list" aria-live="polite">{items.length === 0 ? <section className="notification-center-empty"><strong>Không có thông báo</strong><span>Các cập nhật mới sẽ xuất hiện tại đây.</span></section> : items.map((item) => <article
          className={item.isRead ? 'notification-center-item is-clickable' : 'notification-center-item is-clickable is-unread'}
          key={item._id}
          role="button"
          tabIndex={0}
          onClick={() => void markRead(item, true)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              void markRead(item, true)
            }
          }}
        >
          <div className="notification-center-main">
            <span className="notification-kind">{notificationTypeLabel(item.type, item.data)}</span>
            <span className="notification-center-copy"><strong>{workflowNotificationText(item.type, item.title)}</strong><span>{workflowNotificationText(item.type, item.description)}</span><time dateTime={item.lastActivityAt ?? item.createdAt}>{formatDateTime(item.lastActivityAt ?? item.createdAt, 'date-first')}</time></span>
            {!item.isRead && <span className="notification-unread-marker" aria-label="Chưa đọc" />}
          </div>
          {!item.isRead && <button className="text-action-button notification-read-action" type="button" disabled={busyId === item._id} onClick={(event) => { event.stopPropagation(); void markRead(item) }}>{busyId === item._id ? 'Đang cập nhật...' : 'Đánh dấu đã đọc'}</button>}
        </article>)}</div>
        <TablePagination currentPage={page} totalPages={totalPages} onPrevious={() => { setPage((value) => Math.max(1, value - 1)) }} onNext={() => { setPage((value) => Math.min(totalPages, value + 1)) }} onPageChange={(value) => { setPage(value) }} rangeLabel={`${rangeStart}-${rangeEnd} trên ${total} thông báo`} pageSize={limit} pageSizes={[10, 20, 50]} onPageSizeChange={(value) => { setLimit(value); setPage(1) }} />
      </>}
    </SurfaceCard>

    {isCreateOpen && createPortal(
      <div className="modal-backdrop notification-create-backdrop" role="presentation" onClick={() => { if (!isSubmittingCreate) setIsCreateOpen(false) }}>
        <section
          ref={createModalRef}
          tabIndex={-1}
          className="modal-panel notification-create-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="notification-create-title"
          onClick={(event) => event.stopPropagation()}
        >
          {isRecipientPickerOpen ? (
            <NotificationRecipientPickerDialog
              recipients={recipients}
              isLoading={isRecipientsLoading}
              selectedUserIds={selectedUserIds}
              onBack={() => setIsRecipientPickerOpen(false)}
              onClose={() => {
                if (isSubmittingCreate) return
                setIsRecipientPickerOpen(false)
                setIsCreateOpen(false)
              }}
              onConfirm={(nextIds) => {
                setSelectedUserIds(nextIds)
                setIsRecipientPickerOpen(false)
                if (nextIds.length > 0) {
                  setCreateTouched((current) => ({ ...current, recipients: false }))
                }
              }}
            />
          ) : (
            <>
          <header className="notification-create-header">
            <div>
              <h3 id="notification-create-title">Tạo và gửi thông báo</h3>
              <p>
                {hasFullRecipientScope
                  ? 'Gửi thông báo trực tiếp đến toàn bộ người dùng hoặc các tài khoản được chọn.'
                  : 'Gửi thông báo trực tiếp đến nhân sự thuộc phạm vi quản lý của bạn.'}
              </p>
            </div>
            <button className="icon-close" type="button" aria-label="Đóng" disabled={isSubmittingCreate} onClick={() => setIsCreateOpen(false)}>
              <X size={16} />
            </button>
          </header>

          <form className="notification-create-form" onSubmit={(event) => void handleCreateSubmit(event)}>
            <div className="notification-create-body">
              <div className="notification-create-field">
                <span className="notification-create-label">Phạm vi người nhận</span>
                <div className="notification-scope-cards" role="radiogroup" aria-label="Phạm vi người nhận">
                  <button
                    type="button"
                    className={recipientScope === 'BROADCAST' ? 'notification-scope-card is-active' : 'notification-scope-card'}
                    onClick={() => setRecipientScope('BROADCAST')}
                  >
                    <Users size={16} />
                    <div>
                      <strong>{hasFullRecipientScope ? 'Tất cả người dùng' : 'Tất cả nhân sự của tôi'}</strong>
                      <small>
                        {hasFullRecipientScope
                          ? 'Gửi đến toàn bộ tài khoản đang hoạt động'
                          : 'Gửi đến nhân sự thuộc đơn vị bạn quản lý'}
                      </small>
                    </div>
                  </button>
                  <button
                    type="button"
                    className={recipientScope === 'PERSONAL' ? 'notification-scope-card is-active' : 'notification-scope-card'}
                    onClick={() => {
                      setRecipientScope('PERSONAL')
                      void loadRecipientsIfNeeded()
                      if (selectedUserIds.length === 0) {
                        setIsRecipientPickerOpen(true)
                      }
                    }}
                  >
                    <User size={16} />
                    <div>
                      <strong>Chọn người nhận cụ thể</strong>
                      <small>Gửi riêng cho 1 hoặc nhiều tài khoản</small>
                    </div>
                  </button>
                </div>
              </div>

              {recipientScope === 'PERSONAL' && (
                <div className="notification-create-field notification-recipient-field">
                  <div className="notification-recipient-toolbar">
                    <span className="notification-create-label required-field-label">
                      Người nhận đã chọn ({selectedUserIds.length} / {recipients.length} tài khoản)
                    </span>
                    <div className="notification-recipient-actions">
                      {selectedUserIds.length > 0 && (
                        <button type="button" className="text-action-button notification-clear-selection" onClick={() => setSelectedUserIds([])}>
                          Bỏ chọn tất cả
                        </button>
                      )}
                      <button
                        ref={recipientPickerTriggerRef}
                        type="button"
                        className="secondary-button compact-button notification-picker-trigger"
                        onClick={() => {
                          void loadRecipientsIfNeeded()
                          setIsRecipientPickerOpen(true)
                        }}
                      >
                        {selectedUserIds.length > 0 ? (
                          <Pencil size={14} aria-hidden="true" />
                        ) : (
                          <UserPlus size={14} aria-hidden="true" />
                        )}
                        <span>{selectedUserIds.length > 0 ? 'Thay đổi' : 'Tìm & chọn nhân viên'}</span>
                      </button>
                    </div>
                  </div>
                  {selectedRecipients.length > 0 ? (
                    <div className="notification-selected-chips" aria-label="Người nhận đã chọn">
                      {selectedRecipients.slice(0, 3).map((recipient) => (
                        <span className="notification-selected-chip" key={recipient.id}>
                          <span>{recipient.employeeCode ? `${recipient.employeeCode} — ${recipient.fullName}` : recipient.fullName}</span>
                          <button type="button" aria-label={`Bỏ chọn ${recipient.fullName}`} onClick={() => removeRecipient(recipient.id)}>×</button>
                        </span>
                      ))}
                      {selectedRecipients.length > 3 && (
                        <button
                          type="button"
                          className="notification-selected-more"
                          title={remainingRecipientsTooltip}
                          onClick={() => {
                            void loadRecipientsIfNeeded()
                            setIsRecipientPickerOpen(true)
                          }}
                        >
                          +{selectedRecipients.length - 3} người khác
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="notification-recipient-placeholder">
                      Chưa chọn người nhận nào. Bấm &ldquo;Tìm &amp; chọn nhân viên&rdquo; để tìm kiếm theo tên, mã nhân viên hoặc email.
                    </p>
                  )}
                  {createTouched.recipients && selectedUserIds.length === 0 && (
                    <small className="field-error" role="alert">
                      Vui lòng chọn ít nhất một người dùng nhận thông báo.
                    </small>
                  )}
                </div>
              )}

              <label className="notification-create-field">
                <span className="notification-create-label required-field-label">Tiêu đề thông báo</span>
                <input
                  ref={createTitleInputRef}
                  type="text"
                  maxLength={160}
                  value={createTitle}
                  aria-invalid={Boolean(createTouched.title && !createTitle.trim())}
                  onChange={(event) => setCreateTitle(event.target.value)}
                  onBlur={() => setCreateTouched((current) => ({ ...current, title: true }))}
                  placeholder="Ví dụ: Thông báo bảo trì hệ thống định kỳ tối thứ Bảy"
                />
                {createTouched.title && !createTitle.trim() && (
                  <small className="field-error" role="alert">
                    Tiêu đề thông báo là bắt buộc.
                  </small>
                )}
              </label>

              <label className="notification-create-field">
                <span className="notification-create-label required-field-label">Nội dung chi tiết</span>
                <textarea
                  ref={createDescriptionInputRef}
                  rows={4}
                  maxLength={500}
                  value={createDescription}
                  aria-invalid={Boolean(createTouched.description && !createDescription.trim())}
                  onChange={(event) => setCreateDescription(event.target.value)}
                  onBlur={() => setCreateTouched((current) => ({ ...current, description: true }))}
                  placeholder="Nhập nội dung thông báo gửi đến người dùng (tối đa 500 ký tự)..."
                />
                {createTouched.description && !createDescription.trim() && (
                  <small className="field-error" role="alert">
                    Nội dung thông báo là bắt buộc.
                  </small>
                )}
                <small className="notification-char-counter">{createDescription.length}/500 ký tự</small>
              </label>
            </div>

            <footer className="notification-create-footer">
              <button className="secondary-button" type="button" disabled={isSubmittingCreate} onClick={() => setIsCreateOpen(false)}>
                Hủy
              </button>
              <button
                className="primary-button"
                type="submit"
                disabled={isSubmittingCreate || !canSubmitCreate}
              >
                <Send size={15} aria-hidden="true" />
                <span>{isSubmittingCreate ? 'Đang gửi...' : 'Gửi thông báo'}</span>
              </button>
            </footer>
          </form>
            </>
          )}
        </section>
      </div>,
      document.body,
    )}
  </>
}
