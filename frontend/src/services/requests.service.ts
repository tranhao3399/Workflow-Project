import type {
  ApprovalHistory,
  AvailableFormDefinition,
  ManagedDepartmentOption,
  PaginatedResponse,
  Request as RequestRecord,
  RequestComposeContext,
  RequestFilter,
  RecreateDraftResult,
  RequestSummary,
} from '../types/workflow'
import { apiClient } from './api-client'
import type { ApiDataResponse } from './api-client'
import { withQuery } from './query-params'

export interface CreateRequestInput {
  operationId?: string
  title?: string
  formData?: Record<string, unknown>
  submit?: boolean
}

export interface UpdateRequestInput {
  expectedVersion?: number
  title?: string
  formData?: Record<string, unknown>
}

export async function getAvailableForms(): Promise<AvailableFormDefinition[]> {
  return (await apiClient<ApiDataResponse<AvailableFormDefinition[]>>('/requests/available-forms')).data
}

export async function getRequestComposeContext(formDefinitionId: string): Promise<RequestComposeContext> {
  return (await apiClient<ApiDataResponse<RequestComposeContext>>(`/requests/compose/${encodeURIComponent(formDefinitionId)}`)).data
}

export function listOwnRequests(filter: RequestFilter = {}): Promise<PaginatedResponse<RequestSummary>> {
  return apiClient(withQuery('/requests', filter))
}

export function listManagedRequests(filter: RequestFilter = {}): Promise<PaginatedResponse<RequestSummary>> {
  return apiClient(withQuery('/requests/managed', filter))
}

/** Ask the existing scoped list rather than reproducing organization rules in the client. */
export async function isRequestInManagedList(request: Pick<RequestRecord, 'id' | 'requestNo'>): Promise<boolean> {
  if (!request.requestNo?.trim()) return false
  let page = 1
  while (true) {
    const result = await listManagedRequests({ search: request.requestNo, page, limit: 100 })
    if (result.data.some(item => item.id === request.id)) return true
    if (page >= result.pagination.totalPages) return false
    page++
  }
}

export async function getManagedDepartments(): Promise<ManagedDepartmentOption[]> {
  return (await apiClient<ApiDataResponse<ManagedDepartmentOption[]>>('/requests/managed/departments')).data
}

export async function getRequest(id: string): Promise<RequestRecord> {
  return (await apiClient<ApiDataResponse<RequestRecord>>(`/requests/${encodeURIComponent(id)}`)).data
}

export async function getRequestHistory(id: string): Promise<ApprovalHistory[]> {
  return (await apiClient<ApiDataResponse<ApprovalHistory[]>>(`/requests/${encodeURIComponent(id)}/history`)).data
}

export async function addRequestComment(id: string, comment: string): Promise<ApprovalHistory> {
  return (
    await apiClient<ApiDataResponse<ApprovalHistory>>(`/requests/${encodeURIComponent(id)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    })
  ).data
}

export async function createRequest(
  formDefinitionId: string,
  input?: CreateRequestInput,
): Promise<RequestRecord> {
  return (await apiClient<ApiDataResponse<RequestRecord>>('/requests', {
    method: 'POST',
    body: JSON.stringify({ formDefinitionId, ...input }),
  })).data
}

export async function updateRequest(id: string, input: UpdateRequestInput): Promise<RequestRecord> {
  return (await apiClient<ApiDataResponse<RequestRecord>>(`/requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })).data
}

export async function recreateRequestFromDraft(id: string): Promise<RecreateDraftResult> {
  return (await apiClient<ApiDataResponse<RecreateDraftResult>>(`/requests/${encodeURIComponent(id)}/recreate`, {
    method: 'POST',
  })).data
}

async function transitionRequest(id: string, action: 'submit' | 'resubmit', expectedVersion?: number): Promise<RequestRecord> {
  return (await apiClient<ApiDataResponse<RequestRecord>>(`/requests/${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
    ...(expectedVersion == null ? {} : { body: JSON.stringify({ expectedVersion }) }),
  })).data
}

export const submitRequest = (id: string, version?: number) => transitionRequest(id, 'submit', version)
export const resubmitRequest = (id: string, version?: number) => transitionRequest(id, 'resubmit', version)

export async function deleteRequest(id: string): Promise<{ id: string }> {
  return (await apiClient<ApiDataResponse<{ id: string }>>(`/requests/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })).data
}
