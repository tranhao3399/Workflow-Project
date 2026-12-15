import type {
  GeneralSystemSettings,
  MySettingsBundle,
  PersonalPreferences,
  PublicSystemSettings,
  SecuritySystemSettings,
  SystemSettings,
  EmailEventSettings,
} from '../types/settings'
import type { DashboardView } from '../types/erp'
import { apiClient } from './api-client'
import { configurePasswordPolicy } from '../utils/password-policy'

export interface UpdateSystemSettingsInput {
  general?: Partial<Pick<GeneralSystemSettings, 'companyName' | 'systemName' | 'companyTagline' | 'supportEmail' | 'dateFormat'>>
  email?: {
    enabled?: boolean
    smtpHost?: string
    smtpPort?: number
    smtpSecure?: boolean
    smtpUser?: string
    smtpPassword?: string
    clearSmtpPassword?: boolean
    fromEmail?: string
    fromName?: string
    events?: Partial<EmailEventSettings>
  }
  security?: Partial<SecuritySystemSettings>
}

export interface UpdatePersonalPreferencesInput {
  emailNotifications?: Partial<EmailEventSettings>
  workspace?: {
    defaultDashboardView?: DashboardView | ''
    defaultPageSize?: 10 | 20 | 50
    sidebarCollapsedByDefault?: boolean
  }
}

export async function getPublicSettings(): Promise<PublicSystemSettings> {
  const settings = await apiClient<PublicSystemSettings>('/settings/public')
  configurePasswordPolicy(settings.security)
  return settings
}

export function getMySettings(): Promise<MySettingsBundle> {
  return apiClient<MySettingsBundle>('/settings/me')
}

export function updateMyPreferences(input: UpdatePersonalPreferencesInput): Promise<PersonalPreferences> {
  return apiClient<PersonalPreferences>('/settings/me/preferences', {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function revokeOtherSessions(): Promise<{ revokedCount: number }> {
  return apiClient<{ revokedCount: number }>('/settings/me/sessions/revoke-others', {
    method: 'POST',
  })
}

export function revokeSession(sessionId: string): Promise<{ revoked: boolean }> {
  return apiClient<{ revoked: boolean }>(`/settings/me/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  })
}

export async function updateSystemSettings(input: UpdateSystemSettingsInput): Promise<SystemSettings> {
  const settings = await apiClient<SystemSettings>('/settings/system', {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
  configurePasswordPolicy(settings.security)
  return settings
}

export function sendTestSystemEmail(recipientEmail: string): Promise<{ sent: boolean; message: string }> {
  return apiClient<{ sent: boolean; message: string }>('/settings/system/test-email', {
    method: 'POST',
    body: JSON.stringify({ recipientEmail }),
  })
}
