import type { DashboardView } from './erp.js'

export interface GeneralSystemSettings {
  companyName: string
  systemName: string
  companyTagline: string
  supportEmail: string
  timezone: string
  dateFormat: 'dd/MM/yyyy' | 'yyyy-MM-dd'
}

export interface EmailEventSettings {
  approvalAssigned: boolean
  revisionRequested: boolean
  decisionCompleted: boolean
  slaOverdue: boolean
}

export interface EmailSystemSettings {
  deliveryChannel: 'WEBHOOK' | 'BREVO' | 'SMTP'
  deliveryConfigured: boolean
  enabled: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  fromEmail: string
  fromName: string
  hasSmtpPassword: boolean
  hasEnvFallback?: boolean
  events: EmailEventSettings
}

export interface SecuritySystemSettings {
  minPasswordLength: number
  requireUppercase: boolean
  requireNumber: boolean
  requireSpecialChar: boolean
  maxFailedLoginAttempts: number
  lockoutDurationMinutes: number
  sessionTtlHours: number
}

export interface SystemSettings {
  general: GeneralSystemSettings
  email: EmailSystemSettings
  security: SecuritySystemSettings
  updatedAt?: string
}

export interface PublicSystemSettings {
  general: GeneralSystemSettings
  security: Pick<
    SecuritySystemSettings,
    'minPasswordLength' | 'requireUppercase' | 'requireNumber' | 'requireSpecialChar'
  >
}

export interface PersonalPreferences {
  emailNotifications: EmailEventSettings
  workspace: {
    defaultDashboardView?: DashboardView
    defaultPageSize: 10 | 20 | 50
    sidebarCollapsedByDefault: boolean
  }
}

export interface ActiveUserSession {
  id: string
  ipAddress: string
  userAgent: string
  createdAt: string
  lastSeenAt: string
  expiresAt: string
  isCurrent: boolean
}

export interface MySettingsBundle {
  emailDeliveryEnabled?: boolean
  preferences: PersonalPreferences
  canApprove: boolean
  canManageSystemSettings: boolean
  canEditSystemSettings: boolean
  sessions: ActiveUserSession[]
  system?: SystemSettings
}
