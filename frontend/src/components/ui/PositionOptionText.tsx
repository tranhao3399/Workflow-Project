export function PositionOptionText({ name, code }: { name: string; code: string }) {
  const suffix = `(${code})`
  const shortName = name.endsWith(suffix) ? name.slice(0, -suffix.length).trimEnd() : name

  return (
    <span className="position-option-text">
      <span className="position-option-name">{shortName || name}</span>
      <span className="position-option-code">{code}</span>
    </span>
  )
}
