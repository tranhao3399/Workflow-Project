import { apiClient } from './api-client'
import type { PaginatedResponse } from '../types/workflow'

export async function listResourceHistory<T>(path: string): Promise<T[]> {
  const first = await apiClient<PaginatedResponse<T>>(`${path}?page=1&limit=50`)
  const records = [...first.data]
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const next = await apiClient<PaginatedResponse<T>>(`${path}?page=${page}&limit=50`)
    records.push(...next.data)
  }
  return records
}
