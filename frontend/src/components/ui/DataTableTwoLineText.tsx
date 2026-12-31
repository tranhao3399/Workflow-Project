import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useFloatingPopup } from '../../hooks/useFloatingPopup'

export function DataTableTwoLineText({ primary, secondary, additionalDetail }: {
  primary: string
  secondary: string
  additionalDetail?: string
}) {
  const anchor = useRef<HTMLSpanElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const detailId = useId()
  const hideTimer = useRef<number | undefined>(undefined)
  const [truncated, setTruncated] = useState(false)
  const [open, setOpen] = useState(false)
  const canShowDetails = truncated || Boolean(additionalDetail)
  const visible = open && canShowDetails
  const { style } = useFloatingPopup(anchor, popup, visible, { minWidth: 280, maxHeight: 180, estimatedHeight: 64 })

  useEffect(() => {
    const element = anchor.current
    if (!element) return

    const measure = () => setTruncated([...element.children].some(child => child.scrollWidth > child.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [primary, secondary])

  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  useEffect(() => {
    if (!visible) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', dismiss)
    return () => document.removeEventListener('keydown', dismiss)
  }, [visible])

  function show() {
    window.clearTimeout(hideTimer.current)
    setOpen(true)
  }

  function hide() {
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      if (document.activeElement !== anchor.current) setOpen(false)
    }, 100)
  }

  return (
    <>
      <span ref={anchor} className="data-table-two-line" tabIndex={canShowDetails ? 0 : undefined} aria-describedby={additionalDetail ? detailId : undefined} onFocus={show} onBlur={() => setOpen(false)} onMouseEnter={show} onMouseLeave={hide}>
        <strong>{primary}</strong>
        <small className="data-table-secondary">{secondary}</small>
      </span>
      {additionalDetail && <span id={detailId} hidden>{additionalDetail}</span>}
      {visible && createPortal(
        <div ref={popup} className="data-table-text-tooltip" aria-hidden="true" style={{ ...style, visibility: style ? undefined : 'hidden' }} onMouseEnter={show} onMouseLeave={hide}>
          <div>{primary}</div>
          <small>{secondary}</small>
          {additionalDetail && <small>{additionalDetail}</small>}
        </div>,
        document.body,
      )}
    </>
  )
}
