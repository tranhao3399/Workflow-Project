import type { UserRole } from './auth'

export interface User {
  id: string
  fullName: string
  email: string
  department: string
  role: UserRole
  roles?: UserRole[]
  roleIds?: string[]
  roleNames?: string[]
  employeeId?: string
  employeeCode?: string
  avatarUrl?: string
  isActive: boolean
  lastLoginAt?: string
  createdAt: string
  updatedAt: string
}

export interface UserFormValues {
  employeeId: string
  email: string
  roleIds: string[]
  isActive: boolean
}

export type UserActivityAction = string

export interface UserActivityLog {
  summary?: string
  metadata?: Record<string, unknown>
  id: string
  actorId: string
  occurredAt: string
  action: UserActivityAction
  resourceType: string
  resourceCode?: string
  outcome: 'SUCCESS' | 'FAILED'
  description: string
  actorName?: string
  actorEmployeeCode?: string
  changes?: { before?: Record<string, unknown>; after?: Record<string, unknown> }
}
