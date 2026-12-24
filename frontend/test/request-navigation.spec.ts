import { describe, expect, it, vi } from 'vitest'
import type { ApprovalTask, Request as RequestRecord } from '../src/types/workflow'
import { isCurrentAssignedTask, resolveRequestNavigation, type RequestNavigationAccess } from '../src/utils/request-navigation'

const request = (overrides: Partial<RequestRecord> = {}) => ({ id: 'request', requesterUserId: 'owner', status: 'IN_PROGRESS', currentApprovalTaskId: 'task', availableActions: { canApprove: true, canReject: true, canRequestRevision: true, canReassign: true }, ...overrides }) as RequestRecord
const task = (overrides: Partial<ApprovalTask> = {}) => ({ id: 'task', requestId: 'request', assigneeUserId: 'actor', status: 'PENDING', availableActions: { canApprove: true, canReject: true, canRequestRevision: true, canReassign: true }, ...overrides }) as ApprovalTask
const access: RequestNavigationAccess = { own: true, approval: true, monitoring: true, monitorAll: false }

describe('request detail navigation after an authorized request read', () => {
  it('uses approval only for the current assignee with server-authorized actions and enabled list access', () => {
    expect(resolveRequestNavigation(request(), task(), 'actor', access)).toBe('approver')
    expect(resolveRequestNavigation(request(), task(), 'actor', { ...access, approval: false }, true)).toBe('monitoring')
  })
  it('sends owners to their own list before considering monitoring, regardless of the URL source', () => {
    expect(resolveRequestNavigation(request(), null, 'owner', access, true)).toBe('requester')
    expect(resolveRequestNavigation(request(), null, 'owner', { ...access, own: false }, true)).toBe('monitoring')
  })
  it('requires per-request monitoring scope instead of assuming every readable request belongs to that list', () => {
    expect(resolveRequestNavigation(request(), null, 'actor', access)).toBe('standalone')
    expect(resolveRequestNavigation(request(), null, 'actor', access, true)).toBe('monitoring')
    expect(resolveRequestNavigation(request(), null, 'actor', { ...access, monitoring: false }, true)).toBe('standalone')
  })
  it('never assigns drafts to monitoring even when a caller has full monitoring rights', () => {
    expect(resolveRequestNavigation(request({ status: 'DRAFT' }), null, 'owner', { ...access, own: false, monitorAll: true }, true)).toBe('standalone')
  })
  it.each([
    ['completed', { status: 'APPROVED' }],
    ['reassigned', { assigneeUserId: 'other' }],
    ['another request', { requestId: 'other-request' }],
    ['stale step', { id: 'old-task' }],
    ['revoked task actions', { availableActions: { canApprove: false, canReject: false, canRequestRevision: false, canReassign: false } }],
  ] as const)('does not open approval for a task that is %s', (_, override) => {
    expect(resolveRequestNavigation(request(), task(override), 'actor', access)).toBe('standalone')
  })
  it('also requires request-level actions, even if task-level data still says pending', () => {
    const record = request({ availableActions: { canApprove: false, canReject: false, canRequestRevision: false, canReassign: false } })
    expect(resolveRequestNavigation(record, task(), 'actor', access)).toBe('standalone')
    expect(isCurrentAssignedTask(record, task({ requestId: 'different' }), 'actor')).toBe(false)
  })
})

vi.mock('../src/services/api-client', () => ({ apiClient: vi.fn() }))

describe('monitoring scope uses the existing scoped list', () => {
  it('matches the actual ID and checks subsequent pages when search also matches other records', async () => {
    const { apiClient } = await import('../src/services/api-client')
    const { isRequestInManagedList } = await import('../src/services/requests.service')
    vi.mocked(apiClient).mockReset().mockResolvedValueOnce({ data: [{ id: 'other' }], pagination: { page: 1, totalPages: 2 } }).mockResolvedValueOnce({ data: [{ id: 'request' }], pagination: { page: 2, totalPages: 2 } })
    await expect(isRequestInManagedList({ id: 'request', requestNo: 'FORM-000001' })).resolves.toBe(true)
    expect(apiClient).toHaveBeenNthCalledWith(1, expect.stringMatching(/^\/requests\/managed\?.*search=FORM-000001/))
    expect(apiClient).toHaveBeenNthCalledWith(2, expect.stringContaining('page=2'))
  })
  it('returns false for a readable request that is absent from the managed list', async () => {
    const { apiClient } = await import('../src/services/api-client')
    const { isRequestInManagedList } = await import('../src/services/requests.service')
    vi.mocked(apiClient).mockReset().mockResolvedValueOnce({ data: [], pagination: { page: 1, totalPages: 1 } })
    await expect(isRequestInManagedList({ id: 'request', requestNo: 'FORM-000001' })).resolves.toBe(false)
  })
})
