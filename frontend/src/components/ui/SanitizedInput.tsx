import type { ChangeEvent, InputHTMLAttributes, Ref } from 'react'
import { usePreservedCaret } from '../../utils/caret-input'

interface SanitizedInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  ref?: Ref<HTMLInputElement>
  value: string
  sanitize: (rawValue: string) => string
  onValueChange: (nextValue: string) => void
  onAfterChange?: (nextValue: string) => void
}

/**
 * Controlled text input that sanitizes user input synchronously on change while
 * preserving the caret and selection range when characters are transformed or stripped.
 */
export function SanitizedInput({
  ref,
  value,
  sanitize,
  onValueChange,
  onAfterChange,
  ...rest
}: SanitizedInputProps) {
  const { setRef, preserveSelection } = usePreservedCaret(ref)

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const nextValue = sanitize(event.target.value)
    preserveSelection(
      event,
      nextValue,
      (rawBeforeCaret) => sanitize(rawBeforeCaret).length,
    )
    onValueChange(nextValue)
    onAfterChange?.(nextValue)
  }

  return <input {...rest} ref={setRef} value={value} onChange={handleChange} />
}
