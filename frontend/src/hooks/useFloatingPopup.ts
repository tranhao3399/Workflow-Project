import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

interface FloatingOptions {
  minWidth?: number
  maxHeight?: number
  estimatedHeight?: number
  margin?: number
  gap?: number
}

/** Viewport positioning for portalled controls, including scrollable table cells. */
export function useFloatingPopup(
  anchor: RefObject<HTMLElement | null>, popup: RefObject<HTMLElement | null>, open: boolean,
  { minWidth = 0, maxHeight = 240, estimatedHeight = 240, margin = 8, gap = 4 }: FloatingOptions = {},
) {
  const [layout, setLayout] = useState<{ style: CSSProperties; opensUpward: boolean }>()
  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const rect = anchor.current?.getBoundingClientRect()
      if (!rect) return
      const width = Math.min(Math.max(rect.width, minWidth), Math.max(0, innerWidth - margin * 2))
      const height = Math.min(maxHeight, Math.max(popup.current?.scrollHeight ?? 0, popup.current?.offsetHeight ?? 0) || estimatedHeight)
      const below = Math.max(0, innerHeight - rect.bottom - margin - gap)
      const above = Math.max(0, rect.top - margin - gap)
      const opensUpward = below < height && above > below
      const availableHeight = Math.min(maxHeight, opensUpward ? above : below)
      const style: CSSProperties = {
        position: 'fixed', zIndex: 1200, width,
        left: Math.max(margin, Math.min(rect.left, innerWidth - width - margin)),
        top: opensUpward ? Math.max(margin, rect.top - Math.min(height, availableHeight) - gap) : rect.bottom + gap,
        right: 'auto', bottom: 'auto', maxHeight: availableHeight, overflowY: 'auto',
      }
      setLayout((current) => current?.opensUpward === opensUpward
        && ['width', 'left', 'top', 'maxHeight'].every((key) => current.style[key as keyof CSSProperties] === style[key as keyof CSSProperties])
        ? current : { style, opensUpward })
    }
    update()
    const observer = new ResizeObserver(update)
    if (anchor.current) observer.observe(anchor.current)
    if (popup.current) observer.observe(popup.current)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor, popup, open, minWidth, maxHeight, estimatedHeight, margin, gap])
  return { style: layout?.style, opensUpward: layout?.opensUpward ?? false }
}
