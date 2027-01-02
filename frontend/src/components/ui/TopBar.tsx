import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ChevronDown, LogOut, Settings, UserRound } from 'lucide-react'
import { useMotionTokens, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { AnimatePresence, motion } from 'motion/react'
import { useFloatingPopup } from '../../hooks/useFloatingPopup'
import { useVisiblePolling } from '../../hooks/useVisiblePolling'
import { resolveApiAssetUrl } from '../../services/api-client'
import { getNotificationSummary, markAllNotificationsRead, updateNotificationRead } from '../../services/notifications.service'
import type { AuthUser } from '../../types/auth'
import type { NavigationItem } from '../../types/erp'
import type { SystemNotification } from '../../types/notifications'
import { formatRole } from '../../utils/formatters'
import {
  emitNotificationUnreadDelta,
  emitNotificationUnreadExact,
  emitNotificationsRefresh,
  type NotificationUnreadSyncDetail,
} from '../../utils/notification-events'
import { commentNotificationCount, notificationTypeLabel, resolveNotificationTarget } from '../../utils/notification-target'

interface TopBarProps {
  user: AuthUser
  isLoggingOut: boolean
  onLogout: () => Promise<void>
  onOpenMyAccount: () => void
  onOpenSettings: () => void
  canViewNotifications: boolean
  onOpenNotifications: () => void
  onOpenNotification: (notification: SystemNotification) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
  searchQuery: string
  onSearchChange: (value: string) => void
  searchResults: NavigationItem[]
  onSearchSelect: (item: NavigationItem) => void
  isMobileSearchActive: boolean
  onMobileSearchOpen: () => void
  onMobileSearchClose: () => void
}

function firstInitial(fullName: string): string {
  return fullName.trim().charAt(0).toUpperCase() || 'U'
}

export function TopBar({
  user,
  isLoggingOut,
  onLogout,
  onOpenMyAccount,
  onOpenSettings,
  canViewNotifications,
  onOpenNotifications,
  onOpenNotification,
  onNotify,
  searchQuery,
  onSearchChange,
  searchResults,
  onSearchSelect,
  isMobileSearchActive,
  onMobileSearchOpen,
  onMobileSearchClose,
}: TopBarProps) {
  const [isAccountOpen, setIsAccountOpen] = useState(false)
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false)
  const [notifications, setNotifications] = useState<SystemNotification[]>([])
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0)
  const [isNotificationsLoading, setIsNotificationsLoading] = useState(canViewNotifications)
  const [hasNotificationError, setHasNotificationError] = useState(false)
  const [busyNotificationId, setBusyNotificationId] = useState<string | null>(null)
  const [isMarkingAll, setIsMarkingAll] = useState(false)
  const [isSearchFocused, setIsSearchFocused] = useState(false)
  const [activeResultIndex, setActiveResultIndex] = useState(0)
  const [failedAvatarSrc, setFailedAvatarSrc] = useState<string | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchContainerRef = useRef<HTMLDivElement>(null)
  const accountMenuRef = useRef<HTMLDivElement>(null)
  const notificationMenuRef = useRef<HTMLDivElement>(null)
  const notificationPopoverRef = useRef<HTMLElement>(null)
  const notificationListRef = useRef<HTMLDivElement>(null)
  const notificationPosition = useFloatingPopup(notificationMenuRef, notificationPopoverRef, isNotificationsOpen, {
    align: 'end', content: notificationListRef, minWidth: 410, maxHeight: Infinity, estimatedHeight: 440, margin: 16, gap: 8,
  })
  const showSearchResults = isSearchFocused && Boolean(searchQuery.trim())
  const shouldReduceMotion = useShouldReduceMotion()
  const { transition } = useMotionTokens()
  const accountSubtitle = user.position?.trim() || formatRole(user.role)

  const loadNotifications = useCallback(async () => {
    if (!canViewNotifications) return
    try {
      const summary = await getNotificationSummary()
      setNotifications(summary.items)
      setUnreadNotificationCount(summary.unreadCount)
      setHasNotificationError(false)
    } catch {
      setHasNotificationError(true)
    } finally {
      setIsNotificationsLoading(false)
    }
  }, [canViewNotifications])

  // The header synchronizes its badge with the current notification summary.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void loadNotifications() }, [loadNotifications])
  useVisiblePolling(loadNotifications, 45_000, canViewNotifications)

  useEffect(() => {
    function handleUnreadSync(event: Event) {
      const detail = (event as CustomEvent<NotificationUnreadSyncDetail>).detail
      if (!detail) return
      if ('exact' in detail) {
        setUnreadNotificationCount(Math.max(0, detail.exact))
        if (detail.markReadAll) {
          setNotifications((items) => items.map((item) => ({ ...item, isRead: true })))
        }
        return
      }
      setUnreadNotificationCount((count) => Math.max(0, count + detail.delta))
      if (detail.markReadIds?.length) {
        const markSet = new Set(detail.markReadIds)
        setNotifications((items) =>
          items.map((item) => (markSet.has(item.id) ? { ...item, isRead: true } : item)),
        )
      }
    }
    window.addEventListener('workflow:notifications-unread', handleUnreadSync)
    window.addEventListener('workflow:notifications-refresh', loadNotifications)
    return () => {
      window.removeEventListener('workflow:notifications-unread', handleUnreadSync)
      window.removeEventListener('workflow:notifications-refresh', loadNotifications)
    }
  }, [loadNotifications])

  useEffect(() => {
    function onGlobalKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === 'k') {
        event.preventDefault()
        onMobileSearchOpen()
        window.requestAnimationFrame(() => searchInputRef.current?.focus())
        return
      }
      if (event.key === 'Escape') {
        onSearchChange('')
        onMobileSearchClose()
        setIsAccountOpen(false)
        setIsNotificationsOpen(false)
      }
    }

    document.addEventListener('keydown', onGlobalKeyDown)
    return () => document.removeEventListener('keydown', onGlobalKeyDown)
  }, [onMobileSearchClose, onMobileSearchOpen, onSearchChange])

  useEffect(() => {
    function closeAccountMenu(event: MouseEvent) {
      if (accountMenuRef.current && !accountMenuRef.current.contains(event.target as Node)) setIsAccountOpen(false)
    }
    document.addEventListener('mousedown', closeAccountMenu)
    return () => document.removeEventListener('mousedown', closeAccountMenu)
  }, [])

  useEffect(() => {
    function closeNotificationMenu(event: MouseEvent) {
      if (notificationMenuRef.current && !notificationMenuRef.current.contains(event.target as Node)) setIsNotificationsOpen(false)
    }
    document.addEventListener('mousedown', closeNotificationMenu)
    return () => document.removeEventListener('mousedown', closeNotificationMenu)
  }, [])

  useEffect(() => {
    function closeSearchResults(event: MouseEvent) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) setIsSearchFocused(false)
    }
    document.addEventListener('mousedown', closeSearchResults)
    return () => document.removeEventListener('mousedown', closeSearchResults)
  }, [])

  function selectSearchResult(item: NavigationItem) {
    setIsSearchFocused(false)
    onSearchSelect(item)
  }

  async function openNotification(notification: SystemNotification) {
    if (busyNotificationId) return
    setBusyNotificationId(notification.id)
    try {
      const current = notification.isRead ? notification : await updateNotificationRead(notification.id, true, commentNotificationCount(notification))
      if (!notification.isRead) {
        setNotifications((items) => items.map((item) => item.id === current.id ? current : item))
        if (current.isRead) {
          setUnreadNotificationCount((count) => Math.max(0, count - 1))
          emitNotificationUnreadDelta(-1, [current.id])
        } else emitNotificationsRefresh()
      }
      if (resolveNotificationTarget(current)) {
        setIsNotificationsOpen(false)
        onOpenNotification(current)
      }
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể mở thông báo.', 'error')
    } finally {
      setBusyNotificationId(null)
    }
  }

  async function markAllRead() {
    if (isMarkingAll || unreadNotificationCount === 0) return
    setIsMarkingAll(true)
    try {
      await markAllNotificationsRead()
      const summary = await getNotificationSummary()
      setNotifications(summary.items)
      setUnreadNotificationCount(summary.unreadCount)
      emitNotificationUnreadExact(summary.unreadCount)
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể cập nhật thông báo.', 'error')
    } finally {
      setIsMarkingAll(false)
    }
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && searchResults.length > 0) {
      event.preventDefault()
      setIsSearchFocused(true)
      setActiveResultIndex((current) => (current + 1) % searchResults.length)
      return
    }
    if (event.key === 'ArrowUp' && searchResults.length > 0) {
      event.preventDefault()
      setIsSearchFocused(true)
      setActiveResultIndex((current) => (current - 1 + searchResults.length) % searchResults.length)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      onSearchChange('')
      onMobileSearchClose()
      setIsSearchFocused(false)
      return
    }
    if (event.key === 'Enter' && searchResults.length > 0) {
      event.preventDefault()
      selectSearchResult(searchResults[activeResultIndex] ?? searchResults[0])
    }
  }

  return (
    <header className={isMobileSearchActive ? 'topbar search-active' : 'topbar'}>
      <div className="search-container" ref={searchContainerRef}>
        <div className="header-search"><span className="search-icon" aria-hidden="true" /><input ref={searchInputRef} aria-label="Tìm chức năng" value={searchQuery} onChange={(event) => { setActiveResultIndex(0); onSearchChange(event.target.value) }} onFocus={() => setIsSearchFocused(true)} onKeyDown={handleSearchKeyDown} placeholder="Tìm chức năng..." /></div>
        {showSearchResults && <div className="search-suggestions" role="listbox" aria-label="Màn hình phù hợp">{searchResults.length > 0 ? searchResults.map((item, index) => <button className={index === activeResultIndex ? 'search-suggestion active' : 'search-suggestion'} type="button" role="option" aria-selected={index === activeResultIndex} key={item.key} onClick={() => selectSearchResult(item)}><span>{item.label}</span><small>{item.section === 'administration' ? 'Quản trị' : item.section === 'design' ? 'Biểu mẫu & quy trình' : 'Không gian làm việc'}</small></button>) : <p className="search-no-results">Không tìm thấy màn hình phù hợp.</p>}</div>}
      </div>
      <button className="search-trigger" type="button" onClick={() => { onMobileSearchOpen(); window.requestAnimationFrame(() => searchInputRef.current?.focus()) }} aria-label="Tìm màn hình hoặc chức năng" title="Tìm màn hình hoặc chức năng"><span className="search-icon" aria-hidden="true" /></button>
      <div className="topbar-actions">
        {canViewNotifications && <div className="notification-menu" ref={notificationMenuRef}>
          <button className="notification-trigger" type="button" aria-label="Thông báo" aria-haspopup="menu" aria-expanded={isNotificationsOpen} aria-controls="notification-popover" onClick={() => setIsNotificationsOpen((current) => !current)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></svg>{unreadNotificationCount > 0 && <span className="notification-badge" aria-label={`${unreadNotificationCount} thông báo chưa đọc`}>{unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}</span>}</button>
          <AnimatePresence initial={false}>{isNotificationsOpen && <motion.section ref={notificationPopoverRef} className="notification-popover" id="notification-popover" role="menu" aria-label="Thông báo" initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.98, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: shouldReduceMotion ? 1 : 0.98, y: shouldReduceMotion ? 0 : -4 }} transition={shouldReduceMotion ? { duration: 0 } : transition.menu} style={{ ...notificationPosition.style, transformOrigin: notificationPosition.opensUpward ? 'bottom right' : 'top right' }}>
            <header className="notification-popover-header"><div><h2>Thông báo</h2><span>{unreadNotificationCount} chưa đọc</span></div>{unreadNotificationCount > 0 && <button className="text-action-button" type="button" disabled={isMarkingAll} onClick={() => void markAllRead()}>{isMarkingAll ? 'Đang cập nhật...' : 'Đánh dấu tất cả đã đọc'}</button>}</header>
            <div className="notification-list" ref={notificationListRef}>{isNotificationsLoading ? <p className="search-no-results">Đang tải thông báo...</p> : hasNotificationError ? <button className="notification-retry" type="button" onClick={() => { setIsNotificationsLoading(true); void loadNotifications() }}>Không thể tải thông báo. Thử lại</button> : notifications.length === 0 ? <p className="search-no-results">Bạn chưa có thông báo nào.</p> : notifications.map((notification) => (
              <button className={notification.isRead ? 'notification-item' : 'notification-item is-unread'} type="button" role="menuitem" disabled={busyNotificationId === notification.id} key={notification.id} onClick={() => void openNotification(notification)}>
                <span className="notification-dot" aria-hidden="true" />
                <span className="notification-content">
                  <strong>{notification.title}</strong>
                  <span>{notification.description}</span>
                  <time dateTime={notification.lastActivityAt ?? notification.createdAt}>{`${notification.relativeTime} · ${notificationTypeLabel(notification.type, notification.data)}`}</time>
                </span>
              </button>
            ))}</div>
            <footer className="notification-popover-footer"><button type="button" onClick={() => { setIsNotificationsOpen(false); onOpenNotifications() }}>Xem tất cả thông báo</button></footer>
          </motion.section>}</AnimatePresence>
        </div>}
        <div className="account-menu" ref={accountMenuRef}>
          <button
            className="account-trigger"
            type="button"
            aria-haspopup="menu"
            aria-expanded={isAccountOpen}
            aria-controls="account-popover"
            onClick={() => setIsAccountOpen((current) => !current)}
          >
            <span className="header-avatar" aria-hidden="true">
              {(() => {
                const avatarSrc = user.avatarUrl ? resolveApiAssetUrl(user.avatarUrl) : null
                return avatarSrc && failedAvatarSrc !== avatarSrc
                  ? <img src={avatarSrc} alt="" onError={() => setFailedAvatarSrc(avatarSrc)} />
                  : firstInitial(user.fullName)
              })()}
            </span>
            <span className="account-summary">
              <strong>{user.fullName}</strong>
              {accountSubtitle && <span>{accountSubtitle}</span>}
            </span>
            <ChevronDown size={15} strokeWidth={2} className="account-chevron" aria-hidden="true" />
          </button>
          <AnimatePresence initial={false}>
            {isAccountOpen && (
              <motion.section
                className="account-popover"
                id="account-popover"
                role="menu"
                aria-label="Tài khoản đang đăng nhập"
                initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.98, y: -6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: shouldReduceMotion ? 1 : 0.98, y: shouldReduceMotion ? 0 : -4 }}
                transition={shouldReduceMotion ? { duration: 0 } : transition.menu}
                style={{ transformOrigin: 'top right' }}
              >
                <div className="account-popover-info">
                  <strong>{user.fullName}</strong>
                  {accountSubtitle && <span className="account-popover-subtitle">{accountSubtitle}</span>}
                  <span className="account-popover-email">{user.email}</span>
                </div>
                <div className="account-divider" />
                <div className="account-menu-group">
                  <button
                    className="account-menu-action"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsAccountOpen(false)
                      onOpenMyAccount()
                    }}
                  >
                    <UserRound size={16} strokeWidth={1.85} aria-hidden="true" />
                    <span>Tài khoản của tôi</span>
                  </button>
                  <button
                    className="account-menu-action"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsAccountOpen(false)
                      onOpenSettings()
                    }}
                  >
                    <Settings size={16} strokeWidth={1.85} aria-hidden="true" />
                    <span>Cài đặt</span>
                  </button>
                </div>
                <div className="account-divider" />
                <div className="account-menu-group">
                  <button
                    className="account-logout"
                    type="button"
                    role="menuitem"
                    disabled={isLoggingOut}
                    onClick={() => void onLogout()}
                  >
                    <LogOut size={16} strokeWidth={1.85} aria-hidden="true" />
                    <span>{isLoggingOut ? 'Đang đăng xuất...' : 'Đăng xuất'}</span>
                  </button>
                </div>
              </motion.section>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  )
}
