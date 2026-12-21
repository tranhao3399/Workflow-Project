import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../../services/api-client'
import { getManagedDepartments, listManagedRequests } from '../../services/requests.service'
import {
  requestSortFields,
  requestStatuses,
  type ManagedDepartmentOption,
  type RequestFilter,
  type RequestSortField,
  type RequestStatus,
  type RequestSummary,
} from '../../types/workflow'
import { toFilterDateIso } from '../../utils/formatters'
import { buildRequestStatusFilterOptions } from '../../utils/workflow-status'
import { ErrorState, LoadingState, PermissionDeniedState } from '../DataStates'
import { RequestStatusBadge } from '../StatusBadge'
import { AdvancedFilterPanel } from '../ui/AdvancedFilterPanel'
import { DataTable, EmptyTableRow } from '../ui/DataTable'
import { DatePicker } from '../ui/DatePicker'
import { FilterSelect, type FilterSelectOption } from '../ui/FilterSelect'
import { ListToolbar } from '../ui/ListToolbar'
import { PageHeader } from '../ui/PageHeader'
import { SortableTableHeader } from '../ui/SortableTableHeader'
import { SurfaceCard } from '../ui/SurfaceCard'
import { TablePagination } from '../ui/TablePagination'

interface RequestMonitoringPageProps {
  onOpenRequest: (requestId: string) => void
}

const allowedPageSizes = [10, 20, 50]
const DEFAULT_SORT = 'updatedAt:desc'
const statusOptions: FilterSelectOption[] = buildRequestStatusFilterOptions().filter(
  (option) => option.value !== 'DRAFT',
)

function isValidSort(rawSort: string | null): rawSort is string {
  if (!rawSort) return false
  const [column, order] = rawSort.split(':')
  if (order !== 'asc' && order !== 'desc') return false
  return (requestSortFields as readonly string[]).includes(column)
}

function readInitialMonitoringState() {
  const params = new URLSearchParams(window.location.search)
  const search = (params.get('search') ?? '').trim()
  const departmentId = (params.get('departmentId') ?? '').trim()
  const rawStatus = params.get('status') ?? ''
  const status =
    rawStatus !== 'DRAFT'
    && rawStatus !== 'VOIDED'
    && rawStatus !== 'CANCELLED'
    && requestStatuses.includes(rawStatus as RequestStatus)
      ? rawStatus
      : ''
  const dateFrom = params.get('dateFrom') ?? ''
  const dateTo = params.get('dateTo') ?? ''
  const overdue = params.get('overdue') === 'true'
  const parsedPage = Number.parseInt(params.get('page') ?? '1', 10)
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1
  const parsedLimit = Number.parseInt(params.get('limit') ?? '10', 10)
  const limit = allowedPageSizes.includes(parsedLimit) ? parsedLimit : 10
  const rawSort = params.get('sort')
  const sort = isValidSort(rawSort) ? rawSort : DEFAULT_SORT

  return {
    search,
    departmentId,
    status,
    dateFrom,
    dateTo,
    overdue,
    page,
    limit,
    sort,
    hasUserSorted: sort !== DEFAULT_SORT,
    isFilterOpen: Boolean(departmentId || status || dateFrom || dateTo || overdue),
  }
}

function formatRequesterUnit(item: RequestSummary): string {
  const { departmentName, workUnitName } = item.requesterSnapshot
  if (
    workUnitName &&
    workUnitName.trim().toLowerCase() !== 'nexasport' &&
    departmentName &&
    workUnitName !== departmentName
  ) {
    return `${departmentName} · ${workUnitName}`
  }
  return departmentName || (workUnitName?.trim().toLowerCase() !== 'nexasport' ? workUnitName : undefined) || '—'
}

function formatDepartmentOptionLabel(option: ManagedDepartmentOption): string {
  if (option.depth <= 0) return option.name
  return `${'\u00A0\u00A0'.repeat(option.depth)}↳ ${option.name}`
}

