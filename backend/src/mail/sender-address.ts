/** Accept existing display-name addresses while exposing a plain sender email in settings. */
export function normalizeSenderEmail(value?: string): string {
  const trimmed = value?.trim() ?? '';
  return trimmed.match(/<\s*([^<>]+?)\s*>$/)?.[1]?.trim() ?? trimmed;
}
