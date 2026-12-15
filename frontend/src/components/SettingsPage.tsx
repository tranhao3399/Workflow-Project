import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bell,
  Building2,
  CheckCircle2,
  KeyRound,
  Laptop,
  Mail,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { applyGeneralBrandSettings } from '../config/brand-config'
import {
  getMySettings,
  revokeOtherSessions,
  revokeSession,
  sendTestSystemEmail,
  updateMyPreferences,
  updateSystemSettings,
} from '../services/settings.service'
import type { AuthUser } from '../types/auth'
import type {
  ActiveUserSession,
  EmailSystemSettings,
  GeneralSystemSettings,
  PersonalPreferences,
  SecuritySystemSettings,
} from '../types/settings'
import { formatDateTime } from '../utils/formatters'
import { ErrorState, LoadingState } from './DataStates'
import { PageHeader } from './ui/PageHeader'
import { SurfaceCard } from './ui/SurfaceCard'

type SettingsTab =
  | 'PERSONAL'
  | 'SESSIONS'
  | 'GENERAL'
  | 'EMAIL'
  | 'SECURITY'

type SaveSection = 'personal' | 'general' | 'smtp' | 'email-events' | 'security'

interface SettingsPageProps {
  user: AuthUser
  onBack: () => void
  onOpenMyAccount: () => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

interface SettingsToggleSwitchProps {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

function SettingsToggleSwitch({ checked, disabled, onChange }: SettingsToggleSwitchProps) {
  return (
    <span className="settings-switch">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="settings-switch-track" aria-hidden="true" />
    </span>
  )
}

function serializeSmtpFields(
  email: EmailSystemSettings,
  smtpPasswordInput: string,
  clearSmtpPassword: boolean,
): string {
  return JSON.stringify({
    enabled: email.enabled,
    smtpHost: email.smtpHost,
    smtpPort: email.smtpPort,
    smtpSecure: email.smtpSecure,
    smtpUser: email.smtpUser,
    fromEmail: email.fromEmail,
    fromName: email.fromName,
    smtpPasswordInput: smtpPasswordInput.trim(),
    clearSmtpPassword,
  })
}

function parseUserAgentLabel(userAgent: string): string {
  const ua = userAgent.toLowerCase()
  const browser = ua.includes('edg/')
    ? 'Microsoft Edge'
    : ua.includes('chrome/')
      ? 'Google Chrome'
      : ua.includes('firefox/')
        ? 'Mozilla Firefox'
        : ua.includes('safari/') && !ua.includes('chrome/')
          ? 'Apple Safari'
          : 'Trình duyệt Web'
  const os = ua.includes('windows')
    ? 'Windows'
    : ua.includes('mac os') || ua.includes('macintosh')
      ? 'macOS'
      : ua.includes('android')
        ? 'Android'
        : ua.includes('iphone') || ua.includes('ipad')
          ? 'iOS'
          : ua.includes('linux')
            ? 'Linux'
            : 'Thiết bị'
  return `${browser} trên ${os}`
}

export function SettingsPage({
  user,
  onBack,
  onOpenMyAccount,
  onNotify,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('PERSONAL')
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)
  const [savingSection, setSavingSection] = useState<SaveSection | null>(null)
  const [isSendingTestMail, setIsSendingTestMail] = useState(false)
  const [isRevokingOthers, setIsRevokingOthers] = useState(false)
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null)
  const [testEmailRecipient, setTestEmailRecipient] = useState(user.email)

  const [canApprove, setCanApprove] = useState(false)
  const [canManageSystem, setCanManageSystem] = useState(false)
  const [canEditSystem, setCanEditSystem] = useState(false)
  const [sessions, setSessions] = useState<ActiveUserSession[]>([])

  const [personalDraft, setPersonalDraft] = useState<PersonalPreferences | null>(null)
  const [personalSaved, setPersonalSaved] = useState('')

  const [generalDraft, setGeneralDraft] = useState<GeneralSystemSettings | null>(null)
  const [generalSaved, setGeneralSaved] = useState('')
  const [generalTouched, setGeneralTouched] = useState<{
    companyName?: boolean
    systemName?: boolean
  }>({})
  const companyNameInputRef = useRef<HTMLInputElement>(null)
  const systemNameInputRef = useRef<HTMLInputElement>(null)

  const [emailDraft, setEmailDraft] = useState<EmailSystemSettings | null>(null)
  const [smtpPasswordInput, setSmtpPasswordInput] = useState('')
  const [clearSmtpPassword, setClearSmtpPassword] = useState(false)
  const [smtpSaved, setSmtpSaved] = useState('')
  const [emailEventsSaved, setEmailEventsSaved] = useState('')

  const [securityDraft, setSecurityDraft] = useState<SecuritySystemSettings | null>(null)
  const [securitySaved, setSecuritySaved] = useState('')

