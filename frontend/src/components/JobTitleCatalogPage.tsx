import { useEffect, useMemo, useRef, useState } from 'react'
import { getJobTitlesFromApi } from '../services/master-data.service'
import type { JobTitlePreview } from '../types/master-data'
import { normalizeSearchText } from '../utils/formatters'
import { ErrorState, LoadingState } from './DataStates'
import { AdvancedFilterPanel } from './ui/AdvancedFilterPanel'
import { DataTable, EmptyTableRow } from './ui/DataTable'
import { FilterSelect } from './ui/FilterSelect'
import { ListToolbar } from './ui/ListToolbar'
import { JobTitleStatusBadge } from './ui/MasterDataStatusBadge'
import { PageHeader } from './ui/PageHeader'
import { SurfaceCard } from './ui/SurfaceCard'
import { SortableTableHeader } from './ui/SortableTableHeader'
import { TablePagination } from './ui/TablePagination'

type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE'
type PageSize = 10 | 20 | 50
const pageSizes: PageSize[] = [10, 20, 50]

interface JobTitleCatalogPageProps {
  onCreateJobTitle: () => void
  onOpenJobTitle: (jobTitleId: string) => void
  canCreateJobTitle: boolean
}

export function JobTitleCatalogPage({ onCreateJobTitle, onOpenJobTitle, canCreateJobTitle }: JobTitleCatalogPageProps) {
  const [jobTitles, setJobTitles] = useState<JobTitlePreview[] | null>(null)
  const [hasError, setHasError] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [isFilterOpen, setIsFilterOpen] = useState(false)
  const [openSelect, setOpenSelect] = useState<'status' | null>(null)
  const [status, setStatus] = useState<StatusFilter>('ALL')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<PageSize>(10)
  const [sortBy, setSortBy] = useState<'code' | 'name' | 'status'>('name')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc')
  const [hasUserSorted, setHasUserSorted] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  async function load(showRefresh = false) {
    if (showRefresh) setIsRefreshing(true)
    try {
      setJobTitles(await getJobTitlesFromApi())
      setHasError(false)
    } catch {
      setHasError(true)
    } finally {
      setIsRefreshing(false)
    }
  }

  // Initial server synchronization for this catalog.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load() }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearchQuery(searchInput); setPage(1) }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const filtered = useMemo(() => {
    const query = normalizeSearchText(searchQuery)
    return (jobTitles ?? []).filter((jobTitle) => {
      const matchesQuery = !query || [jobTitle.name, jobTitle.code].some((value) => normalizeSearchText(value).includes(query))
      const matchesStatus = status === 'ALL' || (status === 'ACTIVE' ? jobTitle.isActive : !jobTitle.isActive)
      return matchesQuery && matchesStatus
    })
  }, [jobTitles, searchQuery, status])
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
    setOpenSelect(null)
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
    setOpenSelect(null)
    void load(true)
  }

  function changeSort(column: string) {
    const nextColumn = column as 'code' | 'name' | 'status'
    setSortOrder((current) => sortBy === nextColumn ? (current === 'asc' ? 'desc' : 'asc') : 'asc')
    setSortBy(nextColumn)
    setHasUserSorted(true)
    setPage(1)
  }

  if (hasError) return <ErrorState onRetry={() => void load(true)} />
  if (jobTitles === null) return <LoadingState />

  return <>
    <PageHeader className="catalog-page-header" title="Chức danh" actions={canCreateJobTitle ? <button className="primary-button compact-button" type="button" onClick={onCreateJobTitle}>Thêm chức danh</button> : undefined} />
    <SurfaceCard className="master-data-section">
      <ListToolbar>
        <div className="catalog-toolbar-main">
          <div className="catalog-search-row">
            <label className="catalog-search"><span>Tìm kiếm</span><span className="catalog-search-input"><input ref={searchRef} value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Tên hoặc mã chức danh" />{searchInput && <button className="clear-search-button" type="button" onClick={clearSearch} aria-label="Xóa nội dung tìm kiếm">×</button>}</span></label>
            <button className={isFilterOpen ? 'secondary-button filter-trigger is-active' : 'secondary-button filter-trigger'} type="button" aria-expanded={isFilterOpen} onClick={() => { setIsFilterOpen((open) => !open); setOpenSelect(null) }}><svg className="filter-trigger-icon" viewBox="0 0 16 16" aria-hidden="true"><path d={isFilterOpen ? 'm4 10 4-4 4 4' : 'M2.5 3.25h11L9.25 8v3.5L6.75 13V8L2.5 3.25Z'} /></svg><span>{isFilterOpen ? 'Ẩn bộ lọc' : 'Bộ lọc'}</span>{activeFilterCount > 0 && <span className="filter-count-badge">{activeFilterCount}</span>}</button>
            <button className="secondary-button catalog-refresh-button" type="button" onClick={refresh} disabled={isRefreshing}><span className={isRefreshing ? 'refresh-icon is-spinning' : 'refresh-icon'}>↻</span>{isRefreshing ? 'Đang làm mới...' : 'Làm mới'}</button>
          </div>
          <AdvancedFilterPanel id="job-title-filters" label="Bộ lọc chức danh" isOpen={isFilterOpen}><div className="advanced-filter-content"><div className="advanced-filter-fields"><label><span>Trạng thái</span><FilterSelect ariaLabel="Lọc theo trạng thái chức danh" value={status} options={[{ value: 'ALL', label: 'Tất cả trạng thái' }, { value: 'ACTIVE', label: 'Hoạt động' }, { value: 'INACTIVE', label: 'Ngưng hoạt động' }]} isOpen={openSelect === 'status'} onOpenChange={(open) => setOpenSelect(open ? 'status' : null)} onChange={(value) => { setStatus(value as StatusFilter); setPage(1) }} /></label></div>{activeFilterCount > 0 && <div className="advanced-filter-actions"><button className="secondary-button compact-button" type="button" onClick={resetFilters}>Xóa bộ lọc</button></div>}</div></AdvancedFilterPanel>
        </div>
      </ListToolbar>
      <DataTable className="admin-table master-data-table" fixedLayout><thead><tr>
        <SortableTableHeader column="code" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Mã chức danh</SortableTableHeader>
          <SortableTableHeader column="name" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Tên chức danh</SortableTableHeader>
        <SortableTableHeader column="status" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Trạng thái</SortableTableHeader>
      </tr></thead><tbody>{rows.length === 0 ? <EmptyTableRow colSpan={3} message="Không tìm thấy chức danh phù hợp." /> : rows.map((jobTitle) => <tr key={jobTitle.id}><td><button className="master-code-link" type="button" onClick={() => onOpenJobTitle(jobTitle.id)}>{jobTitle.code}</button></td><td><strong className="master-primary-text">{jobTitle.name}</strong></td><td><JobTitleStatusBadge isActive={jobTitle.isActive} /></td></tr>)}</tbody></DataTable><TablePagination currentPage={currentPage} totalPages={totalPages} onPrevious={() => setPage(currentPage - 1)} onNext={() => setPage(currentPage + 1)} onPageChange={setPage} rangeLabel={`${rangeStart}–${rangeEnd} trên ${sorted.length} chức danh`} pageSize={pageSize} pageSizes={pageSizes} onPageSizeChange={(value) => { setPageSize(value as PageSize); setPage(1) }} />
    </SurfaceCard>
  </>
}
