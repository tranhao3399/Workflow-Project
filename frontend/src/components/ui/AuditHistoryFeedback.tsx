export function AuditHistoryFeedback({ isLoading, error, onRetry }: { isLoading: boolean; error: string; onRetry: () => void }) {
  if (isLoading) return <p className="employee-activity-empty" role="status">Đang tải lịch sử...</p>
  return (
    <div className="history-feedback" role="alert">
      <p>{error}</p>
      <button className="secondary-button compact-button" type="button" onClick={onRetry}>Thử lại</button>
    </div>
  )
}