  const load = useCallback(async () => {
    setIsLoading(true)
    try {
      const bundle = await getMySettings()
      setCanApprove(bundle.canApprove)
      setCanManageSystem(bundle.canManageSystemSettings)
      setCanEditSystem(bundle.canEditSystemSettings)
      setSessions(bundle.sessions)

      setPersonalDraft(bundle.preferences)
      setPersonalSaved(JSON.stringify(bundle.preferences))

      if (bundle.system) {
        setGeneralDraft(bundle.system.general)
        setGeneralSaved(JSON.stringify(bundle.system.general))

        setEmailDraft(bundle.system.email)
        setSmtpPasswordInput('')
        setClearSmtpPassword(false)
        setSmtpSaved(serializeSmtpFields(bundle.system.email, '', false))
        setEmailEventsSaved(JSON.stringify(bundle.system.email.events))

        setSecurityDraft(bundle.system.security)
        setSecuritySaved(JSON.stringify(bundle.system.security))
      }
      setHasError(false)
    } catch {
      setHasError(true)
    } finally {
      setIsLoading(false)
    }
  }, [])

  // Initial load synchronizes personal and system settings from backend API.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load() }, [load])

  const isSaving = savingSection !== null
  const isPersonalDirty = Boolean(personalDraft && JSON.stringify(personalDraft) !== personalSaved)
  const isGeneralDirty = Boolean(generalDraft && JSON.stringify(generalDraft) !== generalSaved)
  const isSmtpDirty = Boolean(
    emailDraft && serializeSmtpFields(emailDraft, smtpPasswordInput, clearSmtpPassword) !== smtpSaved,
  )
  const isEmailEventsDirty = Boolean(
    emailDraft && JSON.stringify(emailDraft.events) !== emailEventsSaved,
  )
  const isEmailDirty = isSmtpDirty || isEmailEventsDirty
  const isSecurityDirty = Boolean(securityDraft && JSON.stringify(securityDraft) !== securitySaved)

