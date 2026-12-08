import type { InputHTMLAttributes, Ref } from 'react'
import { SanitizedInput } from './SanitizedInput'

interface UppercaseCodeInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  ref?: Ref<HTMLInputElement>
  value: string
  onValueChange: (value: string) => void
}

const toUppercase = (value: string) => value.toUpperCase()

/**
 * Controlled uppercase text input that preserves the caret and selection
 * range when edits occur in the middle of the string.
 */
export function UppercaseCodeInput(props: UppercaseCodeInputProps) {
  return <SanitizedInput {...props} sanitize={toUppercase} />
}
