let currentDateFormat: 'dd/MM/yyyy' | 'yyyy-MM-dd' = 'dd/MM/yyyy'

const currencyFormatter = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

export const currencyUnit = currencyFormatter.formatToParts(0)
  .find((part) => part.type === 'currency')!.value

/** Keep input amounts and read-only values on the same VND formatting policy. */
export function formatCurrency(value: number, { withUnit = true }: { withUnit?: boolean } = {}): string {
  if (withUnit) return currencyFormatter.format(value)
  return currencyFormatter.formatToParts(value)
    .filter((part) => part.type !== 'currency' && part.type !== 'literal')
    .map((part) => part.value)
    .join('')
}

/** Recognize existing user-authored unit labels without changing stored labels. */
export function hasCurrencyUnit(label: string): boolean {
  return label.includes(currencyUnit)
    || /(?:^|[^\p{L}\p{N}_])(?:VNĐ|VND)(?=$|[^\p{L}\p{N}_])/iu.test(label)
}

export function setSystemDateFormat(format: 'dd/MM/yyyy' | 'yyyy-MM-dd'): void {
  currentDateFormat = format
}

export function formatDate(value: string | Date): string {
  const date = new Date(value)
  if (currentDateFormat === 'yyyy-MM-dd') {
    const parts = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const y = parts.find((p) => p.type === 'year')?.value ?? ''
    const m = parts.find((p) => p.type === 'month')?.value ?? ''
    const d = parts.find((p) => p.type === 'day')?.value ?? ''
    if (y && m && d) return `${y}-${m}-${d}`
  }
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

export function formatDateTime(value: string | Date, order: 'time-first' | 'date-first' = 'date-first', separator = ' '): string {
  const date = new Date(value)
  const time = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
  if (order === 'date-first') {
    return `${formatDate(date)}${separator}${time}`
  }
  return `${time}${separator}${formatDate(date)}`
}

export function formatFormDateValue(value: unknown, includeTime: boolean): string {
  if (typeof value !== 'string') return String(value)
  const date = new Date(includeTime ? value : `${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return value
  return includeTime ? formatDateTime(date, 'date-first') : formatDate(date)
}

export function formatRole(role: string): string {
  const normalized = role.trim().toUpperCase()
  const labels: Record<string, string> = {
    EMPLOYEE: 'Nhân viên',
    MANAGER: 'Quản lý',
    ACCOUNTANT: 'Kế toán',
    DIRECTOR: 'Giám đốc',
    ADMIN: 'Quản trị viên',
    PURCHASE_APPROVER: 'Người phê duyệt mua hàng',
    PURCHASE_REQUESTER: 'Người đề nghị mua hàng',
  }

  return labels[normalized] ?? role
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLocaleLowerCase('vi-VN')
}

export function toFilterDateIso(value: string, boundary: 'start' | 'end'): string | undefined {
  if (!value) return undefined
  return new Date(`${value}${boundary === 'start' ? 'T00:00:00' : 'T23:59:59.999'}`).toISOString()
}
