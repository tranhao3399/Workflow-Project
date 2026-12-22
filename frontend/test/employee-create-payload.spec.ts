import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmployee } from '../src/services/employees.service'
import { apiClient } from '../src/services/api-client'

vi.mock('../src/services/api-client', () => ({ apiClient: vi.fn(), apiFormDataClient: vi.fn() }))
afterEach(() => { vi.clearAllMocks() })

describe('TC-EMP-002 employee creation payload', () => {
  it('given a form with display labels and decimal leave days, when creating, then only send accepted DTO fields', async () => {
    vi.mocked(apiClient).mockResolvedValue({ data: { _id: 'created' } })
    const form = {
      employeeCode: 'ignored', fullName: 'QA Employee', workEmail: 'qa@example.com',
      departmentId: 'department', department: 'Display department',
      positionId: 'position', position: 'Display position', workUnitId: 'unit', workUnit: 'Display unit',
      managerName: 'Display manager', departmentHierarchy: [], annualLeaveDays: 12.5,
      isActive: true,
    }
    await createEmployee(form)
    const options = vi.mocked(apiClient).mock.calls[0][1]!
    const payload = JSON.parse(String(options.body))
    expect(payload).toMatchObject({ fullName: form.fullName, departmentId: 'department', positionId: 'position', workUnitId: 'unit', annualLeaveDays: 12.5 })
    for (const field of ['employeeCode', 'department', 'position', 'workUnit', 'managerName', 'departmentHierarchy']) expect(payload).not.toHaveProperty(field)
  })
})
