import { describe, expect, it } from 'vitest'
import { definitionChangeDisplay, definitionHistoryPresentation } from '../src/utils/definition-change-display'

const field = (key: string, label: string, order: number) => ({ key, label, order, type: 'TEXT', required: false })

describe('definition history comparisons', () => {
  it('matches reordered fields by key instead of reporting label and type replacements', () => {
    const before = [field('department', 'Phòng ban', 10), { ...field('date', 'Ngày đề xuất', 20), type: 'DATE' }]
    const after = [{ ...before[1], order: 10 }, { ...before[0], order: 20 }]
    const result = definitionChangeDisplay({ changes: { before: { fields: before }, after: { fields: after } } })
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0].kind).toBe('reordered')
    expect(result.rows.some(row => row.label.includes('Loại') || row.label.includes('Nhãn hiển thị'))).toBe(false)
  })
  it('reports one removed field without manufacturing edits from shifted indexes and order values', () => {
    const result = definitionChangeDisplay({ changes: {
      before: { fields: [field('a', 'A', 10), field('priority', 'Mức độ ưu tiên', 20), field('items', 'Hạng mục', 30)] },
      after: { fields: [field('a', 'A', 10), field('items', 'Hạng mục', 20)] },
    } })
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({ kind: 'removed', after: 'Đã xóa' })
    expect(result.summary).toBe('Xóa 1 trường')
  })
  it('keeps a real table-column type change while matching reordered columns by key', () => {
    const table = (columns: unknown[]) => [{ ...field('items', 'Danh sách hạng mục', 10), type: 'TABLE', tableConfig: { columns } }]
    const before = [field('qty', 'Số lượng', 10), { ...field('amount', 'Thành tiền', 20), type: 'CURRENCY' }]
    const after = [{ ...before[1], type: 'NUMBER', order: 10 }, { ...before[0], order: 20 }]
    const { rows } = definitionChangeDisplay({ changes: { before: { fields: table(before) }, after: { fields: table(after) } } })
    expect(rows.filter(row => row.kind === 'reordered')).toHaveLength(1)
    expect(rows.filter(row => row.kind === 'updated')).toEqual([expect.objectContaining({ label: expect.stringContaining('Cột “Thành tiền” / Loại'), before: 'Tiền tệ', after: 'Số' })])
  })
  it('reports an added field once even if it has a large nested table configuration', () => {
    const newField = { ...field('items', 'Hạng mục', 10), type: 'TABLE', tableConfig: { columns: Array.from({ length: 30 }, (_, i) => field('c'+i, 'Cột '+i, i)), maxRows: 20 } }
    const { rows, summary } = definitionChangeDisplay({ changes: { before: { fields: [] }, after: { fields: [newField] } } })
    expect(rows).toHaveLength(1)
    expect(summary).toBe('Thêm 1 trường')
  })
  it('matches workflow steps by stepKey and ignores storage-array order', () => {
    const start = { stepKey: 'start', name: 'Bắt đầu', type: 'START' }
    const approval = { stepKey: 'approval', name: 'Duyệt', type: 'APPROVAL', dueInHours: 24 }
    const { rows } = definitionChangeDisplay({ changes: { before: { steps: [start, approval] }, after: { steps: [{ ...approval, dueInHours: 48 }, start] } } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ before: '24', after: '48' })
    expect(rows[0].label).toContain('Bước “Duyệt”')
  })
  it('uses separate before/after reference paths when an edited field moves', () => {
    const a = { ...field('a', 'A', 10), groupId: 'old' }, b = field('b', 'B', 20)
    const { rows } = definitionChangeDisplay({ changes: {
      before: { fields: [a, b] }, after: { fields: [{ ...b, order: 10 }, { ...a, order: 20, groupId: 'new' }] },
      references: { before: { 'fields.0.groupId': { id: 'old', type: 'FORM_GROUP', name: 'Nhóm cũ' } }, after: { 'fields.1.groupId': { id: 'new', type: 'FORM_GROUP', name: 'Nhóm mới' } } },
    } })
    expect(rows.find(row => row.label.endsWith('Nhóm biểu mẫu'))).toMatchObject({ before: 'Nhóm cũ', after: 'Nhóm mới' })
  })
  it('does not invent a change for reordered set-like scope identifiers', () => {
    const result = definitionChangeDisplay({ changes: { before: { settings: { allowedDepartmentIds: ['a', 'b'] } }, after: { settings: { allowedDepartmentIds: ['b', 'a'] } } } })
    expect(result.rows).toEqual([])
  })
  it('retains legacy category metadata without requiring full snapshots', () => {
    const result = definitionChangeDisplay({ metadata: { changedDefinition: true } })
    expect(result.summary).toBe('Cấu trúc biểu mẫu: Đã cập nhật')
    expect(result.rows[0].after).toBe('Đã cập nhật')
  })
  it('ignores object property ordering and does not modify the stored snapshots', () => {
    const before = { fields: [field('a', 'A', 10)] }, after = structuredClone(before)
    const serialized = JSON.stringify({ before, after })
    const result = definitionChangeDisplay({ changes: { before, after } })
    expect(result.rows).toEqual([])
    expect(JSON.stringify({ before, after })).toBe(serialized)
  })
})

