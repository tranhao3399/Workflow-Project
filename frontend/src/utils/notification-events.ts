export type NotificationUnreadSyncDetail =
  | { delta: number; markReadIds?: string[] }
  | { exact: number; markReadAll?: boolean }

export function emitNotificationUnreadDelta(delta: number, markReadIds?: string[]): void {
  window.dispatchEvent(
    new CustomEvent<NotificationUnreadSyncDetail>('workflow:notifications-unread', {
      detail: { delta, markReadIds },
    }),
  )
  window.dispatchEvent(new Event('workflow:notifications-refresh'))
}

export function emitNotificationUnreadExact(exact: number, markReadAll = false): void {
  window.dispatchEvent(
    new CustomEvent<NotificationUnreadSyncDetail>('workflow:notifications-unread', {
      detail: { exact, markReadAll },
    }),
  )
  window.dispatchEvent(new Event('workflow:notifications-refresh'))
}

export function emitNotificationsRefresh(): void {
  window.dispatchEvent(new Event('workflow:notifications-refresh'))
}
