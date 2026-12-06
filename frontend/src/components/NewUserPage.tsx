import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { createUser, getUserEmployeeOptions } from '../services/administration.service'
import type { UserFormValues } from '../types/administration'
import { getReferenceData } from '../services/reference-data.service'
import type { RoleOption } from '../types/reference-data'
import type { UserEmployeeOption } from '../services/administration.service'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { DataTable } from './ui/DataTable'
import { SurfaceCard } from './ui/SurfaceCard'
import { FilterSelect } from './ui/FilterSelect'
import { EmployeeLinkSelect } from './users/EmployeeLinkSelect'
import { passwordPolicyError } from '../utils/password-policy'
import { ApiError } from '../services/api-client'

interface NewUserPageProps { onBack: () => void; onCreated: () => void; initialEmployeeId?: string }
const emptyForm: UserFormValues = { employeeId: '', email: '', roleIds: [], isActive: true }
interface NewUserFieldErrors { employeeId?: string; email?: string; password?: string; roleIds?: string }

function emailErrorMessage(email: string): string | undefined {
  if (!email.trim()) return 'Email là bắt buộc.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Email không hợp lệ.'
  return undefined
}

function passwordErrorMessage(password: string): string | undefined {
  if (!password) return 'Mật khẩu là bắt buộc.'
  return passwordPolicyError(password)
}

