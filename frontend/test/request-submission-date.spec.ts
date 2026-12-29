import { describe, expect, it } from 'vitest'
import type { FormField } from '../src/types/workflow'
import { formatAutoFillDate, validateDynamicFormData, withFirstSubmissionDate } from '../src/utils/dynamic-form'
import { compatibleAutoFillSourcesForType, defaultAutoFillReadOnly } from '../src/utils/form-builder'

describe('first submission date', () => {
  const fields: FormField[] = [
    { key: 'official', label: 'Ngày đề nghị', type: 'DATE', order: 1, required: true,
      autoFill: { source: 'REQUEST_SUBMISSION_DATE', readOnly: true } },
    { key: 'created', label: 'Ngày tạo', type: 'DATE', order: 2, required: true,
      autoFill: { source: 'CURRENT_DATE', readOnly: true } },
    { key: 'manual', label: 'Ngày nghiệp vụ', type: 'DATE', order: 3, required: true,
      validation: { maxDateFieldKey: 'official' } },
  ]

  it('offers the official date source for date, datetime and text fields', () => {
    for (const type of ['DATE', 'DATETIME', 'TEXT'] as const) {
      expect(compatibleAutoFillSourcesForType(type)).toContain('REQUEST_SUBMISSION_DATE')
    }
    expect(compatibleAutoFillSourcesForType('NUMBER')).not.toContain('REQUEST_SUBMISSION_DATE')
    expect(defaultAutoFillReadOnly('REQUEST_SUBMISSION_DATE')).toBe(true)
  })

  it('uses the Vietnamese calendar day when UTC is still on the previous day', () => {
    expect(formatAutoFillDate('DATETIME', new Date('2026-12-28T16:59:59Z'))).toBe('2026-12-28T23:59')
    expect(formatAutoFillDate('DATETIME', new Date('2026-12-28T17:00:00Z'))).toBe('2026-12-29T00:00')
  })

  it('checks cross-field constraints with the prospective submission date without changing the draft payload', () => {
    const draft = { official: '2026-12-23', created: '2026-12-23', manual: '2026-12-29' }
    expect(validateDynamicFormData(fields, draft).valid).toBe(false)
    const values = withFirstSubmissionDate(fields, draft, new Date('2026-12-28T17:00:00Z'))
    expect(validateDynamicFormData(fields, values).valid).toBe(true)
    expect(values).toEqual({ ...draft, official: '2026-12-29' })
    expect(draft.official).toBe('2026-12-23')
  })
})
