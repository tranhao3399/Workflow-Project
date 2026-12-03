import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listFormGroups } from '../../services/form-definitions.service'
import type { FormGroup } from '../../types/workflow'
import { normalizeSearchText } from '../../utils/formatters'
import { ErrorState, LoadingState } from '../DataStates'
import { AdvancedFilterPanel } from '../ui/AdvancedFilterPanel'
import { DataTable, EmptyTableRow } from '../ui/DataTable'
import { FilterSelect } from '../ui/FilterSelect'
import { ListToolbar } from '../ui/ListToolbar'
import { ActiveStatusBadge } from '../ui/MasterDataStatusBadge'
import { PageHeader } from '../ui/PageHeader'
import { SortableTableHeader } from '../ui/SortableTableHeader'
import { SurfaceCard } from '../ui/SurfaceCard'
import { TablePagination } from '../ui/TablePagination'

type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE'
type GroupSortField = 'code' | 'name' | 'status'
type PageSize = 10 | 20 | 50

const pageSizes: PageSize[] = [10, 20, 50]
const statusOptions = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'ACTIVE', label: 'Hoạt động' },
  { value: 'INACTIVE', label: 'Ngưng hoạt động' },
]

interface FormGroupCatalogPageProps {
  canCreate: boolean
  onCreateFormGroup: () => void
  onOpenFormGroup: (groupId: string) => void
}

