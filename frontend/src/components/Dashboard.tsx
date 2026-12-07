import { useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FilePlus2,
  FileText,
  Inbox,
  ShieldAlert,
  ShieldCheck,
  UsersRound,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { EmptyState } from './DataStates'
import { RequestStatusBadge } from './StatusBadge'
import { SurfaceCard } from './ui/SurfaceCard'
import type {
  DashboardData,
  DashboardEmployee,
  DashboardMetric,
  NavigationItem,
  NavigationKey,
} from '../types/erp'
import { auditModuleLabel, formatAuditSentence } from '../utils/audit-display'
import { formatFormCategory } from '../utils/form-builder'
import { formatDateTime } from '../utils/formatters'

const metricIcons: Record<string, LucideIcon> = {
  'pending-approvals': Inbox,
  'overdue-approvals': Clock3,
  'in-progress-requests': ClipboardList,
  'revision-requests': AlertTriangle,
  'approved-requests': CheckCircle2,
  'attention-requests': AlertTriangle,
  'draft-requests': FileText,
}

interface OverviewDashboardProps {
  data: DashboardData
  navigationItems: NavigationItem[]
  onNavigate: (item: NavigationItem, filter?: Record<string, string>) => void
  onCreateRequest: (formId?: string, formCode?: string) => void
  onOpenRequest: (requestId: string) => void
  onOpenApproval: (requestId: string, taskId: string) => void
  onOpenEmployee: (employeeId: string) => void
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

function formatGovernanceSubtitle(cardKeys: readonly string[]): string {
  const labels = cardKeys.flatMap((key) => {
    if (key === 'workflow') return ['vận hành quy trình']
    if (key === 'hr') return ['tổ chức & nhân sự']
    if (key === 'system') return ['bảo mật hệ thống']
    return []
  })
  if (labels.length === 0) return 'Số liệu quản trị theo phạm vi quyền của bạn.'
  if (labels.length === 1) return `Số liệu ${labels[0]} theo phạm vi quyền của bạn.`
  const joined = `${labels.slice(0, -1).join(', ')} và ${labels[labels.length - 1]}`
  return `Số liệu ${joined} theo phạm vi quyền của bạn.`
}

function MetricCard({ metric, onClick }: { metric: DashboardMetric; onClick?: () => void }) {
  const Icon = metricIcons[metric.key] ?? ClipboardList
  const content = <>
    <span className={`dashboard-metric-icon dashboard-metric-icon-${metric.tone}`}><Icon size={18} aria-hidden="true" /></span>
    <span className="dashboard-metric-copy"><span>{metric.label}</span><strong>{metric.value.toLocaleString('vi-VN')}</strong><small>{metric.description}</small></span>
    {onClick && <ArrowRight className="dashboard-metric-arrow" size={17} aria-hidden="true" />}
  </>
  return onClick
    ? <button className={`dashboard-metric-card dashboard-metric-${metric.tone}`} type="button" onClick={onClick}>{content}</button>
    : <article className={`dashboard-metric-card dashboard-metric-${metric.tone}`}>{content}</article>
}

function SectionHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return <div className="dashboard-section-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>
}

function EmployeeList({ items, onOpen }: { items: DashboardEmployee[]; onOpen: (id: string) => void }) {
  if (!items.length) return <EmptyState title="Chưa có dữ liệu nhân sự" description="Dữ liệu phù hợp sẽ xuất hiện tại đây." />
  return <div className="dashboard-compact-list">{items.map((employee) => <button className="dashboard-person-row" type="button" key={employee.id} onClick={() => onOpen(employee.id)}>
    <span className="dashboard-avatar" aria-hidden="true">{employee.fullName.trim().charAt(0).toLocaleUpperCase('vi-VN')}</span>
    <span className="dashboard-row-copy"><strong>{employee.fullName}</strong><small>{employee.employeeCode} · {employee.position}</small><small>{employee.department}</small></span>
    <ArrowRight size={16} aria-hidden="true" />
  </button>)}</div>
}

function GovernanceCard({
  title,
  subtitle,
  icon: Icon,
  items,
  canNavigateTo,
  onNavigate,
}: {
  title: string
  subtitle: string
  icon: LucideIcon
  items: GovernanceStatItem[]
  canNavigateTo: (key?: NavigationKey) => boolean
  onNavigate: (key?: NavigationKey, filter?: Record<string, string>) => void
}) {
  return <SurfaceCard className="dashboard-governance-card">
    <div className="dashboard-governance-head">
      <span className="dashboard-governance-icon"><Icon size={17} aria-hidden="true" /></span>
      <div>
        <h3>{title}</h3>
        <p>{subtitle}</p>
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
            <strong className={item.tone ? `tone-${item.tone}` : undefined}>{item.value.toLocaleString('vi-VN')}</strong>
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
  onOpenEmployee,
}: OverviewDashboardProps) {
  const [myWorkTab, setMyWorkTab] = useState<'APPROVALS' | 'REQUESTS'>('APPROVALS')
  const navigateToKey = (key?: NavigationKey, filter?: Record<string, string>) => {
    if (!key) return
    const item = navigationItems.find((candidate) => candidate.key === key)
    if (item) onNavigate(item, filter)
  }
  const canNavigateTo = (key?: NavigationKey) => Boolean(key && navigationItems.some((item) => item.key === key))
  const hasPersonalSection = data.hasPersonalSection ?? (data.metrics.length > 0 || Boolean(data.profile.employeeCode))
  const hasApprovalScope = Boolean(data.canApprove || canNavigateTo('approval-inbox') || data.approvalQueue.length > 0)
  const activeWorkTab = hasApprovalScope ? myWorkTab : 'REQUESTS'
  const profileDetails = [
    data.profile.position,
    data.profile.department,
    data.profile.employeeCode,
  ].filter(Boolean).join(' · ')

  const governanceCards: Array<{
    key: string
    title: string
    subtitle: string
    icon: LucideIcon
    items: GovernanceStatItem[]
  }> = []

  if (data.workflowGovernance) {
    const wf = data.workflowGovernance
    const items: GovernanceStatItem[] = []
    if (wf.canViewRequests) {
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
          filter: { status: 'IN_PROGRESS' },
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
      const hasBuilders = wf.canViewForms || wf.canViewWorkflows
      const workflowSubtitle = wf.canViewRequests && hasBuilders
        ? 'Theo dõi phiếu toàn phạm vi và gói biểu mẫu – quy trình.'
        : wf.canViewRequests
          ? 'Theo dõi số lượng phiếu đang xử lý và quá hạn SLA.'
          : 'Theo dõi số lượng biểu mẫu và quy trình đang phát hành.'
      governanceCards.push({
        key: 'workflow',
        title: 'Vận hành quy trình',
        subtitle: workflowSubtitle,
        icon: Workflow,
        items,
      })
    }
  }

  if (data.hrSummary) {
    const hr = data.hrSummary
    governanceCards.push({
      key: 'hr',
      title: 'Tổ chức & Nhân sự',
      subtitle: 'Quy mô nhân sự và cơ cấu đơn vị đang hoạt động.',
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
        {
          key: 'hr-departments',
          label: 'Phòng ban / Cửa hàng',
          value: hr.activeDepartments,
          tone: 'neutral',
          target: 'departments',
        },
        {
          key: 'hr-positions',
          label: 'Chức danh',
          value: hr.activePositions,
          tone: 'neutral',
          target: 'job-titles',
        },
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
        subtitle: 'Tài khoản truy cập, phân quyền và đăng nhập hệ thống.',
        icon: ShieldCheck,
        items,
      })
    }
  }

  const recentAuditEvents = data.recentAuditEvents ?? data.securityEvents
  const showRecentAuditEvents = Boolean(data.systemSummary?.canViewAudit)
  const governanceSubtitle = formatGovernanceSubtitle(governanceCards.map((card) => card.key))

  return <div className="dashboard-page">
    <header className="dashboard-hero">
      <div>
        <p className="dashboard-eyebrow">Bàn làm việc hôm nay</p>
        <h1>Xin chào, {data.profile.fullName}</h1>
        <p>{profileDetails || 'Theo dõi công việc, quy trình và thông tin cần ưu tiên trong ngày.'}</p>
      </div>
      {data.canCreateRequest && (
        <div className="dashboard-hero-actions">
          <button className="primary-button dashboard-create-button" type="button" onClick={() => onCreateRequest()}>
            <FilePlus2 size={16} aria-hidden="true" />
            <span>Tạo phiếu mới</span>
          </button>
        </div>
      )}
    </header>

    {hasPersonalSection && data.metrics.length > 0 && (
      <section className={`dashboard-metric-grid dashboard-metric-grid-${Math.min(data.metrics.length, 4)}`} aria-label="Chỉ số cần theo dõi">
        {data.metrics.map((metric) => (
          <MetricCard
            key={metric.key}
            metric={metric}
            onClick={canNavigateTo(metric.target) ? () => navigateToKey(metric.target, metric.filter) : undefined}
          />
        ))}
      </section>
    )}

    {hasPersonalSection && (
      <div className="dashboard-work-grid">
        <SurfaceCard className="dashboard-main-card">
          <SectionHeader
            title="Theo dõi phiếu"
            description={activeWorkTab === 'APPROVALS' ? 'Các phiếu đang chờ bạn phê duyệt, ưu tiên phiếu quá hạn.' : 'Các phiếu của bạn hoặc được gửi thông báo gần đây.'}
            action={<div className="dashboard-main-actions">
              {hasApprovalScope && (
                <div className="dashboard-card-tabs" role="tablist" aria-label="Danh sách theo dõi phiếu">
                  <button type="button" role="tab" aria-selected={activeWorkTab === 'APPROVALS'} className={activeWorkTab === 'APPROVALS' ? 'active' : ''} onClick={() => setMyWorkTab('APPROVALS')}>Chờ tôi duyệt</button>
                  <button type="button" role="tab" aria-selected={activeWorkTab === 'REQUESTS'} className={activeWorkTab === 'REQUESTS' ? 'active' : ''} onClick={() => setMyWorkTab('REQUESTS')}>Phiếu gần đây của tôi</button>
                </div>
              )}
              {canNavigateTo(activeWorkTab === 'APPROVALS' ? 'approval-inbox' : 'my-requests') && (
                <button
                  className="dashboard-text-action"
                  type="button"
                  onClick={() => navigateToKey(
                    activeWorkTab === 'APPROVALS' ? 'approval-inbox' : 'my-requests',
                    activeWorkTab === 'APPROVALS' ? { scope: 'pending' } : undefined,
                  )}
                >
                  Xem tất cả <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>}
          />
          {activeWorkTab === 'APPROVALS' ? (
            data.approvalQueue.length ? <div className="dashboard-action-list">{data.approvalQueue.map((task) => <button className="dashboard-action-row" type="button" key={task.id} onClick={() => onOpenApproval(task.requestId, task.id)}>
              <span className="dashboard-row-copy"><span className="dashboard-code-line"><strong>{task.requestNo}</strong>{task.isOverdue && <span className="dashboard-overdue-badge">Quá hạn</span>}</span><b>{task.title}</b><small>{task.requester} · {task.department}</small><small>Bước hiện tại: {task.stepName}</small></span>
              <span className="dashboard-row-meta">{task.dueAt ? <>Hạn {formatDateTime(task.dueAt, 'date-first')}</> : 'Không đặt hạn'}<ArrowRight size={16} aria-hidden="true" /></span>
            </button>)}</div> : <EmptyState title="Không có phiếu nào đang chờ bạn duyệt" description="Các phiếu mới gửi tới lượt bạn xử lý sẽ xuất hiện tại đây." />
          ) : (
            data.recentRequests.length ? <div className="dashboard-action-list">{data.recentRequests.map((request) => {
              const requesterPrefix = request.requester && request.requester !== data.profile.fullName
                ? `${request.requester} · `
                : ''
              return <button className="dashboard-action-row" type="button" key={request.id} onClick={() => onOpenRequest(request.id)}>
                <span className="dashboard-row-copy"><strong>{request.requestNo}</strong><b>{request.title}</b><small>{requesterPrefix}{request.currentStepName ? `Bước hiện tại: ${request.currentStepName} · ` : ''}Cập nhật {formatDateTime(request.updatedAt, 'date-first')}</small></span>
                <span className="dashboard-row-meta"><RequestStatusBadge status={request.status} /><ArrowRight size={16} aria-hidden="true" /></span>
              </button>
            })}</div> : <EmptyState title="Chưa có phiếu gần đây" description="Tạo phiếu mới để bắt đầu một quy trình nội bộ." />
          )}
        </SurfaceCard>

        <div className="dashboard-side-stack">
          <SurfaceCard className="dashboard-side-card">
            <SectionHeader title="Biểu mẫu tạo nhanh" description="Khởi tạo nhanh các biểu mẫu đang phát hành." />
            {data.quickForms.length ? <div className="dashboard-quick-forms">{data.quickForms.map((form) => {
              const categoryLabel = formatFormCategory(form.category)
              return <button type="button" key={form.id} onClick={() => onCreateRequest(form.id)}>
                <span>
                  <span className="dashboard-quick-form-title">
                    <strong>{form.name}</strong>
                    {categoryLabel && <span className="dashboard-quick-form-tag">{categoryLabel}</span>}
                  </span>
                  <small className="dashboard-quick-form-desc">{form.description || 'Khởi tạo phiếu mới'}</small>
                </span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            })}</div> : <EmptyState title="Chưa có biểu mẫu khả dụng" description="Chưa có gói biểu mẫu và quy trình nào đang phát hành." />}
          </SurfaceCard>

          {data.directReports.length > 0 && (
            <SurfaceCard className="dashboard-side-card">
              <SectionHeader
                title="Nhân viên trực tiếp"
                description="Nhân sự đang báo cáo trực tiếp cho bạn."
                action={canNavigateTo('employees') ? (
                  <button className="dashboard-text-action" type="button" onClick={() => navigateToKey('employees')}>
                    Xem tất cả ({data.directReportsTotal ?? data.directReports.length}) <ArrowRight size={14} aria-hidden="true" />
                  </button>
                ) : undefined}
              />
              <EmployeeList items={data.directReports.slice(0, 3)} onOpen={onOpenEmployee} />
            </SurfaceCard>
          )}
        </div>
      </div>
    )}

    {(governanceCards.length > 0 || showRecentAuditEvents) && (
      <section className="dashboard-governance-section" aria-label="Tổng quan quản trị">
        <div className="dashboard-governance-section-title">
          <h2>Tổng quan quản trị</h2>
          <p>{governanceSubtitle}</p>
        </div>

        {governanceCards.length > 0 && (
          <div className={`dashboard-governance-grid dashboard-governance-grid-${Math.min(governanceCards.length, 3)}`}>
            {governanceCards.map((card) => (
              <GovernanceCard
                key={card.key}
                title={card.title}
                subtitle={card.subtitle}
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
              title="Hoạt động hệ thống gần đây"
              description="5 sự kiện mới nhất được ghi nhận trên Nhật ký hệ thống."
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
                  const isFailed = event.outcome === 'FAILED'
                  const moduleName = event.resourceType ? auditModuleLabel(event.action, event.resourceType) : ''
                  const sentence = formatAuditSentence({
                    action: event.action,
                    resourceType: event.resourceType ?? '',
                    resourceName: event.resourceName ?? event.target ?? '',
                    resourceCode: event.resourceCode,
                    actor: event.actor ? { fullName: event.actor } : undefined,
                    actorLabel: event.actor,
                  }) || event.description
                  return <button
                    className="dashboard-action-row"
                    type="button"
                    key={event.id}
                    onClick={() => navigateToKey('audit-logs')}
                  >
                    <span className={isFailed ? 'dashboard-security-icon' : 'dashboard-governance-icon'}>
                      {isFailed
                        ? <ShieldAlert size={17} aria-hidden="true" />
                        : <Activity size={17} aria-hidden="true" />}
                    </span>
                    <span className="dashboard-row-copy">
                      <b>{sentence}</b>
                      <small>{moduleName ? `${moduleName} · ` : ''}{event.description}</small>
                    </span>
                    <span className="dashboard-row-meta">
                      {formatDateTime(event.occurredAt, 'date-first')}
                      <ArrowRight size={16} aria-hidden="true" />
                    </span>
                  </button>
                })}
              </div>
            ) : (
              <EmptyState title="Chưa có hoạt động hệ thống gần đây" description="Các thao tác tạo/phát hành quy trình, phân quyền và đăng nhập sẽ hiển thị tại đây." />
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
