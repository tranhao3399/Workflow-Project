import { useCallback, useEffect, useRef, useState } from 'react'
import { listWorkflowDefinitions } from '../../services/workflow-definitions.service'
import type { WorkflowDefinition, WorkflowDefinitionSortField } from '../../types/workflow'
import {
  buildDefinitionStatusFilterOptions,
  type DefinitionStatusFilterValue,
} from '../../utils/workflow-status'
import { DefinitionStatusBadge } from '../StatusBadge'
import { ErrorState, LoadingState } from '../DataStates'
import { AdvancedFilterPanel } from '../ui/AdvancedFilterPanel'
import { DataTable, EmptyTableRow } from '../ui/DataTable'
import { FilterSelect } from '../ui/FilterSelect'
import { ListToolbar } from '../ui/ListToolbar'
import { PageHeader } from '../ui/PageHeader'
import { SurfaceCard } from '../ui/SurfaceCard'
import { SortableTableHeader } from '../ui/SortableTableHeader'
import { TablePagination } from '../ui/TablePagination'

interface WorkflowBuilderCatalogPageProps {
  canCreate: boolean
  onCreate: () => void
  onOpen: (id: string) => void
}

const statusOptions = buildDefinitionStatusFilterOptions()

export function WorkflowBuilderCatalogPage({ canCreate, onCreate, onOpen }: WorkflowBuilderCatalogPageProps) {
  const initialStatus = ((): DefinitionStatusFilterValue => {
    const raw = new URLSearchParams(window.location.search).get('status')
    if (raw === 'ALL' || raw === 'PUBLISHED' || raw === 'DRAFT' || raw === 'ARCHIVED') return raw
    return ''
  })()
  const [items, setItems] = useState<WorkflowDefinition[]>([])
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [isFilterOpen, setIsFilterOpen] = useState(Boolean(initialStatus))
  const [isStatusSelectOpen, setIsStatusSelectOpen] = useState(false)
  const [status, setStatus] = useState<DefinitionStatusFilterValue>(initialStatus)
  const [sortBy, setSortBy] = useState<WorkflowDefinitionSortField>('updatedAt')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc')
  const [hasUserSorted, setHasUserSorted] = useState(false)
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(10)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [hasError, setHasError] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const requestVersion = useRef(0)

  useEffect(() => {
    const timeoutId = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1) }, 300)
    return () => window.clearTimeout(timeoutId)
  }, [searchInput])

  const load = useCallback(async (refreshVersion: number) => {
    if (refreshVersion < 0) return
    const current = ++requestVersion.current
    try {
      const result = await listWorkflowDefinitions({
        page,
        limit,
        ...(search ? { search } : {}),
        ...(status === ''
          ? { excludeArchived: true }
          : status !== 'ALL'
            ? { status }
            : {}),
        sortBy,
        sortOrder,
      })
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
  }, [limit, page, search, sortBy, sortOrder, status])

  useEffect(() => { const id = window.setTimeout(() => { void load(reloadVersion) }, 0); return () => { window.clearTimeout(id); requestVersion.current += 1 } }, [load, reloadVersion])

  const activeFilterCount = Number(status !== '')
  const rangeStart = total ? (page - 1) * limit + 1 : 0
  const rangeEnd = Math.min(page * limit, total)

  function clearSearch() {
    setSearchInput('')
    setSearch('')
    setPage(1)
    setIsLoading(true)
    window.requestAnimationFrame(() => searchRef.current?.focus())
  }

  function resetFilters() {
    setStatus('')
    setIsStatusSelectOpen(false)
    setPage(1)
    setIsLoading(true)
  }

  function refresh() {
    setSearch(searchInput.trim())
    setIsStatusSelectOpen(false)
    setIsRefreshing(true)
    setReloadVersion((value) => value + 1)
  }

  function changeSort(column: string) {
    const nextColumn = column as WorkflowDefinitionSortField
    setSortOrder((currentOrder) => sortBy === nextColumn
      ? (currentOrder === 'asc' ? 'desc' : 'asc')
      : (nextColumn === 'updatedAt' || nextColumn === 'version' ? 'desc' : 'asc'))
    setSortBy(nextColumn)
    setHasUserSorted(true)
    setPage(1)
    setIsLoading(true)
  }

  return <>
    <PageHeader className="catalog-page-header" title="Quản lý quy trình" actions={canCreate ? <button className="primary-button compact-button" type="button" onClick={onCreate}>Tạo quy trình</button> : undefined} />
    <SurfaceCard className="master-data-section workflow-builder-catalog">
      <ListToolbar><div className="catalog-toolbar-main">
        <div className="catalog-search-row">
          <label className="catalog-search"><span>Tìm kiếm</span><span className="catalog-search-input"><input ref={searchRef} value={searchInput} placeholder="Mã, tên quy trình hoặc biểu mẫu" onChange={(event) => { setSearchInput(event.target.value); setIsLoading(true) }} />{searchInput && <button className="clear-search-button" type="button" aria-label="Xóa tìm kiếm" onClick={clearSearch}>×</button>}</span></label>
          <button className={isFilterOpen ? 'secondary-button filter-trigger is-active' : 'secondary-button filter-trigger'} type="button" aria-expanded={isFilterOpen} onClick={() => { setIsFilterOpen((open) => !open); setIsStatusSelectOpen(false) }}>
            <svg className="filter-trigger-icon" viewBox="0 0 16 16" aria-hidden="true"><path d={isFilterOpen ? 'm4 10 4-4 4 4' : 'M2.5 3.25h11L9.25 8v3.5L6.75 13V8L2.5 3.25Z'} /></svg>
            <span>{isFilterOpen ? 'Ẩn bộ lọc' : 'Bộ lọc'}</span>
            {activeFilterCount > 0 && <span className="filter-count-badge">{activeFilterCount}</span>}
          </button>
          <button className="secondary-button catalog-refresh-button" type="button" disabled={isLoading || isRefreshing} onClick={refresh}><span className={isRefreshing ? 'refresh-icon is-spinning' : 'refresh-icon'}>↻</span>{isRefreshing ? 'Đang làm mới...' : 'Làm mới'}</button>
        </div>
        <AdvancedFilterPanel singleField id="workflow-builder-filters" label="Bộ lọc danh sách quy trình" isOpen={isFilterOpen}>
          <div className="advanced-filter-content">
            <div className="advanced-filter-fields">
              <label><span>Trạng thái</span><FilterSelect ariaLabel="Lọc trạng thái quy trình" value={status} options={statusOptions} isOpen={isStatusSelectOpen} onOpenChange={setIsStatusSelectOpen} onChange={(value) => { setStatus(value as DefinitionStatusFilterValue); setPage(1); setIsLoading(true) }} /></label>
            </div>
            {activeFilterCount > 0 && <div className="advanced-filter-actions"><button className="secondary-button compact-button" type="button" onClick={resetFilters}>Xóa bộ lọc</button></div>}
          </div>
        </AdvancedFilterPanel>
      </div></ListToolbar>
      {isLoading && !items.length ? <LoadingState /> : hasError ? <ErrorState onRetry={() => { setIsLoading(true); setReloadVersion((value) => value + 1) }} /> : <>
        <DataTable className="admin-table master-data-table workflow-builder-table" fixedLayout><thead><tr>
          <SortableTableHeader column="code" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Mã quy trình</SortableTableHeader>
          <SortableTableHeader column="name" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Tên quy trình</SortableTableHeader>
          <th>Biểu mẫu</th>
          <SortableTableHeader column="version" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Phiên bản</SortableTableHeader>
          <SortableTableHeader column="status" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Trạng thái</SortableTableHeader>
        </tr></thead><tbody>{items.length === 0 ? <EmptyTableRow colSpan={5} message="Không tìm thấy quy trình phù hợp." /> : items.map((item) => <tr className="form-builder-row" key={item.id}>
          <td><button className="master-code-link" type="button" onClick={() => onOpen(item.id)}>{item.code}</button></td>
          <td><strong>{item.name}</strong></td>
          <td>{item.formDefinition ? <><strong>{item.formDefinition.name}</strong><small className="workflow-form-code">{`${item.formDefinition.code} · v${item.formDefinition.version}`}</small></> : '—'}</td>
          <td>v{item.version}</td>
          <td><DefinitionStatusBadge status={item.status} /></td>
        </tr>)}</tbody></DataTable>
        <TablePagination currentPage={page} totalPages={totalPages} onPrevious={() => { setIsLoading(true); setPage((value) => Math.max(1, value - 1)) }} onNext={() => { setIsLoading(true); setPage((value) => Math.min(totalPages, value + 1)) }} onPageChange={(value) => { setIsLoading(true); setPage(value) }} rangeLabel={`${rangeStart}–${rangeEnd} trên ${total} quy trình`} pageSize={limit} pageSizes={[10, 20, 50]} onPageSizeChange={(value) => { setLimit(value); setPage(1); setIsLoading(true) }} />
      </>}
    </SurfaceCard>
  </>
}
