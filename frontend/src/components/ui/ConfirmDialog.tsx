import { useEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { useMotionTokens, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { motion } from 'motion/react'

interface ConfirmDialogProps {
  title: string
  description: ReactNode
  confirmLabel: string
  cancelLabel?: string
  onCancel: () => void
  onConfirm: () => void
  tone?: 'danger' | 'warning' | 'primary'
  variant?: 'default' | 'discard-changes'
  children?: ReactNode
  confirmDisabled?: boolean
  isConfirming?: boolean
  confirmingLabel?: string
  compact?: boolean
  hideCancel?: boolean
  showKicker?: boolean
  className?: string
  initialFocusRef?: RefObject<HTMLElement | null>
}

export function ConfirmDialog({ title, description, confirmLabel, cancelLabel, onCancel, onConfirm, tone = 'primary', variant = 'default', children, confirmDisabled = false, isConfirming = false, confirmingLabel = 'Đang cập nhật...', compact = false, hideCancel = false, showKicker = true, className = '', initialFocusRef }: ConfirmDialogProps) {
  const panelRef = useRef<HTMLElement>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  const confirmButtonRef = useRef<HTMLButtonElement>(null)
  const onCancelRef = useRef(onCancel)
  const shouldReduceMotion = useShouldReduceMotion()
  const { spring, transition } = useMotionTokens()
  const isDiscardChanges = variant === 'discard-changes'
  const resolvedCancelLabel = cancelLabel ?? (isDiscardChanges ? 'Ở lại trang' : 'Hủy')
  const cancelButtonClassName = isDiscardChanges
    ? 'primary-button confirm-dialog-stay-button'
    : 'secondary-button'
  const confirmButtonClassName = isDiscardChanges
    ? 'danger-outline-button confirm-dialog-leave-button'
    : tone === 'danger'
      ? 'danger-button'
      : tone === 'warning'
        ? 'warning-button'
        : 'primary-button'

  useEffect(() => {
    onCancelRef.current = onCancel
  }, [onCancel])

  useEffect(() => {
    if (initialFocusRef?.current) {
      initialFocusRef.current.focus()
      return
    }
    const active = document.activeElement
    const hasFocusedChild = Boolean(panelRef.current && active && panelRef.current.contains(active) && active !== panelRef.current)
    if (!hasFocusedChild) {
      if (hideCancel) confirmButtonRef.current?.focus()
      else cancelButtonRef.current?.focus()
    }
  }, [hideCancel, initialFocusRef])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onCancelRef.current()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <motion.div className="modal-backdrop" role="presentation" initial={shouldReduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={transition.fade}>
      <motion.section ref={panelRef} className={`${compact ? 'confirm-panel confirm-panel-compact' : 'confirm-panel'}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.97, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={spring.dialog}>
        {!compact && showKicker && <p className="state-kicker">XÁC NHẬN THAO TÁC</p>}
        <h2 id="confirm-dialog-title">{title}</h2>
        <p className={compact ? 'confirm-panel-message' : undefined}>{description}</p>
        {children}
        <div className="modal-actions">{!hideCancel && <button className={cancelButtonClassName} ref={cancelButtonRef} type="button" onClick={onCancel} disabled={isConfirming}>{resolvedCancelLabel}</button>}<button className={confirmButtonClassName} ref={confirmButtonRef} type="button" onClick={onConfirm} disabled={confirmDisabled || isConfirming}>{isConfirming ? confirmingLabel : confirmLabel}</button></div>
      </motion.section>
    </motion.div>
  )
}
