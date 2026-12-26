import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listApprovalInbox } from '../../services/approvals.service'
import {
  approvalTaskSortFields,
  approvalTaskStatus,
} from '../../types/workflow'
import type {
  ApprovalTask,
  ApprovalTaskFilter,
  ApprovalTaskSortField,
  ApprovalTaskStatus,
} from '../../types/workflow'
import { formatDateTime, toFilterDateIso } from '../../utils/formatters'
import { workflowStatusLabel } from '../../utils/workflow-status'
import { ApprovalTaskStatusBadge } from '../StatusBadge'
import { ErrorState, LoadingState } from '../DataStates'
import { AdvancedFilterPanel } from '../ui/AdvancedFilterPanel'
import { DataTable, EmptyTableRow } from '../ui/DataTable'
import { DatePicker } from '../ui/DatePicker'
import { FilterSelect, type FilterSelectOption } from '../ui/FilterSelect'
import { ClearFiltersButton, ListToolbar } from '../ui/ListToolbar'
import { PageHeader } from '../ui/PageHeader'
import { SurfaceCard } from '../ui/SurfaceCard'
import { SortableTableHeader } from '../ui/SortableTableHeader'
import { TablePagination } from '../ui/TablePagination'

type ApprovalCatalogTab = 'pending' | 'processed'
type PendingDeadlineFilter = '' | 'overdue' | 'on-time'

interface ApprovalInboxPageProps {
  onOpenRequest: (requestId: string, taskId?: string) => void
}

const pendingDeadlineOptions: FilterSelectOption[] = [
  { value: '', label: 'Tất cả' },
  { value: 'overdue', label: 'Quá hạn' },
  { value: 'on-time', label: 'Trong hạn' },
]

const processedStatusOptions: FilterSelectOption[] = [
  { value: '', label: 'Tất cả kết quả' },
  { value: approvalTaskStatus.approved, label: workflowStatusLabel(approvalTaskStatus.approved) },
  { value: approvalTaskStatus.revisionRequested, label: 'Đã yêu cầu bổ sung' },
  { value: approvalTaskStatus.rejected, label: workflowStatusLabel(approvalTaskStatus.rejected) },
  { value: approvalTaskStatus.cancelled, label: 'Đã chuyển giao' },
]

const allowedPageSizes = [10, 20, 50]
const DEFAULT_SORT = 'dueAt:asc'

function isValidSort(rawSort: string | null): rawSort is string {
  if (!rawSort) return false
  const [column, order] = rawSort.split(':')
  if (order !== 'asc' && order !== 'desc') return false
  return (approvalTaskSortFields as readonly string[]).includes(column)
}

function readInitialInboxState() {
  const params = new URLSearchParams(window.location.search)
  const rawScope = params.get('scope')
  const scope: ApprovalCatalogTab = rawScope === 'processed' ? 'processed' : 'pending'

  const rawStatus = params.get('status') ?? ''
  const status =
    scope === 'processed' && processedStatusOptions.some((option) => option.value === rawStatus)
      ? rawStatus
      : ''

  const search = (params.get('search') ?? '').trim()
  const rawOverdue = params.get('overdue')
  const deadlineFilter: PendingDeadlineFilter =
    scope === 'pending'
      ? rawOverdue === 'true'
        ? 'overdue'
        : rawOverdue === 'false'
          ? 'on-time'
          : ''
      : ''
  const dateFrom = params.get('dateFrom') ?? ''
  const dateTo = params.get('dateTo') ?? ''
  const parsedPage = Number.parseInt(params.get('page') ?? '1', 10)
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1
  const parsedLimit = Number.parseInt(params.get('limit') ?? '10', 10)
  const limit = allowedPageSizes.includes(parsedLimit) ? parsedLimit : 10
  const defaultSort = scope === 'processed' ? 'actedAt:desc' : DEFAULT_SORT
  const rawSort = params.get('sort')
  const sort = isValidSort(rawSort) ? rawSort : defaultSort

  return {
    scope,
    search,
    status,
    deadlineFilter,
    dateFrom,
    dateTo,
    page,
    limit,
    sort,
    hasUserSorted: sort !== defaultSort,
    isFilterOpen: Boolean(status || deadlineFilter || dateFrom || dateTo),
  }
}

