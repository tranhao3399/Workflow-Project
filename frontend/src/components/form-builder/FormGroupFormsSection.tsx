import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { listFormGroupForms, type FormGroupMember } from '../../services/form-definitions.service'
import type { PaginatedResponse } from '../../types/workflow'
import { DefinitionStatusBadge } from '../StatusBadge'
import { DataTable, EmptyTableRow } from '../ui/DataTable'
import { SurfaceCard } from '../ui/SurfaceCard'
import { TablePagination } from '../ui/TablePagination'

interface FormGroupFormsSectionProps {
  groupId: string
  onOpen: (id: string) => void
}

export function FormGroupFormsSection({ groupId, onOpen }: FormGroupFormsSectionProps) {
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(10)
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<PaginatedResponse<FormGroupMember> | null>(null)
  const [hasError, setHasError] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isCollapsed, setIsCollapsed] = useState(false)

  useEffect(() => {
    let cancelled = false
    // Synchronize the table with the requested server page.
    // oxlint-disable-next-line react/set-state-in-effect
    setIsLoading(true)
    setHasError(false)
    void listFormGroupForms(groupId, { page, limit }).then((response) => {
      if (cancelled) return
      const lastPage = Math.max(1, response.pagination.totalPages)
      if (page > lastPage) {
        setPage(lastPage)
        return
      }
      setResult(response)
      setIsLoading(false)
    }).catch(() => {
      if (cancelled) return
      setHasError(true)
      setIsLoading(false)
    })
    return () => { cancelled = true }
  }, [groupId, page, limit, retry])

  const total = result?.pagination.total
  const from = total ? (page - 1) * limit + 1 : 0
  const to = total ? Math.min(page * limit, total) : 0

  return (
    <section className="form-group-members" aria-labelledby="form-group-members-heading">
      <SurfaceCard className="department-employee-card">
        <div className={`department-employee-heading${isCollapsed ? ' is-collapsed' : ''}`}>
          <div>
            <h2 id="form-group-members-heading">Biểu mẫu thuộc nhóm</h2>
            {!isLoading && !hasError && total !== undefined && <span>{total} biểu mẫu</span>}
          </div>
          <button
            className="department-card-toggle"
            type="button"
            aria-expanded={!isCollapsed}
            aria-controls="form-group-members-list"
            onClick={() => setIsCollapsed((value) => !value)}
          >
            {isCollapsed ? 'Mở rộng' : 'Thu gọn'}
            {isCollapsed ? <ChevronDown size={15} strokeWidth={1.8} aria-hidden="true" /> : <ChevronUp size={15} strokeWidth={1.8} aria-hidden="true" />}
          </button>
        </div>
        <div id="form-group-members-list" hidden={isCollapsed}>
        {isLoading ? (
          <p className="department-employee-state" role="status">Đang tải danh sách biểu mẫu...</p>
        ) : hasError ? (
          <div className="department-employee-state department-employee-error" role="alert">
            <span>Không thể tải danh sách biểu mẫu.</span>
            <button className="secondary-button compact-button" type="button" onClick={() => setRetry((value) => value + 1)}>Thử lại</button>
          </div>
        ) : (
          <>
            <DataTable className="department-employee-table form-group-members-table">
              <thead><tr><th scope="col">Mã biểu mẫu</th><th scope="col">Tên biểu mẫu</th><th scope="col">Trạng thái</th></tr></thead>
              <tbody>
                {result?.data.length ? result.data.map((item) => (
                  <tr key={item.id} className="form-builder-row" onClick={() => onOpen(item.id)}>
                    <td><button className="master-code-link" type="button" title={`Mở phiên bản mới nhất (v${item.version})`} onClick={(event) => { event.stopPropagation(); onOpen(item.id) }}>{item.code}</button></td>
                    <td><strong>{item.name}</strong></td>
                    <td><DefinitionStatusBadge status={item.status} /></td>
                  </tr>
                )) : <EmptyTableRow colSpan={3} message="Nhóm này chưa có biểu mẫu." />}
              </tbody>
            </DataTable>
            {Boolean(total) && <TablePagination
              currentPage={page}
              totalPages={result?.pagination.totalPages ?? 0}
              onPrevious={() => setPage((value) => value - 1)}
              onNext={() => setPage((value) => value + 1)}
              onPageChange={setPage}
              rangeLabel={`${from}–${to} trên ${total} biểu mẫu`}
              pageSize={limit}
              pageSizes={[10, 20, 50]}
              onPageSizeChange={(value) => { setLimit(value); setPage(1) }}
            />}
          </>
        )}
        </div>
      </SurfaceCard>
    </section>
  )
}
