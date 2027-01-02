import { auditBusinessLabels, auditFieldValue, auditValue, type AuditChangesDisplay } from './audit-display'
import { definitionLinkedForm, definitionStatusValue } from './definition-audit'
import { isPositionScope, positionScopeLabels } from '../types/workflow'

export interface DefinitionChangeRow {
  id: string
  label: string
  before: string
  after: string
  category: string
  kind: 'added' | 'removed' | 'reordered' | 'updated'
  entity?: string
}

const categories: Record<string, string> = {
  fields: 'Cấu trúc biểu mẫu', settings: 'Thiết lập biểu mẫu',
  steps: 'Sơ đồ và cấu hình bước', description: 'Mô tả',
  formDefinitionId: 'Biểu mẫu liên kết',
}
const entities: Record<string, { key: string; name: string }> = {
  fields: { key: 'key', name: 'Trường' }, columns: { key: 'key', name: 'Cột' },
  steps: { key: 'stepKey', name: 'Bước' }, options: { key: 'value', name: 'Lựa chọn' },
}
const typeLabels: Record<string, string> = {
  TEXT: 'Văn bản', TEXTAREA: 'Văn bản nhiều dòng', NUMBER: 'Số', CURRENCY: 'Tiền tệ',
  EMAIL: 'Email', PHONE: 'Điện thoại', DATE: 'Ngày', DATETIME: 'Ngày và giờ',
  SELECT: 'Danh sách chọn', CHECKBOX: 'Ô đánh dấu', BOOLEAN: 'Có / Không',
  FILE: 'Tệp đính kèm', SECTION: 'Tiêu đề phân đoạn', TABLE: 'Bảng dữ liệu',
}
const sourceLabels: Record<string, string> = {
  CURRENT_DATE: 'Ngày hiện tại', REQUEST_SUBMISSION_DATE: 'Ngày gửi phiếu lần đầu', REQUESTER_EMPLOYEE_CODE: 'Mã nhân viên người tạo',
  REQUESTER_FULL_NAME: 'Họ tên người tạo', REQUESTER_DEPARTMENT_NAME: 'Phòng ban người tạo',
  REQUESTER_POSITION_NAME: 'Chức danh người tạo', REQUESTER_ANNUAL_LEAVE_DAYS: 'Quỹ phép năm người tạo',
}
const operatorLabels: Record<string, string> = {
  EQUALS: 'Bằng', NOT_EQUALS: 'Khác', IN: 'Thuộc danh sách', GREATER_THAN: 'Lớn hơn',
  GREATER_THAN_OR_EQUALS: 'Lớn hơn hoặc bằng', LESS_THAN: 'Nhỏ hơn', LESS_THAN_OR_EQUALS: 'Nhỏ hơn hoặc bằng',
}
const assigneeLabels: Record<string, string> = {
  REQUESTER_DIRECT_MANAGER: 'Quản lý trực tiếp của người gửi', REQUESTER_WORK_UNIT_MANAGER: 'Quản lý đơn vị làm việc',
  REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER: 'Quản lý phòng ban', REQUESTER_PARENT_WORK_UNIT_MANAGER: 'Quản lý đơn vị cấp trên',
  REQUESTER_DEPARTMENT_MANAGER: 'Quản lý phòng ban người gửi', REQUESTER_PARENT_DEPARTMENT_MANAGER: 'Quản lý phòng ban cấp trên',
  COMPANY_MANAGER: 'Quản lý công ty', SPECIFIC_USER: 'Người dùng cụ thể', ROLE: 'Theo vai trò',
  ROLE_IN_REQUESTER_DEPARTMENT: 'Theo vai trò trong phòng ban người gửi',
}
function definitionEnumValue(path: string, value: string): string | undefined {
  if (/^steps\.\d+\.type$/.test(path)) return ({ APPROVAL: 'Phê duyệt', CONDITION: 'Điều kiện', ACTION: 'Hành động tự động', END: 'Kết thúc' } as Record<string, string>)[value]
  if (path.endsWith('.assigneeRule.type')) return assigneeLabels[value]
  if (path.endsWith('.operator')) return operatorLabels[value]
  if (path.endsWith('.condition.source')) return ({ FORM_FIELD: 'Trường biểu mẫu', REQUESTER_ATTRIBUTE: 'Thông tin người gửi', APPROVAL_OUTCOME: 'Kết quả phê duyệt' } as Record<string, string>)[value]
  if (path.endsWith('.approvalMode')) return ({ ANY: 'Một người duyệt', ALL: 'Tất cả cùng duyệt', MAJORITY: 'Đa số duyệt' } as Record<string, string>)[value]
  if (path.endsWith('.actionType')) return ({ BALANCE_DEDUCT: 'Trừ phép năm', SEND_NOTIFICATION: 'Gửi thông báo' } as Record<string, string>)[value]
  if (path.endsWith('.endResult')) return ({ APPROVED: 'Đã phê duyệt', REJECTED: 'Đã từ chối' } as Record<string, string>)[value]
  if (path === 'settings.accessScope') return ({ ALL: 'Toàn công ty', RESTRICTED: 'Phạm vi cụ thể' } as Record<string, string>)[value]
}
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const equal = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((value, i) => equal(value, right[i]))
  if (record(left) && record(right)) {
    const keys = Object.keys(left)
    return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && equal(left[key], right[key]))
  }
  return false
}
const part = (path: string) => path.split('.').at(-1) ?? ''
const join = (path: string, key: string | number) => path ? `${path}.${key}` : String(key)
const title = (item: Record<string, unknown>, key: string) => String(item.label || item.name || item[key])

