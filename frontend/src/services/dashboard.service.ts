import type { DashboardData, DashboardRequestStatus, DashboardView } from '../types/erp'
import { apiClient } from './api-client'
import type { ApiDataResponse } from './api-client'

export async function getDashboard(view?: DashboardView, requestStatus?: DashboardRequestStatus): Promise<DashboardData> {
  const query = new URLSearchParams()
  if (view) query.set('view', view)
  if (requestStatus) query.set('requestStatus', requestStatus)
  return apiClient<ApiDataResponse<DashboardData>>(`/dashboard${query.size ? `?${query}` : ''}`).then((response) => response.data)
}
