import { ArrowUpRight, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuditHistory } from '../hooks/useAuditHistory'
import { AuditHistoryFeedback } from './ui/AuditHistoryFeedback'
import { getActiveUserRoles, getUserActivity, getUserById, getUserEmployeeOptions, updateUser, type UserEmployeeOption, type UserRoleOption } from '../services/administration.service'
import { resolveApiAssetUrl } from '../services/api-client'
import type { User, UserActivityLog, UserFormValues } from '../types/administration'
import { auditChangeDetails, auditValue, formatAuditSentence } from '../utils/audit-display'
import { formatDateTime, formatRole } from '../utils/formatters'
import { ActiveStatusBadge } from './ui/MasterDataStatusBadge'
import { EmptyState, ErrorState, LoadingState } from './DataStates'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { DataTable } from './ui/DataTable'
import { FilterSelect } from './ui/FilterSelect'
import { SurfaceCard } from './ui/SurfaceCard'
import { EmployeeLinkSelect } from './users/EmployeeLinkSelect'
import { UserPasswordResetDialog } from './users/UserPasswordResetDialog'

interface UserDetailPageProps {
  userId: string
  currentUserId: string
  onBack: () => void
  onOpenEmployee: (employeeId: string) => void
  canResetPassword: boolean
  canUpdateUser: boolean
  canViewRoles: boolean
  canViewEmployees: boolean
  canViewAuditLogs: boolean
}

type PendingConfirmation = 'INACTIVE' | null

function toForm(user: User): UserFormValues {
  return { employeeId: user.employeeId ?? '', email: user.email, roleIds: user.roleIds ?? [], isActive: user.isActive }
}

function initial(value: string): string {
  return value.trim().charAt(0).toUpperCase() || 'T'
}

function emailValidationMessage(email: string): string {
  if (!email.trim()) return 'Email là bắt buộc.'
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) return 'Email không hợp lệ.'
  return ''
}

function userChangeDetails(log: UserActivityLog, roleNameByKey: ReadonlyMap<string, string>): string[] {
  const details = auditChangeDetails(log.changes, [
    { key: 'email', label: 'Email' },
    { key: 'employeeCode', label: 'Mã nhân viên' },
    { key: 'isActive', label: 'Trạng thái', format: (value) => value === true ? 'Hoạt động' : value === false ? 'Ngưng hoạt động' : auditValue(value) },
    { key: 'roles', label: 'Vai trò', format: (value) => auditListValue(value, roleNameByKey) },
  ])
  if (log.changes && 'references' in log.changes) return details
  const action = log.action.trim().toUpperCase()
  if (action === 'USER.ROLES_ADDED') {
    const roles = auditListValue(log.changes?.after?.roles, roleNameByKey)
    if (roles !== 'Chưa cập nhật') details.push(`Vai trò được thêm: ${roles}`)
  }
  if (action === 'USER.ROLES_REMOVED') {
    const roles = auditListValue(log.changes?.before?.roles, roleNameByKey)
    if (roles !== 'Chưa cập nhật') details.push(`Vai trò được gỡ: ${roles}`)
  }
  if (action === 'USER.EMPLOYEE_LINKED') {
    const employeeCode = auditValue(log.changes?.after?.employeeCode)
    if (employeeCode !== 'Chưa cập nhật') details.push(`Nhân viên được liên kết: ${employeeCode}`)
  }
  if (action === 'USER.EMPLOYEE_UNLINKED') {
    const employeeCode = auditValue(log.changes?.before?.employeeCode)
    if (employeeCode !== 'Chưa cập nhật') details.push(`Nhân viên được gỡ liên kết: ${employeeCode}`)
  }
  return details
}

function auditListValue(value: unknown, roleNameByKey?: ReadonlyMap<string, string>): string {
  if (!Array.isArray(value) || value.length === 0) return auditValue(value)
  return value
    .map((item) => {
      const raw = String(item)
      return roleNameByKey?.get(raw) ?? formatRole(raw)
    })
    .join(', ')
}

