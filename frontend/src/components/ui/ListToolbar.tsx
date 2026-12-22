import type { ReactNode } from 'react'
import { FunnelX } from 'lucide-react'

export function ListToolbar({ children }: { children: ReactNode }) {
  return <div className="list-toolbar">{children}</div>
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