function formatCurrentAssignees(item: RequestSummary): { primary: string; secondary?: string; title?: string } {
  if (item.status === 'IN_PROGRESS' && item.currentApprovers?.length) {
    const names = item.currentApprovers
    if (names.length <= 2) {
      return { primary: names.join(', '), title: names.join(', ') }
    }
    return {
      primary: `${names.slice(0, 2).join(', ')} (+${names.length - 2})`,
      title: names.join(', '),
    }
  }
  if (item.status === 'REVISION_REQUESTED') {
    return {
      primary: item.requesterSnapshot.fullName,
      secondary: 'Chờ người gửi bổ sung',
    }
  }
  return { primary: '—' }
}

export function RequestMonitoringPage({ onOpenRequest }: RequestMonitoringPageProps) {
  const initialState = useMemo(() => readInitialMonitoringState(), [])
  const [items, setItems] = useState<RequestSummary[]>([])
  const [departments, setDepartments] = useState<ManagedDepartmentOption[]>([])
  const [searchInput, setSearchInput] = useState(initialState.search)
  const [search, setSearch] = useState(initialState.search)
  const [departmentId, setDepartmentId] = useState(initialState.departmentId)
  const [status, setStatus] = useState(initialState.status)
  const [dateFrom, setDateFrom] = useState(initialState.dateFrom)
  const [dateTo, setDateTo] = useState(initialState.dateTo)
  const [overdue, setOverdue] = useState(initialState.overdue)
  const [sort, setSort] = useState(initialState.sort)
  const [hasUserSorted, setHasUserSorted] = useState(initialState.hasUserSorted)
  const [isFilterOpen, setIsFilterOpen] = useState(initialState.isFilterOpen)
  const [openSelect, setOpenSelect] = useState<'department' | 'status' | 'deadline' | null>(null)
  const [page, setPage] = useState(initialState.page)
  const [limit, setLimit] = useState(initialState.limit)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [errorState, setErrorState] = useState<'forbidden' | 'general' | null>(null)
  const [reloadVersion, setReloadVersion] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const requestVersion = useRef(0)

  const departmentOptions = useMemo<FilterSelectOption[]>(() => [
    { value: '', label: 'Tất cả đơn vị' },
    ...departments.map((department) => ({
      value: department.id,
      label: formatDepartmentOptionLabel(department),
    })),
  ], [departments])

  useEffect(() => {
    let active = true
    void getManagedDepartments()
      .then((list) => {
        if (!active) return
        setDepartments(list)
        if (departmentId && !list.some((item) => item.id === departmentId)) {
          setDepartmentId('')
        }
      })
      .catch(() => {
        if (active) setDepartments([])
      })
    return () => { active = false }
  }, [departmentId, reloadVersion])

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
    if (window.location.pathname !== '/request-monitoring') return
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    if (departmentId) params.set('departmentId', departmentId)
    if (status) params.set('status', status)
    if (overdue) params.set('overdue', 'true')
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    if (page > 1) params.set('page', String(page))
    if (limit !== 10) params.set('limit', String(limit))
    if (hasUserSorted) params.set('sort', sort)
    const nextPath = params.size > 0 ? `/request-monitoring?${params.toString()}` : '/request-monitoring'
    if (`${window.location.pathname}${window.location.search}` !== nextPath) {
      window.history.replaceState(null, '', nextPath)
    }
  }, [dateFrom, dateTo, departmentId, hasUserSorted, limit, overdue, page, search, sort, status])

  const load = useCallback(async () => {
    const [rawSortBy, rawSortOrder] = sort.split(':')
    const sortBy: RequestSortField = (requestSortFields as readonly string[]).includes(rawSortBy)
      ? (rawSortBy as RequestSortField)
      : 'updatedAt'
    const sortOrder: 'asc' | 'desc' = rawSortOrder === 'asc' ? 'asc' : 'desc'

    const current = ++requestVersion.current
    try {
      const result = await listManagedRequests({
        page,
        limit,
        search: search || undefined,
        departmentId: departmentId || undefined,
        status: status ? (status as RequestStatus) : undefined,
        overdue: overdue || undefined,
        dateFrom: toFilterDateIso(dateFrom, 'start'),
        dateTo: toFilterDateIso(dateTo, 'end'),
        sortBy,
        sortOrder,
      } satisfies RequestFilter)
      if (current !== requestVersion.current) return
      setItems(result.data)
      setTotal(result.pagination.total)
      setTotalPages(Math.max(1, result.pagination.totalPages))
      setErrorState(null)
      if (page > Math.max(1, result.pagination.totalPages)) {
        setPage(Math.max(1, result.pagination.totalPages))
      }
    } catch (error) {
      if (current !== requestVersion.current) return
      setErrorState(error instanceof ApiError && error.status === 403 ? 'forbidden' : 'general')
    } finally {
      if (current === requestVersion.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [dateFrom, dateTo, departmentId, limit, overdue, page, search, sort, status])

  // Data fetching intentionally synchronizes request monitoring with server-side scope and filters.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load(); return () => { requestVersion.current += 1 } }, [load, reloadVersion])

  useEffect(() => {
    const refreshFromEvent = () => {
      setIsLoading(true)
      setReloadVersion((value) => value + 1)
    }
    window.addEventListener('workflow:approval-tasks-refresh', refreshFromEvent)
    window.addEventListener('workflow:request-mutated', refreshFromEvent)
    return () => {
      window.removeEventListener('workflow:approval-tasks-refresh', refreshFromEvent)
      window.removeEventListener('workflow:request-mutated', refreshFromEvent)
    }
  }, [])

  function clearSearch() {
    setSearchInput('')
    setSearch('')
    setPage(1)
    setIsLoading(true)
    searchRef.current?.focus()
  }

  function resetFilters() {
    setDepartmentId('')
    setStatus('')
    setOverdue(false)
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

  function changeSort(column: string) {
    const [currentColumn, currentOrder] = sort.split(':')
    const nextOrder = currentColumn === column
      ? (currentOrder === 'asc' ? 'desc' : 'asc')
      : (column === 'createdAt' || column === 'updatedAt' ? 'desc' : 'asc')
    setSort(`${column}:${nextOrder}`)
    setHasUserSorted(true)
    setPage(1)
    setIsLoading(true)
  }

  const activeFilterCount = Number(departmentId !== '')
    + Number(overdue)
    + Number(status !== '')
    + Number(dateFrom !== '')
    + Number(dateTo !== '')
  const rangeStart = total ? (page - 1) * limit + 1 : 0
  const rangeEnd = Math.min(page * limit, total)
  const [sortBy, sortOrder] = sort.split(':') as [string, 'asc' | 'desc']

  if (errorState === 'forbidden') {
    return <PermissionDeniedState />
  }

  return <>
    <PageHeader className="catalog-page-header" title="Theo dõi phiếu" />
    <SurfaceCard className="admin-section request-catalog">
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
          <AdvancedFilterPanel id="request-monitoring-filters" label="Bộ lọc theo dõi phiếu" isOpen={isFilterOpen}>
            <div className="advanced-filter-content">
              <div className="advanced-filter-fields">
                <label>
                  <span>Phòng ban / Đơn vị</span>
                  <FilterSelect
                    ariaLabel="Lọc theo phòng ban hoặc đơn vị"
                    value={departmentId}
                    options={departmentOptions}
                    isOpen={openSelect === 'department'}
                    onOpenChange={(open) => setOpenSelect(open ? 'department' : null)}
                    onChange={(value) => { setDepartmentId(value); setPage(1); setIsLoading(true) }}
                  />
                </label>
                <label>
                  <span>Trạng thái</span>
                  <FilterSelect
                    ariaLabel="Lọc trạng thái phiếu"
                    value={status}
                    options={statusOptions}
                    isOpen={openSelect === 'status'}
                    onOpenChange={(open) => setOpenSelect(open ? 'status' : null)}
                    onChange={(value) => { setStatus(value); setPage(1); setIsLoading(true) }}
                  />
                </label>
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
                <label>
                  <span>Hạn xử lý</span>
                  <FilterSelect
                    ariaLabel="Lọc hạn xử lý"
                    value={overdue ? 'overdue' : ''}
                    options={[{ value: '', label: 'Tất cả' }, { value: 'overdue', label: 'Quá hạn' }]}
                    isOpen={openSelect === 'deadline'}
                    onOpenChange={(open) => setOpenSelect(open ? 'deadline' : null)}
                    onChange={(value) => { setOverdue(value === 'overdue'); setPage(1); setIsLoading(true) }}
                  />
                </label>
              </div>
              {activeFilterCount > 0 && (
                <div className="advanced-filter-actions">
                  <button
                    className="secondary-button compact-button"
                    type="button"
                    onClick={resetFilters}
                  >
                    Xóa bộ lọc
                  </button>
                </div>
              )}
            </div>
          </AdvancedFilterPanel>
        </div>
      </ListToolbar>
      {isLoading && items.length === 0 ? <LoadingState /> : errorState === 'general' ? <ErrorState onRetry={() => { setIsLoading(true); setErrorState(null); setReloadVersion((value) => value + 1) }} /> : (
        <>
          <DataTable className="admin-table request-table request-table-managed" fixedLayout>
            <thead>
              <tr>
                <SortableTableHeader column="requestNo" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Mã phiếu</SortableTableHeader>
                <SortableTableHeader column="title" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Tiêu đề</SortableTableHeader>
                <th>Người gửi</th>
                <SortableTableHeader column="status" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Trạng thái</SortableTableHeader>
                <th>Bước hiện tại</th>
                <th>Người đang xử lý</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <EmptyTableRow colSpan={6} message="Không có phiếu nào trong phạm vi theo dõi." />
              ) : items.map((item) => {
                const assignees = formatCurrentAssignees(item)
                return (
                  <tr
                    className="request-row"
                    key={item.id}
                    tabIndex={0}
                    onClick={() => onOpenRequest(item.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        onOpenRequest(item.id)
                      }
                    }}
                  >
                    <td>
                      <button
                        className="master-code-link"
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          onOpenRequest(item.id)
                        }}
                      >
                        {item.requestNo}
                      </button>
                    </td>
                    <td>
                      <strong>{item.title}</strong>
                    </td>
                    <td>
                      <strong>{item.requesterSnapshot.fullName}</strong>
                      <small className="request-form-version">{formatRequesterUnit(item)}</small>
                    </td>
                    <td><RequestStatusBadge status={item.status} /></td>
                    <td>
                      <strong>{item.currentStepName || item.currentStepKey || '—'}</strong>
                      {item.approvalProgress && (
                        <small className="request-form-version">
                          {item.approvalProgress.approvedCount}/{item.approvalProgress.totalCount} đã duyệt
                        </small>
                      )}
                    </td>
                    <td title={assignees.title}>
                      <strong>{assignees.primary}</strong>
                      {assignees.secondary && <small className="request-form-version">{assignees.secondary}</small>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
          <TablePagination
            currentPage={page}
            totalPages={totalPages}
            onPrevious={() => { setPage((value) => Math.max(1, value - 1)); setIsLoading(true) }}
            onNext={() => { setPage((value) => Math.min(totalPages, value + 1)); setIsLoading(true) }}
            onPageChange={(value) => { setPage(value); setIsLoading(true) }}
            rangeLabel={`${rangeStart}–${rangeEnd} trên ${total} phiếu`}
            pageSize={limit}
            pageSizes={allowedPageSizes}
            onPageSizeChange={(value) => { setLimit(value); setPage(1); setIsLoading(true) }}
          />
        </>
      )}
    </SurfaceCard>
  </>
}
