import type { ReactNode } from 'react'

interface AdvancedFilterPanelProps {
  isOpen: boolean
  children: ReactNode
  id: string
  label: string
  singleField?: boolean
}

export function AdvancedFilterPanel({ isOpen, children, id, label, singleField = false }: AdvancedFilterPanelProps) {
  const className = ['advanced-filter-panel', isOpen ? 'open' : '', singleField ? 'is-single-field' : ''].filter(Boolean).join(' ')
  return <section className={className} id={id} aria-label={label} aria-hidden={!isOpen} inert={!isOpen}>{children}</section>
}
