import { ShieldAlert } from 'lucide-react'

interface ErrorStateProps {
  onRetry: () => void
}

export function LoadingState() {
  return (
    <section className="data-state loading-state" aria-live="polite">
      <span className="loading-bar" />
      <span className="loading-bar short" />
      <span className="loading-bar" />
      <p>Đang tải dữ liệu...</p>
    </section>
  )
}

export function EmptyState({ title, description, showKicker = true }: { title: string; description: string; showKicker?: boolean }) {
  return (
    <section className="data-state">
      {showKicker && <p className="state-kicker">CHƯA CÓ DỮ LIỆU</p>}
      <h2>{title}</h2>
      <p>{description}</p>
    </section>
  )
}

export function ErrorState({ onRetry }: ErrorStateProps) {
  return (
    <section className="data-state error-state" role="alert">
      <p className="state-kicker">KHÔNG THỂ TẢI DỮ LIỆU</p>
      <h2>Đã có lỗi khi tải dữ liệu trang</h2>
      <p>Kiểm tra lại kết nối, sau đó thử tải lại dữ liệu.</p>
      <button className="secondary-button" type="button" onClick={onRetry}>Tải lại</button>
    </section>
  )
}

export function AccessDeniedState({ resource = 'module', onBack, backLabel = 'Về tổng quan' }: {
  resource?: 'request' | 'module'
  onBack?: () => void
  backLabel?: string
}) {
  return (
    <section className="data-state access-denied-state" role="alert">
      <ShieldAlert size={28} strokeWidth={1.7} aria-hidden="true" />
      <h2>{resource === 'request' ? 'Không thể truy cập phiếu' : 'Không có quyền truy cập'}</h2>
      <p>{resource === 'request' ? 'Phiếu không tồn tại hoặc tài khoản hiện tại không có quyền xem.' : 'Tài khoản hiện tại không có quyền sử dụng chức năng này.'}</p>
      <button className="secondary-button" type="button" onClick={onBack ?? (() => window.location.assign('/overview'))}>{backLabel}</button>
    </section>
  )
}

export function PermissionDeniedState({ onBack }: { onBack?: () => void } = {}) {
  return <AccessDeniedState onBack={onBack} />
}
