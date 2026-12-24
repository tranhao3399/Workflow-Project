export function RequestContentHeader({ className = '' }: { className?: string }) {
  return (
    <header className={`request-sheet-header${className ? ` ${className}` : ''}`}>
      <div className="request-sheet-heading-copy">
        <h2>Nội dung phiếu</h2>
      </div>
    </header>
  )
}
