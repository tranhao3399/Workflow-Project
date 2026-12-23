/** Decode display text only; never parse markup or alter workflow identifiers. */
export function normalizeWorkflowText(value: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  let text = value
  // Older snapshots can contain an extra escaped ampersand, e.g. &amp;#10;.
  for (let pass = 0; pass < 3; pass += 1) {
    const decoded = text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code: string) => {
      if (!code.startsWith('#')) return named[code.toLowerCase()] ?? entity
      const hex = code[1].toLowerCase() === 'x'
      const point = Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10)
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
        ? String.fromCodePoint(point)
        : entity
    })
    if (decoded === text) break
    text = decoded
  }
  return text.replace(/\s+/g, ' ').trim()
}

export function workflowNotificationText(type: string, text: string): string {
  return ['APPROVAL', 'REVISION', 'DECISION', 'SLA', 'WORKFLOW'].includes(type)
    ? normalizeWorkflowText(text)
    : text
}