export function ApprovalInboxPage({ onOpenRequest }: ApprovalInboxPageProps) {
  const initialState = useMemo(() => readInitialInboxState(), [])
  const [items, setItems] = useState<ApprovalTask[]>([])
  const [scope, setScope] = useState<ApprovalCatalogTab>(initialState.scope)
  const [searchInput, setSearchInput] = useState(initialState.search)
  const [search, setSearch] = useState(initialState.search)
  const [status, setStatus] = useState(initialState.status)
  const [deadlineFilter, setDeadlineFilter] = useState<PendingDeadlineFilter>(initialState.deadlineFilter)
  const [dateFrom, setDateFrom] = useState(initialState.dateFrom)
  const [dateTo, setDateTo] = useState(initialState.dateTo)
  const [sort, setSort] = useState(initialState.sort)
  const [hasUserSorted, setHasUserSorted] = useState(initialState.hasUserSorted)
  const [isFilterOpen, setIsFilterOpen] = useState(initialState.isFilterOpen)
  const [openSelect, setOpenSelect] = useState<'status' | 'overdue' | null>(null)
  const [page, setPage] = useState(initialState.page)
  const [limit, setLimit] = useState(initialState.limit)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [hasError, setHasError] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const requestVersion = useRef(0)

  const visibleTabs: Array<{ value: ApprovalCatalogTab; label: string }> = [
    { value: 'pending', label: 'Chờ tôi duyệt' },
    { value: 'processed', label: 'Đã xử lý' },
  ]

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === search) return
    const timeoutId = window.setTimeout(() => {
      setSearch(trimmed)
      setPage(1)
      setIsLoading(true)
    }, 300)
    return () => window.clearTimeout(timeoutId)
  }, [search, searchInput])

  useEffect(() => {
    if (window.location.pathname !== '/approval-inbox') return
    const params = new URLSearchParams()
    if (scope !== 'pending') params.set('scope', scope)
    if (search) params.set('search', search)
    if (scope === 'processed' && status) params.set('status', status)
    if (scope === 'pending' && deadlineFilter) {
      params.set('overdue', deadlineFilter === 'overdue' ? 'true' : 'false')
    }
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    if (page > 1) params.set('page', String(page))
    if (limit !== 10) params.set('limit', String(limit))
    if (hasUserSorted) params.set('sort', sort)
    const nextPath = params.size > 0 ? `/approval-inbox?${params.toString()}` : '/approval-inbox'
    if (`${window.location.pathname}${window.location.search}` !== nextPath) {
      window.history.replaceState(null, '', nextPath)
    }
  }, [dateFrom, dateTo, deadlineFilter, hasUserSorted, limit, page, scope, search, sort, status])

  const load = useCallback(async () => {
    const dateFromIso = toFilterDateIso(dateFrom, 'start')
    const dateToIso = toFilterDateIso(dateTo, 'end')
    const current = ++requestVersion.current
    try {
      const [rawSortBy, rawSortOrder] = sort.split(':')
      const sortBy: ApprovalTaskSortField = (approvalTaskSortFields as readonly string[]).includes(rawSortBy)
        ? (rawSortBy as ApprovalTaskSortField)
        : 'assignedAt'
      const sortOrder: 'asc' | 'desc' = rawSortOrder === 'asc' ? 'asc' : 'desc'
      const result = await listApprovalInbox({
        scope,
        page,
        limit,
        search: search || undefined,
        status: scope === 'processed' && status ? status as ApprovalTaskStatus : undefined,
        overdue: scope === 'pending' && deadlineFilter ? deadlineFilter === 'overdue' : undefined,
        dateFrom: dateFromIso,
        dateTo: dateToIso,
        sortBy,
        sortOrder,
      } satisfies ApprovalTaskFilter)
      if (current !== requestVersion.current) return
      setItems(result.data)
      setTotal(result.pagination.total)
      setTotalPages(Math.max(1, result.pagination.totalPages))
      setHasError(false)
      if (page > Math.max(1, result.pagination.totalPages)) setPage(Math.max(1, result.pagination.totalPages))
    } catch {
      if (current !== requestVersion.current) return
      setHasError(true)
    } finally {
      if (current === requestVersion.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [dateFrom, dateTo, deadlineFilter, limit, page, scope, search, sort, status])

  // Data fetching intentionally synchronizes the inbox with server-side filters.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load(); return () => { requestVersion.current += 1 } }, [load, reloadVersion])

  useEffect(() => {
    const refreshFromEvent = () => { setIsLoading(true); setReloadVersion((value) => value + 1) }
    window.addEventListener('workflow:approval-tasks-refresh', refreshFromEvent)
    window.addEventListener('workflow:request-mutated', refreshFromEvent)
    return () => {
      window.removeEventListener('workflow:approval-tasks-refresh', refreshFromEvent)
      window.removeEventListener('workflow:request-mutated', refreshFromEvent)
    }
  }, [])

  function selectScope(nextScope: ApprovalCatalogTab) {
    if (nextScope === scope) return
    setScope(nextScope)
    setStatus('')
    setDeadlineFilter('')
    setOpenSelect(null)
    setSort(nextScope === 'processed' ? 'actedAt:desc' : DEFAULT_SORT)
    setHasUserSorted(false)
    setPage(1)
    setIsLoading(true)
  }

  function clearSearch() {
    setSearchInput('')
    setSearch('')
    setPage(1)
    setIsLoading(true)
    searchRef.current?.focus()
  }

  function resetAdvancedFilters() {
    setStatus('')
    setDeadlineFilter('')
    setDateFrom('')
    setDateTo('')
    setOpenSelect(null)
    setPage(1)
    setIsLoading(true)
  }

  function refresh() {
    setSearch(searchInput.trim())
    setOpenSelect(null)
    setIsRefreshing(true)
    setReloadVersion((value) => value + 1)
  }

  const activeFilterCount = Number(scope === 'pending' && deadlineFilter !== '')
    + Number(scope === 'processed' && status !== '')
    + Number(dateFrom !== '')
    + Number(dateTo !== '')
  const rangeStart = total ? (page - 1) * limit + 1 : 0
  const rangeEnd = Math.min(page * limit, total)

  function changeSort(column: string) {
    const [currentColumn, currentOrder] = sort.split(':')
    const nextOrder = currentColumn === column
      ? (currentOrder === 'asc' ? 'desc' : 'asc')
      : (column === 'assignedAt' || column === 'dueAt' || column === 'actedAt' || column === 'createdAt' || column === 'updatedAt' ? 'desc' : 'asc')
    setSort(`${column}:${nextOrder}`)
    setHasUserSorted(true)
    setPage(1)
    setIsLoading(true)
  }

  const [sortBy, sortOrder] = sort.split(':') as [string, 'asc' | 'desc']

  return <>
    <PageHeader className="catalog-page-header" title="Phê duyệt" />
    <SurfaceCard className="admin-section approval-inbox">
      <div className="approval-inbox-tabs" role="tablist" aria-label="Phạm vi phiếu phê duyệt">
        {visibleTabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={scope === tab.value}
            className={scope === tab.value ? 'is-active' : ''}
            onClick={() => selectScope(tab.value)}
          >
            <span>{tab.label}</span>
          </button>
        ))}
      </div>
      <ListToolbar>
        <div className="catalog-toolbar-main">
          <div className="catalog-search-row">
            <label className="catalog-search">
              <span>Tìm kiếm</span>
              <span className="catalog-search-input">
                <input
                  ref={searchRef}
                  value={searchInput}
                  placeholder="Mã phiếu, tiêu đề hoặc người gửi..."
                  onChange={(event) => {
                    const nextValue = event.target.value
                    setSearchInput(nextValue)
                    if (nextValue.trim() !== search) setIsLoading(true)
                  }}
                />
                {searchInput && (
                  <button
                    className="clear-search-button"
                    type="button"
                    aria-label="Xóa nội dung tìm kiếm"
                    onClick={clearSearch}
                  >
                    ×
                  </button>
                )}
              </span>
            </label>
            <button
              className={isFilterOpen ? 'secondary-button filter-trigger is-active' : 'secondary-button filter-trigger'}
              type="button"
              aria-expanded={isFilterOpen}
              onClick={() => { setIsFilterOpen((open) => !open); setOpenSelect(null) }}
            >
              <svg className="filter-trigger-icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d={isFilterOpen ? 'm4 10 4-4 4 4' : 'M2.5 3.25h11L9.25 8v3.5L6.75 13V8L2.5 3.25Z'} />
              </svg>
              <span>{isFilterOpen ? 'Ẩn bộ lọc' : 'Bộ lọc'}</span>
              {activeFilterCount > 0 && <span className="filter-count-badge">{activeFilterCount}</span>}
            </button>
            <button
              className="secondary-button catalog-refresh-button"
              type="button"
              disabled={isLoading || isRefreshing}
              onClick={refresh}
            >
              <span className={isRefreshing ? 'refresh-icon is-spinning' : 'refresh-icon'}>↻</span>
              {isRefreshing ? 'Đang làm mới...' : 'Làm mới'}
            </button>
            <ClearFiltersButton activeFilterCount={activeFilterCount} onClear={resetAdvancedFilters} />
          </div>
          <AdvancedFilterPanel id="approval-inbox-filters" label="Bộ lọc danh sách phê duyệt" isOpen={isFilterOpen}>
            <div className="advanced-filter-content">
              <div className="advanced-filter-fields">
                {scope === 'pending' ? (
                  <label>
                    <span>Tình trạng hạn</span>
                    <FilterSelect
                      ariaLabel="Lọc tình trạng hạn"
                      value={deadlineFilter}
                      options={pendingDeadlineOptions}
                      isOpen={openSelect === 'overdue'}
                      onOpenChange={(open) => setOpenSelect(open ? 'overdue' : null)}
                      onChange={(value) => { setDeadlineFilter(value as PendingDeadlineFilter); setPage(1); setIsLoading(true) }}
                    />
                  </label>
                ) : (
                  <label>
                    <span>Kết quả xử lý</span>
                    <FilterSelect
                      ariaLabel="Lọc kết quả xử lý"
                      value={status}
                      options={processedStatusOptions}
                      isOpen={openSelect === 'status'}
                      onOpenChange={(open) => setOpenSelect(open ? 'status' : null)}
                      onChange={(value) => { setStatus(value); setPage(1); setIsLoading(true) }}
                    />
                  </label>
                )}
                <label>
                  <span>Từ ngày</span>
                  <DatePicker
                    ariaLabel="Từ ngày"
                    value={dateFrom}
                    maxDate={dateTo}
                    onChange={(value) => { setDateFrom(value ?? ''); setPage(1); setIsLoading(true) }}
                  />
                </label>
                <label>
                  <span>Đến ngày</span>
                  <DatePicker
                    ariaLabel="Đến ngày"
                    value={dateTo}
                    minDate={dateFrom}
                    onChange={(value) => { setDateTo(value ?? ''); setPage(1); setIsLoading(true) }}
                  />
                </label>
              </div>
            </div>
          </AdvancedFilterPanel>
        </div>
      </ListToolbar>
      {isLoading && items.length === 0 ? <LoadingState /> : hasError ? <ErrorState onRetry={() => { setIsLoading(true); setHasError(false); setReloadVersion((value) => value + 1) }} /> : (
        <>
          <DataTable className={`admin-table approval-inbox-table approval-inbox-table--${scope}`} fixedLayout>
            <colgroup>
              <col className="approval-col-code" />
              <col className="approval-col-title" />
              <col className="approval-col-requester" />
              <col className="approval-col-department" />
              <col className="approval-col-step" />
              <col className="approval-col-time" />
              {scope === 'processed' && <col className="approval-col-status" />}
            </colgroup>
            <thead><tr><th>Mã phiếu</th><th>Tiêu đề</th><th>Người gửi</th><th>Phòng ban</th>
            <SortableTableHeader column="stepNameSnapshot" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Bước phê duyệt</SortableTableHeader>
            {scope === 'processed' ? (
              <SortableTableHeader column="actedAt" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Thời gian xử lý</SortableTableHeader>
            ) : (
              <SortableTableHeader column="dueAt" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Hạn xử lý</SortableTableHeader>
            )}
            {scope === 'processed' && <SortableTableHeader column="status" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Kết quả xử lý</SortableTableHeader>}
          </tr></thead><tbody>{items.length === 0 ? <EmptyTableRow colSpan={scope === 'pending' ? 6 : 7} message={scope === 'pending' ? 'Không có phiếu chờ phê duyệt phù hợp.' : 'Không có phiếu đã xử lý phù hợp.'} /> : items.map((task) => {
            return <tr className="approval-inbox-row" key={task.id}>
              <td><button className="master-code-link" type="button" title={task.request?.requestNo} onClick={() => onOpenRequest(task.requestId, task.id)}>{task.request?.requestNo ?? '—'}</button></td>
              <td><strong>{task.request?.title || task.request?.form?.name || '—'}</strong></td>
              <td><strong title={task.request?.requesterSnapshot.fullName}>{task.request?.requesterSnapshot.fullName ?? '—'}</strong><small>{task.request?.requesterSnapshot.employeeCode}</small></td>
              <td>{task.request?.requesterSnapshot.departmentName ?? '—'}</td>
              <td>{task.stepName}</td>
              <td className="approval-task-time">{scope === 'processed' ? (task.actedAt ? formatDateTime(task.actedAt) : '—') : task.dueAt ? <><span>{formatDateTime(task.dueAt)}</span>{task.isOverdue && <span className="approval-overdue-badge">Quá hạn</span>}</> : 'Không có hạn'}</td>
              {scope === 'processed' && <td><ApprovalTaskStatusBadge
                status={task.processingResult === 'REASSIGNED' ? 'PENDING' : task.status}
                label={task.processingResult === 'REASSIGNED' ? 'Đã chuyển giao' : task.status === 'REVISION_REQUESTED' ? 'Đã yêu cầu bổ sung' : undefined}
              /></td>}
            </tr>
          })}</tbody></DataTable>
          <TablePagination currentPage={page} totalPages={totalPages} onPrevious={() => { setPage((value) => Math.max(1, value - 1)); setIsLoading(true) }} onNext={() => { setPage((value) => Math.min(totalPages, value + 1)); setIsLoading(true) }} onPageChange={(value) => { setPage(value); setIsLoading(true) }} rangeLabel={`${rangeStart}–${rangeEnd} trên ${total} phiếu`} pageSize={limit} pageSizes={[10, 20, 50]} onPageSizeChange={(value) => { setLimit(value); setPage(1); setIsLoading(true) }} />
        </>
      )}
    </SurfaceCard>
  </>
}
