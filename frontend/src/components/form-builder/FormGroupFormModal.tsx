import { useRef, useState } from 'react'
import { ApiError } from '../../services/api-client'
import { createFormGroup, deleteFormGroup, updateFormGroup } from '../../services/form-definitions.service'
import type { FormGroup } from '../../types/workflow'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { FilterSelect } from '../ui/FilterSelect'
import { UppercaseCodeInput } from '../ui/UppercaseCodeInput'

interface FormGroupFormModalProps {
  group?: FormGroup | null
  canUpdate?: boolean
  canDelete?: boolean
  onClose: () => void
  onSaved: (group: FormGroup, mode: 'CREATE' | 'EDIT') => void | Promise<void>
  onDeleted?: (groupId: string) => void | Promise<void>
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

interface GroupDraft {
  code: string
  name: string
  description: string
  isActive: boolean
}

function createInitialDraft(group?: FormGroup | null): GroupDraft {
  if (!group) {
    return { code: '', name: '', description: '', isActive: true }
  }
  return {
    code: group.code,
    name: group.name,
    description: group.description ?? '',
    isActive: group.isActive,
  }
}

function validateGroupDraft(draft: GroupDraft, isEditing: boolean): Partial<Record<'code' | 'name', string>> {
  const errors: Partial<Record<'code' | 'name', string>> = {}
  if (!isEditing) {
    const trimmedCode = draft.code.trim().toUpperCase()
    if (!trimmedCode) errors.code = 'Mã nhóm biểu mẫu là bắt buộc.'
    else if (!/^[A-Z][A-Z0-9_]*$/.test(trimmedCode)) errors.code = 'Mã chỉ gồm A-Z, 0-9, gạch dưới và bắt đầu bằng chữ cái.'
    else if (trimmedCode.length > 80) errors.code = 'Mã nhóm biểu mẫu không được vượt quá 80 ký tự.'
  }
  const trimmedName = draft.name.trim()
  if (!trimmedName) errors.name = 'Tên nhóm biểu mẫu là bắt buộc.'
  else if (trimmedName.length > 160) errors.name = 'Tên nhóm biểu mẫu không được vượt quá 160 ký tự.'
  return errors
}

export function FormGroupFormModal({
  group = null,
  canUpdate = true,
  canDelete = false,
  onClose,
  onSaved,
  onDeleted,
  onNotify,
}: FormGroupFormModalProps) {
  const isEditing = Boolean(group)
  const hasAssignedForms = Boolean(group && group.formCount > 0)
  const isEditable = !isEditing || (canUpdate && !hasAssignedForms)
  const [draft, setDraft] = useState<GroupDraft>(() => createInitialDraft(group))
  const [errors, setErrors] = useState<Partial<Record<'code' | 'name', string>>>({})
  const [touched, setTouched] = useState<Partial<Record<'code' | 'name', boolean>>>({})
  const [isSaving, setIsSaving] = useState(false)
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const codeInputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const isBusy = isSaving || isDeleting

  async function save() {
    if (!isEditable) return
    const nextErrors = validateGroupDraft(draft, isEditing)
    setTouched({ code: true, name: true })
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors)
      window.requestAnimationFrame(() => {
        const target = nextErrors.code ? codeInputRef.current : nameInputRef.current
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        target?.focus()
      })
      return
    }
    setIsSaving(true)
    setErrors({})
    try {
      const payload = {
        name: draft.name.trim(),
        description: draft.description.trim(),
        isActive: draft.isActive,
      }
      if (group) {
        const updated = await updateFormGroup(group.id, payload)
        onNotify('Đã cập nhật nhóm biểu mẫu.')
        await onSaved(updated, 'EDIT')
      } else {
        const created = await createFormGroup({ code: draft.code.trim().toUpperCase(), ...payload })
        onNotify('Đã tạo nhóm biểu mẫu.')
        await onSaved(created, 'CREATE')
      }
    } catch (error) {
      if (error instanceof ApiError && (error.field === 'code' || error.field === 'name')) {
        setErrors({ [error.field]: error.message })
      } else {
        onNotify(error instanceof Error ? error.message : 'Không thể lưu nhóm biểu mẫu.', 'error')
      }
    } finally {
      setIsSaving(false)
    }
  }

  async function remove() {
    if (!group) return
    setIsDeleting(true)
    try {
      await deleteFormGroup(group.id)
      onNotify('Đã xóa nhóm biểu mẫu.')
      setIsConfirmingDelete(false)
      await onDeleted?.(group.id)
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể xóa nhóm biểu mẫu.', 'error')
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <>
      <div
        className="modal-backdrop form-group-manager-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !isBusy) onClose()
        }}
      >
        <section className="modal-panel form-group-modal" role="dialog" aria-modal="true" aria-labelledby="form-group-modal-title">
          <header className="modal-header">
            <div>
              <h2 id="form-group-modal-title">
                {group
                ? isEditable
                  ? `Chỉnh sửa nhóm: ${group.name}`
                  : `Chi tiết nhóm: ${group.name}`
                : 'Tạo nhóm biểu mẫu mới'}
              </h2>
            </div>
            <button className="icon-close" type="button" aria-label="Đóng" onClick={onClose} disabled={isBusy}>×</button>
          </header>
          <div className="form-group-editor">
            {hasAssignedForms && (
              <div className="form-builder-readonly-notice form-group-locked-notice" role="status">
                Nhóm này đang có {group?.formCount} biểu mẫu nên không thể chỉnh sửa hoặc xóa.
              </div>
            )}
            <div className="form-group-editor-grid">
              <label>
                <span className="required-field-label">Mã nhóm</span>
                <UppercaseCodeInput
                  ref={codeInputRef}
                  value={draft.code}
                  disabled={isEditing || isBusy}
                  maxLength={80}
                  placeholder="VD: IT_SUPPORT"
                  aria-invalid={Boolean(errors.code)}
                  onValueChange={(value) => {
                    const nextDraft = { ...draft, code: value }
                    setDraft(nextDraft)
                    if (touched.code || errors.code) {
                      setErrors((current) => ({ ...current, code: validateGroupDraft(nextDraft, isEditing).code }))
                    }
                  }}
                  onBlur={() => {
                    if (isEditing) return
                    setTouched((current) => ({ ...current, code: true }))
                    setErrors((current) => ({ ...current, code: validateGroupDraft(draft, isEditing).code }))
                  }}
                />
                {errors.code && <small className="field-error">{errors.code}</small>}
              </label>
              <label>
                <span className="required-field-label">Tên nhóm</span>
                <input
                  ref={nameInputRef}
                  value={draft.name}
                  disabled={!isEditable || isBusy}
                  maxLength={160}
                  placeholder="VD: Hỗ trợ CNTT"
                  aria-invalid={Boolean(errors.name)}
                  onChange={(event) => {
                    const value = event.target.value
                    const nextDraft = { ...draft, name: value }
                    setDraft(nextDraft)
                    if (touched.name || errors.name) {
                      setErrors((current) => ({ ...current, name: validateGroupDraft(nextDraft, isEditing).name }))
                    }
                  }}
                  onBlur={() => {
                    if (!isEditable) return
                    setTouched((current) => ({ ...current, name: true }))
                    setErrors((current) => ({ ...current, name: validateGroupDraft(draft, isEditing).name }))
                  }}
                />
                {errors.name && <small className="field-error">{errors.name}</small>}
              </label>
              <label className="form-group-description-field">
                <span>Mô tả</span>
                <textarea
                  value={draft.description}
                  disabled={!isEditable || isBusy}
                  maxLength={1000}
                  rows={3}
                  placeholder="Mô tả ngắn mục đích sử dụng của nhóm biểu mẫu..."
                  onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
                />
              </label>
              {isEditing && (
                <div className="form-group-active-field">
                  <span>Trạng thái</span>
                  <FilterSelect
                    ariaLabel="Trạng thái nhóm biểu mẫu"
                    value={draft.isActive ? 'ACTIVE' : 'INACTIVE'}
                    disabled={!isEditable || isBusy}
                    menuPortal
                    menuPlacement="auto"
                    options={[
                      { value: 'ACTIVE', label: 'Hoạt động' },
                      { value: 'INACTIVE', label: 'Ngưng hoạt động' },
                    ]}
                    onChange={(value) => setDraft((current) => ({ ...current, isActive: value === 'ACTIVE' }))}
                  />
                </div>
              )}
            </div>
            <div className="modal-actions form-group-modal-actions">
              {group && canDelete && (
                <button
                  className="danger-outline-button form-group-delete-button"
                  type="button"
                  disabled={isBusy || group.formCount > 0}
                  title={group.formCount > 0 ? 'Không thể xóa nhóm đang có biểu mẫu' : undefined}
                  onClick={() => setIsConfirmingDelete(true)}
                >
                  Xóa
                </button>
              )}
              <button className="secondary-button" type="button" disabled={isBusy} onClick={onClose}>
                {isEditable ? 'Hủy' : 'Đóng'}
              </button>
              {isEditable && (
                <button className="primary-button" type="button" disabled={isBusy} onClick={() => void save()}>
                  {isSaving ? 'Đang lưu...' : 'Lưu'}
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      {group && isConfirmingDelete && (
        <ConfirmDialog
          title="Xóa nhóm biểu mẫu"
          description={`Bạn có chắc chắn muốn xóa nhóm ${group.name}?`}
          confirmLabel="Xóa"
          tone="danger"
          onCancel={() => setIsConfirmingDelete(false)}
          onConfirm={() => void remove()}
          isConfirming={isDeleting}
          confirmingLabel="Đang xóa..."
          compact
        />
      )}
    </>
  )
}