export function NewUserPage({ onBack, onCreated, initialEmployeeId }: NewUserPageProps) {
  const [form, setForm] = useState<UserFormValues>({ ...emptyForm, employeeId: initialEmployeeId ?? '' })
  const [employees, setEmployees] = useState<UserEmployeeOption[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<NewUserFieldErrors>({})
  const [emailConflict, setEmailConflict] = useState('')
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false)
  const [roles, setRoles] = useState<RoleOption[]>([])
  const [temporaryPassword, setTemporaryPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isRoleDialogOpen, setIsRoleDialogOpen] = useState(false)
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([])
  const [roleIdsToRemove, setRoleIdsToRemove] = useState<string[]>([])
  const selectAllRolesRef = useRef<HTMLInputElement>(null)
  const emailInputRef = useRef<HTMLInputElement>(null)
  const passwordInputRef = useRef<HTMLInputElement>(null)
  const addRoleButtonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    void getUserEmployeeOptions({ availableOnly: true, includeEmployeeId: initialEmployeeId })
      .then((employeeOptions) => {
        setEmployees(employeeOptions)
        if (!initialEmployeeId) return
        const initialEmployee = employeeOptions.find((employee) => employee.id === initialEmployeeId)
        if (initialEmployee) setForm((current) => ({ ...current, email: initialEmployee.workEmail }))
      })
      .catch(() => setError('Không thể tải danh sách nhân viên.'))
      .finally(() => setIsLoading(false))
  }, [initialEmployeeId])
  useEffect(() => { void getReferenceData().then((result) => setRoles(result.data.roles)) }, [])
  useEffect(() => {
    if (!isLoading && initialEmployeeId) passwordInputRef.current?.focus()
  }, [initialEmployeeId, isLoading])
  const initialEmployeeEmail = useMemo(() => employees.find((employee) => employee.id === initialEmployeeId)?.workEmail ?? '', [employees, initialEmployeeId])
  const isDirty = useMemo(() => form.employeeId !== (initialEmployeeId ?? '') || form.email !== initialEmployeeEmail || temporaryPassword !== '' || form.roleIds.length > 0 || !form.isActive, [form, initialEmployeeEmail, initialEmployeeId, temporaryPassword])
  const selectedEmployee = useMemo(() => employees.find((employee) => employee.id === form.employeeId) ?? null, [employees, form.employeeId])
  const activeRoles = useMemo(() => roles.flatMap((role) => {
    const id = role.id ?? role._id
    return id && role.isActive ? [{ id, key: role.key, name: role.name }] : []
  }), [roles])
  const assignedRoles = useMemo(() => activeRoles.filter((role) => form.roleIds.includes(role.id)), [activeRoles, form.roleIds])
  const availableRoles = useMemo(() => activeRoles.filter((role) => !form.roleIds.includes(role.id)), [activeRoles, form.roleIds])
  const allRolesSelected = assignedRoles.length > 0 && assignedRoles.every((role) => roleIdsToRemove.includes(role.id))
  const someRolesSelected = assignedRoles.some((role) => roleIdsToRemove.includes(role.id))

  useEffect(() => {
    if (selectAllRolesRef.current) selectAllRolesRef.current.indeterminate = someRolesSelected && !allRolesSelected
  }, [allRolesSelected, someRolesSelected])

  function applyRoles() {
    setForm((current) => ({ ...current, roleIds: [...new Set([...current.roleIds, ...selectedRoleIds])] }))
    setFieldErrors((current) => ({ ...current, roleIds: undefined }))
    setSelectedRoleIds([])
    setIsRoleDialogOpen(false)
  }
  function removeSelectedRoles() {
    setForm((current) => ({ ...current, roleIds: current.roleIds.filter((roleId) => !roleIdsToRemove.includes(roleId)) }))
    setRoleIdsToRemove([])
  }
  function toggleAssignedRole(roleId: string) {
    if (isSaving) return
    setRoleIdsToRemove((current) => (current.includes(roleId) ? current.filter((id) => id !== roleId) : [...current, roleId]))
  }
  function toggleDialogRole(roleId: string) {
    if (isSaving) return
    setSelectedRoleIds((current) => (current.includes(roleId) ? current.filter((id) => id !== roleId) : [...current, roleId]))
  }
  function requestBack() { if (isDirty) setShowDiscardConfirm(true); else onBack() }
  function selectEmployee(employeeId: string) {
    const currentEmployee = employees.find((employee) => employee.id === form.employeeId)
    const nextEmployee = employees.find((employee) => employee.id === employeeId)
    setEmailConflict('')
    setFieldErrors((current) => ({ ...current, email: undefined }))
    setForm((current) => ({
      ...current,
      employeeId,
      email: nextEmployee?.workEmail
        ?? (currentEmployee?.workEmail === current.email ? '' : current.email),
    }))
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const nextFieldErrors: NewUserFieldErrors = {
      email: emailErrorMessage(form.email),
      password: passwordErrorMessage(temporaryPassword),
      roleIds: form.roleIds.length > 0 ? undefined : 'Vui lòng gán ít nhất một vai trò.',
    }
    setFieldErrors(nextFieldErrors)
    setError('')
    if (Object.values(nextFieldErrors).some(Boolean)) {
      window.requestAnimationFrame(() => {
        const target = nextFieldErrors.email
          ? emailInputRef.current
          : nextFieldErrors.password
            ? passwordInputRef.current
            : addRoleButtonRef.current
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        target?.focus()
      })
      return
    }

    setIsSaving(true)
    try {
      await createUser({ ...form, email: form.email.trim().toLowerCase(), temporaryPassword })
      onCreated()
    } catch (reason) {
      if (reason instanceof ApiError && (reason.field === 'email' || reason.code === 'EMAIL_ALREADY_EXISTS')) {
        setEmailConflict(reason.message)
        return
      }
      setError(reason instanceof Error ? reason.message : 'Không thể tạo tài khoản.')
    } finally {
      setIsSaving(false)
    }
  }
  return <>
    <nav className="detail-breadcrumb" aria-label="Điều hướng tài khoản"><button className="breadcrumb-link" type="button" onClick={requestBack}>{initialEmployeeId ? 'Chi tiết nhân viên' : 'Tài khoản người dùng'}</button><span aria-hidden="true">/</span><strong>Tạo tài khoản</strong></nav>
    <section className="department-detail-summary">
      <div className="department-detail-summary-main"><h1>Tạo tài khoản</h1></div>
      <div className="department-detail-actions">
        <button className="secondary-button compact-button" type="button" onClick={requestBack} disabled={isSaving}>Hủy</button>
        <button className="primary-button compact-button" type="submit" form="new-user-form" disabled={isSaving || isLoading}>{isSaving ? 'Đang lưu...' : 'Lưu'}</button>
      </div>
    </section>

    {isLoading ? <SurfaceCard className="user-detail-section user-information-card"><p className="form-loading">Đang tải thông tin tạo tài khoản...</p></SurfaceCard> : <form id="new-user-form" onSubmit={(event) => void submit(event)} noValidate>
      <SurfaceCard className="user-detail-section user-information-card">
        <div className="user-section-heading"><h2>Thông tin tài khoản</h2></div>
        <div className="detail-facts user-detail-form user-information-grid new-user-information-grid is-editing">
          <label><span className="required-field-label">Email</span><input ref={emailInputRef} className={selectedEmployee ? 'readonly-field' : undefined} type="email" value={form.email} placeholder="VD: minhanh@nexasport.vn" onChange={(event) => { const email = event.target.value; setEmailConflict(''); setForm((current) => ({ ...current, email })); if (fieldErrors.email) setFieldErrors((current) => ({ ...current, email: emailErrorMessage(email) })) }} onBlur={() => setFieldErrors((current) => ({ ...current, email: emailErrorMessage(form.email) }))} autoComplete="email" aria-invalid={Boolean(emailConflict || fieldErrors.email)} readOnly={Boolean(selectedEmployee)} disabled={isSaving} />{(emailConflict || fieldErrors.email) && <small className="field-error" role="alert">{emailConflict || fieldErrors.email}</small>}</label>
          <div className="user-info-field"><span>Hồ sơ nhân viên</span><EmployeeLinkSelect employees={employees} value={form.employeeId} unlinkedLabel="Không liên kết nhân viên" ariaLabel="Chọn hồ sơ nhân viên" disabled={isSaving || Boolean(initialEmployeeId)} onChange={selectEmployee} /></div>
          <label className="new-user-password-field">
            <span className="required-field-label">Mật khẩu</span>
            <div className="password-input-control">
              <input
                ref={passwordInputRef}
                type={showPassword ? 'text' : 'password'}
                value={temporaryPassword}
                placeholder="Nhập mật khẩu ban đầu"
                onChange={(event) => {
                  const password = event.target.value
                  setTemporaryPassword(password)
                  if (fieldErrors.password) setFieldErrors((current) => ({ ...current, password: passwordErrorMessage(password) }))
                }}
                onBlur={() => setFieldErrors((current) => ({ ...current, password: passwordErrorMessage(temporaryPassword) }))}
                autoComplete="new-password"
                aria-invalid={Boolean(fieldErrors.password)}
                disabled={isSaving}
              />
              <button
                className="password-visibility-button"
                type="button"
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((shown) => !shown)}
                disabled={isSaving}
              >
                {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
              </button>
            </div>
            {fieldErrors.password && <small className="field-error" role="alert">{fieldErrors.password}</small>}
          </label>
          <div className="detail-status"><span>Trạng thái</span><FilterSelect ariaLabel="Trạng thái tài khoản" value={String(form.isActive)} options={[{ value: 'true', label: 'Hoạt động' }, { value: 'false', label: 'Ngưng hoạt động' }]} onChange={(value) => setForm((current) => ({ ...current, isActive: value === 'true' }))} disabled={isSaving} /></div>
        </div>
        {error && <p className="field-error new-user-form-error" role="alert">{error}</p>}
      </SurfaceCard>

      <SurfaceCard className="user-detail-section user-roles-card">
        <div className="user-section-heading user-roles-heading"><h2>Vai trò</h2><div><button ref={addRoleButtonRef} className="secondary-button compact-button user-add-role-button" type="button" disabled={isSaving || availableRoles.length === 0} onClick={() => { setSelectedRoleIds([]); setIsRoleDialogOpen(true) }}>+ Gán vai trò</button>{roleIdsToRemove.length > 0 && <button className="danger-button compact-button" type="button" disabled={isSaving} onClick={removeSelectedRoles}>Gỡ ({roleIdsToRemove.length})</button>}</div></div>
        {fieldErrors.roleIds && <p className="field-error new-user-role-error" role="alert">{fieldErrors.roleIds}</p>}
        {assignedRoles.length === 0 ? <p className="department-position-empty">Chưa có vai trò nào được gán cho tài khoản này.</p> : <DataTable className="admin-table user-roles-table">
          <thead><tr><th className="user-role-selection"><input ref={selectAllRolesRef} type="checkbox" aria-label="Chọn tất cả vai trò đã gán" checked={allRolesSelected} disabled={isSaving} onChange={() => setRoleIdsToRemove(allRolesSelected ? [] : assignedRoles.map((role) => role.id))} /></th><th className="user-role-number">#</th><th>Mã vai trò</th><th>Tên vai trò</th></tr></thead>
        <tbody>{assignedRoles.map((role, index) => <tr className={roleIdsToRemove.includes(role.id) ? 'is-selected' : ''} key={role.id} onClick={() => toggleAssignedRole(role.id)}><td className="user-role-selection" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`Chọn ${role.name}`} checked={roleIdsToRemove.includes(role.id)} disabled={isSaving} onChange={() => toggleAssignedRole(role.id)} /></td><td className="user-role-number">{index + 1}</td><td className="user-role-code">{role.key}</td><td className="user-role-name"><strong>{role.name}</strong></td></tr>)}</tbody>
        </DataTable>}
      </SurfaceCard>
    </form>}

    {isRoleDialogOpen && <div className="modal-backdrop department-job-title-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !isSaving) setIsRoleDialogOpen(false) }}><section className="modal-panel department-job-title-modal" role="dialog" aria-modal="true" aria-labelledby="new-user-role-dialog-title"><header className="modal-header"><div><h2 id="new-user-role-dialog-title">Gán vai trò</h2></div><button className="icon-button" type="button" aria-label="Đóng hộp thoại" onClick={() => setIsRoleDialogOpen(false)} disabled={isSaving}>×</button></header><div className="department-job-title-modal-content">{availableRoles.length === 0 ? <p className="department-job-title-modal-empty">Tất cả vai trò hoạt động đã được gán cho tài khoản này.</p> : <DataTable className="department-job-title-selection-table user-role-selection-table"><thead><tr><th><input type="checkbox" aria-label="Chọn tất cả vai trò" checked={availableRoles.length > 0 && availableRoles.every((role) => selectedRoleIds.includes(role.id))} onChange={() => setSelectedRoleIds(availableRoles.every((role) => selectedRoleIds.includes(role.id)) ? [] : availableRoles.map((role) => role.id))} disabled={isSaving} /></th><th>Mã vai trò</th><th>Tên vai trò</th></tr></thead><tbody>{availableRoles.map((role) => <tr className={selectedRoleIds.includes(role.id) ? 'is-selected' : ''} key={role.id} onClick={() => toggleDialogRole(role.id)}><td onClick={(event) => event.stopPropagation()}><input type="checkbox" checked={selectedRoleIds.includes(role.id)} aria-label={`Chọn ${role.name}`} onChange={() => toggleDialogRole(role.id)} disabled={isSaving} /></td><td className="user-role-code"><span>{role.key}</span></td><td className="user-role-name"><strong>{role.name}</strong></td></tr>)}</tbody></DataTable>}</div><footer className="modal-actions"><button className="secondary-button" type="button" onClick={() => setIsRoleDialogOpen(false)} disabled={isSaving}>Hủy</button><button className="primary-button" type="button" onClick={applyRoles} disabled={selectedRoleIds.length === 0 || isSaving}>Áp dụng{selectedRoleIds.length ? ` (${selectedRoleIds.length})` : ''}</button></footer></section></div>}

      {showDiscardConfirm && <ConfirmDialog title="Chưa lưu thay đổi" description="Thông tin tài khoản đang nhập chưa được lưu. Bạn có chắc chắn muốn rời khỏi trang?" confirmLabel="Rời khỏi trang" variant="discard-changes" onCancel={() => setShowDiscardConfirm(false)} onConfirm={onBack} />}
  </>
}
