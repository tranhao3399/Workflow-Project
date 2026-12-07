import {
  useLayoutEffect,
  useRef,
  type ChangeEvent,
  type InputHTMLAttributes,
  type Ref,
} from 'react'

interface UppercaseCodeInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  ref?: Ref<HTMLInputElement>
  value: string
  onValueChange: (value: string) => void
}

/**
 * Controlled uppercase text input that preserves the caret and selection
 * range when edits occur in the middle of the string.
 */
export function UppercaseCodeInput({
  ref,
  value,
  onValueChange,
  ...rest
}: UppercaseCodeInputProps) {
  const internalRef = useRef<HTMLInputElement>(null)
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null)

  useLayoutEffect(() => {
    const selection = pendingSelectionRef.current
    pendingSelectionRef.current = null
    const input = internalRef.current
    if (!selection || !input || document.activeElement !== input) return
    input.setSelectionRange(selection.start, selection.end)
  })

  function setRefs(node: HTMLInputElement | null) {
    internalRef.current = node
    if (typeof ref === 'function') {
      ref(node)
    } else if (ref) {
      ref.current = node
    }
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const rawValue = event.target.value
    const nextValue = rawValue.toUpperCase()
    const { selectionStart, selectionEnd } = event.target

    if (nextValue !== rawValue && selectionStart !== null && selectionEnd !== null) {
      const nextStart = rawValue.slice(0, selectionStart).toUpperCase().length
      const nextEnd = rawValue.slice(0, selectionEnd).toUpperCase().length
      event.target.value = nextValue
      event.target.setSelectionRange(nextStart, nextEnd)
      pendingSelectionRef.current = { start: nextStart, end: nextEnd }
    } else {
      pendingSelectionRef.current = null
    }

    onValueChange(nextValue)
  }

  return <input {...rest} ref={setRefs} value={value} onChange={handleChange} />
}
