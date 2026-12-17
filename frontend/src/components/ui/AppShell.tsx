import { useEffect, useRef, type ReactNode, type UIEvent } from 'react'

interface AppShellProps {
  sidebar: ReactNode
  topBar: ReactNode
  children: ReactNode
  isSidebarCollapsed?: boolean
  hasUnsavedChanges?: boolean
}

export function AppShell({ sidebar, topBar, children, isSidebarCollapsed = false, hasUnsavedChanges = false }: AppShellProps) {
  const scrollEndTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(scrollEndTimer.current), [])
  function showScrollingMenu(event: UIEvent<HTMLElement>) {
    const menu = event.target
    if (!(menu instanceof HTMLElement) || menu.tagName !== 'NAV') return
    menu.classList.add('is-scrolling')
    window.clearTimeout(scrollEndTimer.current)
    scrollEndTimer.current = window.setTimeout(() => menu.classList.remove('is-scrolling'), 700)
  }
  return (
    <div className={isSidebarCollapsed ? 'erp-shell sidebar-collapsed' : 'erp-shell'}>
      <aside className={isSidebarCollapsed ? 'sidebar is-collapsed' : 'sidebar'} onScrollCapture={showScrollingMenu}>{sidebar}</aside>
      <div className="workspace-main">
        {topBar}
        <main className={hasUnsavedChanges ? 'page-content has-unsaved-changes' : 'page-content'}>{children}</main>
      </div>
    </div>
  )
}
