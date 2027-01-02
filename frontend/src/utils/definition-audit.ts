import { workflowStatusLabel } from './workflow-status'

type AuditSnapshot = Record<string, unknown>
interface DefinitionAuditInput {
  action: string
  resourceType: string
  resourceName: string
  metadata?: AuditSnapshot
  changes?: { before?: AuditSnapshot; after?: AuditSnapshot }
  outcome?: string
}

export function isDefinitionAudit(resourceType: string): boolean {
  return ['FORM_DEFINITION', 'WORKFLOW_DEFINITION', 'DEFINITION_PACKAGE'].includes(resourceType)
}

function historicalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const text = value.trim()
  return text && !/^(undefined|null|unknown|[a-f0-9]{24})$/i.test(text) ? text : undefined
}

function versionNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const number = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value
    if (typeof number === 'number' && Number.isSafeInteger(number) && number > 0) return number
  }
}

function versioned(label: string, name: unknown, version?: number): string {
  const text = historicalText(name)
  return `${label}${text ? ` “${text}”` : ''}${version ? ` (v${version})` : ''}`
}

export function definitionStatusValue(value: unknown): string | undefined {
  if (value === 'DRAFT' || value === 'PUBLISHED' || value === 'ARCHIVED' || value === 'INACTIVE') {
    return workflowStatusLabel(value)
  }
}

export function definitionAuditHeading(action: string, mode: 'create' | 'update' | 'delete'): string {
  switch (action.split('.').at(-1)) {
    case 'CLONED': return 'Thông tin phiên bản mới'
    case 'PUBLISHED':
    case 'REUSED': return 'Thông tin phát hành'
    case 'REVERTED_TO_DRAFT':
    case 'WITHDRAWN': return 'Thông tin thu hồi'
    case 'ARCHIVED': return 'Thông tin lưu trữ'
    default: return mode === 'delete' ? 'Dữ liệu trước khi xóa' : mode === 'create' ? 'Dữ liệu sau khi tạo' : 'Nội dung thay đổi'
  }
}

export function definitionLinkedForm(metadata: AuditSnapshot | undefined, side: 'before' | 'after', reuse = false) {
  const stem = side === 'before' ? 'source' : 'target'
  const name = historicalText(reuse ? metadata?.[side === 'before' ? 'previousFormName' : 'formName'] : metadata?.[`${stem}FormName`])
  const version = versionNumber(reuse ? metadata?.[side === 'before' ? 'previousFormVersion' : 'formVersion'] : metadata?.[`${stem}FormVersion`])
  if (!name && !version) return
  return `${name ?? 'Biểu mẫu'}${version ? ` (v${version})` : ''}`
}

export function definitionAuditPhrase(input: DefinitionAuditInput): string | undefined {
  const { action, resourceType, resourceName, metadata, outcome, changes } = input
  if (!isDefinitionAudit(resourceType)) return
  const [domain, operation] = action.split('.')
  const before = changes?.before
  const after = changes?.after
  const isPackage = domain === 'DEFINITION_PACKAGE'
  const entity = domain === 'WORKFLOW' ? 'quy trình' : 'biểu mẫu'
  const name = operation === 'DELETED'
    ? historicalText(before?.name) ?? historicalText(resourceName)
    : historicalText(after?.name) ?? historicalText(resourceName) ?? historicalText(before?.name)
  const version = operation === 'ARCHIVED' || operation === 'DELETED'
    ? versionNumber(before?.version, after?.version, metadata?.version, operation === 'ARCHIVED' ? metadata?.sourceVersion : undefined)
    : versionNumber(after?.version, before?.version, metadata?.version, metadata?.targetVersion,
      operation === 'REUSED' ? metadata?.workflowVersion : undefined)
  const target = versioned(entity, name, version)
  const form = versioned('biểu mẫu', metadata?.formName ?? (isPackage ? name : undefined),
    versionNumber(metadata?.formVersionAfter, metadata?.formVersion))
  const workflow = versioned('quy trình', metadata?.workflowName ?? (domain === 'WORKFLOW' ? name : undefined),
    versionNumber(metadata?.workflowVersionAfter, metadata?.workflowVersion, domain === 'WORKFLOW' ? version : undefined))
  const mode = metadata?.publishMode
  let phrase: string
  switch (operation) {
    case 'CREATED': phrase = `tạo ${target}`; break
    case 'UPDATED': phrase = `cập nhật ${target}`; break
    case 'CLONED': {
      const source = versioned(entity, metadata?.sourceName, versionNumber(metadata?.sourceVersion))
      const hasSource = Boolean(historicalText(metadata?.sourceName) || versionNumber(metadata?.sourceVersion))
      phrase = hasSource
        ? `tạo phiên bản${version ? ` ${version}` : ' mới'} từ ${source}`
        : `tạo phiên bản mới của ${target}`
      break
    }
    case 'PUBLISHED':
      if (isPackage || mode) {
        phrase = mode === 'FORM_ONLY'
          ? `phát hành ${form} và tiếp tục sử dụng ${workflow}`
          : mode === 'WORKFLOW_ONLY'
            ? `phát hành ${workflow} cho ${form}`
            : mode === 'FULL_PACKAGE'
              ? `phát hành đồng thời ${form} và ${workflow}`
              : `ghi nhận việc phát hành cho ${form} và ${workflow}`
      } else phrase = `phát hành ${target}`
      break
    case 'ARCHIVED': phrase = isPackage ? `lưu trữ ${form} và ${workflow}` : `lưu trữ ${target}`; break
    case 'REVERTED_TO_DRAFT':
    case 'WITHDRAWN': phrase = `thu hồi ${target} về bản nháp`; break
    case 'DELETED': phrase = `xóa ${before?.status === 'DRAFT' ? 'bản nháp ' : ''}${target}`; break
    case 'REUSED': phrase = `tiếp tục sử dụng ${workflow} cho ${form}`; break
    case 'DUPLICATED': phrase = `tạo bản sao ${target}`; break
    case 'GROUP_CHANGED': phrase = `đổi nhóm cho ${target}`; break
    case 'DEACTIVATED': phrase = `ngưng hoạt động ${isPackage ? `${form} và ${workflow}` : target}`; break
    case 'REACTIVATED': phrase = `kích hoạt lại ${isPackage ? `${form} và ${workflow}` : target}`; break
    default: phrase = `thực hiện thao tác với ${isPackage ? `${form} và ${workflow}` : target}`
  }
  if (outcome === 'FAILED') return `không thể ${phrase}`
  if (outcome === 'DENIED') return `không được phép ${phrase}`
  return `đã ${phrase}`
}
