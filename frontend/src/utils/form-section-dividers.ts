import type { FormField } from '../types/workflow'

/** Fields must be in render order, with hidden fields already excluded. */
export function formSectionDividerKeys(
  renderedFields: readonly Pick<FormField, 'key' | 'type'>[],
  hasLeadingContent = false,
): Set<string> {
  const dividers = new Set<string>()
  let hasContent = hasLeadingContent
  for (const field of renderedFields) {
    if (field.type === 'SECTION') {
      if (hasContent) dividers.add(field.key)
      hasContent = false
    } else {
      hasContent = true
    }
  }
  return dividers
}
