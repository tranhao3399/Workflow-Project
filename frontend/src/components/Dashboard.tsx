import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowRight,
  FilePlus2,
  ShieldAlert,
  ShieldCheck,
  UsersRound,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { EmptyState as SharedEmptyState, ErrorState, LoadingState } from './DataStates'
import { ApprovalTaskStatusBadge, RequestStatusBadge } from './StatusBadge'
import { SurfaceCard } from './ui/SurfaceCard'
import type {
  DashboardData,
  DashboardRequest,
  DashboardRequestStatus,
  NavigationItem,
  NavigationKey,
} from '../types/erp'
import { isDefinitionAudit } from '../utils/definition-audit'
import { auditModuleLabel, formatAuditSentence, isMaintenanceAudit } from '../utils/audit-display'
import { formatDateTime } from '../utils/formatters'
import { getDashboard } from '../services/dashboard.service'

interface OverviewDashboardProps {
  data: DashboardData
  navigationItems: NavigationItem[]
  onNavigate: (item: NavigationItem, filter?: Record<string, string>) => void
  onCreateRequest: (formId?: string, formCode?: string) => void
  onOpenRequest: (requestId: string) => void
  onOpenApproval: (requestId: string, taskId: string) => void
}

interface GovernanceStatItem {
  key: string
  label: string
  value: number
  hint?: string
  tone?: 'neutral' | 'warning' | 'danger' | 'success'
  target?: NavigationKey
  filter?: Record<string, string>
}

function SectionHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return <div className="dashboard-section-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>
}

function MyRequestsList({ data, status, onOpen }: { data: DashboardData; status: DashboardRequestStatus; onOpen: (id: string) => void }) {
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ source: DashboardData; status: DashboardRequestStatus; retry: number; rows: DashboardRequest[]; failed: boolean } | null>(null)
  useEffect(() => {
    if (status === 'ALL') return
    let current = true
    void getDashboard(data.activeView, status).then((response) => {
      if (current) setResult({ source: data, status, retry, rows: response.recentRequests, failed: false })
    }).catch(() => {
      if (current) setResult({ source: data, status, retry, rows: [], failed: true })
    })
    return () => { current = false }
  }, [data, status, retry])
  const currentResult = result?.source === data && result.status === status && result.retry === retry ? result : null
  if (status !== 'ALL' && !currentResult) return <LoadingState />
  if (status !== 'ALL' && currentResult?.failed) return <ErrorState onRetry={() => setRetry((value) => value + 1)} />
  const rows = status === 'ALL' ? data.recentRequests : currentResult?.rows ?? []
  if (!rows.length) return <EmptyState title={status === 'ALL' ? 'Chưa có phiếu gần đây' : 'Không có phiếu trong bộ lọc này'} description={status === 'ALL' ? 'Tạo phiếu để bắt đầu một quy trình nội bộ.' : 'Chọn bộ lọc khác để xem phiếu của bạn.'} />
  return <div className="dashboard-action-list">{rows.map((request) => <button className="dashboard-action-row" type="button" key={request.id} onClick={() => onOpen(request.id)}>
    <span className="dashboard-row-copy">
      <strong className="dashboard-request-title" title={request.title}>{request.title}</strong>
      {request.currentStepName && <span className="dashboard-current-step" title={request.currentStepName}>{request.currentStepName}</span>}
      <small>{request.requestNo}{!request.currentStepName && ` · Cập nhật ${formatDateTime(request.updatedAt, 'date-first')}`}</small>
    </span>
    <span className="dashboard-row-meta"><RequestStatusBadge status={request.status} label={request.displayStatusLabel} /><ArrowRight size={16} aria-hidden="true" /></span>
  </button>)}</div>
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return <SharedEmptyState title={title} description={description} showKicker={false} />
}

