import { describe, expect, it } from 'vitest'
import { auditPerformerLabel, formatAuditSentence, formatAuditSentenceParts, isMaintenanceAudit } from '../src/utils/audit-display'

const base = { action: 'EMPLOYEE.UPDATED', resourceType: 'EMPLOYEE', resourceName: 'Đỗ Khánh Dũng' }
const metadata = { source: 'authorized-atlas-maintenance', reason: 'Đồng bộ dữ liệu đã xác nhận' }

describe('audit performer presentation', () => {
  it('uses a stored account email when no employee name exists and never infers a user name from the ADMIN role', () => {
    expect(auditPerformerLabel({ actor: { userId: 'u', email: 'admin@example.test' } })).toBe('admin@example.test')
    expect(auditPerformerLabel({ actor: { userId: 'u', rolesAtTime: ['ADMIN'] } })).toBe('Chưa xác định người thực hiện')
    expect(auditPerformerLabel({ actor: { kind: 'SYSTEM' } })).toBe('Hệ thống')
  })
  it('keeps a web user name even when it contains Codex or a maintenance source is attached to an identified user', () => {
    const input = { ...base, actor: { userId: 'web-user', fullName: ' Nguyễn Codex ', employeeCode: ' NV-001 ' }, metadata }
    expect(isMaintenanceAudit(input)).toBe(false)
    expect(formatAuditSentence(input)).toBe('Nguyễn Codex (NV-001) đã cập nhật nhân viên "Đỗ Khánh Dũng".')
    expect(formatAuditSentenceParts(input).actor).toBe('Nguyễn Codex (NV-001)')
    expect(auditPerformerLabel({ ...input, currentUserId: 'web-user' })).toBe('Nguyễn Codex (NV-001)')
  })

  it('keeps System for genuine automatic tasks', () => {
    const input = { ...base, actor: {}, metadata: { source: 'sla-scheduler' } }
    expect(isMaintenanceAudit(input)).toBe(false)
    expect(formatAuditSentence(input)).toBe('Hệ thống đã cập nhật nhân viên "Đỗ Khánh Dũng".')
    expect(formatAuditSentenceParts(input).actor).toBe('Hệ thống')
    expect(auditPerformerLabel(input)).toBe('Hệ thống')
  })

  it.each(['Codex', 'Hệ thống', 'Bảo trì dữ liệu', 'Tên tác nhân khác', ''])('hides the stored maintenance actor %j using source and missing user ID', (fullName) => {
    const input = { ...base, actor: { fullName, rolesAtTime: ['ADMIN'] }, actorLabel: fullName, metadata,
      occurredAt: '2026-12-22T08:00:00.000Z',
      changes: { before: { phone: '0900000001' }, after: { phone: '0900000002' } },
    }
    const stored = JSON.stringify(input)
    const sentence = 'Đã cập nhật nhân viên "Đỗ Khánh Dũng".'
    expect(isMaintenanceAudit(input)).toBe(true)
    expect(formatAuditSentence(input)).toBe(sentence)
    expect(formatAuditSentenceParts(input)).toEqual({ prefix: '', actor: '', suffix: sentence })
    expect(auditPerformerLabel(input) || '—').toBe('—')
    expect(JSON.stringify(input)).toBe(stored)
  })

  it('does not infer maintenance from a name or omit an unknown actor without the exact source marker', () => {
    expect(formatAuditSentence({ ...base, actor: { fullName: 'Codex' }, metadata: { source: 'another-source' } }).startsWith('Codex ')).toBe(true)
    expect(formatAuditSentence({ ...base, actor: {} }).startsWith('Chưa xác định người thực hiện ')).toBe(true)
    expect(isMaintenanceAudit({ actor: { userId: 'u' }, metadata })).toBe(false)
    expect(isMaintenanceAudit({ actor: { userId: '  ' }, metadata })).toBe(true)
  })

  it('does not strip a matching word from the affected object name or leave surrounding spaces', () => {
    const input = { ...base, resourceName: 'Codex Support', actor: { fullName: 'Codex' }, metadata }
    const sentence = formatAuditSentence(input)
    expect(sentence).toBe('Đã cập nhật nhân viên "Codex Support".')
    expect(sentence).toBe(sentence.trim())
    expect(sentence).not.toContain('  ')
  })
})
