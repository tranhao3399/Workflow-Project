import { apiClient } from './api-client'

export interface EmployeeAuditLog {
  metadata?: Record<string, unknown>
  _id?: string
  id?: string
  occurredAt: string
  actor: { userId?: string; fullName?: string; employeeCode?: string; rolesAtTime?: string[] }
  action: string
  resource: { type: string; id: string; code?: string }
  changes?: { before?: Record<string, unknown>; after?: Record<string, unknown> }
}

const relevantActions = new Set([
  'EMPLOYEE.CREATED', 'EMPLOYEE.UPDATED', 'EMPLOYEE.ACTIVATED', 'EMPLOYEE.DEACTIVATED', 'EMPLOYEE.AVATAR_UPDATED', 'EMPLOYEE.AVATAR_REMOVED',
  'USER.EMPLOYEE_LINKED', 'USER.EMPLOYEE_UNLINKED', 'USER.CREATED', 'USER.UPDATED', 'USER.DEACTIVATED',
])

interface AuditResponse { data: EmployeeAuditLog[] }

export function getEmployeeAuditLogs(employeeId: string): Promise<EmployeeAuditLog[]> {
  return getResourceAuditLogs('EMPLOYEE', employeeId)
}

export function getLinkedUserAuditLogs(userId: string): Promise<EmployeeAuditLog[]> {
  return getResourceAuditLogs('USER', userId)
}

async function getResourceAuditLogs(type: 'EMPLOYEE' | 'USER', id: string): Promise<EmployeeAuditLog[]> {
  const response = await apiClient<AuditResponse>(`/audit-logs?resourceType=${type}&resourceId=${encodeURIComponent(id)}&page=1&limit=100`)
  return response.data.filter((event) => relevantActions.has(event.action))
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
