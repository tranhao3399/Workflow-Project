import { useCallback, useEffect, useRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { changeOwnPassword, getCurrentUser } from '../services/auth.service'
import { resolveApiAssetUrl } from '../services/api-client'
import type { AuthUser } from '../types/auth'
import type { EmploymentType, Gender } from '../types/employees'
import { formatDate, formatRole } from '../utils/formatters'
import { ProfileChangeHistory } from './ProfileChangeHistory'
import { ActivityStatusBadge } from './StatusBadge'
import { ActiveStatusBadge } from './ui/MasterDataStatusBadge'
import { ProfileField } from './ui/ProfileField'
import { SurfaceCard } from './ui/SurfaceCard'
import { passwordPolicyError } from '../utils/password-policy'

interface Props {
  user: AuthUser
  onBack: () => void
  onPasswordChanged: (message: string) => void
  onCurrentUserUpdated?: (user: AuthUser) => void
}

type AccountTab = 'OVERVIEW' | 'ORGANIZATION'

interface PasswordForm {
  currentPassword: string
  newPassword: string
  confirmPassword: string
}

interface PasswordFormErrors {
  currentPassword?: string
  newPassword?: string
  confirmPassword?: string
}

const emptyPasswordForm: PasswordForm = { currentPassword: '', newPassword: '', confirmPassword: '' }

function currentPasswordError(password: string): string | undefined {
  if (!password) return 'Mật khẩu hiện tại là bắt buộc.'
  if (password.length > 128) return 'Mật khẩu hiện tại không được vượt quá 128 ký tự.'
  return undefined
}

function confirmPasswordError(confirmPassword: string, newPassword: string): string | undefined {
  if (!confirmPassword) return 'Xác nhận mật khẩu mới là bắt buộc.'
  if (confirmPassword !== newPassword) return 'Xác nhận mật khẩu mới không khớp.'
  return undefined
}

function firstInitial(fullName: string): string {
  return fullName.trim().charAt(0).toUpperCase() || 'U'
}

function formatGender(value?: Gender): string | undefined {
  if (value === 'MALE') return 'Nam'
  if (value === 'FEMALE') return 'Nữ'
  if (value === 'OTHER') return 'Khác'
  return undefined
}

function formatEmploymentType(value?: EmploymentType): string | undefined {
  if (!value) return undefined
  if (value === 'OFFICIAL') return 'Chính thức'
  if (value === 'FULL_TIME') return 'Full-time'
  if (value === 'PART_TIME') return 'Part-time'
  if (value === 'CONTRACT') return 'Thử việc'
  if (value === 'INTERN') return 'Thực tập'
  return value
}

interface PasswordVisibilityButtonProps {
  disabled: boolean
  isVisible: boolean
  onToggle: () => void
  passwordLabel: string
}

function PasswordVisibilityButton({ disabled, isVisible, onToggle, passwordLabel }: PasswordVisibilityButtonProps) {
  const action = isVisible ? 'Ẩn' : 'Hiện'

  return <button
    className="password-visibility-button"
    type="button"
    aria-label={`${action} ${passwordLabel}`}
    title={`${action} ${passwordLabel}`}
    aria-pressed={isVisible}
    onClick={onToggle}
    disabled={disabled}
  >
    {isVisible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
  </button>
}

export function MyAccountPage({ user, onBack, onPasswordChanged, onCurrentUserUpdated }: Props) {
  const initialTab: AccountTab = new URLSearchParams(window.location.search).get('tab') === 'organization'
    ? 'ORGANIZATION'
    : 'OVERVIEW'
  const [activeTab, setActiveTab] = useState<AccountTab>(initialTab)
  const [freshProfile, setFreshProfile] = useState<AuthUser | null>(null)
  const [failedAvatarSrc, setFailedAvatarSrc] = useState<string | null>(null)
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = useState(false)
  const [form, setForm] = useState<PasswordForm>(emptyPasswordForm)
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [errors, setErrors] = useState<PasswordFormErrors>({})
  const [requestError, setRequestError] = useState('')
  const currentPasswordRef = useRef<HTMLInputElement>(null)
  const newPasswordRef = useRef<HTMLInputElement>(null)
  const confirmPasswordRef = useRef<HTMLInputElement>(null)

  const profile = freshProfile?.id === user.id ? freshProfile : user

  const syncSelfProfile = useCallback(async () => {
    try {
      const fresh = await getCurrentUser()
      setFreshProfile(fresh)
      onCurrentUserUpdated?.(fresh)
    } catch {
      // Fall back to existing user session data if refresh fails.
    }
  }, [onCurrentUserUpdated])

  useEffect(() => {
    let active = true
    void getCurrentUser()
      .then((fresh) => {
        if (!active) return
        setFreshProfile(fresh)
        onCurrentUserUpdated?.(fresh)
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [onCurrentUserUpdated])

  useEffect(() => {
    const refresh = () => { void syncSelfProfile() }
    window.addEventListener('workflow:request-mutated', refresh)
    return () => window.removeEventListener('workflow:request-mutated', refresh)
  }, [syncSelfProfile])

  useEffect(() => {
    if (!isPasswordDialogOpen) return
    currentPasswordRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSaving) {
        setIsPasswordDialogOpen(false)
        setForm(emptyPasswordForm)
        setErrors({})
        setRequestError('')
        setShowCurrentPassword(false)
        setShowNewPassword(false)
        setShowConfirmPassword(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isPasswordDialogOpen, isSaving])

  function selectTab(tab: AccountTab) {
    setActiveTab(tab)
    if (window.location.pathname === '/my-account' || window.location.pathname === '/profile') {
      const nextUrl = tab === 'ORGANIZATION'
        ? `${window.location.pathname}?tab=organization`
        : window.location.pathname
      window.history.replaceState(null, '', nextUrl)
    }
  }

  function closePasswordDialog() {
    if (isSaving) return
    setIsPasswordDialogOpen(false)
    setForm(emptyPasswordForm)
    setErrors({})
    setRequestError('')
    setShowCurrentPassword(false)
    setShowNewPassword(false)
    setShowConfirmPassword(false)
  }

  function updateField(key: keyof PasswordForm, value: string) {
    setForm((current) => ({ ...current, [key]: value }))
    setErrors((current) => ({
      ...current,
      [key]: undefined,
      ...(key === 'newPassword' && form.confirmPassword ? { confirmPassword: undefined } : {}),
    }))
    setRequestError('')
  }

  function validatePasswordForm(): PasswordFormErrors {
    return {
      currentPassword: currentPasswordError(form.currentPassword),
      newPassword: form.newPassword ? passwordPolicyError(form.newPassword) : 'Mật khẩu mới là bắt buộc.',
      confirmPassword: confirmPasswordError(form.confirmPassword, form.newPassword),
    }
  }

  async function submitPasswordChange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSaving) return
    const nextErrors = validatePasswordForm()
    if (nextErrors.currentPassword || nextErrors.newPassword || nextErrors.confirmPassword) {
      setErrors(nextErrors)
      window.requestAnimationFrame(() => {
        if (nextErrors.currentPassword) currentPasswordRef.current?.focus()
        else if (nextErrors.newPassword) newPasswordRef.current?.focus()
        else confirmPasswordRef.current?.focus()
      })
      return
    }

    setIsSaving(true)
    setRequestError('')
    try {
      const result = await changeOwnPassword(form.currentPassword, form.newPassword, form.confirmPassword)
      onPasswordChanged(result.message)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Không thể đổi mật khẩu. Vui lòng thử lại.'
      if (message.toLocaleLowerCase('vi').includes('mật khẩu hiện tại')) {
        setErrors((current) => ({ ...current, currentPassword: message }))
        window.requestAnimationFrame(() => currentPasswordRef.current?.focus())
      } else if (message.toLocaleLowerCase('vi').includes('mật khẩu mới')) {
        setErrors((current) => ({ ...current, newPassword: message }))
        window.requestAnimationFrame(() => newPasswordRef.current?.focus())
      } else {
        setRequestError(message)
      }
    } finally {
      setIsSaving(false)
    }
  }

  const roles = profile.roles?.length ? profile.roles : [profile.role]
  const employeeCode = profile.employeeCode?.trim()
  const summaryContextParts = [
    profile.position?.trim(),
    profile.department?.trim(),
  ].filter((part): part is string => Boolean(part))
  const fallbackSummaryText = summaryContextParts.length === 0 && !employeeCode
    ? roles.map((role) => formatRole(role)).join(' · ')
    : undefined
  const avatarSrc = profile.avatarUrl ? resolveApiAssetUrl(profile.avatarUrl) : null
  const avatar = avatarSrc && failedAvatarSrc !== avatarSrc
    ? (
      <img
        className="my-account-avatar"
        src={avatarSrc}
        alt={`Ảnh đại diện ${profile.fullName}`}
        onError={() => setFailedAvatarSrc(avatarSrc)}
      />
    )
    : <span className="my-account-avatar my-account-avatar-fallback" aria-hidden="true">{firstInitial(profile.fullName)}</span>

  const directManagerDisplay = profile.directManager
    ? `${profile.directManager.fullName} · ${profile.directManager.employeeCode}`
    : undefined

  return <>
    <nav className="detail-breadcrumb" aria-label="Điều hướng tài khoản"><button className="breadcrumb-link" type="button" onClick={onBack}>Tổng quan</button><span aria-hidden="true">/</span><strong>Tài khoản của tôi</strong></nav>
    <section className="my-account-summary">
      <div className="my-account-summary-main">
        {avatar}
        <div className="my-account-summary-copy">
          <div className="my-account-title-row">
            <h1>{profile.fullName}</h1>
            <ActiveStatusBadge isActive={profile.isActive} />
          </div>
          <p className="my-account-summary-meta">
            {employeeCode && <span className="request-summary-code">{employeeCode}</span>}
            {employeeCode && summaryContextParts.length > 0 && <span aria-hidden="true">·</span>}
            {summaryContextParts.map((part, index) => (
              <span key={`${part}-${index}`}>
                {index > 0 ? `· ${part}` : part}
              </span>
            ))}
            {fallbackSummaryText && <span>{fallbackSummaryText}</span>}
          </p>
        </div>
      </div>
      <button className="secondary-button compact-button" type="button" onClick={onBack}>← Quay lại</button>
    </section>

    <SurfaceCard className="my-account-detail-card">
      <div className="detail-tabs" role="tablist" aria-label="Thông tin tài khoản của tôi">
        <button
          className={activeTab === 'OVERVIEW' ? 'active' : ''}
          type="button"
          role="tab"
          aria-selected={activeTab === 'OVERVIEW'}
          onClick={() => selectTab('OVERVIEW')}
        >
          Tổng quan
        </button>
        <button
          className={activeTab === 'ORGANIZATION' ? 'active' : ''}
          type="button"
          role="tab"
          aria-selected={activeTab === 'ORGANIZATION'}
          onClick={() => selectTab('ORGANIZATION')}
        >
          Tổ chức &amp; phê duyệt
        </button>
      </div>
      {activeTab === 'OVERVIEW' ? (
        <div className="profile-field-grid">
          <ProfileField label="Mã nhân viên" value={profile.employeeCode ?? 'Chưa liên kết'} isEditing={false} />
          <ProfileField label="Họ và tên" value={profile.fullName} isEditing={false} />
          <ProfileField label="Email" value={profile.workEmail || profile.email} isEditing={false} />
          <ProfileField label="Giới tính" value={formatGender(profile.gender)} isEditing={false} />
          <ProfileField
            label="Ngày sinh"
            value={profile.dateOfBirth ? formatDate(profile.dateOfBirth) : undefined}
            isEditing={false}
          />
          <ProfileField label="Số CCCD" value={profile.citizenId} isEditing={false} />
          <ProfileField label="Điện thoại" value={profile.phone} isEditing={false} />
          <ProfileField label="Địa chỉ" value={profile.address} isEditing={false} />
          <ProfileField
            label="Ngày vào làm"
            value={profile.hiredAt ? formatDate(profile.hiredAt) : undefined}
            isEditing={false}
          />
          <ProfileField label="Loại hợp đồng" value={formatEmploymentType(profile.employmentType)} isEditing={false} />
          <ProfileField
            label="Số ngày nghỉ phép năm"
            value={profile.annualLeaveDays !== undefined ? `${profile.annualLeaveDays} ngày` : undefined}
            isEditing={false}
          />
          <ProfileField label="Trạng thái" value={<ActivityStatusBadge isActive={profile.isActive} />} isEditing={false} />
        </div>
      ) : (
        <div className="profile-field-grid profile-field-grid-organization">
          <ProfileField label="Đơn vị làm việc" value={profile.workUnitName ?? 'Chưa thiết lập'} isEditing={false} />
          <ProfileField label="Phòng ban" value={profile.department || 'Chưa thiết lập'} isEditing={false} />
          <ProfileField label="Chức danh" value={profile.position || 'Chưa thiết lập'} isEditing={false} />
          <ProfileField label="Quản lý trực tiếp" value={directManagerDisplay} isEditing={false} />
        </div>
      )}
    </SurfaceCard>

    <SurfaceCard className="my-account-security-card">
      <div className="my-account-security-heading"><div><h2>Bảo mật</h2><p>Cập nhật mật khẩu định kỳ để bảo vệ tài khoản của bạn.</p></div><button className="secondary-button compact-button" type="button" onClick={() => setIsPasswordDialogOpen(true)}>Đổi mật khẩu</button></div>
    </SurfaceCard>

    <ProfileChangeHistory employeeId={profile.employeeId ? 'me' : undefined} userId="me" currentUserId={user.id} />

    {isPasswordDialogOpen && <div className="modal-backdrop" role="presentation"><section className="modal-panel my-account-password-modal" role="dialog" aria-modal="true" aria-labelledby="change-password-title"><header className="modal-header"><div><h2 id="change-password-title">Đổi mật khẩu</h2></div><button className="icon-close" type="button" aria-label="Đóng" onClick={closePasswordDialog} disabled={isSaving}>×</button></header><form className="editor-form" onSubmit={(event) => void submitPasswordChange(event)} noValidate>
      <label>Mật khẩu hiện tại<div className="password-input-control"><input ref={currentPasswordRef} type={showCurrentPassword ? 'text' : 'password'} autoComplete="current-password" value={form.currentPassword} onChange={(event) => updateField('currentPassword', event.target.value)} onBlur={() => setErrors((current) => ({ ...current, currentPassword: currentPasswordError(form.currentPassword) }))} aria-invalid={Boolean(errors.currentPassword)} aria-describedby={errors.currentPassword ? 'change-current-password-error' : undefined} disabled={isSaving} maxLength={128} required /><PasswordVisibilityButton passwordLabel="mật khẩu hiện tại" isVisible={showCurrentPassword} onToggle={() => setShowCurrentPassword((current) => !current)} disabled={isSaving} /></div>{errors.currentPassword && <small className="field-error" id="change-current-password-error" role="alert">{errors.currentPassword}</small>}</label>
      <label>Mật khẩu mới<div className="password-input-control"><input ref={newPasswordRef} type={showNewPassword ? 'text' : 'password'} autoComplete="new-password" value={form.newPassword} onChange={(event) => updateField('newPassword', event.target.value)} onBlur={() => setErrors((current) => ({ ...current, newPassword: form.newPassword ? passwordPolicyError(form.newPassword) : 'Mật khẩu mới là bắt buộc.' }))} aria-invalid={Boolean(errors.newPassword)} aria-describedby={errors.newPassword ? 'change-new-password-error' : undefined} disabled={isSaving} maxLength={128} required /><PasswordVisibilityButton passwordLabel="mật khẩu mới" isVisible={showNewPassword} onToggle={() => setShowNewPassword((current) => !current)} disabled={isSaving} /></div>{errors.newPassword && <small className="field-error" id="change-new-password-error" role="alert">{errors.newPassword}</small>}</label>
      <label>Xác nhận mật khẩu mới<div className="password-input-control"><input ref={confirmPasswordRef} type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" value={form.confirmPassword} onChange={(event) => updateField('confirmPassword', event.target.value)} onBlur={() => setErrors((current) => ({ ...current, confirmPassword: confirmPasswordError(form.confirmPassword, form.newPassword) }))} aria-invalid={Boolean(errors.confirmPassword)} aria-describedby={errors.confirmPassword ? 'change-confirm-password-error' : undefined} disabled={isSaving} maxLength={128} required /><PasswordVisibilityButton passwordLabel="xác nhận mật khẩu mới" isVisible={showConfirmPassword} onToggle={() => setShowConfirmPassword((current) => !current)} disabled={isSaving} /></div>{errors.confirmPassword && <small className="field-error" id="change-confirm-password-error" role="alert">{errors.confirmPassword}</small>}</label>
      {requestError && <p className="my-account-form-error" role="alert">{requestError}</p>}<div className="modal-actions"><button className="secondary-button" type="button" onClick={closePasswordDialog} disabled={isSaving}>Hủy</button><button className="primary-button" type="submit" disabled={isSaving}>{isSaving ? 'Đang đổi mật khẩu...' : 'Đổi mật khẩu'}</button></div>
    </form></section></div>}
  </>
}