export function UserDetailPage({
  userId,
  currentUserId,
  onBack,
  onOpenEmployee,
  canResetPassword,
  canUpdateUser,
  canViewRoles,
  canViewEmployees,
  canViewAuditLogs,
}: UserDetailPageProps) {
  const [user, setUser] = useState<User | null>(null)
  const [employees, setEmployees] = useState<UserEmployeeOption[]>([])
  const [roles, setRoles] = useState<UserRoleOption[]>([])
  const canRequestHistory = currentUserId === userId || canViewAuditLogs
  const { logs: activity, isLoading: auditLoading, error: auditError, forbidden: auditForbidden, reload: reloadAudit } = useAuditHistory(canRequestHistory ? userId : undefined, getUserActivity)
  const [visibleLogs, setVisibleLogs] = useState(5)
  const [form, setForm] = useState<UserFormValues | null>(null)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [hasError, setHasError] = useState(false)
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false)
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation>(null)
  const [isRoleDialogOpen, setIsRoleDialogOpen] = useState(false)
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([])
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false)
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = useState(false)
  const [toast, setToast] = useState<{ message: string; isError: boolean } | null>(null)
  const [emailError, setEmailError] = useState('')
  const emailInputRef = useRef<HTMLInputElement>(null)
  const actionMenuRef = useRef<HTMLDivElement>(null)

  async function load() {
    setIsLoading(true)
    try {
      const account = await getUserById(userId)
      const [employeeItems, activeRoles] = await Promise.all([
        canUpdateUser ? getUserEmployeeOptions().catch(() => []) : Promise.resolve([]),
        canViewRoles ? getActiveUserRoles().catch(() => []) : Promise.resolve([]),
      ])
      setUser(account)
      setEmployees(employeeItems)
      setRoles(activeRoles)
      setVisibleLogs(5)
      setForm(account ? toForm(account) : null)
      setEmailError('')
      setAvatarFailed(false)
      setIsEditing(false)
      setHasError(false)
    } catch {
      setHasError(true)
    } finally {
      setIsLoading(false)
    }
  }

  // Reload detail state when the route identity changes.
  // oxlint-disable-next-line react/set-state-in-effect react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [userId])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (!isActionMenuOpen) return
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!actionMenuRef.current?.contains(event.target as Node)) setIsActionMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsActionMenuOpen(false)
    }
    document.addEventListener('mousedown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [isActionMenuOpen])
  const isDirty = useMemo(() => Boolean(user && form && (
    user.email !== form.email
    || (user.employeeId ?? '') !== form.employeeId
    || user.isActive !== form.isActive
    || (user.roleIds ?? []).length !== form.roleIds.length
    || (user.roleIds ?? []).some((roleId, index) => roleId !== form.roleIds[index])
  )), [form, user])
  const linkedEmployee = useMemo<UserEmployeeOption | null>(() => {
    if (!user?.employeeId) return null
    const fromOptions = employees.find((employee) => employee.id === user.employeeId)
    if (fromOptions) return fromOptions
    if (user.employeeCode) {
      return {
        id: user.employeeId,
        employeeCode: user.employeeCode,
        fullName: user.fullName,
        workEmail: user.email,
        department: user.department,
        isActive: user.isActive,
      }
    }
    return null
  }, [employees, user])
  const assignedRoles = useMemo(() => {
    if (!user) return []
    const assignedIds = new Set(isEditing ? form?.roleIds ?? [] : user.roleIds ?? [])
    if (roles.length > 0) {
      return roles.filter((role) => assignedIds.size > 0 ? assignedIds.has(role.id) : (user.roles ?? [user.role]).includes(role.key))
    }
    return (user.roles ?? [user.role]).map((roleKey) => ({
      id: roleKey,
      key: roleKey,
      name: formatRole(roleKey),
      isActive: true,
    }))
  }, [form?.roleIds, isEditing, roles, user])
  const availableRoles = useMemo(() => roles.filter((role) => !assignedRoles.some((assigned) => assigned.id === role.id)), [assignedRoles, roles])
  const roleNameByKey = useMemo(() => new Map(roles.map((role) => [role.key, role.name])), [roles])
  const availableEmployees = useMemo(() => employees.filter((employee) => employee.isActive && (!employee.userId || employee.id === user?.employeeId)), [employees, user?.employeeId])
  const avatarSource = !avatarFailed && user?.avatarUrl ? resolveApiAssetUrl(user.avatarUrl) : null

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: isEditing && isDirty }))
    return () => { window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: false })) }
  }, [isDirty, isEditing])

  function cancelEditing() {
    if (!user) return
    setForm(toForm(user))
    setEmailError('')
    setSelectedRoleIds([])
    setIsRoleDialogOpen(false)
    setIsEditing(false)
  }

  function requestBack() {
    if (isEditing && isDirty) setShowLeaveConfirm(true)
    else onBack()
  }

  async function persistChanges() {
    if (!user || !form || !isEditing) return
    setIsSaving(true)
    try {
      const hasRoleChanges = (user.roleIds ?? []).length !== form.roleIds.length
        || (user.roleIds ?? []).some((roleId, index) => roleId !== form.roleIds[index])
      const hasAccountChanges = user.email !== form.email || user.isActive !== form.isActive || hasRoleChanges
      const { roleIds, ...accountValues } = form
      const currentEmployeeId = user.employeeId ?? ''
      const hasEmployeeChange = form.employeeId !== currentEmployeeId
      const updated = hasAccountChanges || hasEmployeeChange ? await updateUser(user.id, { ...accountValues,
        ...(hasRoleChanges ? { roleIds } : {}),
        employeeId: hasEmployeeChange ? form.employeeId || null : undefined,
      }) : user
      setUser(updated)
      setForm(toForm(updated))
      setIsEditing(false)
      setPendingConfirmation(null)
      setToast({ message: 'Đã lưu thay đổi tài khoản.', isError: false })
      const [employeeItems] = await Promise.all([
        canUpdateUser ? getUserEmployeeOptions().catch(() => employees) : Promise.resolve(employees),
        reloadAudit(),
      ])
      setEmployees(employeeItems)
      setVisibleLogs(5)
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : 'Không thể lưu thay đổi tài khoản.', isError: true })
    } finally {
      setIsSaving(false)
    }
  }

  function save() {
    if (!user || !form || !isEditing) return
    const nextEmailError = emailValidationMessage(form.email)
    if (nextEmailError) {
      setEmailError(nextEmailError)
      setToast({ message: 'Vui lòng nhập đầy đủ các thông tin bắt buộc.', isError: true })
      window.requestAnimationFrame(() => {
        emailInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        emailInputRef.current?.focus()
      })
      return
    }
    setEmailError('')
    if (!isDirty) return
    if (user.isActive && !form.isActive) { setPendingConfirmation('INACTIVE'); return }
    void persistChanges()
  }

  function applyRoles() {
    if (!form || selectedRoleIds.length === 0) return
    setForm({ ...form, roleIds: [...new Set([...form.roleIds, ...selectedRoleIds])] })
    setSelectedRoleIds([])
    setIsRoleDialogOpen(false)
  }

  function removeRole(roleId: string) {
    setForm((current) => current ? { ...current, roleIds: current.roleIds.filter((id) => id !== roleId) } : current)
  }

  function openPasswordDialog() {
    setIsActionMenuOpen(false)
    setIsPasswordDialogOpen(true)
  }

  function handlePasswordResetSuccess(updated: User) {
    setUser(updated)
    setForm(toForm(updated))
    setIsPasswordDialogOpen(false)
    setToast({ message: 'Đã đặt lại mật khẩu tài khoản.', isError: false })
    void reloadAudit()
    setVisibleLogs(5)
  }

  if (isLoading) return <LoadingState />
  if (hasError) return <ErrorState onRetry={() => void load()} />
  if (!user || !form) return <EmptyState title="Không tìm thấy tài khoản" description="Tài khoản này không còn trong dữ liệu hiện có." />

  const canEditAnyField = canUpdateUser
  const canEditRoles = isEditing && canUpdateUser
  const statusOptions = [{ value: 'true', label: 'Hoạt động' }, { value: 'false', label: 'Ngưng hoạt động' }]

  return <>
    <nav className="detail-breadcrumb" aria-label="Điều hướng tài khoản"><button className="breadcrumb-link" type="button" onClick={requestBack}>Tài khoản người dùng</button><span aria-hidden="true">/</span><strong>{user.email}</strong></nav>
    <section className="user-profile-header user-detail-header">
      <div className="user-profile-main">
        {avatarSource ? <img className="profile-avatar" src={avatarSource} alt={`Ảnh đại diện ${linkedEmployee?.fullName ?? user.fullName}`} onError={() => setAvatarFailed(true)} /> : <span className="profile-avatar" aria-hidden="true">{initial(linkedEmployee?.fullName ?? user.fullName)}</span>}
        <div>
          <h1>{linkedEmployee?.fullName ?? user.fullName}</h1>
          <p>{user.email}</p>
        </div>
      </div>
      <div className="user-profile-actions">
        {isEditing ? (
          <>
            <button className="secondary-button compact-button" type="button" onClick={requestBack} disabled={isSaving}>← Quay lại</button>
            <button className="primary-button compact-button" type="button" onClick={save} disabled={!isDirty || isSaving}>{isSaving ? 'Đang lưu...' : 'Lưu'}</button>
          </>
        ) : (
          <>
            <button className="secondary-button compact-button" type="button" onClick={requestBack}>← Quay lại</button>
            {canEditAnyField && <button className="secondary-button compact-button" type="button" onClick={() => setIsEditing(true)}>Chỉnh sửa</button>}
            {canResetPassword && (
              <div className="user-action-menu" ref={actionMenuRef}>
                <button className="secondary-button compact-button" type="button" aria-haspopup="menu" aria-expanded={isActionMenuOpen} onClick={() => setIsActionMenuOpen((open) => !open)}>⋯ Thao tác</button>
                {isActionMenuOpen && <div className="user-action-menu-popover" role="menu"><button type="button" role="menuitem" onClick={openPasswordDialog}>Đặt lại mật khẩu</button></div>}
              </div>
            )}
          </>
        )}
      </div>
    </section>

    <SurfaceCard className="user-detail-section user-information-card">
      <div className="user-section-heading"><h2>Thông tin tài khoản</h2></div>
      <div className={`detail-facts user-detail-form user-information-grid ${isEditing ? 'is-editing' : 'is-readonly'}`}>
        {isEditing ? (
          <>
            <label>
              <span className="required-field-label">Email</span>
              <input ref={emailInputRef} type="email" value={form.email} onChange={(event) => { const email = event.target.value; setForm({ ...form, email }); if (emailError) setEmailError(emailValidationMessage(email)) }} onBlur={() => setEmailError(emailValidationMessage(form.email))} aria-invalid={Boolean(emailError)} aria-describedby={emailError ? 'user-email-error' : undefined} disabled={isSaving || !canUpdateUser} />
              {emailError && <small className="field-error" id="user-email-error">{emailError}</small>}
            </label>
            <div className="user-info-field">
              <span>Hồ sơ nhân viên</span>
              <EmployeeLinkSelect
                employees={availableEmployees}
                value={form.employeeId}
                unlinkedLabel="Chưa liên kết"
                ariaLabel="Chọn hồ sơ nhân viên"
                disabled={isSaving || !canUpdateUser}
                onChange={(employeeId) => setForm((current) => current ? { ...current, employeeId } : current)}
              />
            </div>
            <div className="detail-status">
              <span>Trạng thái</span>
              <FilterSelect ariaLabel="Trạng thái tài khoản" value={String(form.isActive)} options={statusOptions} onChange={(value) => setForm({ ...form, isActive: value === 'true' })} disabled={isSaving || !canUpdateUser} />
            </div>
          </>
        ) : (
          <>
            <div className="user-detail-static-field">
              <span>Email</span>
              <strong>{user.email}</strong>
            </div>
            <div className="user-detail-static-field">
              <span>Hồ sơ nhân viên</span>
              {linkedEmployee ? (
                <div className="user-employee-link-block">
                  {canViewEmployees ? (
                    <button
                      className="user-employee-name-link"
                      type="button"
                      onClick={() => onOpenEmployee(linkedEmployee.id)}
                    >
                      <span className="user-employee-name-text">{linkedEmployee.fullName}</span>
                      <span className="user-employee-code-chip">{linkedEmployee.employeeCode}</span>
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="user-employee-name-link is-static">
                      <span className="user-employee-name-text">{linkedEmployee.fullName}</span>
                      <span className="user-employee-code-chip">{linkedEmployee.employeeCode}</span>
                    </span>
                  )}
                  {(linkedEmployee.department || linkedEmployee.position) && (
                    <small className="user-employee-meta">
                      {[linkedEmployee.department, linkedEmployee.position].filter(Boolean).join(' · ')}
                    </small>
                  )}
                </div>
              ) : (
                <strong className="user-unlinked-value">Chưa liên kết</strong>
              )}
            </div>
            <div className="detail-status">
              <span>Trạng thái</span>
              <ActiveStatusBadge isActive={user.isActive} />
            </div>
          </>
        )}
      </div>
    </SurfaceCard>

    <SurfaceCard className="user-detail-section user-roles-card">
      <div className="user-section-heading user-roles-heading">
        <h2>Vai trò</h2>
        {canEditRoles && (
          <div>
            <button className="secondary-button compact-button user-add-role-button" type="button" disabled={isSaving} onClick={() => { setSelectedRoleIds([]); setIsRoleDialogOpen(true) }}>+ Thêm vai trò</button>
          </div>
        )}
      </div>
      {assignedRoles.length === 0 ? (
        <EmptyState title="Chưa có vai trò nào được gán cho tài khoản này." description="" />
      ) : (
        <DataTable className="user-roles-table" layout={canEditRoles ? 'roleAssignmentsEdit' : 'roleAssignments'}>
          <thead>
            <tr>
              <th>Mã vai trò</th>
              <th>Tên vai trò</th>
              {canEditRoles && <th className="align-right" aria-label="Thao tác" />}
            </tr>
          </thead>
          <tbody>
            {assignedRoles.map((role) => (
              <tr key={role.id}>
                <td className="user-role-code">{role.key}</td>
                <td className="user-role-name">{role.name}</td>
                {canEditRoles && (
                  <td className="align-right">
                    <button
                      className="user-role-remove-button"
                      type="button"
                      title={`Gỡ vai trò ${role.name}`}
                      aria-label={`Gỡ vai trò ${role.name}`}
                      disabled={isSaving}
                      onClick={() => removeRole(role.id)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </SurfaceCard>

    {canRequestHistory && !auditForbidden && <SurfaceCard className="user-detail-section user-audit-card employee-activity-card">
      <div className="user-section-heading user-audit-heading"><h2>Lịch sử thay đổi</h2></div>
      {auditLoading || auditError ? <AuditHistoryFeedback isLoading={auditLoading} error={auditError} onRetry={() => void reloadAudit()} /> : activity.length ? (
        <>
          <div className="employee-activity-list">
            {activity.slice(0, visibleLogs).map((log) => {
              const changes = userChangeDetails(log, roleNameByKey)
              return (
                <article className="activity-log-row" key={log.id}>
                  <div>
                    <strong>{log.summary ?? formatAuditSentence({ action: log.action, metadata: log.metadata, actor: { userId: log.actorId, fullName: log.actorName, employeeCode: log.actorEmployeeCode }, currentUserId, resourceType: log.resourceType, resourceName: log.resourceCode ?? user.email })}</strong>
                    {changes.length > 0 && <p>Thay đổi: {changes.join(' · ')}</p>}
                  </div>
                  <time>{formatDateTime(log.occurredAt, 'date-first')}</time>
                </article>
              )
            })}
          </div>
          {visibleLogs < activity.length && <div className="employee-activity-more"><button className="secondary-button compact-button" type="button" onClick={() => setVisibleLogs((count) => count + 5)}>Xem thêm</button></div>}
        </>
      ) : (
        <p className="employee-activity-empty">Chưa có lịch sử thay đổi</p>
      )}
    </SurfaceCard>}

    {isRoleDialogOpen && <div className="modal-backdrop department-job-title-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !isSaving) setIsRoleDialogOpen(false) }}><section className="modal-panel department-job-title-modal" role="dialog" aria-modal="true" aria-labelledby="user-role-dialog-title"><header className="modal-header"><div><h2 id="user-role-dialog-title">Thêm vai trò</h2></div><button className="icon-button" type="button" aria-label="Đóng hộp thoại" onClick={() => setIsRoleDialogOpen(false)} disabled={isSaving}>×</button></header><div className="department-job-title-modal-content">{availableRoles.length === 0 ? <p className="department-job-title-modal-empty">Tất cả vai trò hoạt động đã được gán cho tài khoản này.</p> : <DataTable className="department-job-title-selection-table" layout="codeNamePicker"><thead><tr><th><input type="checkbox" aria-label="Chọn tất cả vai trò" checked={availableRoles.length > 0 && availableRoles.every((role) => selectedRoleIds.includes(role.id))} onChange={() => setSelectedRoleIds(availableRoles.every((role) => selectedRoleIds.includes(role.id)) ? [] : availableRoles.map((role) => role.id))} disabled={isSaving} /></th><th>Mã vai trò</th><th>Tên vai trò</th></tr></thead><tbody>{availableRoles.map((role) => <tr className={selectedRoleIds.includes(role.id) ? 'is-selected' : ''} key={role.id}><td><input type="checkbox" checked={selectedRoleIds.includes(role.id)} aria-label={`Chọn ${role.name}`} onChange={() => setSelectedRoleIds((current) => current.includes(role.id) ? current.filter((id) => id !== role.id) : [...current, role.id])} disabled={isSaving} /></td><td className="user-role-code"><span>{role.key}</span></td><td className="user-role-name"><strong>{role.name}</strong></td></tr>)}</tbody></DataTable>}</div><footer className="modal-actions"><button className="secondary-button" type="button" onClick={() => setIsRoleDialogOpen(false)} disabled={isSaving}>Hủy</button><button className="primary-button" type="button" onClick={applyRoles} disabled={selectedRoleIds.length === 0 || isSaving}>Áp dụng{selectedRoleIds.length ? ` (${selectedRoleIds.length})` : ''}</button></footer></section></div>}

    {isPasswordDialogOpen && <UserPasswordResetDialog userId={user.id} email={user.email} onClose={() => setIsPasswordDialogOpen(false)} onSuccess={handlePasswordResetSuccess} />}

      {showLeaveConfirm && <ConfirmDialog title="Chưa lưu thay đổi" description="Thông tin tài khoản đang chỉnh sửa chưa được lưu. Bạn có chắc chắn muốn rời khỏi trang?" confirmLabel="Rời khỏi trang" variant="discard-changes" onCancel={() => setShowLeaveConfirm(false)} onConfirm={() => { cancelEditing(); setShowLeaveConfirm(false); onBack() }} />}
    {pendingConfirmation === 'INACTIVE' && <ConfirmDialog title="Ngưng hoạt động tài khoản?" description="Tài khoản sẽ không thể đăng nhập cho đến khi được hoạt động lại. Trạng thái nhân viên không tự thay đổi." confirmLabel="Ngưng hoạt động" tone="danger" onCancel={() => setPendingConfirmation(null)} onConfirm={() => void persistChanges()} isConfirming={isSaving} />}
    {toast && <div className={toast.isError ? 'toast-message toast-error' : 'toast-message'} role="status">{toast.message}</div>}
  </>
}