  const isAnyDirty =
    isPersonalDirty || isGeneralDirty || isEmailDirty || isSecurityDirty

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: isAnyDirty }))
    return () => {
      window.dispatchEvent(new CustomEvent('workflow:unsaved-change', { detail: false }))
    }
  }, [isAnyDirty])

  async function saveSection(section: SaveSection) {
    if (isSaving) return
    setSavingSection(section)
    try {
      if (section === 'personal' && personalDraft) {
        const saved = await updateMyPreferences({
          emailNotifications: personalDraft.emailNotifications,
        })
        setPersonalDraft(saved)
        setPersonalSaved(JSON.stringify(saved))
        onNotify('Đã lưu tùy chọn thông báo cá nhân.')
        return
      }

      if (section === 'general' && generalDraft) {
        const missingCompanyName = !generalDraft.companyName.trim()
        const missingSystemName = !generalDraft.systemName.trim()
        if (missingCompanyName || missingSystemName) {
          setGeneralTouched({ companyName: true, systemName: true })
          onNotify('Vui lòng nhập đầy đủ các thông tin bắt buộc.', 'error')
          window.requestAnimationFrame(() => {
            const target = missingCompanyName
              ? companyNameInputRef.current
              : systemNameInputRef.current
            target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            target?.focus()
          })
          return
        }
        const saved = await updateSystemSettings({
          general: {
            companyName: generalDraft.companyName.trim(),
            systemName: generalDraft.systemName.trim(),
            supportEmail: generalDraft.supportEmail.trim(),
            dateFormat: 'dd/MM/yyyy',
          },
        })
        setGeneralDraft(saved.general)
        setGeneralSaved(JSON.stringify(saved.general))
        setGeneralTouched({})
        applyGeneralBrandSettings(saved.general)
        onNotify('Đã cập nhật thông tin chung của hệ thống.')
        return
      }

      if (section === 'smtp' && emailDraft) {
        if (emailDraft.deliveryChannel !== 'WEBHOOK' && emailDraft.fromEmail.trim() && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(emailDraft.fromEmail.trim())) {
          onNotify('Địa chỉ email người gửi không hợp lệ. Chỉ nhập địa chỉ email.', 'error')
          return
        }
        const saved = await updateSystemSettings({
          email: {
            enabled: emailDraft.enabled,
            ...(emailDraft.deliveryChannel === 'SMTP' ? {
              smtpHost: emailDraft.smtpHost,
              smtpPort: emailDraft.smtpPort,
              smtpSecure: emailDraft.smtpSecure,
              smtpUser: emailDraft.smtpUser,
              ...(smtpPasswordInput.trim() ? { smtpPassword: smtpPasswordInput.trim() } : {}),
              ...(clearSmtpPassword ? { clearSmtpPassword: true } : {}),
            } : {}),
            ...(emailDraft.deliveryChannel === 'WEBHOOK' ? {} : { fromEmail: emailDraft.fromEmail }),
            fromName: emailDraft.fromName,
          },
        })
        setEmailDraft((current) => (current ? { ...saved.email, events: current.events } : saved.email))
        setSmtpPasswordInput('')
        setClearSmtpPassword(false)
        setSmtpSaved(serializeSmtpFields(saved.email, '', false))
        onNotify('Đã lưu cấu hình gửi email.')
        return
      }

      if (section === 'email-events' && emailDraft) {
        const saved = await updateSystemSettings({
          email: {
            events: emailDraft.events,
          },
        })
        setEmailDraft((current) => (current ? { ...current, events: saved.email.events } : saved.email))
        setEmailEventsSaved(JSON.stringify(saved.email.events))
        onNotify('Đã lưu cấu hình sự kiện gửi Email.')
        return
      }

      if (section === 'security' && securityDraft) {
        const saved = await updateSystemSettings({ security: securityDraft })
        setSecurityDraft(saved.security)
        setSecuritySaved(JSON.stringify(saved.security))
        onNotify('Đã lưu chính sách bảo mật hệ thống.')
      }
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể lưu thay đổi cài đặt.',
        'error',
      )
    } finally {
      setSavingSection(null)
    }
  }

  async function handleSendTestEmail() {
    if (isSendingTestMail || isSaving) return
    if (isSmtpDirty) {
      onNotify('Vui lòng lưu cấu hình trước khi gửi email kiểm tra.', 'error')
      return
    }
    const target = testEmailRecipient.trim()
    if (!target) {
      onNotify('Vui lòng nhập địa chỉ email nhận thử.', 'error')
      return
    }
    setIsSendingTestMail(true)
    try {
      const result = await sendTestSystemEmail(target)
      onNotify(result.message)
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể gửi email kiểm tra.',
        'error',
      )
    } finally {
      setIsSendingTestMail(false)
    }
  }

  async function handleRevokeOtherSessions() {
    if (isRevokingOthers) return
    setIsRevokingOthers(true)
    try {
      const result = await revokeOtherSessions()
      setSessions((current) => current.filter((item) => item.isCurrent))
      onNotify(
        result.revokedCount > 0
          ? `Đã đăng xuất ${result.revokedCount} thiết bị khác.`
          : 'Không có phiên đăng nhập nào khác đang hoạt động.',
      )
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể thu hồi các phiên đăng nhập khác.',
        'error',
      )
    } finally {
      setIsRevokingOthers(false)
    }
  }

  async function handleRevokeSingleSession(sessionId: string) {
    if (revokingSessionId) return
    setRevokingSessionId(sessionId)
    try {
      await revokeSession(sessionId)
      setSessions((current) => current.filter((item) => item.id !== sessionId))
      onNotify('Đã thu hồi phiên đăng nhập từ xa.')
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể thu hồi phiên đăng nhập.',
        'error',
      )
    } finally {
      setRevokingSessionId(null)
    }
  }

  if (isLoading) return <LoadingState />
  if (hasError || !personalDraft) return <ErrorState onRetry={() => void load()} />

  const otherActiveSessionsCount = sessions.filter((item) => !item.isCurrent).length

  return (
    <div className="settings-page">
      <nav className="detail-breadcrumb" aria-label="Điều hướng cài đặt">
        <button className="breadcrumb-link" type="button" onClick={onBack}>
          Tổng quan
        </button>
        <span aria-hidden="true">/</span>
        <strong>Cài đặt</strong>
      </nav>

      <PageHeader
        title="Cài đặt"
        description={
          canManageSystem
            ? 'Tùy chỉnh thông báo cá nhân, phiên đăng nhập và cấu hình vận hành toàn hệ thống.'
            : 'Quản lý thông báo email và bảo mật phiên đăng nhập của bạn.'
        }
        actions={
          <div className="page-header-actions">
            <button className="secondary-button compact-button" type="button" onClick={onBack}>
              ← Quay lại
            </button>
          </div>
        }
      />

      <div className="settings-layout">
        <aside className="settings-nav-card" role="tablist" aria-label="Nhóm cài đặt" aria-orientation="vertical">
          <div className="settings-tab-group">
            <span className="settings-tab-group-label">Cá nhân</span>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'PERSONAL'}
              className={activeTab === 'PERSONAL' ? 'settings-tab is-active' : 'settings-tab'}
              onClick={() => setActiveTab('PERSONAL')}
            >
              <Bell size={15} />
              <span>Thông báo cá nhân</span>
              {isPersonalDirty && <span className="settings-dirty-dot" aria-hidden="true" />}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'SESSIONS'}
              className={activeTab === 'SESSIONS' ? 'settings-tab is-active' : 'settings-tab'}
              onClick={() => setActiveTab('SESSIONS')}
            >
              <Laptop size={15} />
              <span>Bảo mật & Phiên đăng nhập</span>
            </button>
          </div>

          {canManageSystem && (
            <div className="settings-tab-group">
              <span className="settings-tab-group-label">Quản trị hệ thống</span>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'GENERAL'}
                className={activeTab === 'GENERAL' ? 'settings-tab is-active' : 'settings-tab'}
                onClick={() => setActiveTab('GENERAL')}
              >
                <Building2 size={15} />
                <span>Thông tin chung</span>
                {isGeneralDirty && <span className="settings-dirty-dot" aria-hidden="true" />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'EMAIL'}
                className={activeTab === 'EMAIL' ? 'settings-tab is-active' : 'settings-tab'}
                onClick={() => setActiveTab('EMAIL')}
              >
                <Mail size={15} />
                <span>Email & Thông báo</span>
                {isEmailDirty && <span className="settings-dirty-dot" aria-hidden="true" />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'SECURITY'}
                className={activeTab === 'SECURITY' ? 'settings-tab is-active' : 'settings-tab'}
                onClick={() => setActiveTab('SECURITY')}
              >
                <ShieldCheck size={15} />
                <span>Bảo mật</span>
                {isSecurityDirty && <span className="settings-dirty-dot" aria-hidden="true" />}
              </button>
            </div>
          )}
        </aside>

        <div className="settings-content-pane">
      {activeTab === 'PERSONAL' && (
        <div className="settings-stack">
          <SurfaceCard className="settings-card">
            <header className="settings-card-header">
              <div>
                <h2>Nhận thông báo qua Email</h2>
                <p>
                  Thông báo trên chuông hệ thống luôn được gửi đầy đủ. Bạn có thể bật hoặc tắt việc gửi bản sao qua email ({user.email}) cho từng nhóm sự kiện dưới đây.
                </p>
              </div>
            </header>

            <div className="settings-toggle-list">
              <label className="settings-toggle-row">
                <div className="settings-toggle-copy">
                  <strong>Kết quả phê duyệt hoặc từ chối phiếu của tôi</strong>
                  <small>Gửi email khi phiếu yêu cầu do bạn tạo được phê duyệt hoàn tất hoặc bị từ chối.</small>
                </div>
                <SettingsToggleSwitch
                  checked={personalDraft.emailNotifications.decisionCompleted}
                  onChange={(checked) =>
                    setPersonalDraft({
                      ...personalDraft,
                      emailNotifications: {
                        ...personalDraft.emailNotifications,
                        decisionCompleted: checked,
                      },
                    })
                  }
                />
              </label>

              <label className="settings-toggle-row">
                <div className="settings-toggle-copy">
                  <strong>Yêu cầu bổ sung thông tin trên phiếu của tôi</strong>
                  <small>Gửi email ngay khi người phê duyệt trả phiếu về để yêu cầu bạn chỉnh sửa, bổ sung.</small>
                </div>
                <SettingsToggleSwitch
                  checked={personalDraft.emailNotifications.revisionRequested}
                  onChange={(checked) =>
                    setPersonalDraft({
                      ...personalDraft,
                      emailNotifications: {
                        ...personalDraft.emailNotifications,
                        revisionRequested: checked,
                      },
                    })
                  }
                />
              </label>

              {canApprove && (
                <>
                  <div className="settings-subdivider">
                    <span>Dành cho vai trò Quản lý / Người phê duyệt</span>
                  </div>

                  <label className="settings-toggle-row">
                    <div className="settings-toggle-copy">
                      <strong>Có phiếu mới gửi đến chờ tôi phê duyệt</strong>
                      <small>Gửi email thông báo mỗi khi quy trình định tuyến một nhiệm vụ phê duyệt mới tới bạn.</small>
                    </div>
                    <SettingsToggleSwitch
                      checked={personalDraft.emailNotifications.approvalAssigned}
                      onChange={(checked) =>
                        setPersonalDraft({
                          ...personalDraft,
                          emailNotifications: {
                            ...personalDraft.emailNotifications,
                            approvalAssigned: checked,
                          },
                        })
                      }
                    />
                  </label>

                  <label className="settings-toggle-row">
                    <div className="settings-toggle-copy">
                      <strong>Nhắc hạn công việc phê duyệt quá hạn SLA</strong>
                      <small>Gửi email nhắc nhở khi nhiệm vụ đang chờ bạn duyệt quá hạn xử lý theo SLA của bước duyệt.</small>
                    </div>
                    <SettingsToggleSwitch
                      checked={personalDraft.emailNotifications.slaOverdue}
                      onChange={(checked) =>
                        setPersonalDraft({
                          ...personalDraft,
                          emailNotifications: {
                            ...personalDraft.emailNotifications,
                            slaOverdue: checked,
                          },
                        })
                      }
                    />
                  </label>
                </>
              )}
            </div>

            <footer className="settings-card-footer">
              <button
                className="primary-button compact-button"
                type="button"
                disabled={isSaving || !isPersonalDirty}
                onClick={() => void saveSection('personal')}
              >
                {savingSection === 'personal' ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </footer>
          </SurfaceCard>
        </div>
      )}

      {activeTab === 'SESSIONS' && (
        <div className="settings-stack">
          <SurfaceCard className="settings-card">
            <header className="settings-card-header">
              <div>
                <h2>Tài khoản & Mật khẩu cá nhân</h2>
                <p>Quản lý thông tin hồ sơ tài khoản đang đăng nhập và đổi mật khẩu bảo mật.</p>
              </div>
              <button className="secondary-button compact-button settings-inline-btn" type="button" onClick={onOpenMyAccount}>
                <KeyRound size={14} />
                <span>Đổi mật khẩu</span>
              </button>
            </header>
          </SurfaceCard>

          <SurfaceCard className="settings-card">
            <header className="settings-card-header">
              <div>
                <h2>Phiên đăng nhập đang hoạt động ({sessions.length})</h2>
                <p>
                  Danh sách các trình duyệt và thiết bị đang giữ phiên đăng nhập hợp lệ vào tài khoản của bạn.
                </p>
              </div>
              {otherActiveSessionsCount > 0 && (
                <button
                  className="danger-outline-button compact-button"
                  type="button"
                  disabled={isRevokingOthers}
                  onClick={() => void handleRevokeOtherSessions()}
                >
                  {isRevokingOthers
                    ? 'Đang đăng xuất...'
                    : `Đăng xuất ${otherActiveSessionsCount} thiết bị khác`}
                </button>
              )}
            </header>

            <div className="settings-session-list">
              {sessions.map((session) => (
                <article
                  key={session.id}
                  className={
                    session.isCurrent ? 'settings-session-item is-current' : 'settings-session-item'
                  }
                >
                  <div className="settings-session-icon">
                    <Laptop size={18} />
                  </div>
                  <div className="settings-session-copy">
                    <div className="settings-session-title">
                      <strong>{parseUserAgentLabel(session.userAgent)}</strong>
                      {session.isCurrent && (
                        <span className="settings-session-badge">
                          <CheckCircle2 size={12} /> Phiên hiện tại
                        </span>
                      )}
                    </div>
                    <small>
                      IP: {session.ipAddress} · Hoạt động gần nhất: {formatDateTime(session.lastSeenAt)} · Hết hạn: {formatDateTime(session.expiresAt)}
                    </small>
                  </div>
                  {!session.isCurrent && (
                    <button
                      className="secondary-button compact-button"
                      type="button"
                      disabled={revokingSessionId === session.id}
                      onClick={() => void handleRevokeSingleSession(session.id)}
                    >
                      <Trash2 size={13} />
                      <span>{revokingSessionId === session.id ? 'Đang thu hồi...' : 'Thu hồi'}</span>
                    </button>
                  )}
                </article>
              ))}
            </div>
          </SurfaceCard>
        </div>
      )}

      {activeTab === 'GENERAL' && generalDraft && (
        <SurfaceCard className="settings-card">
          <header className="settings-card-header">
            <div>
              <h2>Thông tin chung & Thương hiệu</h2>
              <p>
                Thay đổi tại đây sẽ cập nhật trực tiếp lên thanh điều hướng, tiêu đề trang và thông tin hỗ trợ trên email gửi ra.
              </p>
            </div>
          </header>

          <div className="settings-form-grid">
            <label className="settings-field">
              <span className="required-field-label">Tên doanh nghiệp</span>
              <input
                ref={companyNameInputRef}
                type="text"
                value={generalDraft.companyName}
                disabled={!canEditSystem}
                maxLength={80}
                placeholder="VD: NexaSport"
                aria-invalid={Boolean(generalTouched.companyName && !generalDraft.companyName.trim())}
                onChange={(event) =>
                  setGeneralDraft({ ...generalDraft, companyName: event.target.value })
                }
                onBlur={() =>
                  setGeneralTouched((current) => ({ ...current, companyName: true }))
                }
              />
              {generalTouched.companyName && !generalDraft.companyName.trim() ? (
                <small className="field-error" role="alert">
                  Tên doanh nghiệp là bắt buộc.
                </small>
              ) : (
                <small>Hiển thị dưới logo thanh điều hướng và phần mở đầu tiêu đề email.</small>
              )}
            </label>

            <label className="settings-field">
              <span className="required-field-label">Tên hệ thống trên thanh điều hướng</span>
              <input
                ref={systemNameInputRef}
                type="text"
                value={generalDraft.systemName}
                disabled={!canEditSystem}
                maxLength={80}
                placeholder="VD: Workflow"
                aria-invalid={Boolean(generalTouched.systemName && !generalDraft.systemName.trim())}
                onChange={(event) =>
                  setGeneralDraft({ ...generalDraft, systemName: event.target.value })
                }
                onBlur={() =>
                  setGeneralTouched((current) => ({ ...current, systemName: true }))
                }
              />
              {generalTouched.systemName && !generalDraft.systemName.trim() ? (
                <small className="field-error" role="alert">
                  Tên hệ thống trên thanh điều hướng là bắt buộc.
                </small>
              ) : (
                <small>Tên ứng dụng hiển thị nổi bật ở góc trên bên trái thanh menu.</small>
              )}
            </label>

            <label className="settings-field settings-field-full">
              <span>Email bộ phận hỗ trợ kỹ thuật</span>
              <input
                type="email"
                value={generalDraft.supportEmail}
                disabled={!canEditSystem}
                maxLength={120}
                placeholder="support@nexasport.vn"
                onChange={(event) =>
                  setGeneralDraft({ ...generalDraft, supportEmail: event.target.value })
                }
              />
              <small>Hiển thị ở chân email thông báo tự động khi người dùng cần liên hệ hỗ trợ.</small>
            </label>
          </div>

          <footer className="settings-card-footer">
            <button
              className="primary-button compact-button"
              type="button"
              disabled={isSaving || !canEditSystem || !isGeneralDirty}
              onClick={() => void saveSection('general')}
            >
              {savingSection === 'general' ? 'Đang lưu...' : 'Lưu thay đổi'}
            </button>
          </footer>
        </SurfaceCard>
      )}

      {activeTab === 'EMAIL' && emailDraft && (
        <div className="settings-stack">
          <SurfaceCard className="settings-card">
            <header className="settings-card-header">
              <div>
                <h2>Cấu hình gửi email</h2>
                <p>
                  {emailDraft.deliveryChannel === 'WEBHOOK'
                    ? 'Email được gửi qua Google Apps Script Webhook.'
                    : emailDraft.deliveryChannel === 'BREVO'
                      ? 'Email được gửi qua dịch vụ Brevo.'
                      : 'Thiết lập kết nối máy chủ SMTP để gửi email.'}
                </p>
              </div>
              <span className="settings-env-pill">{emailDraft.deliveryConfigured ? 'Đã cấu hình' : 'Chưa cấu hình'}</span>
            </header>

            <div className="settings-toggle-list settings-toggle-list-compact">
              <label className={!canEditSystem ? 'settings-toggle-row is-disabled' : 'settings-toggle-row'}>
                <div className="settings-toggle-copy">
                  <strong>Bật gửi thông báo qua email toàn hệ thống</strong>
                  <small>Khi tắt, hệ thống chỉ gửi thông báo trên chuông Web (In-App) và tạm ngưng gửi email ra ngoài.</small>
                </div>
                <SettingsToggleSwitch
                  disabled={!canEditSystem}
                  checked={emailDraft.enabled}
                  onChange={(checked) =>
                    setEmailDraft({ ...emailDraft, enabled: checked })
                  }
                />
              </label>
            </div>

            <div className="settings-form-grid">
              <label className="settings-field settings-field-full">
                <span>Kênh gửi email</span>
                <input type="text" readOnly value={emailDraft.deliveryChannel === 'WEBHOOK' ? 'Google Apps Script Webhook' : emailDraft.deliveryChannel === 'BREVO' ? 'Brevo' : 'SMTP'} />
              </label>
              {emailDraft.deliveryChannel === 'SMTP' && <>
              <label className="settings-field">
                <span>Máy chủ SMTP (Host)</span>
                <input
                  type="text"
                  disabled={!canEditSystem}
                  placeholder="VD: smtp.gmail.com"
                  value={emailDraft.smtpHost}
                  onChange={(event) =>
                    setEmailDraft({ ...emailDraft, smtpHost: event.target.value })
                  }
                />
              </label>

              <label className="settings-field">
                <span>Cổng kết nối (Port)</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  disabled={!canEditSystem}
                  value={emailDraft.smtpPort}
                  onChange={(event) =>
                    setEmailDraft({
                      ...emailDraft,
                      smtpPort: Math.max(1, Math.min(65535, Number(event.target.value) || 587)),
                    })
                  }
                />
              </label>

              <label className="settings-field">
                <span>Tài khoản đăng nhập SMTP (User)</span>
                <input
                  type="text"
                  disabled={!canEditSystem}
                  placeholder="VD: noreply@nexasport.vn"
                  value={emailDraft.smtpUser}
                  onChange={(event) =>
                    setEmailDraft({ ...emailDraft, smtpUser: event.target.value })
                  }
                />
              </label>

              <label className="settings-field">
                <span>
                  Mật khẩu ứng dụng (App Password){' '}
                  {emailDraft.hasSmtpPassword && !clearSmtpPassword && (
                    <em className="settings-saved-tag">Đã lưu</em>
                  )}
                </span>
                <input
                  type="password"
                  disabled={!canEditSystem}
                  autoComplete="new-password"
                  placeholder={
                    emailDraft.hasSmtpPassword && !clearSmtpPassword
                      ? '•••••••• (Giữ nguyên mật khẩu đã lưu nếu để trống)'
                      : 'Nhập mật khẩu ứng dụng SMTP mới'
                  }
                  value={smtpPasswordInput}
                  onChange={(event) => {
                    setSmtpPasswordInput(event.target.value)
                    if (event.target.value) setClearSmtpPassword(false)
                  }}
                />
                <small>Mật khẩu được che hoàn toàn và không bao giờ trả về giao diện hay lưu vào Nhật ký hệ thống.</small>
              </label>

              </>}
              <label className="settings-field">
                <span>Địa chỉ email người gửi</span>
                <input
                  type="email"
                  disabled={!canEditSystem}
                  readOnly={emailDraft.deliveryChannel === 'WEBHOOK'}
                  placeholder="VD: noreply@nexasport.vn"
                  value={emailDraft.fromEmail}
                  onChange={(event) =>
                    setEmailDraft({ ...emailDraft, fromEmail: event.target.value })
                  }
                />
                {emailDraft.deliveryChannel === 'WEBHOOK' && (
                  <small>Địa chỉ gửi cố định theo tài khoản Google Apps Script.</small>
                )}
              </label>

              <label className="settings-field">
                <span>Tên hiển thị khi gửi thư</span>
                <input
                  type="text"
                  disabled={!canEditSystem}
                  placeholder="VD: NexaSport Workflow"
                  value={emailDraft.fromName}
                  onChange={(event) =>
                    setEmailDraft({ ...emailDraft, fromName: event.target.value })
                  }
                />
              </label>
            </div>

            <footer className="settings-card-footer">
              <button className="primary-button compact-button" type="button" disabled={isSaving || isSendingTestMail || !canEditSystem || !isSmtpDirty} onClick={() => void saveSection('smtp')}>
                {savingSection === 'smtp' ? 'Đang lưu...' : 'Lưu cấu hình'}
              </button>
            </footer>
          </SurfaceCard>

          <SurfaceCard className="settings-card">
            <div className="settings-test-email-bar">
              <div className="settings-test-email-copy">
                <strong>Kiểm tra kết nối gửi Email thực tế</strong>
                <small>Gửi email thử nghiệm bằng cấu hình đã lưu.</small>
              </div>
              <div className="settings-test-email-controls">
                <input
                  type="email"
                  value={testEmailRecipient}
                  placeholder="Nhập email nhận thử..."
                  aria-label="Địa chỉ email nhận thử"
                  onChange={(event) => setTestEmailRecipient(event.target.value)}
                />
                <button
                  className="secondary-button compact-button"
                  type="button"
                  disabled={!canEditSystem || isSendingTestMail || isSaving || isSmtpDirty}
                  onClick={() => void handleSendTestEmail()}
                >
                  <Send size={14} />
                  <span>{isSendingTestMail ? 'Đang gửi thử...' : 'Gửi email kiểm tra'}</span>
                </button>
              </div>
            </div>
          </SurfaceCard>

          <SurfaceCard className="settings-card">
            <header className="settings-card-header">
              <div>
                <h2>Sự kiện nghiệp vụ gửi Email mặc định</h2>
                <p>Chọn các sự kiện được phép kích hoạt gửi email tự động trên toàn hệ thống.</p>
              </div>
            </header>

            <div className="settings-toggle-list">
              <label className={!canEditSystem || !emailDraft.enabled ? 'settings-toggle-row is-disabled' : 'settings-toggle-row'}>
                <div className="settings-toggle-copy">
                  <strong>Có phiếu mới chờ phê duyệt</strong>
                  <small>Gửi email cho người phê duyệt khi phiếu chuyển đến bước của họ.</small>
                </div>
                <SettingsToggleSwitch
                  disabled={!canEditSystem || !emailDraft.enabled}
                  checked={emailDraft.events.approvalAssigned}
                  onChange={(checked) =>
                    setEmailDraft({
                      ...emailDraft,
                      events: { ...emailDraft.events, approvalAssigned: checked },
                    })
                  }
                />
              </label>

              <label className={!canEditSystem || !emailDraft.enabled ? 'settings-toggle-row is-disabled' : 'settings-toggle-row'}>
                <div className="settings-toggle-copy">
                  <strong>Yêu cầu bổ sung thông tin</strong>
                  <small>Gửi email cho người tạo phiếu khi người duyệt trả về yêu cầu bổ sung hoặc khi phiếu được gửi lại.</small>
                </div>
                <SettingsToggleSwitch
                  disabled={!canEditSystem || !emailDraft.enabled}
                  checked={emailDraft.events.revisionRequested}
                  onChange={(checked) =>
                    setEmailDraft({
                      ...emailDraft,
                      events: { ...emailDraft.events, revisionRequested: checked },
                    })
                  }
                />
              </label>

              <label className={!canEditSystem || !emailDraft.enabled ? 'settings-toggle-row is-disabled' : 'settings-toggle-row'}>
                <div className="settings-toggle-copy">
                  <strong>Hoàn tất phê duyệt / Từ chối phiếu</strong>
                  <small>Gửi email thông báo kết quả cuối cùng cho người tạo phiếu.</small>
                </div>
                <SettingsToggleSwitch
                  disabled={!canEditSystem || !emailDraft.enabled}
                  checked={emailDraft.events.decisionCompleted}
                  onChange={(checked) =>
                    setEmailDraft({
                      ...emailDraft,
                      events: { ...emailDraft.events, decisionCompleted: checked },
                    })
                  }
                />
              </label>

              <label className={!canEditSystem || !emailDraft.enabled ? 'settings-toggle-row is-disabled' : 'settings-toggle-row'}>
                <div className="settings-toggle-copy">
                  <strong>Nhắc hạn xử lý SLA của bước phê duyệt</strong>
                  <small>Gửi email nhắc người phê duyệt khi công việc vượt thời hạn SLA được cấu hình trên bước BPMN.</small>
                </div>
                <SettingsToggleSwitch
                  disabled={!canEditSystem || !emailDraft.enabled}
                  checked={emailDraft.events.slaOverdue}
                  onChange={(checked) =>
                    setEmailDraft({
                      ...emailDraft,
                      events: { ...emailDraft.events, slaOverdue: checked },
                    })
                  }
                />
              </label>
            </div>

            <footer className="settings-card-footer">
              <button
                className="primary-button compact-button"
                type="button"
                disabled={isSaving || !canEditSystem || !isEmailEventsDirty}
                onClick={() => void saveSection('email-events')}
              >
                {savingSection === 'email-events' ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </footer>
          </SurfaceCard>
        </div>
      )}

      {activeTab === 'SECURITY' && securityDraft && (
        <div className="settings-stack">
          <SurfaceCard className="settings-card">
            <header className="settings-card-header">
              <div>
                <h2>Chính sách mật khẩu & Xác thực</h2>
                <p>
                  Ràng buộc trực tiếp vào luồng Đổi mật khẩu, Đặt lại mật khẩu và cơ chế khóa tạm tài khoản khi đăng nhập sai nhiều lần (tự động ghi nhận vào Nhật ký hệ thống).
                </p>
              </div>
            </header>

            <div className="settings-form-grid">
              <label className="settings-field">
                <span>Độ dài mật khẩu tối thiểu (ký tự)</span>
                <input
                  type="number"
                  min={6}
                  max={32}
                  disabled={!canEditSystem}
                  value={securityDraft.minPasswordLength}
                  onChange={(event) =>
                    setSecurityDraft({
                      ...securityDraft,
                      minPasswordLength: Math.max(6, Math.min(32, Number(event.target.value) || 8)),
                    })
                  }
                />
                <small>Mặc định chuẩn doanh nghiệp: tối thiểu 8 ký tự.</small>
              </label>

              <label className="settings-field">
                <span>Số lần đăng nhập sai tối đa trước khi khóa tạm</span>
                <input
                  type="number"
                  min={3}
                  max={20}
                  disabled={!canEditSystem}
                  value={securityDraft.maxFailedLoginAttempts}
                  onChange={(event) =>
                    setSecurityDraft({
                      ...securityDraft,
                      maxFailedLoginAttempts: Math.max(3, Math.min(20, Number(event.target.value) || 5)),
                    })
                  }
                />
                <small>Vượt quá ngưỡng này trong 15 phút sẽ tạm khóa đăng nhập tài khoản.</small>
              </label>

              <label className="settings-field">
                <span>Thời gian khóa tạm tài khoản khi đăng nhập sai (phút)</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  disabled={!canEditSystem}
                  value={securityDraft.lockoutDurationMinutes}
                  onChange={(event) =>
                    setSecurityDraft({
                      ...securityDraft,
                      lockoutDurationMinutes: Math.max(1, Math.min(120, Number(event.target.value) || 10)),
                    })
                  }
                />
                <small>Tài khoản tự động mở khóa sau thời gian này.</small>
              </label>

              <label className="settings-field">
                <span>Thời hạn tối đa của một phiên đăng nhập (giờ)</span>
                <input
                  type="number"
                  min={1}
                  max={168}
                  disabled={!canEditSystem}
                  value={securityDraft.sessionTtlHours}
                  onChange={(event) =>
                    setSecurityDraft({
                      ...securityDraft,
                      sessionTtlHours: Math.max(1, Math.min(168, Number(event.target.value) || 24)),
                    })
                  }
                />
                <small>Áp dụng cho các phiên đăng nhập mới tạo (từ 1 giờ đến 168 giờ / 7 ngày).</small>
              </label>
            </div>

            <div className="settings-toggle-list">
              <label className={!canEditSystem ? 'settings-toggle-row is-disabled' : 'settings-toggle-row'}>
                <div className="settings-toggle-copy">
                  <strong>Bắt buộc mật khẩu có ít nhất 1 chữ cái in hoa (A–Z)</strong>
                </div>
                <SettingsToggleSwitch
                  disabled={!canEditSystem}
                  checked={securityDraft.requireUppercase}
                  onChange={(checked) =>
                    setSecurityDraft({
                      ...securityDraft,
                      requireUppercase: checked,
                    })
                  }
                />
              </label>

              <label className={!canEditSystem ? 'settings-toggle-row is-disabled' : 'settings-toggle-row'}>
                <div className="settings-toggle-copy">
                  <strong>Bắt buộc mật khẩu có ít nhất 1 chữ số (0–9)</strong>
                </div>
                <SettingsToggleSwitch
                  disabled={!canEditSystem}
                  checked={securityDraft.requireNumber}
                  onChange={(checked) =>
                    setSecurityDraft({
                      ...securityDraft,
                      requireNumber: checked,
                    })
                  }
                />
              </label>
            </div>

            <footer className="settings-card-footer">
              <button
                className="primary-button compact-button"
                type="button"
                disabled={isSaving || !canEditSystem || !isSecurityDirty}
                onClick={() => void saveSection('security')}
              >
                {savingSection === 'security' ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </footer>
          </SurfaceCard>
        </div>
      )}
        </div>
      </div>
    </div>
  )
}
