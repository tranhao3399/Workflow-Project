import { apiClient } from './api-client'
import type { AuditChangesDisplay } from '../utils/audit-display'

export interface EmployeeAuditLog {
  metadata?: Record<string, unknown>
  _id?: string
  id?: string
  occurredAt: string
  actor: { userId?: string; fullName?: string; employeeCode?: string; rolesAtTime?: string[] }
  action: string
  summary?: string
  resource: { type: string; id: string; code?: string }
  changes?: AuditChangesDisplay
}

interface AuditResponse { data: EmployeeAuditLog[]; pagination?: { totalPages: number } }

export function getEmployeeAuditLogs(employeeId: string): Promise<EmployeeAuditLog[]> {
  return getResourceAuditLogs('EMPLOYEE', employeeId)
}

export function getLinkedUserAuditLogs(userId: string): Promise<EmployeeAuditLog[]> {
  return getResourceAuditLogs('USER', userId)
}

async function getResourceAuditLogs(type: 'EMPLOYEE' | 'USER', id: string): Promise<EmployeeAuditLog[]> {
  const logs: EmployeeAuditLog[] = []
  let page = 1
  while (true) {
    const response = await apiClient<AuditResponse>(`/${type === 'EMPLOYEE' ? 'employees' : 'users'}/${encodeURIComponent(id)}/activity?page=${page}&limit=50`)
    logs.push(...response.data.map(event => ({ ...event, actor: event.actor ?? {} })))
    if (page >= (response.pagination?.totalPages ?? 1)) return logs
    page++
  }
}

export function mergeEmployeeAuditLogs(...sources: EmployeeAuditLog[][]): EmployeeAuditLog[] {
  const seen = new Set<string>()
  return sources.flat().filter((event) => {
    const key = event._id ?? event.id ?? `${event.occurredAt}-${event.action}-${event.resource.type}-${event.resource.id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).sort((left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime())
}
