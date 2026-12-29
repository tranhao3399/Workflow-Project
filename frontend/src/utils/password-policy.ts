import type { PublicSystemSettings } from '../types/settings.js'

let policy: PublicSystemSettings['security'] | undefined

export function configurePasswordPolicy(security: PublicSystemSettings['security']): void {
  policy = security
}

export function passwordPolicyError(password: string): string | undefined {
  if (!password) return 'Mật khẩu không được để trống.'
  if (new TextEncoder().encode(password).length > 72) return 'Mật khẩu không được vượt quá 72 byte UTF-8.'
  // The server validates current settings even if the public settings request failed.
  if (!policy) return undefined
  if (password.length < policy.minPasswordLength) return `Mật khẩu phải có ít nhất ${policy.minPasswordLength} ký tự.`
  if (policy.requireUppercase && !/[A-Z]/.test(password)) return 'Mật khẩu phải chứa ít nhất 1 chữ cái in hoa.'
  if (policy.requireNumber && !/\d/.test(password)) return 'Mật khẩu phải chứa ít nhất 1 chữ số.'
  return undefined
}