function GovernanceCard({
  title,
  description,
  className = '',
  icon: Icon,
  items,
  canNavigateTo,
  onNavigate,
}: {
  title: string
  description?: string
  className?: string
  icon: LucideIcon
  items: GovernanceStatItem[]
  canNavigateTo: (key?: NavigationKey) => boolean
  onNavigate: (key?: NavigationKey, filter?: Record<string, string>) => void
}) {
  return <SurfaceCard className={`dashboard-governance-card ${className}`.trim()}>
    <div className="dashboard-governance-head">
      <span className="dashboard-governance-icon"><Icon size={17} aria-hidden="true" /></span>
      <div>
        <h3>{title}</h3>
        {description && <p>{description}</p>}
      </div>
    </div>
    <div className="dashboard-governance-stats">
      {items.map((item) => {
        const clickable = Boolean(item.target && canNavigateTo(item.target))
        const rowBody = <>
          <span className="dashboard-governance-stat-copy">
            <span>{item.label}</span>
            {item.hint && <small>{item.hint}</small>}
          </span>
          <span className="dashboard-governance-stat-value">
            <strong className={`tone-${item.value > 0 && item.tone === 'danger' ? 'danger' : 'neutral'}`}>{item.value.toLocaleString('vi-VN')}</strong>
            {clickable && <ArrowRight size={14} aria-hidden="true" />}
          </span>
        </>
        return clickable
          ? <button className="dashboard-governance-stat-row is-clickable" type="button" key={item.key} onClick={() => onNavigate(item.target, item.filter)}>{rowBody}</button>
          : <div className="dashboard-governance-stat-row" key={item.key}>{rowBody}</div>
      })}
    </div>
  </SurfaceCard>
}