describe('Form and Workflow history presentation', () => {
  it('shows a single short name or status change inline with both values', () => {
    const name = { changes: { before: { name: 'Đề nghị mua sắm thiết bị' }, after: { name: 'Đề nghị mua sắm' } } }
    expect(definitionHistoryPresentation(name).inlineChange).toBe('Tên: Đề nghị mua sắm thiết bị → Đề nghị mua sắm')
    expect(definitionHistoryPresentation(name).rows).toEqual(definitionChangeDisplay(name).rows)
    expect(definitionHistoryPresentation({ changes: { before: { status: 'DRAFT' }, after: { status: 'PUBLISHED' } } }).inlineChange).toBe('Trạng thái: Nháp → Đã phát hành')
  })

  it('shows one added or removed field inline without losing its identifying label', () => {
    const quantity = field('quantity', 'Số lượng', 0)
    expect(definitionHistoryPresentation({ changes: { before: { fields: [] }, after: { fields: [quantity] } } }).inlineChange).toBe('Đã thêm trường “Số lượng”')
    const table = { ...field('items', 'Bảng chi tiết', 0), type: 'TABLE' }
    expect(definitionHistoryPresentation({ changes: { before: { fields: [table] }, after: { fields: [] } } }).inlineChange).toBe('Đã xóa trường “Bảng chi tiết”')
  })

  it('shows an isolated SLA update inline with its step and hours', () => {
    const step = { stepKey: 'approval', name: 'Trưởng phòng duyệt', type: 'APPROVAL', dueInHours: 24 }
    const result = definitionHistoryPresentation({ changes: { before: { steps: [step] }, after: { steps: [{ ...step, dueInHours: 48 }] } } })
    expect(result.inlineChange).toBe('Bước “Trưởng phòng duyệt” / SLA: 24 giờ → 48 giờ')
    expect(result.rows[0]).toMatchObject({ before: '24', after: '48' })
  })

  it('keeps descriptions, multiline content and long values in expandable comparisons', () => {
    const comparisons = [
      { before: { description: 'Mô tả cũ' }, after: { description: '' } },
      { before: { name: 'Cũ' }, after: { name: 'Dòng thứ nhất\nDòng thứ hai' } },
      { before: { name: 'Cũ' }, after: { name: 'Dài'.repeat(80) } },
    ]
    for (const changes of comparisons) {
      const result = definitionHistoryPresentation({ changes })
      expect(result.inlineChange).toBeUndefined()
      expect(result.rows).toEqual(definitionChangeDisplay({ changes }).rows)
    }
  })

  it('keeps multiple scalar edits and multiple field additions in comparisons', () => {
    for (const changes of [
      { before: { name: 'Cũ', status: 'DRAFT' }, after: { name: 'Mới', status: 'PUBLISHED' } },
      { before: { fields: [] }, after: { fields: [field('a', 'A', 0), field('b', 'B', 1)] } },
    ]) {
      const result = definitionHistoryPresentation({ changes })
      expect(result.rows).toHaveLength(2)
      expect(result.inlineChange).toBeUndefined()
    }
  })

  it('keeps even a single nested field or visibility configuration change in a comparison', () => {
    const original = { ...field('name', 'Nội dung', 0), validation: { minLength: 1 }, visibilityCondition: { fieldKey: 'type', operator: 'EQUALS', value: 'A' } }
    for (const updated of [
      { ...original, validation: { minLength: 2 } },
      { ...original, visibilityCondition: { ...original.visibilityCondition, value: 'B' } },
    ]) {
      const result = definitionHistoryPresentation({ changes: { before: { fields: [original] }, after: { fields: [updated] } } })
      expect(result.rows).toHaveLength(1)
      expect(result.inlineChange).toBeUndefined()
    }
  })

  it('keeps workflow assignees, gateway conditions and routing in comparisons', () => {
    const approval = { stepKey: 'approval', name: 'Duyệt', type: 'APPROVAL', assigneeRule: { type: 'ROLE', roleCode: 'MANAGER' } }
    const gateway = { stepKey: 'gateway', name: 'Kiểm tra hạn mức', type: 'CONDITION', condition: { fieldKey: 'total', operator: 'GREATER_THAN', value: 100 }, onTrueStepKey: 'approval' }
    for (const [before, after] of [
      [approval, { ...approval, assigneeRule: { ...approval.assigneeRule, roleCode: 'DIRECTOR' } }],
      [gateway, { ...gateway, condition: { ...gateway.condition, value: 200 } }],
      [gateway, { ...gateway, onTrueStepKey: 'other' }],
    ]) {
      const changes = { before: { steps: [before] }, after: { steps: [after] } }
      const result = definitionHistoryPresentation({ changes })
      expect(result.rows.length).toBeGreaterThan(0)
      expect(result.inlineChange).toBeUndefined()
      expect(result.rows).toEqual(definitionChangeDisplay({ changes }).rows)
    }
  })

  it('retains snapshots, reference names and legacy metadata without changing audit rows', () => {
    const input = { changes: { before: { groupId: 'old' }, after: { groupId: 'new' }, references: {
      before: { groupId: { id: 'old', type: 'FORM_GROUP', name: 'Nhóm cũ', code: 'OLD' } },
      after: { groupId: { id: 'new', type: 'FORM_GROUP', name: 'Nhóm mới', code: 'NEW' } },
    } } }
    const snapshot = JSON.stringify(input)
    expect(definitionHistoryPresentation(input).inlineChange).toBe('Nhóm biểu mẫu: Nhóm cũ (OLD) → Nhóm mới (NEW)')
    expect(JSON.stringify(input)).toBe(snapshot)
    const legacy = { changes: { before: { name: 'Cũ' }, after: { name: 'Mới' } }, metadata: { changedGraph: true } }
    expect(definitionHistoryPresentation(legacy).inlineChange).toBeUndefined()
    expect(definitionHistoryPresentation(legacy).rows).toEqual(definitionChangeDisplay(legacy).rows)
    expect(definitionHistoryPresentation({}).rows).toEqual([])
  })

  const workflowUpdate = { resource: { type: 'WORKFLOW_DEFINITION' }, action: 'WORKFLOW.UPDATED' }
  const step = { stepKey: 'approval', name: 'Duyệt', type: 'APPROVAL', uiPosition: { x: 100, y: 200 }, dueInHours: 24 }

  it.each([
    { before: { steps: [step] }, after: { steps: [{ ...step, uiPosition: { x: 120, y: 250 } }] } },
    { before: { steps: [step] }, after: { steps: [{ ...step, uiSize: { width: 120, height: 60 } }] } },
    { before: { steps: [step], waypoints: [[10, 20]] }, after: { steps: [step], waypoints: [[30, 40]] } },
    // The current API keeps compiled steps, not the BPMN waypoints.
    { before: { steps: [step], startStepKey: 'approval' }, after: { steps: [step], startStepKey: 'approval' } },
  ])('summarizes a layout-only workflow update without detail rows (%#)', (changes) => {
    expect(definitionHistoryPresentation({ ...workflowUpdate, changes, metadata: { changedGraph: true } }))
      .toMatchObject({ layoutOnly: true, rows: [], summary: '' })
  })

  it('shows one business change in a table when the same update moves a node', () => {
    const changes = { before: { steps: [step] }, after: { steps: [{ ...step, uiPosition: { x: 300, y: 200 }, dueInHours: 48 }] } }
    const layout = definitionHistoryPresentation({ ...workflowUpdate, changes })
    expect(layout).toMatchObject({ rows: [expect.objectContaining({ before: '24', after: '48' })] })
    expect(layout.inlineChange).toBeUndefined()
    expect(layout.layoutOnly).toBeUndefined()
    expect(definitionChangeDisplay({ changes }).rows).toHaveLength(2)
  })

  it('retains changes to routing, assignee references, gateway values and automatic actions', () => {
    const approval = { ...step, onApproveStepKey: 'gateway', assigneeRule: { type: 'POSITION', userIds: ['old-user'], positionIds: ['old-position'], departmentId: 'old-department' } }
    const gateway = { stepKey: 'gateway', type: 'CONDITION', condition: { fieldKey: 'x', operator: 'GREATER_THAN', value: 100 }, onTrueStepKey: 'notify' }
    const action = { stepKey: 'notify', type: 'ACTION', actionConfig: { actionType: 'SEND_NOTIFICATION', notificationTitle: 'Thông báo cũ' } }
    const changes = {
      before: { steps: [approval, gateway, action] },
      after: { steps: [
        { ...approval, uiPosition: { x: 300, y: 200 }, onApproveStepKey: 'notify', assigneeRule: { ...approval.assigneeRule, userIds: ['new-user'], positionIds: ['new-position'], departmentId: 'new-department' } },
        { ...gateway, condition: { ...gateway.condition, value: 200 } },
        { ...action, actionConfig: { ...action.actionConfig, notificationTitle: 'Thông báo mới' } },
      ] },
    }
    const snapshot = JSON.stringify(changes)
    const result = definitionHistoryPresentation({ ...workflowUpdate, changes, metadata: { changedGraph: true } })
    expect(result.rows.map(row => row.after)).toEqual(['notify', 'new-user', 'new-position', 'new-department', '200', 'Thông báo mới'])
    expect(JSON.stringify(changes)).toBe(snapshot)
  })

  it('retains the generic legacy graph change when it lacks before and after step details', () => {
    const result = definitionHistoryPresentation({ ...workflowUpdate, metadata: { changedGraph: true } })
    expect(result.rows).toHaveLength(1)
    expect(result.layoutOnly).toBeUndefined()
  })

  it('does not label a workflow metadata edit or package activity as a layout change', () => {
    const nameChanges = { before: { name: 'Cũ', steps: [step] }, after: { name: 'Mới', steps: [step] } }
    const renamed = definitionHistoryPresentation({ ...workflowUpdate, changes: nameChanges, metadata: { changedGraph: true } })
    expect(renamed.inlineChange).toBe('Tên: Cũ → Mới')
    expect(renamed.layoutOnly).toBeUndefined()
    const packageActivity = { resource: { type: 'DEFINITION_PACKAGE' }, action: 'DEFINITION_PACKAGE.PUBLISHED' }
    const before = { steps: [step] }
    expect(definitionHistoryPresentation({ ...packageActivity, changes: { before, after: before }, metadata: { changedGraph: true } }).layoutOnly).toBeUndefined()
  })
})
