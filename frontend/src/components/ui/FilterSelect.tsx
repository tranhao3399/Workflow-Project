import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties, KeyboardEvent } from 'react'
import { normalizeSearchText } from '../../utils/formatters'

export interface FilterSelectOption {
  value: string
  label: string
  group?: string
  badge?: string
  searchText?: string
}

interface FilterSelectProps {
  value: string
  options: readonly FilterSelectOption[]
  onChange: (value: string) => void
  ariaLabel: string
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
  onBlur?: () => void
  isOpen?: boolean
  onOpenChange?: (isOpen: boolean) => void
  className?: string
  menuPlacement?: 'auto' | 'bottom' | 'top'
  menuPortal?: boolean
  searchLabel?: string
}

export function FilterSelect({ value, options, onChange, ariaLabel, placeholder, disabled = false, invalid = false, onBlur, isOpen: controlledIsOpen, onOpenChange, className, menuPlacement = 'bottom', menuPortal = false, searchLabel }: FilterSelectProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [opensUpward, setOpensUpward] = useState(menuPlacement === 'top')
  const [portalStyle, setPortalStyle] = useState<CSSProperties>()
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const listboxId = useId()
  const selectedOption = options.find((option) => option.value === value) ?? (placeholder ? undefined : options[0])
  const searchQuery = searchLabel ? normalizeSearchText(search.trim()) : ''
  const visibleOptions = options.filter((option) => (
    (option.value !== '' || !value || option.label !== selectedOption?.label)
    && (!searchQuery || Boolean(option.value) && normalizeSearchText(`${option.label} ${option.searchText ?? ''}`).includes(searchQuery))
  ))
  const groupHeaderCount = visibleOptions.reduce((count, option, index) => (
    option.group && option.group !== visibleOptions[index - 1]?.group ? count + 1 : count
  ), 0)
  const selectedIndex = Math.max(0, visibleOptions.findIndex((option) => option.value === value))
  const isOpen = controlledIsOpen ?? internalIsOpen

  const setIsOpen = useCallback((isNextOpen: boolean) => {
    if (controlledIsOpen === undefined) setInternalIsOpen(isNextOpen)
    onOpenChange?.(isNextOpen)
  }, [controlledIsOpen, onOpenChange])

  const updateMenuDirection = useCallback(() => {
    const root = rootRef.current
    if (!root) return

    const rect = root.getBoundingClientRect()
    const menuHeight = searchLabel ? 240 : Math.min(visibleOptions.length * 38 + groupHeaderCount * 28 + 10, 240)
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceAbove = rect.top
    const shouldOpenUpward = menuPlacement === 'top' || (
      menuPlacement === 'auto' && spaceBelow < menuHeight + 4 && spaceAbove > spaceBelow
    )
    setOpensUpward(shouldOpenUpward)

    if (menuPortal) {
      const width = Math.min(rect.width, Math.max(0, window.innerWidth - 16))
      const availableHeight = Math.max(
        80,
        (shouldOpenUpward ? spaceAbove : spaceBelow) - 12,
      )
      const renderedHeight = Math.min(menuHeight, availableHeight)
      setPortalStyle({
        position: 'fixed',
        zIndex: 1200,
        top: shouldOpenUpward
          ? Math.max(8, rect.top - renderedHeight - 4)
          : rect.bottom + 4,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        width,
        maxHeight: renderedHeight,
      })
    }
  }, [groupHeaderCount, menuPlacement, menuPortal, searchLabel, visibleOptions.length])

  useEffect(() => {
    if (!isOpen) return

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setIsOpen(false)
        onBlur?.()
      }
    }

    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false)
        onBlur?.()
        if (searchLabel) triggerRef.current?.focus()
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', updateMenuDirection)
    window.addEventListener('scroll', updateMenuDirection, true)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', updateMenuDirection)
      window.removeEventListener('scroll', updateMenuDirection, true)
    }
  }, [isOpen, onBlur, searchLabel, setIsOpen, updateMenuDirection])

  function focusOption(index: number) {
    const nextIndex = (index + visibleOptions.length) % visibleOptions.length
    optionRefs.current[nextIndex]?.focus()
  }

  function openMenu() {
    if (disabled) return
    if (searchLabel) setSearch('')
    updateMenuDirection()
    setIsOpen(true)
    window.requestAnimationFrame(() => {
      if (searchLabel) searchRef.current?.focus()
      else optionRefs.current[selectedIndex]?.focus()
    })
  }

  function selectOption(option: FilterSelectOption) {
    onChange(option.value)
    setIsOpen(false)
    if (searchLabel) triggerRef.current?.focus()
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      openMenu()
      if (!searchLabel) window.requestAnimationFrame(() => focusOption(event.key === 'ArrowDown' ? selectedIndex + 1 : selectedIndex - 1))
    }
  }

  function handleOptionKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusOption(index + 1)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusOption(index - 1)
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      focusOption(0)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      focusOption(visibleOptions.length - 1)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setIsOpen(false)
    }
  }

  const menuOptions = !isOpen ? null : visibleOptions.length === 0 ? (
        <div className="searchable-filter-state">Không có lựa chọn khả dụng.</div>
      ) : visibleOptions.map((option, index) => {
        const showGroupLabel = Boolean(option.group && option.group !== visibleOptions[index - 1]?.group)
        return (
          <Fragment key={option.value}>
            {showGroupLabel && (
              <div className="filter-select-group-label" role="presentation">
                {option.group}
              </div>
            )}
            <button
              className={option.value === value ? 'filter-select-option is-selected' : 'filter-select-option'}
              type="button"
              role="option"
              aria-selected={option.value === value}
              ref={(element) => { optionRefs.current[index] = element }}
              onClick={() => selectOption(option)}
              onKeyDown={(event) => handleOptionKeyDown(event, index)}
            >
              <span className="filter-select-option-label">{option.label}</span>
              {(option.badge || option.value === value) && (
                <span className="filter-select-option-meta">
                  {option.badge && <span className="filter-select-badge">{option.badge}</span>}
                  {option.value === value && (
                    <svg className="filter-select-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m5 12 4 4L19 6" />
                    </svg>
                  )}
                </span>
              )}
            </button>
          </Fragment>
        )
      })

  const menu = isOpen ? (
    <div
      className={menuPortal ? 'filter-select-menu is-portal' : 'filter-select-menu'}
      ref={menuRef}
      id={searchLabel ? undefined : listboxId}
      role={searchLabel ? undefined : 'listbox'}
      aria-label={searchLabel ? undefined : ariaLabel}
      style={menuPortal ? portalStyle : undefined}
    >
      {searchLabel ? <>
        <input className="filter-select-search" ref={searchRef} type="search" aria-label={searchLabel} placeholder={searchLabel} value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            focusOption(0)
          }
        }} />
        <div id={listboxId} role="listbox" aria-label={ariaLabel}>{menuOptions}</div>
      </> : menuOptions}
    </div>
  ) : null

  return (
    <div className={["filter-select", isOpen ? 'is-open' : '', invalid ? 'is-invalid' : '', opensUpward ? 'opens-upward' : '', className ?? ''].filter(Boolean).join(' ')} ref={rootRef}>
      <button ref={triggerRef} className="filter-select-trigger" type="button" role="combobox" aria-label={ariaLabel} aria-expanded={isOpen} aria-controls={listboxId} aria-invalid={invalid || undefined} disabled={disabled} onClick={() => isOpen ? setIsOpen(false) : openMenu()} onBlur={() => { if (!isOpen) onBlur?.() }} onKeyDown={handleTriggerKeyDown}>{selectedOption?.badge ? <span className="filter-select-trigger-value"><span className="filter-select-trigger-label">{selectedOption.label}</span><span className="filter-select-badge">{selectedOption.badge}</span></span> : <span className={!selectedOption && placeholder ? 'is-placeholder' : undefined}>{selectedOption?.label ?? placeholder ?? ''}</span>}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg></button>
      {!menuPortal && menu}
      {menuPortal && menu && createPortal(menu, document.body)}
    </div>
  )
}

