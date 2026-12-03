import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listApprovalInbox } from '../../services/approvals.service'
import { listAllRequests } from '../../services/requests.service'
import {
  approvalTaskSortFields,
  approvalTaskStatus,
  requestSortFields,
} from '../../types/workflow'
import type {
  ApprovalTask,
  ApprovalTaskFilter,
  ApprovalTaskSortField,
  ApprovalTaskStatus,
  RequestSortField,
  RequestStatus,
  RequestSummary,
} from '../../types/workflow'
import { formatDateTime, formatRequestFormSubtitle, toFilterDateIso } from '../../utils/formatters'
import { ApprovalTaskStatusBadge, RequestStatusBadge } from '../StatusBadge'
import { ErrorState, LoadingState } from '../DataStates'
import { AdvancedFilterPanel } from '../ui/AdvancedFilterPanel'
import { DataTable, EmptyTableRow } from '../ui/DataTable'
import { DatePicker } from '../ui/DatePicker'
import { FilterSelect, type FilterSelectOption } from '../ui/FilterSelect'
import { ListToolbar } from '../ui/ListToolbar'
import { PageHeader } from '../ui/PageHeader'
import { SurfaceCard } from '../ui/SurfaceCard'
import { SortableTableHeader } from '../ui/SortableTableHeader'
import { TablePagination } from '../ui/TablePagination'

type ApprovalCatalogTab = 'pending' | 'all' | 'company'

interface ApprovalInboxPageProps {
  canViewAllRequests?: boolean
  onOpenRequest: (requestId: string, taskId?: string) => void
}

const pendingDeadlineOptions: FilterSelectOption[] = [
  { value: '', label: 'Tất cả hạn xử lý' },
  { value: 'overdue', label: 'Chỉ quá hạn' },
]

const allInboxStatusOptions: FilterSelectOption[] = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: approvalTaskStatus.pending, label: 'Đang chờ' },
  { value: approvalTaskStatus.approved, label: 'Đã phê duyệt' },
  { value: approvalTaskStatus.revisionRequested, label: 'Yêu cầu bổ sung' },
  { value: approvalTaskStatus.rejected, label: 'Từ chối' },
]

const companyRequestStatusOptions: FilterSelectOption[] = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'IN_PROGRESS', label: 'Đang xử lý' },
  { value: 'APPROVED', label: 'Đã phê duyệt' },
  { value: 'REVISION_REQUESTED', label: 'Yêu cầu bổ sung' },
  { value: 'REJECTED', label: 'Từ chối' },
]

const allowedPageSizes = [10, 20, 50]

function defaultSortForScope(scope: ApprovalCatalogTab): string {
  return scope === 'company' ? 'updatedAt:desc' : 'assignedAt:desc'
}

function isValidSort(scope: ApprovalCatalogTab, rawSort: string | null): rawSort is string {
  if (!rawSort) return false
  const [column, order] = rawSort.split(':')
  if (order !== 'asc' && order !== 'desc') return false
  if (scope === 'company') {
    return (requestSortFields as readonly string[]).includes(column)
  }
  return (approvalTaskSortFields as readonly string[]).includes(column)
}

function readInitialInboxState(canViewAllRequests: boolean) {
  const params = new URLSearchParams(window.location.search)
  const rawScope = params.get('scope')
  const scope: ApprovalCatalogTab =
    (rawScope === 'company' || rawScope === 'managed') && canViewAllRequests
      ? 'company'
      : rawScope === 'all' || rawScope === 'processed'
        ? 'all'
        : 'pending'

  const rawStatus = params.get('status') ?? ''
  const validStatuses =
    scope === 'all'
      ? allInboxStatusOptions
      : scope === 'company'
        ? companyRequestStatusOptions
        : []
  const status = validStatuses.some((option) => option.value === rawStatus) ? rawStatus : ''

  const search = (params.get('search') ?? '').trim()
  const overdueOnly = scope === 'pending' && params.get('overdue') === 'true'
  const dateFrom = params.get('dateFrom') ?? ''
  const dateTo = params.get('dateTo') ?? ''
  const parsedPage = Number.parseInt(params.get('page') ?? '1', 10)
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1
  const parsedLimit = Number.parseInt(params.get('limit') ?? '10', 10)
  const limit = allowedPageSizes.includes(parsedLimit) ? parsedLimit : 10
  const defaultSort = defaultSortForScope(scope)
  const rawSort = params.get('sort')
  const sort = isValidSort(scope, rawSort) ? rawSort : defaultSort

  return {
    scope,
    search,
    status,
    overdueOnly,
    dateFrom,
    dateTo,
    page,
    limit,
    sort,
    hasUserSorted: sort !== defaultSort,
    isFilterOpen: Boolean(status || overdueOnly || dateFrom || dateTo),
  }
}