type DefinitionChangeInput = { changes?: AuditChangesDisplay; metadata?: Record<string, unknown>; action?: string }

const workflowLayoutPaths = /^(?:(?:steps|nodes|edges|flows|connections|sequenceFlows)\.\d+\.)?(?:uiPosition|uiSize|bounds|x|y|width|height|waypoints?)(?:\.|$)/
const technicalDefinitionPaths = /(?:^|\.)(?:_id|__v|bpmnXml|referenceRevision|packageUsageVersion|createdAt|updatedAt|createdBy|updatedBy)(?:\.|$)/

function compareDefinitionChanges(input: DefinitionChangeInput, hideWorkflowLayout = false) {
  const changes = input.changes
  const rows: DefinitionChangeRow[] = []
  let layoutChanged = false
  function display(path: string, side: 'before' | 'after', value: unknown): string {
    if (value === undefined || value === null || value === '') return '—'
    const key = part(path)
    if (path.endsWith('.assigneeRule.type') && typeof value === 'string' && isPositionScope(value)) {
      return positionScopeLabels[value]
    }
    if (key === 'type' && typeof value === 'string') return typeLabels[value] ?? value
    if (key === 'source' && typeof value === 'string') return sourceLabels[value] ?? value
    if (path === 'status') return definitionStatusValue(value) ?? auditValue(value)
    if (path === 'formDefinitionId') return definitionLinkedForm(input.metadata, side) ?? auditFieldValue(changes, path, side, value)
    if (typeof value === 'string') {
      const translated = definitionEnumValue(path, value)
      if (translated) return translated
    }
    if (key === 'columnSpan' && typeof value === 'number') return `${value}/12 cột`
    if (key === 'maxFileSizeBytes' && typeof value === 'number') return `${value / 1024 / 1024} MB`
    return auditFieldValue(changes, path, side, value, item => {
      if (Array.isArray(item)) return item.length ? item.map(value => record(value) ? String(value.label || value.name || value.key || 'Mục dữ liệu') : auditValue(value)).join(', ') : 'Không có'
      if (record(item)) return 'Cấu hình đã cập nhật'
      return auditValue(item)
    })
  }
  function add(path: string, label: string, before: string, after: string, kind: DefinitionChangeRow['kind'] = 'updated', entity?: string) {
    const root = path.split('.')[0]
    rows.push({ id: `${path}:${kind}`, label, before, after, category: categories[root] ?? auditBusinessLabels[root] ?? root, kind, entity })
  }
  function visit(before: unknown, after: unknown, beforePath: string, afterPath: string, labels: string[]) {
    if (equal(before, after) || technicalDefinitionPaths.test(afterPath)) return
    if (hideWorkflowLayout && workflowLayoutPaths.test(afterPath)) {
      layoutChanged = true
      return
    }
    const name = part(afterPath || beforePath)
    if (Array.isArray(before) || Array.isArray(after)) {
      const left = Array.isArray(before) ? before : [], right = Array.isArray(after) ? after : []
      const entity = entities[name]
      const hasIdentity = (items: unknown[]) => entity && items.every(item => record(item) && typeof item[entity.key] === 'string' && item[entity.key] !== '') && new Set(items.map(item => (item as Record<string, unknown>)[entity.key])).size === items.length
      if (entity && hasIdentity(left) && hasIdentity(right)) {
        const keyed = (items: unknown[]) => new Map(items.map((item, index) => [String((item as Record<string, unknown>)[entity.key]), { item: item as Record<string, unknown>, index }]))
        const leftMap = keyed(left), rightMap = keyed(right)
        const orderedIds = (items: unknown[]) => items.map((item, index) => ({ item: item as Record<string, unknown>, index })).toSorted((a, b) => Number(a.item.order ?? a.index) - Number(b.item.order ?? b.index)).map(value => String(value.item[entity.key]))
        const beforeOrder = orderedIds(left).filter(id => rightMap.has(id))
        const afterOrder = orderedIds(right).filter(id => leftMap.has(id))
        if (name !== 'steps' && !equal(beforeOrder, afterOrder)) {
          add(afterPath, `${labels.join(' / ')} / Thứ tự`, beforeOrder.map(id => title(leftMap.get(id)!.item, entity.key)).join(' → '), afterOrder.map(id => title(rightMap.get(id)!.item, entity.key)).join(' → '), 'reordered', entity.name)
        }
        for (const id of new Set([...leftMap.keys(), ...rightMap.keys()])) {
          const oldEntry = leftMap.get(id), newEntry = rightMap.get(id)
          const item = newEntry?.item ?? oldEntry!.item
          const label = `${entity.name} “${title(item, entity.key)}”`
          const prefix = labels.slice(0, -1)
          if (!oldEntry || !newEntry) {
            add(join(afterPath, id), [...prefix, label].join(' / '), oldEntry ? 'Có trong cấu hình' : '—', newEntry ? 'Đã thêm' : 'Đã xóa', newEntry ? 'added' : 'removed', entity.name)
            continue
          }
          // order is represented once by the relative order of retained entities;
          // insertion/deletion must not manufacture edits on every following item.
          const oldItem = Object.fromEntries(Object.entries(oldEntry.item).filter(([key]) => key !== 'order'))
          const newItem = Object.fromEntries(Object.entries(newEntry.item).filter(([key]) => key !== 'order'))
          visit(oldItem, newItem, join(beforePath, oldEntry.index), join(afterPath, newEntry.index), [...prefix, label])
        }
        return
      }
      if (/Ids$|Codes$|permissionKeys$|allowedMimeTypes$/.test(name)) {
        const sorted = (items: unknown[]) => items.map(item => JSON.stringify(item)).sort()
        if (equal(sorted(left), sorted(right))) return
      }
      add(afterPath, labels.join(' / '), display(beforePath, 'before', before), display(afterPath, 'after', after))
      return
    }
    if (record(before) || record(after)) {
      const left = record(before) ? before : {}, right = record(after) ? after : {}
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        visit(left[key], right[key], join(beforePath, key), join(afterPath, key), [...labels, auditBusinessLabels[key] ?? key])
      }
      return
    }
    const bothPositionScopes = afterPath.endsWith('.assigneeRule.type') && typeof before === 'string' && typeof after === 'string'
      && isPositionScope(before) && isPositionScope(after)
    const label = bothPositionScopes ? [...labels.slice(0, -1), 'Phạm vi phòng ban'] : labels
    add(afterPath, label.join(' / '), display(beforePath, 'before', before), display(afterPath, 'after', after))
  }
  const before = changes?.before ?? {}, after = changes?.after ?? {}
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    visit(before[key], after[key], key, key, [auditBusinessLabels[key] ?? key])
  }
  const flags: Array<[string, string]> = [
    ['changedDefinition', 'fields'], ['changedSettings', 'settings'], ['changedGraph', 'steps'],
    ['changedDescription', 'description'], ['changedFormDefinition', 'formDefinitionId'],
  ]
  for (const [flag, key] of flags) {
    if (input.metadata?.[flag] === true && !Object.hasOwn(before, key) && !Object.hasOwn(after, key)) add(key, categories[key], '—', 'Đã cập nhật')
  }
  if (input.action === 'WORKFLOW.REUSED') {
    const prior = definitionLinkedForm(input.metadata, 'before', true)
    const current = definitionLinkedForm(input.metadata, 'after', true)
    if (prior || current) add('formDefinitionId', 'Biểu mẫu áp dụng', prior ?? '—', current ?? '—')
  }
  const summary: string[] = []
  for (const category of new Set(rows.map(row => row.category))) {
    const group = rows.filter(row => row.category === category)
    if (category !== categories.fields) { summary.push(category); continue }
    const added = group.filter(row => row.kind === 'added' && row.entity === 'Trường').length
    const removed = group.filter(row => row.kind === 'removed' && row.entity === 'Trường').length
    if (added) summary.push(`Thêm ${added} trường`)
    if (removed) summary.push(`Xóa ${removed} trường`)
    if (group.some(row => row.kind === 'reordered')) summary.push('Sắp xếp lại trường/cột')
    if (group.some(row => row.kind === 'updated' || (row.entity !== 'Trường' && row.kind !== 'reordered'))) summary.push('Cập nhật thuộc tính trường')
    if (!added && !removed && group.length === 1 && group[0].id === 'fields:updated') {
      summary.splice(summary.length - 1, 1, 'Cấu trúc biểu mẫu: Đã cập nhật')
    }
  }
  return { rows, summary: summary.join(' · '), layoutChanged }
}

