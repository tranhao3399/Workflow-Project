import type { ReactNode } from 'react'
import { FunnelX } from 'lucide-react'

export function ListToolbar({ children }: { children: ReactNode }) {
  return <div className="list-toolbar">{children}</div>
}

export function FilterToolbarButton({ isOpen, panelId, activeFilterCount, onClick }: {
  isOpen: boolean
  panelId: string
  activeFilterCount: number
  onClick: () => void
}) {
  return (
    <button className={isOpen ? 'secondary-button filter-trigger is-active' : 'secondary-button filter-trigger'} type="button" aria-expanded={isOpen} aria-controls={panelId} onClick={onClick}>
      <svg className="filter-trigger-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d={isOpen ? 'm4 10 4-4 4 4' : 'M2.5 3.25h11L9.25 8v3.5L6.75 13V8L2.5 3.25Z'} />
      </svg>
      <span>{isOpen ? 'Ẩn bộ lọc' : 'Bộ lọc'}</span>
      {activeFilterCount > 0 && <span className="filter-count-badge">{activeFilterCount}</span>}
    </button>
  )
}

export function RefreshToolbarButton({ isRefreshing, disabled = false, onClick }: {
  isRefreshing: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button className="secondary-button catalog-refresh-button" type="button" disabled={disabled || isRefreshing} onClick={onClick}>
      <span className={isRefreshing ? 'refresh-icon is-spinning' : 'refresh-icon'} aria-hidden="true">↻</span>
      {isRefreshing ? 'Đang làm mới...' : 'Làm mới'}
    </button>
  )
}

export function ClearFiltersButton({ activeFilterCount, onClear }: {
  activeFilterCount: number
  onClear: () => void
}) {
  if (activeFilterCount <= 0) return null
  return <button className="secondary-button catalog-clear-filters-button" type="button" onClick={onClear}>
    <FunnelX className="filter-trigger-icon" size={16} aria-hidden="true" />
    <span>Xóa bộ lọc</span>
  </button>
}
