import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Search } from 'lucide-react'
import { getAvailableForms } from '../../services/requests.service'
import type { AvailableFormDefinition } from '../../types/workflow'
import { normalizeSearchText } from '../../utils/formatters'
import { EmptyState, ErrorState, LoadingState } from '../DataStates'

interface RequestCreateModalProps {
  isOpen: boolean
  initialFormId?: string
  initialSearch?: string
  onClose: () => void
  onSelectForm: (formId: string) => void
}

interface RequestFormGroupTab {
  id: string
  name: string
  sortOrder: number
  count: number
}

const allGroupsId = 'ALL'
const ungroupedId = 'UNGROUPED'

function buildGroupTabs(items: readonly AvailableFormDefinition[]): RequestFormGroupTab[] {
  const byId = new Map<string, RequestFormGroupTab>()
  for (const form of items) {
    const id = form.group?.id ?? ungroupedId
    const current = byId.get(id) ?? {
      id,
      name: form.group?.name ?? 'Khác',
      sortOrder: form.group?.sortOrder ?? 0,
      count: 0,
    }
    current.count += 1
    byId.set(id, current)
  }
  return [...byId.values()].sort((left, right) => {
    if (left.id === ungroupedId && right.id !== ungroupedId) return 1
    if (right.id === ungroupedId && left.id !== ungroupedId) return -1
    return left.sortOrder - right.sortOrder || left.name.localeCompare(right.name, 'vi')
  })
}

export function RequestCreateModal(props: RequestCreateModalProps) {
  if (!props.isOpen) return null
  return <RequestCreateModalContent key={`${props.initialFormId ?? ''}:${props.initialSearch ?? ''}`} {...props} />
}

function RequestCreateModalContent({
  initialFormId,
  initialSearch,
  onClose,
  onSelectForm,
}: RequestCreateModalProps) {
  const [forms, setForms] = useState<AvailableFormDefinition[]>([])
  const [search, setSearch] = useState(initialSearch ?? '')
  const [selectedGroupId, setSelectedGroupId] = useState<string>(allGroupsId)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let current = true
    void getAvailableForms()
      .then((items) => {
        if (!current) return
        setForms(items)
        setHasError(false)
      })
      .catch(() => {
        if (current) setHasError(true)
      })
      .finally(() => {
        if (current) setIsLoading(false)
      })
    return () => {
      current = false
    }
  }, [reloadVersion])

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      searchRef.current?.focus()
    })
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.cancelAnimationFrame(frameId)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  const groupTabs = useMemo(() => buildGroupTabs(forms), [forms])

  const normalizedQuery = normalizeSearchText(search.trim())
  const visibleForms = useMemo(() => {
    if (initialFormId && !normalizedQuery && selectedGroupId === allGroupsId) {
      const matched = forms.filter((form) => form.id === initialFormId)
      if (matched.length > 0) return matched
    }

    return forms.filter((form) => {
      const groupId = form.group?.id ?? ungroupedId
      if (selectedGroupId !== allGroupsId && groupId !== selectedGroupId) {
        return false
      }
      if (!normalizedQuery) return true
      return normalizeSearchText(
        `${form.name} ${form.description ?? ''} ${form.code} ${form.group?.name ?? 'Khác'}`,
      ).includes(normalizedQuery)
    })
  }, [forms, initialFormId, normalizedQuery, selectedGroupId])

  return createPortal(
    <div
      className="modal-backdrop request-create-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="modal-panel request-create-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-create-modal-title"
      >
        <header className="modal-header request-create-modal-header">
          <div className="request-create-modal-heading">
            <h2 id="request-create-modal-title">Tạo phiếu mới</h2>
            {!isLoading && !hasError && (
              <span className="request-create-modal-count">
                {visibleForms.length} biểu mẫu khả dụng
              </span>
            )}
          </div>
          <button
            className="icon-close"
            type="button"
            aria-label="Đóng"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="request-create-modal-controls">
          <label className="request-create-modal-search">
            <Search size={15} strokeWidth={2} aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              placeholder="Tìm nhanh biểu mẫu theo tên hoặc mô tả..."
              aria-label="Tìm nhanh biểu mẫu"
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                type="button"
                className="request-create-modal-search-clear"
                aria-label="Xóa tìm kiếm"
                onClick={() => {
                  setSearch('')
                  window.requestAnimationFrame(() => searchRef.current?.focus())
                }}
              >
                ×
              </button>
            )}
          </label>

          {!isLoading && !hasError && forms.length > 0 && groupTabs.length > 1 && (
            <div className="request-form-group-tabs request-create-modal-tabs" role="tablist" aria-label="Lọc theo nhóm biểu mẫu">
              <button
                type="button"
                role="tab"
                aria-selected={selectedGroupId === allGroupsId}
                className={selectedGroupId === allGroupsId ? 'is-active' : undefined}
                onClick={() => setSelectedGroupId(allGroupsId)}
              >
                Tất cả ({forms.length})
              </button>
              {groupTabs.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedGroupId === group.id}
                  className={selectedGroupId === group.id ? 'is-active' : undefined}
                  onClick={() => setSelectedGroupId(group.id)}
                >
                  {group.name} ({group.count})
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="request-create-modal-body">
          {isLoading ? (
            <LoadingState />
          ) : hasError ? (
            <ErrorState
              onRetry={() => {
                setIsLoading(true)
                setHasError(false)
                setReloadVersion((value) => value + 1)
              }}
            />
          ) : forms.length === 0 ? (
            <EmptyState
              title="Chưa có biểu mẫu khả dụng"
              description="Hiện chưa có gói biểu mẫu và quy trình nào đang được phát hành trong phạm vi của bạn."
            />
          ) : visibleForms.length === 0 ? (
            <EmptyState
              title="Không tìm thấy biểu mẫu"
              description="Thử lại với từ khóa khác hoặc chọn nhóm biểu mẫu khác."
            />
          ) : (
            <div className="request-create-modal-grid">
              {visibleForms.map((form) => (
                <button
                  key={form.id}
                  type="button"
                  className="request-create-form-card"
                  onClick={() => {
                    onClose()
                    onSelectForm(form.id)
                  }}
                >
                  <span className="request-form-symbol" aria-hidden="true">
                    {form.icon || form.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="request-create-form-card-copy">
                    <span className="request-create-form-card-top">
                      <strong>{form.name}</strong>
                      <ArrowRight size={14} className="request-create-form-card-arrow" aria-hidden="true" />
                    </span>
                    <small>{form.description || 'Biểu mẫu yêu cầu nội bộ.'}</small>
                    <span className="request-create-form-group-tag">
                      {form.group?.name ?? 'Khác'}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>,
    document.body,
  )
}
