import { describe, expect, it } from 'vitest'
import { formatAuditSentence } from '../src/utils/audit-display'
import { definitionAuditHeading } from '../src/utils/definition-audit'
import { definitionHistoryPresentation } from '../src/utils/definition-change-display'

const form = { resourceType: 'FORM_DEFINITION', resourceName: 'Đề nghị mua sắm', actor: { email: 'admin2' } }
const workflow = { resourceType: 'WORKFLOW_DEFINITION', resourceName: 'Duyệt mua sắm', actor: form.actor }

describe('definition audit presentation', () => {
  it.each([
    ['FORM.CREATED', 'đã tạo', { after: { version: 1 } }, 'Đề nghị mua sắm', 1],
    ['FORM.UPDATED', 'đã cập nhật', { after: { version: 2 } }, 'Tên đã lưu lúc sửa', 2],
    ['FORM.DELETED', 'đã xóa bản nháp', { before: { status: 'DRAFT', version: 7 } }, 'Đề nghị mua sắm', 7],
    ['FORM.DELETED', 'đã xóa', { before: { status: 'PUBLISHED', version: 2 } }, 'Đề nghị mua sắm', 2],
  ] as const)('uses evidence in %s', (action, verb, record, name, version) => {
    const changes = verb === 'đã cập nhật' ? { after: { ...('after' in record ? record.after : {}), name } } : record
    expect(formatAuditSentence({ ...form, action, changes })).toBe(`admin2 ${verb} biểu mẫu “${name}” (v${version}).`)
  })

  it('uses the recorded version and source name for a nonconsecutive clone', () => {
    expect(formatAuditSentence({ ...workflow, action: 'WORKFLOW.CLONED',
      metadata: { sourceName: 'Tên nguồn', sourceVersion: 2, targetVersion: 8 },
    })).toBe('admin2 đã tạo phiên bản 8 từ quy trình “Tên nguồn” (v2).')
  })

  it('handles a legacy clone without borrowing the new name for its source', () => {
    expect(formatAuditSentence({ ...form, action: 'FORM.CLONED', metadata: { sourceVersion: 2, targetVersion: 7 } }))
      .toBe('admin2 đã tạo phiên bản 7 từ biểu mẫu (v2).')
  })

  it('uses a neutral fallback when legacy history has no name, state or version', () => {
    expect(formatAuditSentence({ ...form, resourceName: 'undefined', action: 'FORM.DELETED', metadata: { version: null } }))
      .toBe('admin2 đã xóa biểu mẫu.')
  })

  it('keeps failed or denied deletion separate from successful deletion', () => {
    for (const outcome of ['FAILED', 'DENIED']) {
      const sentence = formatAuditSentence({ ...workflow, action: 'WORKFLOW.DELETED', outcome, changes: { before: { status: 'DRAFT', version: 2 } } })
      expect(sentence).not.toContain('đã xóa')
      expect(sentence).toMatch(/không (thể|được phép) xóa bản nháp quy trình/)
    }
  })

  it('does not confuse the archived version with the replacement version or invent withdrawal versions', () => {
    expect(formatAuditSentence({ ...workflow, action: 'WORKFLOW.ARCHIVED', metadata: { sourceVersion: 2, targetVersion: 8 } }))
      .toBe('admin2 đã lưu trữ quy trình “Duyệt mua sắm” (v2).')
    expect(formatAuditSentence({ ...form, action: 'FORM.REVERTED_TO_DRAFT', metadata: { version: 9 } }))
      .toBe('admin2 đã thu hồi biểu mẫu “Đề nghị mua sắm” (v9) về bản nháp.')
  })

  it.each([
    ['FORM_ONLY', 'đã phát hành biểu mẫu “Đề nghị mua sắm” (v3) và tiếp tục sử dụng quy trình “Duyệt mua sắm” (v2).'],
    ['WORKFLOW_ONLY', 'đã phát hành quy trình “Duyệt mua sắm” (v2) cho biểu mẫu “Đề nghị mua sắm” (v3).'],
    ['FULL_PACKAGE', 'đã phát hành đồng thời biểu mẫu “Đề nghị mua sắm” (v3) và quy trình “Duyệt mua sắm” (v2).'],
  ])('formats publication mode %s', (publishMode, text) => {
    expect(formatAuditSentence({ ...form, resourceType: 'DEFINITION_PACKAGE', action: 'DEFINITION_PACKAGE.PUBLISHED', metadata: {
      publishMode, formName: form.resourceName, workflowName: workflow.resourceName, formVersion: 3, workflowVersion: 2,
    } })).toBe(`admin2 ${text}`)
  })

  it('does not infer simultaneous publication when the legacy event lacks a mode', () => {
    expect(formatAuditSentence({ ...form, resourceType: 'DEFINITION_PACKAGE', action: 'DEFINITION_PACKAGE.PUBLISHED',
      metadata: { formVersion: 2, workflowVersion: 3 },
    })).toBe('admin2 đã ghi nhận việc phát hành cho biểu mẫu “Đề nghị mua sắm” (v2) và quy trình (v3).')
  })

  it('presents reuse as effective pairing and describes changes using captured form names', () => {
    const resource = { type: workflow.resourceType }
    const reused = { ...workflow, action: 'WORKFLOW.REUSED', metadata: { previousFormName: 'Tên cũ', previousFormVersion: 2, formName: 'Tên mới', formVersion: 4, workflowVersion: 9 } }
    expect(formatAuditSentence(reused)).toBe('admin2 đã tiếp tục sử dụng quy trình “Duyệt mua sắm” (v9) cho biểu mẫu “Tên mới” (v4).')
    expect(definitionHistoryPresentation({ ...reused, resource }).rows[0]).toMatchObject({
      label: 'Biểu mẫu áp dụng', before: 'Tên cũ (v2)', after: 'Tên mới (v4)',
    })
    expect(definitionHistoryPresentation({ resource, action: 'WORKFLOW.UPDATED',
      metadata: { sourceFormName: 'Mua sắm', sourceFormVersion: 2, targetFormName: 'Mua sắm', targetFormVersion: 3 },
      changes: { before: { formDefinitionId: '507f1f77bcf86cd799439011' }, after: { formDefinitionId: '507f1f77bcf86cd799439012' } },
    }).rows[0]).toMatchObject({ label: 'Biểu mẫu liên kết', before: 'Mua sắm (v2)', after: 'Mua sắm (v3)' })
  })

  it('localizes state only at the semantic path and filters technical layout', () => {
    const resource = { type: workflow.resourceType }
    const layout = { before: { steps: [{ stepKey: 'CHECK', uiPosition: { x: 1 } }] }, after: { steps: [{ stepKey: 'CHECK', uiPosition: { x: 2 } }] } }
    expect(definitionHistoryPresentation({ resource, action: 'WORKFLOW.UPDATED', changes: layout })).toMatchObject({ rows: [], layoutOnly: true })
    const mixed = definitionHistoryPresentation({ resource, action: 'WORKFLOW.UPDATED', changes: {
      before: { ...layout.before, status: 'DRAFT', name: 'DRAFT', __v: 1 },
      after: { ...layout.after, status: 'ARCHIVED', name: 'PUBLISHED', __v: 2 },
    } })
    expect(mixed.rows).toMatchObject([
      { label: 'Trạng thái', before: 'Nháp', after: 'Đã lưu trữ' },
      { label: 'Tên', before: 'DRAFT', after: 'PUBLISHED' },
    ])
  })

  it('titles action details without counting snapshots as updates', () => {
    expect(definitionAuditHeading('FORM.CREATED', 'create')).toBe('Dữ liệu sau khi tạo')
    expect(definitionAuditHeading('FORM.DELETED', 'delete')).toBe('Dữ liệu trước khi xóa')
    expect(definitionAuditHeading('WORKFLOW.CLONED', 'create')).toBe('Thông tin phiên bản mới')
    expect(definitionAuditHeading('WORKFLOW.PUBLISHED', 'update')).toBe('Thông tin phát hành')
    expect(definitionAuditHeading('WORKFLOW.REVERTED_TO_DRAFT', 'update')).toBe('Thông tin thu hồi')
    expect(definitionAuditHeading('WORKFLOW.ARCHIVED', 'update')).toBe('Thông tin lưu trữ')
  })
})
