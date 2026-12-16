import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  listFormDefinitions,
  listFormGroups,
} from '../../services/form-definitions.service'
import type {
  FormDefinition,
  FormDefinitionSortField,
  FormGroup,
} from '../../types/workflow'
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

interface FormBuilderCatalogPageProps {
  initialGroupId?: string
  canCreate: boolean
  onCreate: (groupId?: string) => void
  onOpen: (id: string) => void
}

const pageSizes = [10, 20, 50]
const statusOptions = buildDefinitionStatusFilterOptions()

export function FormBuilderCatalogPage({
  initialGroupId,
  canCreate,
  onCreate,
  onOpen,
}: FormBuilderCatalogPageProps) {
  const [groups, setGroups] = useState<FormGroup[]>([])
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    initialGroupId && initialGroupId !== 'UNGROUPED' ? initialGroupId : null,
  )
  const initialStatus = ((): DefinitionStatusFilterValue => {
    const raw = new URLSearchParams(window.location.search).get('status')
    if (raw === 'ALL' || raw === 'PUBLISHED' || raw === 'DRAFT' || raw === 'ARCHIVED') return raw
    return ''
  })()
  const [items, setItems] = useState<FormDefinition[]>([])
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [isFilterOpen, setIsFilterOpen] = useState(Boolean(initialStatus))
  const [openSelect, setOpenSelect] = useState<'group' | 'status' | null>(null)
  const [status, setStatus] = useState<DefinitionStatusFilterValue>(initialStatus)
  const [sortBy, setSortBy] = useState<FormDefinitionSortField>('updatedAt')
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

  const selectedGroup = groups.find((group) => group.id === selectedGroupId) ?? null
  const hasActiveGroups = groups.some((group) => group.isActive)
  const groupOptions = useMemo(() => [
    { value: '', label: 'Tất cả nhóm' },
    ...groups.map((group) => ({
      value: group.id,
      label: group.isActive ? group.name : `${group.name} (Ngưng hoạt động)`,
    })),
  ], [groups])

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timeoutId)
  }, [searchInput])

  const load = useCallback(async (refreshVersion: number) => {
    if (refreshVersion < 0) return
    const current = ++requestVersion.current
    try {
      const [nextGroups, result] = await Promise.all([
        listFormGroups(),
        listFormDefinitions({
          page,
          limit,
          ...(search ? { search } : {}),
          ...(status === ''
            ? { excludeArchived: true }
            : status !== 'ALL'
              ? { status }
              : {}),
          ...(selectedGroupId ? { groupId: selectedGroupId } : {}),
          sortBy,
          sortOrder,
        }),
      ])
      if (current !== requestVersion.current) return
      setGroups(nextGroups)
      if (selectedGroupId && !nextGroups.some((group) => group.id === selectedGroupId)) {
        setSelectedGroupId(null)
        window.history.replaceState(null, '', '/form-builder')
      }
      setItems(result.data)
      setTotal(result.pagination.total)
      const nextTotalPages = Math.max(1, result.pagination.totalPages)
      setTotalPages(nextTotalPages)
      setHasError(false)
      if (page > nextTotalPages) setPage(nextTotalPages)
    } catch {
      if (current !== requestVersion.current) return
      setHasError(true)
    } finally {
      if (current === requestVersion.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [limit, page, search, selectedGroupId, sortBy, sortOrder, status])

  useEffect(() => {
    const timeoutId = window.setTimeout(() => void load(reloadVersion), 0)
    return () => { window.clearTimeout(timeoutId); requestVersion.current += 1 }
  }, [load, reloadVersion])

  function selectGroup(groupId: string | null) {
    if (groupId === selectedGroupId) return
    setSelectedGroupId(groupId)
    setPage(1)
    setIsLoading(true)
    window.history.replaceState(
      null,
      '',
      groupId ? `/form-builder?groupId=${encodeURIComponent(groupId)}` : '/form-builder',
    )
  }

  function clearSearch() {
    setSearchInput('')
    setIsLoading(true)
    window.requestAnimationFrame(() => searchRef.current?.focus())
  }

  function resetFilters() {
    setStatus('')
    setSelectedGroupId(null)
    setOpenSelect(null)
    setPage(1)
    setIsLoading(true)
    window.history.replaceState(null, '', '/form-builder')
  }

  function refresh() {
    setSearch(searchInput.trim())
    setOpenSelect(null)
    setIsRefreshing(true)
    setReloadVersion((value) => value + 1)
  }

  const activeFilterCount = Number(status !== '') + Number(selectedGroupId !== null)
  const rangeStart = total ? (page - 1) * limit + 1 : 0
  const rangeEnd = Math.min(page * limit, total)

  function changeSort(column: string) {
    const nextColumn = column as FormDefinitionSortField
    setSortOrder((currentOrder) => sortBy === nextColumn
      ? (currentOrder === 'asc' ? 'desc' : 'asc')
      : (nextColumn === 'updatedAt' || nextColumn === 'version' ? 'desc' : 'asc'))
    setSortBy(nextColumn)
    setHasUserSorted(true)
    setPage(1)
    setIsLoading(true)
  }

  return <>
    <PageHeader
      className="catalog-page-header"
      title="Quản lý biểu mẫu"
      actions={canCreate && (selectedGroup ? selectedGroup.isActive : hasActiveGroups) ? (
        <button className="primary-button compact-button" type="button" onClick={() => onCreate(selectedGroup?.id)}>
          Tạo biểu mẫu
        </button>
      ) : undefined}
    />

    <SurfaceCard className="master-data-section form-builder-catalog">
      <ListToolbar>
        <div className="catalog-toolbar-main">
          <div className="catalog-search-row">
            <label className="catalog-search"><span>Tìm kiếm</span><span className="catalog-search-input">
              <input ref={searchRef} value={searchInput} onChange={(event) => { setSearchInput(event.target.value); setIsLoading(true) }} placeholder="Tìm theo mã hoặc tên biểu mẫu" />
              {searchInput && <button className="clear-search-button" type="button" aria-label="Xóa nội dung tìm kiếm" onClick={clearSearch}>×</button>}
            </span></label>
            <button className={isFilterOpen ? 'secondary-button filter-trigger is-active' : 'secondary-button filter-trigger'} type="button" aria-expanded={isFilterOpen} onClick={() => { setIsFilterOpen((open) => !open); setOpenSelect(null) }}>
              <svg className="filter-trigger-icon" viewBox="0 0 16 16" aria-hidden="true"><path d={isFilterOpen ? 'm4 10 4-4 4 4' : 'M2.5 3.25h11L9.25 8v3.5L6.75 13V8L2.5 3.25Z'} /></svg>
              <span>{isFilterOpen ? 'Ẩn bộ lọc' : 'Bộ lọc'}</span>{activeFilterCount > 0 && <span className="filter-count-badge">{activeFilterCount}</span>}
            </button>
            <button className="secondary-button catalog-refresh-button" type="button" disabled={isLoading || isRefreshing} onClick={refresh}><span className={isRefreshing ? 'refresh-icon is-spinning' : 'refresh-icon'}>↻</span>{isRefreshing ? 'Đang làm mới...' : 'Làm mới'}</button>
          </div>
          <AdvancedFilterPanel id="form-builder-filters" label="Bộ lọc danh sách biểu mẫu" isOpen={isFilterOpen}>
            <div className="advanced-filter-content">
              <div className="advanced-filter-fields">
                <label><span>Nhóm biểu mẫu</span><FilterSelect ariaLabel="Lọc nhóm biểu mẫu" value={selectedGroupId ?? ''} options={groupOptions} isOpen={openSelect === 'group'} onOpenChange={(open) => setOpenSelect(open ? 'group' : null)} onChange={(value) => selectGroup(value || null)} /></label>
                <label><span>Trạng thái</span><FilterSelect ariaLabel="Lọc trạng thái biểu mẫu" value={status} options={statusOptions} isOpen={openSelect === 'status'} onOpenChange={(open) => setOpenSelect(open ? 'status' : null)} onChange={(value) => { setStatus(value as DefinitionStatusFilterValue); setPage(1); setIsLoading(true) }} /></label>
              </div>
              {activeFilterCount > 0 && <div className="advanced-filter-actions"><button className="secondary-button compact-button" type="button" onClick={resetFilters}>Xóa bộ lọc</button></div>}
            </div>
          </AdvancedFilterPanel>
        </div>
      </ListToolbar>

      {isLoading && !items.length ? <LoadingState /> : hasError ? <ErrorState onRetry={() => { setIsLoading(true); setReloadVersion((value) => value + 1) }} /> : <>
        <DataTable className="admin-table master-data-table form-builder-table" fixedLayout>
          <thead><tr>
            <SortableTableHeader column="code" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Mã biểu mẫu</SortableTableHeader>
            <SortableTableHeader column="name" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Tên biểu mẫu</SortableTableHeader>
            <th>Nhóm</th>
            <SortableTableHeader column="version" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Phiên bản</SortableTableHeader>
            <SortableTableHeader column="status" sortBy={sortBy} sortOrder={sortOrder} showIndicator={hasUserSorted} onSort={changeSort}>Trạng thái</SortableTableHeader>
          </tr></thead>
          <tbody>{items.length === 0 ? <EmptyTableRow colSpan={5} message="Không tìm thấy biểu mẫu phù hợp." /> : items.map((item) => <tr className="form-builder-row" key={item.id}>
            <td><button className="master-code-link" type="button" onClick={() => onOpen(item.id)}>{item.code}</button></td>
            <td><div className="form-builder-catalog-title"><strong>{item.name}</strong></div></td>
            <td><span className="form-builder-group-pill">{item.group?.name ?? 'Chưa phân nhóm'}</span></td>
            <td><span className="form-builder-version-text">v{item.version}</span></td>
            <td><DefinitionStatusBadge status={item.status} /></td>
          </tr>)}</tbody>
        </DataTable>
        <TablePagination currentPage={page} totalPages={totalPages} onPrevious={() => { setIsLoading(true); setPage((value) => Math.max(1, value - 1)) }} onNext={() => { setIsLoading(true); setPage((value) => Math.min(totalPages, value + 1)) }} onPageChange={(value) => { setIsLoading(true); setPage(value) }} rangeLabel={`${rangeStart}–${rangeEnd} trên ${total} biểu mẫu`} pageSize={limit} pageSizes={pageSizes} onPageSizeChange={(value) => { setLimit(value); setPage(1); setIsLoading(true) }} />
      </>}
    </SurfaceCard>
  </>
}