export function FormGroupCatalogPage({
  canCreate,
  onCreateFormGroup,
  onOpenFormGroup,
}: FormGroupCatalogPageProps) {
  const [groups, setGroups] = useState<FormGroup[] | null>(null)
  const [hasError, setHasError] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [isFilterOpen, setIsFilterOpen] = useState(false)
  const [isStatusSelectOpen, setIsStatusSelectOpen] = useState(false)
  const [status, setStatus] = useState<StatusFilter>('ALL')
  const [sortBy, setSortBy] = useState<GroupSortField>('name')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc')
  const [hasUserSorted, setHasUserSorted] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<PageSize>(10)
  const searchRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async (showRefresh = false) => {
    if (showRefresh) setIsRefreshing(true)
    try {
      setGroups(await listFormGroups())
      setHasError(false)
    } catch {
      setHasError(true)
    } finally {
      setIsRefreshing(false)
    }
  }, [])

  // Initial server synchronization for the form group catalog.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const filtered = useMemo(() => {
    const query = normalizeSearchText(searchQuery)
    return (groups ?? []).filter((group) => {
      const matchesQuery = !query || [group.code, group.name].some((value) => normalizeSearchText(value).includes(query))
      const matchesStatus = status === 'ALL' || (status === 'ACTIVE' ? group.isActive : !group.isActive)
      return matchesQuery && matchesStatus
    })
  }, [groups, searchQuery, status])

  const sorted = useMemo(() => [...filtered].sort((left, right) => {
    const comparison = sortBy === 'code'
      ? left.code.localeCompare(right.code, 'vi')
      : sortBy === 'name'
        ? left.name.localeCompare(right.name, 'vi')
        : Number(left.isActive) - Number(right.isActive)
    return sortOrder === 'asc' ? comparison : -comparison
  }), [filtered, sortBy, sortOrder])

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const rows = sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const rangeStart = sorted.length ? (currentPage - 1) * pageSize + 1 : 0
  const rangeEnd = Math.min(currentPage * pageSize, sorted.length)
  const activeFilterCount = Number(status !== 'ALL')

  function clearSearch() {
    setSearchInput('')
    setSearchQuery('')
    setPage(1)
    window.requestAnimationFrame(() => searchRef.current?.focus())
  }

  function resetFilters() {
    setStatus('ALL')
    setIsStatusSelectOpen(false)
    setPage(1)
  }

  function refresh() {
    setSearchInput('')
    setSearchQuery('')
    setStatus('ALL')
    setPage(1)
    setPageSize(10)
    setSortBy('name')
    setSortOrder('asc')
    setHasUserSorted(false)
    setIsFilterOpen(false)
    setIsStatusSelectOpen(false)
    void load(true)
  }

  function changeSort(column: string) {
    const nextColumn = column as GroupSortField
    setSortOrder((current) => sortBy === nextColumn ? (current === 'asc' ? 'desc' : 'asc') : 'asc')
    setSortBy(nextColumn)
    setHasUserSorted(true)
    setPage(1)
  }

  if (hasError) return <ErrorState onRetry={() => void load(true)} />
  if (groups === null) return <LoadingState />

  return (
    <>
      <PageHeader
        className="catalog-page-header"
        title="Nhóm biểu mẫu"
        actions={canCreate ? (
          <button className="primary-button compact-button" type="button" onClick={onCreateFormGroup}>
            Tạo nhóm
          </button>
        ) : undefined}
      />

      <SurfaceCard className="master-data-section form-groups-catalog">
        <ListToolbar>
          <div className="catalog-toolbar-main">
            <div className="catalog-search-row">
              <label className="catalog-search">
                <span>Tìm kiếm</span>
                <span className="catalog-search-input">
                  <input
                    ref={searchRef}
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Tìm theo mã hoặc tên nhóm"
                  />
                  {searchInput && (
                    <button className="clear-search-button" type="button" aria-label="Xóa nội dung tìm kiếm" onClick={clearSearch}>×</button>
                  )}
                </span>
              </label>
              <button
                className={isFilterOpen ? 'secondary-button filter-trigger is-active' : 'secondary-button filter-trigger'}
                type="button"
                aria-expanded={isFilterOpen}
                onClick={() => { setIsFilterOpen((open) => !open); setIsStatusSelectOpen(false) }}
              >
                <svg className="filter-trigger-icon" viewBox="0 0 16 16" aria-hidden="true">
                  <path d={isFilterOpen ? 'm4 10 4-4 4 4' : 'M2.5 3.25h11L9.25 8v3.5L6.75 13V8L2.5 3.25Z'} />
                </svg>
                <span>{isFilterOpen ? 'Ẩn bộ lọc' : 'Bộ lọc'}</span>
                {activeFilterCount > 0 && <span className="filter-count-badge">{activeFilterCount}</span>}
              </button>
              <button className="secondary-button catalog-refresh-button" type="button" onClick={refresh} disabled={isRefreshing}>
                <span className={isRefreshing ? 'refresh-icon is-spinning' : 'refresh-icon'}>↻</span>
                {isRefreshing ? 'Đang làm mới...' : 'Làm mới'}
              </button>
            </div>
            <AdvancedFilterPanel id="form-group-filters" label="Bộ lọc danh sách nhóm biểu mẫu" isOpen={isFilterOpen}>
              <div className="advanced-filter-content">
                <div className="advanced-filter-fields">
                  <label>
                    <span>Trạng thái</span>
                    <FilterSelect
                      ariaLabel="Lọc theo trạng thái nhóm biểu mẫu"
                      value={status}
                      options={statusOptions}
                      isOpen={isStatusSelectOpen}
                      onOpenChange={setIsStatusSelectOpen}
                      onChange={(value) => { setStatus(value as StatusFilter); setPage(1) }}
                    />
                  </label>
                </div>
                {activeFilterCount > 0 && (
                  <div className="advanced-filter-actions">
                    <button className="secondary-button compact-button" type="button" onClick={resetFilters}>
                      Xóa bộ lọc
                    </button>
                  </div>
                )}
              </div>
            </AdvancedFilterPanel>
          </div>
        </ListToolbar>

        <DataTable className="admin-table master-data-table form-groups-table" fixedLayout>
          <thead>
            <tr>
              <SortableTableHeader column="code" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Mã nhóm</SortableTableHeader>
              <SortableTableHeader column="name" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Tên nhóm</SortableTableHeader>
              <th>Mô tả</th>
              <SortableTableHeader column="status" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Trạng thái</SortableTableHeader>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <EmptyTableRow colSpan={4} message="Không tìm thấy nhóm biểu mẫu phù hợp." />
            ) : rows.map((group) => (
              <tr key={group.id}>
                <td>
                  <button className="master-code-link" type="button" onClick={() => onOpenFormGroup(group.id)}>
                    {group.code}
                  </button>
                </td>
                <td><strong className="master-primary-text">{group.name}</strong></td>
                <td><span className="form-group-description-cell">{group.description || '—'}</span></td>
                <td><ActiveStatusBadge isActive={group.isActive} /></td>
              </tr>
            ))}
          </tbody>
        </DataTable>

        <TablePagination
          currentPage={currentPage}
          totalPages={totalPages}
          onPrevious={() => setPage(currentPage - 1)}
          onNext={() => setPage(currentPage + 1)}
          onPageChange={setPage}
          rangeLabel={`${rangeStart}–${rangeEnd} trên ${sorted.length} nhóm biểu mẫu`}
          pageSize={pageSize}
          pageSizes={pageSizes}
          onPageSizeChange={(value) => { setPageSize(value as PageSize); setPage(1) }}
        />
      </SurfaceCard>
    </>
  )
}
