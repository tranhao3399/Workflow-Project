import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../services/api-client'
import { getDefinitionActivity, type DefinitionActivity, type DefinitionResourceType } from '../services/definition-activity.service'
import { auditChangeDetails, auditValue, formatAuditSentence } from '../utils/audit-display'
import { formatDateTime } from '../utils/formatters'
import { workflowStatusLabel } from '../utils/workflow-status'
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

function changeDetails(log: DefinitionActivity): string[] {
  const details = auditChangeDetails(log.changes, [
    { key: 'code', label: 'Mã' },
    { key: 'name', label: 'Tên' },
    { key: 'version', label: 'Phiên bản' },
    { key: 'status', label: 'Trạng thái', format: (value) => (
      value === 'DRAFT' || value === 'PUBLISHED' || value === 'INACTIVE' || value === 'ARCHIVED'
        ? workflowStatusLabel(value)
        : auditValue(value)
    ) },
  ])
  const flags: Array<[string, string]> = [
    ['changedDefinition', 'Cấu trúc biểu mẫu'],
    ['changedSettings', 'Thiết lập biểu mẫu'],
    ['changedGraph', 'Sơ đồ và cấu hình bước'],
    ['changedDescription', 'Mô tả'],
    ['changedFormDefinition', 'Biểu mẫu liên kết'],
  ]
  const snapshotKeys: Record<string, string> = {
    changedDefinition: 'fields', changedSettings: 'settings', changedGraph: 'steps',
    changedDescription: 'description', changedFormDefinition: 'formDefinitionId',
  }
  return [...details, ...flags.filter(([key]) => log.metadata?.[key] === true
    && !(snapshotKeys[key] in (log.changes?.before ?? {}))
    && !(snapshotKeys[key] in (log.changes?.after ?? {}))).map(([, label]) => `${label}: Đã cập nhật`)]
}

export function DefinitionChangeHistory({ resourceType, resourceId, resourceName, currentUserId, refreshKey }: DefinitionChangeHistoryProps) {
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

  return <section className="employee-activity-section definition-history-section" aria-label="Lịch sử thay đổi">
    <div className="employee-activity-heading"><div><h2>Lịch sử thay đổi</h2></div></div>
    <SurfaceCard className="employee-activity-card">
      {items.length > 0 && <div className="employee-activity-list">{items.map((log) => {
        const details = changeDetails(log)
        return <article className="activity-log-row" key={log._id}>
          <div>
            <strong>{formatAuditSentence({ action: log.action, metadata: log.metadata, actor: log.actor, currentUserId, resourceType: log.resource.type, resourceName: log.resource.name || resourceName })}</strong>
            {details.length > 0 && <p>Thay đổi: {details.join(' · ')}</p>}
          </div>
          <time dateTime={log.occurredAt}>{formatDateTime(log.occurredAt, 'date-first')}</time>
        </article>
      })}</div>}
      {isLoading && items.length === 0 && <p className="employee-activity-empty" role="status">Đang tải lịch sử thay đổi...</p>}
      {!isLoading && !error && items.length === 0 && <p className="employee-activity-empty">Chưa có lịch sử thay đổi của {resourceType === 'FORM_DEFINITION' ? 'biểu mẫu' : 'quy trình'} này.</p>}
      {error && <p className="employee-activity-empty" role="alert">{error === 'forbidden' ? 'Bạn không có quyền xem lịch sử thay đổi.' : 'Không thể tải lịch sử thay đổi. Vui lòng thử lại.'}</p>}
      {error === 'load'
        ? <div className="employee-activity-more"><button className="secondary-button compact-button" type="button" disabled={isLoading} onClick={() => page === 0 ? setRetry((value) => value + 1) : void loadMore()}>Thử lại</button></div>
        : !error && page < totalPages && <div className="employee-activity-more"><button className="secondary-button compact-button" type="button" disabled={isLoading} onClick={() => void loadMore()}>{isLoading ? 'Đang tải...' : 'Xem thêm'}</button></div>}
    </SurfaceCard>
  </section>
}