export function OverviewDashboard({
  data,
  navigationItems,
  onNavigate,
  onCreateRequest,
  onOpenRequest,
  onOpenApproval,
}: OverviewDashboardProps) {
  const [myWorkTab, setMyWorkTab] = useState<'APPROVALS' | 'REQUESTS'>('APPROVALS')
  const [requestStatus, setRequestStatus] = useState<DashboardRequestStatus>('ALL')
  const [overdueOnly, setOverdueOnly] = useState(false)
  const navigateToKey = (key?: NavigationKey, filter?: Record<string, string>) => {
    if (!key) return
    const item = navigationItems.find((candidate) => candidate.key === key)
    if (item) onNavigate(item, filter)
  }
  const canNavigateTo = (key?: NavigationKey) => Boolean(key && navigationItems.some((item) => item.key === key))
  const hasApprovalScope = Boolean(data.canApprove && canNavigateTo('approval-inbox'))
  const canViewOwnRequests = canNavigateTo('my-requests')
  const hasPersonalSection = data.activeView !== 'SYSTEM'
    && Boolean(data.hasPersonalSection ?? data.profile.employeeCode)
    && (canViewOwnRequests || hasApprovalScope)
  const canCreateRequest = data.canCreateRequest && canViewOwnRequests
  const activeWorkTab = hasApprovalScope ? (canViewOwnRequests ? myWorkTab : 'APPROVALS') : 'REQUESTS'
  const pendingMetric = data.metrics.find((metric) => metric.key === 'pending-approvals')
  const overdueMetric = data.metrics.find((metric) => metric.key === 'overdue-approvals')
  const requestFilters: Array<{ status: DashboardRequestStatus; label: string; key: string }> = [
    { status: 'REVISION_REQUESTED', label: 'Cần bổ sung', key: 'attention-requests' },
    { status: 'IN_PROGRESS', label: 'Đang xử lý', key: 'in-progress-requests' },
    { status: 'DRAFT', label: 'Bản nháp', key: 'draft-requests' },
    { status: 'APPROVED', label: 'Đã phê duyệt', key: 'approved-requests' },
  ]
  const approvalQueue = data.approvalQueue.filter((task) => !overdueOnly || task.isOverdue).toSorted((first, second) => (
    (first.dueAt ? Date.parse(first.dueAt) : Infinity) - (second.dueAt ? Date.parse(second.dueAt) : Infinity)
    || Date.parse(first.assignedAt) - Date.parse(second.assignedAt)
    || first.id.localeCompare(second.id)
  ))
  const profileDetails = [
    data.profile.fullName,
    data.profile.position,
  ].filter(Boolean).join(' · ')
  const inlineRequestGovernance = hasPersonalSection && data.workflowGovernance?.canViewRequests && data.workflowGovernance.scopeLabel
    ? data.workflowGovernance
    : undefined
  const compactHrSummary = inlineRequestGovernance && !inlineRequestGovernance.followsOnly ? data.hrSummary : undefined
  const managedScopeItems: GovernanceStatItem[] = inlineRequestGovernance ? [
    { key: 'scope-running', label: 'Phiếu đang xử lý', value: inlineRequestGovernance.runningRequests,
      target: 'request-monitoring', filter: { status: 'IN_PROGRESS' } },
    { key: 'scope-overdue', label: 'Phiếu quá hạn', value: inlineRequestGovernance.overdueSlaRequests, tone: 'danger',
      target: 'request-monitoring', filter: { status: 'IN_PROGRESS', overdue: 'true' } },
    ...(compactHrSummary && canNavigateTo('employees') ? [{ key: 'scope-employees', label: 'Nhân viên đang hoạt động', value: compactHrSummary.activeEmployees,
      hint: 'Theo phạm vi nhân sự', target: 'employees' as const, filter: { isActive: 'true' } }] : []),
  ] : []

  const governanceCards: Array<{
    key: string
    title: string
    icon: LucideIcon
    items: GovernanceStatItem[]
  }> = []

  if (data.workflowGovernance) {
    const wf = data.workflowGovernance
    const items: GovernanceStatItem[] = []
    if (wf.canViewRequests && !inlineRequestGovernance) {
      items.push(
        {
          key: 'wf-running',
          label: 'Phiếu đang chạy',
          value: wf.runningRequests,
          tone: wf.runningRequests > 0 ? 'warning' : 'neutral',
          target: 'request-monitoring',
          filter: { status: 'IN_PROGRESS' },
        },
        {
          key: 'wf-overdue',
          label: 'Phiếu quá hạn SLA',
          value: wf.overdueSlaRequests,
          tone: wf.overdueSlaRequests > 0 ? 'danger' : 'neutral',
          target: 'request-monitoring',
          filter: { status: 'IN_PROGRESS', overdue: 'true' },
        },
      )
    }
    if (wf.canViewForms) {
      items.push({
        key: 'wf-forms',
        label: 'Biểu mẫu đang phát hành',
        value: wf.publishedForms,
        hint: wf.draftForms > 0 ? `${wf.draftForms} bản nháp` : undefined,
        tone: 'success',
        target: 'form-builder',
        filter: { status: 'PUBLISHED' },
      })
    }
    if (wf.canViewWorkflows) {
      items.push({
        key: 'wf-workflows',
        label: 'Quy trình đang phát hành',
        value: wf.publishedWorkflows,
        hint: wf.draftWorkflows > 0 ? `${wf.draftWorkflows} bản nháp` : undefined,
        tone: 'success',
        target: 'workflow-builder',
        filter: { status: 'PUBLISHED' },
      })
    }
    if (items.length > 0) {
      governanceCards.push({
        key: 'workflow',
        title: 'Vận hành quy trình',
        icon: Workflow,
        items,
      })
    }
  }

  if (data.hrSummary && !compactHrSummary && canNavigateTo('employees')) {
    const hr = data.hrSummary
    governanceCards.push({
      key: 'hr',
      title: 'Tổ chức & Nhân sự',
      icon: UsersRound,
      items: [
        {
          key: 'hr-active',
          label: 'Nhân viên đang hoạt động',
          value: hr.activeEmployees,
          tone: 'success',
          target: 'employees',
          filter: { isActive: 'true' },
        },
        ...(canNavigateTo('departments') ? [{
          key: 'hr-departments',
          label: 'Phòng ban / Cửa hàng',
          value: hr.activeDepartments,
          tone: 'neutral' as const,
          target: 'departments' as const,
        }] : []),
        ...(canNavigateTo('job-titles') ? [{
          key: 'hr-positions',
          label: 'Chức danh',
          value: hr.activePositions,
          tone: 'neutral' as const,
          target: 'job-titles' as const,
        }] : []),
      ],
    })
  }

  if (data.systemSummary) {
    const sys = data.systemSummary
    const items: GovernanceStatItem[] = []
    if (sys.canViewUsers) {
      items.push({
        key: 'sys-active-users',
        label: 'Tài khoản hoạt động',
        value: sys.activeUsers,
        tone: 'success',
        target: 'users',
        filter: { isActive: 'true' },
      })
    }
    if (sys.canViewRoles) {
      items.push({
        key: 'sys-active-roles',
        label: 'Vai trò hệ thống',
        value: sys.activeRoles,
        tone: 'neutral',
        target: 'permissions',
      })
    }
    if (sys.canViewAudit) {
      items.push({
        key: 'sys-failed-logins',
        label: 'Đăng nhập lỗi (24 giờ)',
        value: sys.failedLogins24h,
        tone: sys.failedLogins24h > 0 ? 'danger' : 'neutral',
        target: 'audit-logs',
        filter: { module: 'AUTH_ACCOUNT', outcome: 'FAILED' },
      })
    }
    if (items.length > 0) {
      governanceCards.push({
        key: 'system',
        title: 'Hệ thống & bảo mật',
        icon: ShieldCheck,
        items,
      })
    }
  }

  const recentAuditEvents = data.recentAuditEvents ?? []
  const showRecentAuditEvents = Boolean(data.systemSummary?.canViewAudit)

  return <div className="dashboard-page">
    <header className="dashboard-hero">
      <div>
        <h1>Tổng quan</h1>
        {hasPersonalSection && <p>{profileDetails}</p>}
      </div>
      {hasPersonalSection && canCreateRequest && (
        <div className="dashboard-hero-actions">
          <button className="primary-button dashboard-create-button" type="button" onClick={() => onCreateRequest()}>
            <FilePlus2 size={16} aria-hidden="true" />
            <span>Tạo phiếu</span>
          </button>
        </div>
      )}
    </header>

    {hasPersonalSection && (
      <div className={`dashboard-work-grid${!inlineRequestGovernance && !canCreateRequest ? ' dashboard-work-grid-single' : ''}`}>
        <div className="dashboard-main-stack">
          <SurfaceCard className="dashboard-main-card">
            <SectionHeader
              title={hasApprovalScope ? 'Công việc của tôi' : 'Phiếu của tôi'}
              action={<div className="dashboard-main-actions">
                {canNavigateTo(activeWorkTab === 'APPROVALS' ? 'approval-inbox' : 'my-requests') && (
                  <button
                    className="dashboard-text-action"
                    type="button"
                    onClick={() => navigateToKey(
                      activeWorkTab === 'APPROVALS' ? 'approval-inbox' : 'my-requests',
                      activeWorkTab === 'APPROVALS' ? { scope: 'pending', ...(overdueOnly ? { overdue: 'true' } : {}) } : requestStatus === 'ALL' ? undefined : { status: requestStatus },
                    )}
                  >
                    Xem tất cả <ArrowRight size={14} aria-hidden="true" />
                  </button>
                )}
              </div>}
            />
            {hasApprovalScope && <div className="dashboard-work-toolbar">
              <div className="dashboard-card-tabs" role="tablist" aria-label="Công việc của tôi">
                <button type="button" role="tab" aria-selected={activeWorkTab === 'APPROVALS'} className={activeWorkTab === 'APPROVALS' ? 'active' : ''} onClick={() => { setMyWorkTab('APPROVALS'); setOverdueOnly(false) }}>Chờ tôi duyệt <span className="dashboard-tab-count">{pendingMetric?.value ?? 0}</span></button>
                {canViewOwnRequests && <button type="button" role="tab" aria-selected={activeWorkTab === 'REQUESTS'} className={activeWorkTab === 'REQUESTS' ? 'active' : ''} onClick={() => setMyWorkTab('REQUESTS')}>Phiếu của tôi</button>}
              </div>
              {activeWorkTab === 'APPROVALS' && <div className="dashboard-approval-filters" role="group" aria-label="Lọc danh sách chờ duyệt">
                <button type="button" className={`dashboard-overdue-filter${(overdueMetric?.value ?? 0) > 0 ? ' has-overdue' : ''}`} aria-label="Chỉ xem công việc quá hạn được giao cho tôi" aria-pressed={overdueOnly} onClick={() => setOverdueOnly((current) => !current)}>Quá hạn <span className="dashboard-tab-count">{overdueMetric?.value ?? 0}</span></button>
              </div>}
            </div>}
            {activeWorkTab === 'REQUESTS' && <div className="dashboard-request-filters" role="group" aria-label="Lọc phiếu của tôi">
              <button type="button" aria-pressed={requestStatus === 'ALL'} onClick={() => setRequestStatus('ALL')}>Tất cả</button>
              {requestFilters.filter((filter) => data.metrics.some((metric) => metric.key === filter.key)).map((filter) => <button type="button" key={filter.status} aria-pressed={requestStatus === filter.status} onClick={() => setRequestStatus(filter.status)}>{filter.label} <span>{data.metrics.find((metric) => metric.key === filter.key)?.value ?? 0}</span></button>)}
            </div>}
            {activeWorkTab === 'APPROVALS' ? (
              approvalQueue.length ? <div className="dashboard-action-list">{approvalQueue.map((task) => <button className={`dashboard-action-row${task.isOverdue ? ' is-overdue' : ''}`} type="button" key={task.id} onClick={() => onOpenApproval(task.requestId, task.id)}>
                <span className="dashboard-row-copy">
                  <strong className="dashboard-request-title" title={task.title}>{task.title}</strong>
                  <small>{task.requestNo} · {task.requester}</small>
                </span>
                <span className="dashboard-row-meta dashboard-approval-meta">
                  <span className="dashboard-deadline-copy">
                    <ApprovalTaskStatusBadge status="PENDING" isOverdue={task.isOverdue} label="Chờ duyệt" />
                    {task.dueAt
                      ? <time dateTime={task.dueAt} aria-label={`Hạn duyệt ${formatDateTime(task.dueAt)}`}>{formatDateTime(task.dueAt, 'date-first', ' · ')}</time>
                      : <span>Không đặt hạn</span>}
                  </span>
                  <ArrowRight size={16} aria-hidden="true" />
                </span>
              </button>)}</div> : <EmptyState title={overdueOnly ? 'Không có phiếu quá hạn chờ bạn duyệt' : 'Không có phiếu nào đang chờ bạn duyệt'} description="Các phiếu mới gửi tới lượt bạn xử lý sẽ xuất hiện tại đây." />
            ) : (
              <MyRequestsList data={data} status={requestStatus} onOpen={onOpenRequest} />
            )}
          </SurfaceCard>
        </div>

        {(inlineRequestGovernance || canCreateRequest) && <div className="dashboard-side-stack">
          {inlineRequestGovernance && <GovernanceCard
            className="dashboard-scope-card"
            title={inlineRequestGovernance.followsOnly ? 'Phiếu được theo dõi' : 'Phạm vi quản lý'}
            description={inlineRequestGovernance.followsOnly ? undefined : `Phạm vi phiếu: ${inlineRequestGovernance.scopeLabel}`}
            icon={Workflow}
            items={managedScopeItems}
            canNavigateTo={canNavigateTo}
            onNavigate={navigateToKey}
          />}
          {canCreateRequest && <SurfaceCard className="dashboard-side-card">
            <SectionHeader title="Biểu mẫu tạo nhanh" />
            {data.quickForms.length ? <div className="dashboard-quick-forms">{data.quickForms.map((form) => (
              <button type="button" key={form.id} title={[form.name, form.groupName].filter(Boolean).join(' · ')} onClick={() => onCreateRequest(form.id)}>
                <strong>{form.name}</strong>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            ))}</div> : <EmptyState title="Chưa có biểu mẫu khả dụng" description="Chưa có gói biểu mẫu và quy trình nào đang phát hành." />}
          </SurfaceCard>}
        </div>}
      </div>
    )}

    {(governanceCards.length > 0 || showRecentAuditEvents) && (
      <section className="dashboard-governance-section" aria-label="Tổng quan phạm vi quản lý">
        {governanceCards.length > 0 && (
          <div className={`dashboard-governance-grid dashboard-governance-grid-${Math.min(governanceCards.length, 3)}`}>
            {governanceCards.map((card) => (
              <GovernanceCard
                key={card.key}
                title={card.title}
                icon={card.icon}
                items={card.items}
                canNavigateTo={canNavigateTo}
                onNavigate={navigateToKey}
              />
            ))}
          </div>
        )}

        {showRecentAuditEvents && (
          <SurfaceCard className="dashboard-main-card">
            <SectionHeader
              title="Hoạt động cần chú ý"
              action={canNavigateTo('audit-logs') ? (
                <button
                  className="dashboard-text-action"
                  type="button"
                  onClick={() => navigateToKey('audit-logs')}
                >
                  Mở nhật ký <ArrowRight size={14} aria-hidden="true" />
                </button>
              ) : undefined}
            />
            {recentAuditEvents.length > 0 ? (
              <div className="dashboard-action-list">
                {recentAuditEvents.slice(0, 5).map((event) => {
                  const isFailed = event.outcome !== 'SUCCESS'
                  const moduleName = event.resourceType ? auditModuleLabel(event.action, event.resourceType) : ''
                  const definition = isDefinitionAudit(event.resourceType ?? '')
                  const maintenance = isMaintenanceAudit({ actor: event.actorDetails, metadata: event.metadata })
                  const sentence = formatAuditSentence({
                    action: event.action,
                    resourceType: event.resourceType ?? '',
                    resourceName: event.resourceName ?? (definition ? '' : event.target ?? ''),
                    changes: event.changes,
                    outcome: event.outcome,
                    resourceCode: event.resourceCode,
                    actor: event.actorDetails ?? (event.actor ? { fullName: event.actor } : undefined),
                    actorLabel: event.actorDetails ? undefined : event.actor,
                    metadata: event.metadata,
                  }) || event.description
                  return <button
                    className="dashboard-action-row"
                    type="button"
                    key={event.id}
                    onClick={() => navigateToKey('audit-logs', { auditLogId: event.id })}
                  >
                    <span className={isFailed ? 'dashboard-security-icon' : 'dashboard-governance-icon'}>
                      {isFailed
                        ? <ShieldAlert size={17} aria-hidden="true" />
                        : <Activity size={17} aria-hidden="true" />}
                    </span>
                    <span className="dashboard-row-copy">
                      <b className={definition ? 'dashboard-definition-audit-sentence' : undefined}>{sentence}</b>
                      <small>{maintenance || definition
                        ? moduleName : <>{moduleName ? `${moduleName} · ` : ''}{event.description}</>}</small>
                    </span>
                    <span className="dashboard-row-meta">
                      {formatDateTime(event.occurredAt, 'date-first')}
                      <ArrowRight size={16} aria-hidden="true" />
                    </span>
                  </button>
                })}
              </div>
            ) : (
              <EmptyState title="Chưa có hoạt động cần chú ý" description="Thay đổi phân quyền, trạng thái tài khoản, phát hành và các sự kiện lỗi sẽ xuất hiện tại đây." />
            )}
          </SurfaceCard>
        )}
      </section>
    )}

    {!hasPersonalSection && governanceCards.length === 0 && !showRecentAuditEvents && (
      <SurfaceCard>
        <EmptyState title="Chưa có dữ liệu hiển thị" description="Liên hệ quản trị viên để được cấp quyền truy cập phân hệ phù hợp." />
      </SurfaceCard>
    )}
  </div>
}
