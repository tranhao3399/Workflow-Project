import { ApiError } from '../services/api-client'

export function getDefinitionDraftConflict(error: unknown, code: string) {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== code) return
  const details = error.details
  if (typeof details !== 'object' || details === null || !('id' in details) || !('name' in details) || !('version' in details)) return
  if (typeof details.id !== 'string' || typeof details.name !== 'string' || typeof details.version !== 'number') return
  return { id: details.id, name: details.name, version: details.version }
}