export function definitionChangeDisplay(input: DefinitionChangeInput): { rows: DefinitionChangeRow[]; summary: string } {
  const { rows, summary } = compareDefinitionChanges(input)
  return { rows, summary }
}

export function definitionHistoryPresentation(input: DefinitionChangeInput & { resource?: { type: string }; action?: string }): {
  rows: DefinitionChangeRow[]
  summary: string
  inlineChange?: string
  layoutOnly?: boolean
} {
  const isWorkflow = input.resource?.type === 'WORKFLOW_DEFINITION'
  const { rows, summary, layoutChanged: hasLayoutRows } = compareDefinitionChanges(input, isWorkflow)
  const layoutChanged = hasLayoutRows || (isWorkflow && input.metadata?.changedLayout === true)
  const display = { rows, summary }
  // Waypoint, size and start-node edits are absent from the compiled step snapshots.
  // Only use the graph flag when both snapshots exist and contain no business changes.
  const hasGraphSnapshots = isWorkflow && input.action === 'WORKFLOW.UPDATED'
    && input.metadata?.changedGraph === true
    && input.metadata.changedLayout === undefined
    && Array.isArray(input.changes?.before?.steps) && Array.isArray(input.changes?.after?.steps)
  if (!rows.length && (layoutChanged || hasGraphSnapshots)) return { ...display, layoutOnly: true }
  if (layoutChanged) return display
  if (display.rows.length !== 1) return display
  const [row] = display.rows
  if ([row.label, row.before, row.after].some(value => value.length > 120 || /[\r\n]/.test(value))) return display

  const path = row.id.slice(0, row.id.lastIndexOf(':'))
  let inlineChange: string | undefined
  if (row.entity === 'Trường' && (row.kind === 'added' || row.kind === 'removed') && path.startsWith('fields.')) {
    inlineChange = `Đã ${row.kind === 'added' ? 'thêm' : 'xóa'} ${row.label.replace(/^Trường /, 'trường ')}`
  } else if (/^steps\.\d+\.(dueInHours|dueHours)$/.test(path) && [row.before, row.after].every(value => value === '—' || /^\d+(?:[.,]\d+)?$/.test(value))) {
    const hours = (value: string) => value === '—' ? value : `${value} giờ`
    inlineChange = `${row.label.slice(0, row.label.lastIndexOf(' / ') + 3)}SLA: ${hours(row.before)} → ${hours(row.after)}`
  } else if (['name', 'code', 'status', 'isActive', 'version', 'groupId', 'formDefinitionId'].includes(path)) {
    const isScalar = (value: unknown) => value == null || ['string', 'number', 'boolean'].includes(typeof value)
    if (isScalar(input.changes?.before?.[path]) && isScalar(input.changes?.after?.[path])) {
      inlineChange = `${row.label}: ${row.before} → ${row.after}`
    }
  }
  return inlineChange && inlineChange.length <= 280 ? { ...display, inlineChange } : display
}
