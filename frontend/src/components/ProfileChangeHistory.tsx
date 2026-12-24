import { useMemo, useState } from 'react'
import { useAuditHistory } from '../hooks/useAuditHistory'
import { getEmployeeAuditLogs, getLinkedUserAuditLogs, mergeEmployeeAuditLogs, type EmployeeAuditLog } from '../services/employee-audit.service'
import { auditChangeDetails, formatAuditSentence } from '../utils/audit-display'
import { formatDateTime } from '../utils/formatters'
import { SurfaceCard } from './ui/SurfaceCard'
import { AuditHistoryFeedback } from './ui/AuditHistoryFeedback'

export function ProfileChangeHistory({ employeeId, userId, currentUserId, refreshKey, formatChanges }: {
  employeeId?: string
  userId?: string
  currentUserId: string
  refreshKey?: string | number
  formatChanges?: (log: EmployeeAuditLog) => string[]
}) {
  const employee = useAuditHistory(employeeId, getEmployeeAuditLogs, refreshKey)
  const account = useAuditHistory(userId, getLinkedUserAuditLogs, refreshKey)
  const [visible, setVisible] = useState(5)
  const sources = [{ id: employeeId, title: 'Lịch sử nhân viên', state: employee }, { id: userId, title: 'Lịch sử tài khoản', state: account }].filter(source => source.id && !source.state.forbidden)
  const logs = useMemo(() => mergeEmployeeAuditLogs(employee.logs, account.logs), [employee.logs, account.logs])
  if (!sources.length) return null
  const loading = sources.some(source => source.state.isLoading)
  const errors = sources.filter(source => source.state.error && !source.state.isLoading)
  return <section className="employee-activity-section profile-change-history">
    <div className="employee-activity-heading"><div><h2>Lịch sử</h2></div></div>
    <SurfaceCard className="employee-activity-card">
      {loading && <p className="employee-activity-empty" role="status">Đang tải lịch sử...</p>}
      {errors.map(source => <AuditHistoryFeedback key={source.title} isLoading={false} error={`${source.title}: ${source.state.error}`} onRetry={() => void source.state.reload()} />)}
      {logs.length > 0 && <div className="employee-activity-list">{logs.slice(0, visible).map(log => {
        const changes = formatChanges ? formatChanges(log) : auditChangeDetails(log.changes, [])
        return <article className="activity-log-row" key={log._id ?? log.id}><div>
          <strong>{log.summary ?? formatAuditSentence({ action: log.action, actor: log.actor, metadata: log.metadata, currentUserId, resourceType: log.resource.type, resourceName: log.resource.code ?? '' })}</strong>
          {changes.length > 0 && <p>Thay đổi: {changes.join(' · ')}</p>}
        </div><time dateTime={log.occurredAt}>{formatDateTime(log.occurredAt)}</time></article>
      })}</div>}
      {!loading && !errors.length && !logs.length && <p className="employee-activity-empty">Chưa có lịch sử thay đổi</p>}
      {visible < logs.length && <div className="employee-activity-more"><button className="secondary-button" type="button" onClick={() => setVisible(count => count + 5)}>Xem thêm</button></div>}
    </SurfaceCard>
  </section>
}
