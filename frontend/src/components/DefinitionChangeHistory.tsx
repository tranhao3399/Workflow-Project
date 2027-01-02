import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../services/api-client'
import { getDefinitionActivity, type DefinitionActivity, type DefinitionResourceType } from '../services/definition-activity.service'
import { auditPerformerLabel, formatAuditSentence } from '../utils/audit-display'
import { definitionAuditHeading } from '../utils/definition-audit'
import { definitionHistoryPresentation } from '../utils/definition-change-display'
import { formatDateTime } from '../utils/formatters'
import { SurfaceCard } from './ui/SurfaceCard'

interface DefinitionChangeHistoryProps {
  resourceType: DefinitionResourceType
  resourceId: string
  resourceName: string
  currentUserId?: string
  refreshKey?: string
}

interface HistoryState {
  source: string
  items: DefinitionActivity[]
  page: number
  totalPages: number
  isLoading: boolean
  error: 'load' | 'forbidden' | null
}

const initialHistory: HistoryState = { source: '', items: [], page: 0, totalPages: 0, isLoading: true, error: null }


export function DefinitionChangeHistory({ resourceType, resourceId, currentUserId, refreshKey }: DefinitionChangeHistoryProps) {
  const [retry, setRetry] = useState(0)
  const source = JSON.stringify([resourceType, resourceId, refreshKey, retry])
  const [history, setHistory] = useState(initialHistory)
  const { items, page, totalPages, isLoading, error } = history.source === source ? history : initialHistory
  const requestContext = useRef({ active: false })

  useEffect(() => {
    const context = { active: true }
    requestContext.current = context
    void getDefinitionActivity(resourceType, resourceId).then((result) => {
      if (!context.active) return
      setHistory({ source, items: result.data, page: result.pagination.page, totalPages: result.pagination.totalPages, isLoading: false, error: null })
    }).catch((cause: unknown) => {
      if (!context.active) return
      setHistory({ ...initialHistory, source, isLoading: false, error: cause instanceof ApiError && cause.status === 403 ? 'forbidden' : 'load' })
    })
    return () => { context.active = false }
  }, [resourceType, resourceId, source])

  const loadMore = async () => {
    if (isLoading) return
    const context = requestContext.current
    setHistory((current) => ({ ...current, isLoading: true, error: null }))
    try {
      const result = await getDefinitionActivity(resourceType, resourceId, page + 1)
      if (!context.active) return
      const seen = new Set(items.map((log) => log._id))
      setHistory({ source, items: [...items, ...result.data.filter((log) => !seen.has(log._id))], page: result.pagination.page, totalPages: result.pagination.totalPages, isLoading: false, error: null })
    } catch (cause) {
      if (context.active) setHistory((current) => ({ ...current, isLoading: false, error: cause instanceof ApiError && cause.status === 403 ? 'forbidden' : 'load' }))
    }
  }

  if (error === 'forbidden') return null

  return <section className="employee-activity-section definition-history-section" aria-label="Lịch sử">
    <div className="employee-activity-heading"><div><h2>Lịch sử</h2></div></div>
    <SurfaceCard className="employee-activity-card">
      {items.length > 0 && <div className="employee-activity-list">{items.map((log) => (
        <DefinitionHistoryEntry key={`${source}:${log._id}`} log={log} currentUserId={currentUserId} />
      ))}</div>}
      {isLoading && items.length === 0 && <p className="employee-activity-empty" role="status">Đang tải lịch sử thay đổi...</p>}
      {!isLoading && !error && items.length === 0 && <p className="employee-activity-empty">Chưa có lịch sử thay đổi</p>}
      {error && <p className="employee-activity-empty" role="alert">Không thể tải lịch sử thay đổi. Vui lòng thử lại.</p>}
      {error === 'load'
        ? <div className="employee-activity-more"><button className="secondary-button" type="button" disabled={isLoading} onClick={() => page === 0 ? setRetry((value) => value + 1) : void loadMore()}>Thử lại</button></div>
        : !error && page < totalPages && <div className="employee-activity-more"><button className="secondary-button" type="button" disabled={isLoading} onClick={() => void loadMore()}>{isLoading ? 'Đang tải...' : 'Xem thêm'}</button></div>}
    </SurfaceCard>
  </section>
}

function DefinitionHistoryEntry({ log, currentUserId }: {
  log: DefinitionActivity
  currentUserId?: string
}) {
  const [expanded, setExpanded] = useState(false)
  const { rows, summary, inlineChange, layoutOnly } = definitionHistoryPresentation(log)
  const sentence = layoutOnly && log.outcome === 'SUCCESS'
    ? [auditPerformerLabel({ actor: log.actor, metadata: log.metadata, currentUserId }), 'Đã điều chỉnh bố cục sơ đồ quy trình'].filter(Boolean).join(' · ')
    : formatAuditSentence({
      action: log.action, metadata: log.metadata, changes: log.changes, outcome: log.outcome,
      actor: log.actor, currentUserId, resourceType: log.resource.type, resourceName: log.resource.name ?? '',
    })
  const mode = log.action.endsWith('.DELETED') ? 'delete'
    : !log.changes?.before && log.changes?.after ? 'create' : 'update'
  const heading = definitionAuditHeading(log.action, mode)
  const compares = mode === 'update' && Boolean(log.changes?.before && log.changes?.after)
  const oneSided = mode !== 'update'
  return <article className="activity-log-row">
    <div className="definition-history-content">
      <p className="definition-history-sentence">{sentence}</p>
      {heading === 'Nội dung thay đổi' && (inlineChange || summary) && <p className="definition-history-summary">Thay đổi: {inlineChange || summary}</p>}
      {(!inlineChange || heading !== 'Nội dung thay đổi') && rows.length > 0 && <details className="definition-history-details" onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary>{expanded ? 'Thu gọn chi tiết' : 'Xem chi tiết'}</summary>
        <p className="definition-history-detail-heading">{heading}{compares && heading === 'Nội dung thay đổi' ? ` · ${rows.length} thay đổi` : ''}</p>
        <div className="definition-history-detail-scroll" role="region" aria-label="Chi tiết thay đổi" tabIndex={0}>
          <table aria-label={oneSided ? heading : 'Bảng so sánh thay đổi'}>
            {!oneSided && <colgroup><col /><col /><col /></colgroup>}
            <thead><tr><th scope="col">Nội dung</th>{oneSided ? <th scope="col">Giá trị</th>
              : <><th scope="col">Trước</th><th scope="col">Sau</th></>}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.id}><td>{row.label}</td>{oneSided
              ? <td>{mode === 'create' ? row.after : row.before}</td>
              : <><td>{row.before}</td><td>{row.after}</td></>}</tr>)}</tbody>
          </table>
        </div>
      </details>}
    </div>
    <time dateTime={log.occurredAt}>{formatDateTime(log.occurredAt, 'date-first')}</time>
  </article>
}
