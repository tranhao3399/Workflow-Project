import { apiClient } from './api-client'
import type { AuditLogRecord, AuditLogPagination } from '../types/audit-logs'

export type DefinitionResourceType = 'FORM_DEFINITION' | 'WORKFLOW_DEFINITION'
export type DefinitionActivity = Pick<AuditLogRecord, '_id' | 'occurredAt' | 'actor' | 'action' | 'resource' | 'outcome' | 'description' | 'changes' | 'metadata'>

export function getDefinitionActivity(resourceType: DefinitionResourceType, id: string, page = 1): Promise<{
  data: DefinitionActivity[]
  pagination: AuditLogPagination
}> {
  const endpoint = resourceType === 'FORM_DEFINITION' ? 'form-definitions' : 'workflow-definitions'
  return apiClient(`/${endpoint}/${encodeURIComponent(id)}/activity?page=${page}&limit=5`)
}
