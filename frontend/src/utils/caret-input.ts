import { useImperativeHandle, useLayoutEffect, useRef, type ChangeEvent, type Ref } from 'react'

export interface PendingSelection {
  start: number
  end: number
}

export type CaretPositionResolver = (rawBeforeCaret: string, rawValue: string, nextValue: string) => number

/**
 * Preserves the caret and selection range on controlled React <input> elements
 * whenever onChange sanitizes or reformats the raw user input.
 */
export function usePreservedCaret(externalRef?: Ref<HTMLInputElement>) {
  const internalRef = useRef<HTMLInputElement | null>(null)
  const pendingSelectionRef = useRef<PendingSelection | null>(null)

  useLayoutEffect(() => {
    const selection = pendingSelectionRef.current
    pendingSelectionRef.current = null
    const input = internalRef.current
    if (!selection || !input || document.activeElement !== input) return
    const clampedStart = Math.max(0, Math.min(selection.start, input.value.length))
    const clampedEnd = Math.max(clampedStart, Math.min(selection.end, input.value.length))
    try {
      input.setSelectionRange(clampedStart, clampedEnd)
    } catch {
      // Ignore inputs whose type (e.g. number/date) does not support selection ranges.
    }
  })

  useImperativeHandle(externalRef, () => internalRef.current as HTMLInputElement)

  function setRef(node: HTMLInputElement | null) {
    internalRef.current = node
  }

  function preserveSelection(
    event: ChangeEvent<HTMLInputElement>,
    nextValue: string,
    resolveCaret: CaretPositionResolver,
  ) {
    const rawValue = event.target.value
    const { selectionStart, selectionEnd } = event.target
    if (nextValue === rawValue || selectionStart === null || selectionEnd === null) {
      pendingSelectionRef.current = null
      return
    }
    const nextStart = resolveCaret(rawValue.slice(0, selectionStart), rawValue, nextValue)
    const nextEnd = selectionEnd === selectionStart
      ? nextStart
      : resolveCaret(rawValue.slice(0, selectionEnd), rawValue, nextValue)
    event.target.value = nextValue
    try {
      event.target.setSelectionRange(nextStart, nextEnd)
    } catch {
      // Ignore inputs that disallow setSelectionRange.
    }
    pendingSelectionRef.current = { start: nextStart, end: nextEnd }
  }

  return { inputRef: internalRef, setRef, preserveSelection }
}

/** Finds the character index in formattedText right after targetDigitCount ASCII digits. */
function indexAfterDigits(formattedText: string, targetDigitCount: number): number {
  if (targetDigitCount <= 0) return 0
  let seen = 0
  for (let index = 0; index < formattedText.length; index += 1) {
    if (/\d/.test(formattedText[index])) {
      seen += 1
      if (seen === targetDigitCount) {
        return index + 1
      }
    }
  }
  return formattedText.length
}

/** Resolves the caret position after formatting vi-VN grouped integer currency (e.g. 478.393). */
export function resolveCurrencyCaret(
  rawBeforeCaret: string,
  rawValue: string,
  nextValue: string,
): number {
  if (!nextValue) return 0
  const rawDigits = rawValue.replace(/\D/g, '').slice(0, 15)
  const nextDigits = nextValue.replace(/\D/g, '')
  const leadingZerosStripped = Math.max(0, rawDigits.length - nextDigits.length)
  const digitsBeforeCaret = rawBeforeCaret.replace(/\D/g, '').length
  const targetDigits = Math.max(0, digitsBeforeCaret - leadingZerosStripped)
  return indexAfterDigits(nextValue, targetDigits)
}

/** Resolves the caret position after live formatting a vi-VN decimal number draft (e.g. 1.234,56). */
export function resolveLocalizedNumberCaret(
  rawBeforeCaret: string,
  rawValue: string,
  previousDraft: string,
  nextDraft: string,
): number {
  if (!nextDraft) return 0
  const trimmed = rawValue.trim()
  let decimalSepIndex = rawValue.indexOf(',')
  if (decimalSepIndex < 0) {
    const nextDotCount = (trimmed.match(/\./g) ?? []).length
    const prevDotCount = (previousDraft.match(/\./g) ?? []).length
    const looksLikeGroupedPaste = /^\d{1,3}(\.\d{3})+$/.test(trimmed) && (nextDotCount >= 2 || trimmed.length > 5)
    if (nextDotCount > prevDotCount && !looksLikeGroupedPaste) {
      decimalSepIndex = rawValue.lastIndexOf('.')
    }
  }

  if (decimalSepIndex >= 0 && rawBeforeCaret.length > decimalSepIndex) {
    const nextCommaIndex = nextDraft.indexOf(',')
    if (nextCommaIndex >= 0) {
      const fracDigitsBefore = rawValue.slice(decimalSepIndex + 1, rawBeforeCaret.length).replace(/\D/g, '').length
      const fracPart = nextDraft.slice(nextCommaIndex + 1)
      return nextCommaIndex + 1 + indexAfterDigits(fracPart, fracDigitsBefore)
    }
  }

  const rawIntSection = decimalSepIndex >= 0 ? rawValue.slice(0, decimalSepIndex) : rawValue
  const nextIntSection = nextDraft.split(',')[0] ?? ''
  const rawIntDigits = rawIntSection.replace(/\D/g, '').slice(0, 15)
  const nextIntDigits = nextIntSection.replace(/\D/g, '')
  const leadingZerosStripped = Math.max(0, rawIntDigits.length - nextIntDigits.length)
  const intDigitsBefore = rawBeforeCaret.replace(/\D/g, '').length
  const targetDigits = Math.max(0, intDigitsBefore - leadingZerosStripped)
  return indexAfterDigits(nextIntSection, targetDigits)
}
