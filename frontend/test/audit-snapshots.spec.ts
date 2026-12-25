import { describe, expect, it } from 'vitest'
import { auditChangeDetails, auditFieldValue, flattenAuditSnapshot } from '../src/utils/audit-display'

describe('shared audit snapshot presentation', () => {
  it('uses the recorded role group without guessing ObjectId-to-role order for old account logs', () => {
    const ids = ['64b64b64b64b64b64b64b601', '64b64b64b64b64b64b64b602']
    expect(auditFieldValue({ after: { roleIds: ids, roles: ['MANAGER', 'ACCOUNTANT'] } }, 'roleIds', 'after', ids)).toBe('MANAGER, ACCOUNTANT')
    expect(auditFieldValue({ after: { roleIds: ids, roles: ['MANAGER'] } }, 'roleIds', 'after', ids)).toContain('Chưa có snapshot định danh')
  })
  it('uses recorded names and codes instead of current master data, while raw IDs remain intact', () => {
    const id = '64b64b64b64b64b64b64b601'
    const changes = { before: { departmentId: null }, after: { departmentId: id }, references: {
      before: { departmentId: null }, after: { departmentId: { id, type: 'departments', name: 'Phòng Mua hàng', code: 'PUR' } },
    } }
    const rows = auditChangeDetails(changes, [{ key: 'departmentId', label: 'Phòng ban', format: () => 'Tên hiện tại đã đổi' }])
    expect(rows).toEqual(['Phòng ban: Không có → Phòng Mua hàng (PUR)'])
    expect(rows.join()).not.toContain(id)
    expect(changes.after.departmentId).toBe(id)
  })
  it('shows all actual business changes including cleared descriptions and nested configuration, with no unchanged rows', () => {
    const rows = auditChangeDetails({ before: { name: 'Same', description: 'Old', settings: { allowSaveDraft: true } },
      after: { name: 'Same', description: '', settings: { allowSaveDraft: false } } }, [])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toBe('Mô tả: Old → Chưa cập nhật')
    expect(rows[1]).toBe('Thiết lập biểu mẫu / Cho phép lưu nháp: Có → Không')
  })
  it('does not guess identities for legacy logs and masks previously stored citizen IDs without modifying them', () => {
    const raw = '123456789012'
    expect(auditFieldValue(undefined, 'managerId', 'after', '64b64b64b64b64b64b64b601', () => 'Current name'))
      .toBe('Chưa có snapshot định danh')
    expect(auditFieldValue(undefined, 'citizenId', 'before', raw)).toBe('••••••••9012')
    expect(raw).toBe('123456789012')
  })
  it('flattens workflow configuration and keeps the reference path aligned with its stored identity', () => {
    expect(flattenAuditSnapshot({ steps: [{ assigneeRule: { roleIds: ['role-id'] }, dueInHours: 24 }] })).toEqual({
      'steps.0.assigneeRule.roleIds': ['role-id'], 'steps.0.dueInHours': 24,
    })
  })
})