export function ApprovalInboxPage({ canViewAllRequests = false, onOpenRequest }: ApprovalInboxPageProps) {
  const initialState = useMemo(() => readInitialInboxState(canViewAllRequests), [canViewAllRequests])
  const [items, setItems] = useState<ApprovalTask[]>([])
  const [allRequestItems, setAllRequestItems] = useState<RequestSummary[]>([])
  const [pendingCount, setPendingCount] = useState(0)
  const [scope, setScope] = useState<ApprovalCatalogTab>(initialState.scope)
  const [searchInput, setSearchInput] = useState(initialState.search)
  const [search, setSearch] = useState(initialState.search)
  const [status, setStatus] = useState(initialState.status)
  const [overdueOnly, setOverdueOnly] = useState(initialState.overdueOnly)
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

  const effectiveScope: ApprovalCatalogTab = scope === 'company' && !canViewAllRequests ? 'pending' : scope

  const visibleTabs = useMemo<Array<{ value: ApprovalCatalogTab; label: string }>>(() => [
    { value: 'pending', label: 'Chờ tôi duyệt' },
    { value: 'all', label: 'Tất cả' },
    ...(canViewAllRequests ? [{ value: 'company' as const, label: 'Phiếu toàn công ty' }] : []),
  ], [canViewAllRequests])

  const statusOptions = useMemo<FilterSelectOption[]>(() => (
    effectiveScope === 'company'
      ? companyRequestStatusOptions
      : effectiveScope === 'all'
        ? allInboxStatusOptions
        : []
  ), [effectiveScope])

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
    if (effectiveScope !== 'pending') params.set('scope', effectiveScope)
    if (search) params.set('search', search)
    if (effectiveScope !== 'pending' && status) params.set('status', status)
    if (effectiveScope === 'pending' && overdueOnly) params.set('overdue', 'true')
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    if (page > 1) params.set('page', String(page))
    if (limit !== 10) params.set('limit', String(limit))
    if (hasUserSorted) params.set('sort', sort)
    const nextPath = params.size > 0 ? `/approval-inbox?${params.toString()}` : '/approval-inbox'
    if (`${window.location.pathname}${window.location.search}` !== nextPath) {
      window.history.replaceState(null, '', nextPath)
    }
  }, [dateFrom, dateTo, effectiveScope, hasUserSorted, limit, overdueOnly, page, search, sort, status])

  const load = useCallback(async () => {
    const dateFromIso = toFilterDateIso(dateFrom, 'start')
    const dateToIso = toFilterDateIso(dateTo, 'end')
    try {
      if (effectiveScope === 'company') {
        const [rawSortBy, rawSortOrder] = sort.split(':')
        const sortBy: RequestSortField = (requestSortFields as readonly string[]).includes(rawSortBy)
          ? (rawSortBy as RequestSortField)
          : 'updatedAt'
        const sortOrder: 'asc' | 'desc' = rawSortOrder === 'asc' ? 'asc' : 'desc'
        const result = await listAllRequests({
          page,
          limit,
          search: search || undefined,
          status: status ? status as RequestStatus : undefined,
          dateFrom: dateFromIso,
          dateTo: dateToIso,
          sortBy,
          sortOrder,
        })
        setAllRequestItems(result.data)
        setTotal(result.pagination.total)
        setTotalPages(Math.max(1, result.pagination.totalPages))
        setHasError(false)
        if (page > Math.max(1, result.pagination.totalPages)) setPage(Math.max(1, result.pagination.totalPages))
        return
      }

      const [rawSortBy, rawSortOrder] = sort.split(':')
      const sortBy: ApprovalTaskSortField = (approvalTaskSortFields as readonly string[]).includes(rawSortBy)
        ? (rawSortBy as ApprovalTaskSortField)
        : 'assignedAt'
      const sortOrder: 'asc' | 'desc' = rawSortOrder === 'asc' ? 'asc' : 'desc'
      const result = await listApprovalInbox({
        scope: effectiveScope,
        page,
        limit,
        search: search || undefined,
        status: effectiveScope === 'all' && status ? status as ApprovalTaskStatus : undefined,
        overdue: effectiveScope === 'pending' && overdueOnly ? true : undefined,
        dateFrom: dateFromIso,
        dateTo: dateToIso,
        sortBy,
        sortOrder,
      } satisfies ApprovalTaskFilter)
      setItems(result.data)
      setTotal(result.pagination.total)
      setTotalPages(Math.max(1, result.pagination.totalPages))
      if (effectiveScope === 'pending' && !search && !overdueOnly && !dateFrom && !dateTo) {
        setPendingCount(result.pagination.total)
      }
      setHasError(false)
      if (page > Math.max(1, result.pagination.totalPages)) setPage(Math.max(1, result.pagination.totalPages))
    } catch {
      setHasError(true)
    } finally {
      setIsLoading(false)
      setIsRefreshing(false)
    }
  }, [dateFrom, dateTo, effectiveScope, limit, overdueOnly, page, search, sort, status])

  // Data fetching intentionally synchronizes the inbox with server-side filters.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load() }, [load, reloadVersion])

  useEffect(() => {
    if (effectiveScope === 'pending' && !search && !overdueOnly && !dateFrom && !dateTo) return
    let active = true
    void listApprovalInbox({ scope: 'pending', page: 1, limit: 1 })
      .then((result) => {
        if (active) setPendingCount(result.pagination.total)
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [dateFrom, dateTo, effectiveScope, overdueOnly, reloadVersion, search])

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
    if (nextScope === effectiveScope) return
    setScope(nextScope)
    setStatus('')
    setOverdueOnly(false)
    setOpenSelect(null)
    setSort(defaultSortForScope(nextScope))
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
    setOverdueOnly(false)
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

  const activeFilterCount = Number(effectiveScope === 'pending' && overdueOnly)
    + Number(effectiveScope !== 'pending' && status !== '')
    + Number(dateFrom !== '')
    + Number(dateTo !== '')
  const rangeStart = total ? (page - 1) * limit + 1 : 0
  const rangeEnd = Math.min(page * limit, total)

  function changeSort(column: string) {
    const [currentColumn, currentOrder] = sort.split(':')
    const nextOrder = currentColumn === column
      ? (currentOrder === 'asc' ? 'desc' : 'asc')
      : (column === 'assignedAt' || column === 'dueAt' || column === 'createdAt' || column === 'updatedAt' ? 'desc' : 'asc')
    setSort(`${column}:${nextOrder}`)
    setHasUserSorted(true)
    setPage(1)
    setIsLoading(true)
  }

  const [sortBy, sortOrder] = sort.split(':') as [string, 'asc' | 'desc']
  const hasVisibleRows = effectiveScope === 'company' ? allRequestItems.length > 0 : items.length > 0

  return <>
    <PageHeader className="catalog-page-header" title="Chờ phê duyệt" />
    <SurfaceCard className="admin-section approval-inbox">
      <div className="approval-inbox-tabs" role="tablist" aria-label="Phạm vi phiếu phê duyệt">
        {visibleTabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={effectiveScope === tab.value}
            className={effectiveScope === tab.value ? 'is-active' : ''}
            onClick={() => selectScope(tab.value)}
          >
            <span>{tab.label}</span>
            {tab.value === 'pending' && pendingCount > 0 && (
              <span className="approval-tab-count">{pendingCount}</span>
            )}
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
          </div>
          <AdvancedFilterPanel id="approval-inbox-filters" label="Bộ lọc danh sách chờ phê duyệt" isOpen={isFilterOpen}>
            <div className="advanced-filter-content">
              <div className="advanced-filter-fields">
                {effectiveScope === 'pending' ? (
                  <label>
                    <span>Hạn xử lý</span>
                    <FilterSelect
                      ariaLabel="Lọc hạn xử lý"
                      value={overdueOnly ? 'overdue' : ''}
                      options={pendingDeadlineOptions}
                      isOpen={openSelect === 'overdue'}
                      onOpenChange={(open) => setOpenSelect(open ? 'overdue' : null)}
                      onChange={(value) => { setOverdueOnly(value === 'overdue'); setPage(1); setIsLoading(true) }}
                    />
                  </label>
                ) : (
                  <label>
                    <span>Trạng thái</span>
                    <FilterSelect
                      ariaLabel="Lọc trạng thái"
                      value={status}
                      options={statusOptions}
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
              {activeFilterCount > 0 && (
                <div className="advanced-filter-actions">
                  <button
                    className="secondary-button compact-button"
                    type="button"
                    onClick={resetAdvancedFilters}
                  >
                    Xóa bộ lọc
                  </button>
                </div>
              )}
            </div>
          </AdvancedFilterPanel>
        </div>
      </ListToolbar>
      {isLoading && !hasVisibleRows ? <LoadingState /> : hasError ? <ErrorState onRetry={() => { setIsLoading(true); setHasError(false); setReloadVersion((value) => value + 1) }} /> : effectiveScope === 'company' ? (
        <>
          <DataTable className="admin-table request-table request-table-managed" fixedLayout><thead><tr>
            <SortableTableHeader column="requestNo" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Mã phiếu</SortableTableHeader>
            <SortableTableHeader column="title" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Tiêu đề</SortableTableHeader>
            <th>Người gửi</th>
            <SortableTableHeader column="status" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Trạng thái</SortableTableHeader>
            <th>Bước hiện tại</th>
            <SortableTableHeader column="createdAt" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Ngày tạo</SortableTableHeader>
            <SortableTableHeader column="updatedAt" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Cập nhật lúc</SortableTableHeader>
          </tr></thead><tbody>{allRequestItems.length === 0 ? <EmptyTableRow colSpan={7} message="Không có phiếu phù hợp." /> : allRequestItems.map((item) => {
            const subtitle = formatRequestFormSubtitle(item)
            return <tr className="request-row" key={item.id} tabIndex={0} onClick={() => onOpenRequest(item.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpenRequest(item.id) } }}><td><button className="master-code-link" type="button" onClick={(event) => { event.stopPropagation(); onOpenRequest(item.id) }}>{item.requestNo}</button></td><td><strong>{item.title}</strong>{subtitle && <small className="request-form-version">{subtitle}</small>}</td><td><strong>{item.requesterSnapshot.fullName}</strong><small className="request-form-version">{item.requesterSnapshot.departmentName}</small></td><td><RequestStatusBadge status={item.status} /></td><td>{item.currentStepName || item.currentStepKey || '—'}</td><td>{formatDateTime(item.createdAt)}</td><td>{formatDateTime(item.updatedAt)}</td></tr>
          })}</tbody></DataTable>
          <TablePagination currentPage={page} totalPages={totalPages} onPrevious={() => { setPage((value) => Math.max(1, value - 1)); setIsLoading(true) }} onNext={() => { setPage((value) => Math.min(totalPages, value + 1)); setIsLoading(true) }} onPageChange={(value) => { setPage(value); setIsLoading(true) }} rangeLabel={`${rangeStart}–${rangeEnd} trên ${total} phiếu`} pageSize={limit} pageSizes={[10, 20, 50]} onPageSizeChange={(value) => { setLimit(value); setPage(1); setIsLoading(true) }} />
        </>
      ) : (
        <>
          <DataTable className="admin-table approval-inbox-table" fixedLayout><thead><tr><th>Mã phiếu</th><th>Tiêu đề</th><th>Người gửi</th><th>Phòng ban</th>
            <SortableTableHeader column="stepNameSnapshot" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Bước</SortableTableHeader>
            <SortableTableHeader column="assignedAt" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Ngày giao</SortableTableHeader>
            <SortableTableHeader column="dueAt" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Hạn xử lý</SortableTableHeader>
            <SortableTableHeader column="status" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Trạng thái</SortableTableHeader>
          </tr></thead><tbody>{items.length === 0 ? <EmptyTableRow colSpan={8} message={effectiveScope === 'pending' ? 'Không có phiếu chờ phê duyệt phù hợp.' : 'Không có phiếu phù hợp.'} /> : items.map((task) => {
            const subtitle = task.request ? formatRequestFormSubtitle(task.request) : ''
            return <tr className="approval-inbox-row" key={task.id} tabIndex={0} onClick={() => onOpenRequest(task.requestId, task.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpenRequest(task.requestId, task.id) } }}><td><button className="master-code-link" type="button" onClick={(event) => { event.stopPropagation(); onOpenRequest(task.requestId, task.id) }}>{task.request?.requestNo ?? '—'}</button></td><td><strong>{task.request?.title || task.request?.form?.name || '—'}</strong>{subtitle && <small className="request-form-version">{subtitle}</small>}</td><td><strong>{task.request?.requesterSnapshot.fullName ?? '—'}</strong><small>{task.request?.requesterSnapshot.employeeCode}</small></td><td>{task.request?.requesterSnapshot.departmentName ?? '—'}</td><td><strong>{task.stepName}</strong>{task.stepRunNo > 1 && <small>Lần duyệt thứ {task.stepRunNo}</small>}</td><td>{formatDateTime(task.assignedAt)}</td><td>{task.dueAt ? <><span>{formatDateTime(task.dueAt)}</span>{task.isOverdue && <span className="approval-overdue-badge">Quá hạn</span>}</> : 'Không có hạn'}</td><td><ApprovalTaskStatusBadge status={task.status} /></td></tr>
          })}</tbody></DataTable>
          <TablePagination currentPage={page} totalPages={totalPages} onPrevious={() => { setPage((value) => Math.max(1, value - 1)); setIsLoading(true) }} onNext={() => { setPage((value) => Math.min(totalPages, value + 1)); setIsLoading(true) }} onPageChange={(value) => { setPage(value); setIsLoading(true) }} rangeLabel={`${rangeStart}–${rangeEnd} trên ${total} phiếu`} pageSize={limit} pageSizes={[10, 20, 50]} onPageSizeChange={(value) => { setLimit(value); setPage(1); setIsLoading(true) }} />
        </>
      )}
    </SurfaceCard>
  </>
}
