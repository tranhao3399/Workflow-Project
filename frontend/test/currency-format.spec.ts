import { describe, expect, it } from 'vitest'
import { currencyUnit, formatCurrency, hasCurrencyUnit } from '../src/utils/formatters'

describe('shared VND currency formatting', () => {
  it.each([
    { value: 0, formatted: '0\u00a0₫' },
    { value: 1, formatted: '1\u00a0₫' },
    { value: 1234567, formatted: '1.234.567\u00a0₫' },
    { value: 1234567.5, formatted: '1.234.568\u00a0₫' },
    { value: -1234, formatted: '-1.234\u00a0₫' },
    { value: 999999999999999, formatted: '999.999.999.999.999\u00a0₫' },
  ])(
    'formats $value with the vi-VN VND grouping, unit and zero fractional digits', ({ value, formatted }) => {
      expect(formatCurrency(value)).toBe(formatted)
    },
  )

  it('uses the same grouping and rounding in inputs while keeping units out of their editable value', () => {
    expect(formatCurrency(1234567, { withUnit: false })).toBe('1.234.567')
    expect(formatCurrency(1234.5, { withUnit: false })).toBe('1.235')
    expect(formatCurrency(0, { withUnit: false })).toBe('0')
    expect(formatCurrency(1234, { withUnit: false })).not.toContain(currencyUnit)
  })

  it.each(['Thành tiền (VNĐ)', 'Đơn giá VND', 'Tổng tiền (vnd)', `Số tiền (${currencyUnit})`])(
    'recognizes an existing unit in %s', (label) => expect(hasCurrencyUnit(label)).toBe(true),
  )

  it.each(['Thành tiền', 'Đơn giá', 'Mã VND_TEST', 'Số lượng', 'Ngân sách USD'])(
    'does not infer a currency unit from %s', (label) => expect(hasCurrencyUnit(label)).toBe(false),
  )
})
