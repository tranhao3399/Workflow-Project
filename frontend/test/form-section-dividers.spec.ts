import { describe, expect, it } from 'vitest'
import type { FormField } from '../src/types/workflow'
import { dynamicFieldVisibility, supportedFormFields } from '../src/utils/dynamic-form'
import { formSectionDividerKeys } from '../src/utils/form-section-dividers'

const section = (key: string): FormField => ({ key, label: key, type: 'SECTION', required: false, order: 1 })
const text = (key: string): FormField => ({ ...section(key), type: 'TEXT' })

describe('section dividers below a form sheet header', () => {
  it('does not duplicate the header divider when a section is rendered first', () => {
    expect([...formSectionDividerKeys([section('first'), text('name')])]).toEqual([])
  })

  it('keeps the divider when a title or introduction precedes the fields', () => {
    expect([...formSectionDividerKeys([section('first')], true)]).toEqual(['first'])
  })

  it('separates sections that follow data without adding lines to consecutive headings', () => {
    const fields = [section('first'), text('name'), section('second'), section('empty'), text('reason'), section('last')]
    expect([...formSectionDividerKeys(fields)]).toEqual(['second', 'last'])
    expect(fields.map((field) => field.key)).toEqual(['first', 'name', 'second', 'empty', 'reason', 'last'])
  })

  it('keeps a divider after a data field even when the form starts without a section', () => {
    expect([...formSectionDividerKeys([text('title'), section('details')])]).toEqual(['details'])
  })

  it('uses visibility and render order so hidden fields and hidden sections do not add dividers', () => {
    const condition = { fieldKey: 'control', operator: 'EQUALS' as const, value: 'show' }
    const fields = supportedFormFields([
      { ...text('control'), order: 4 },
      { ...section('first'), order: 3 },
      { ...text('hidden-data'), order: 2, visibilityCondition: condition },
      { ...section('hidden-section'), order: 1, visibilityCondition: condition },
    ])
    for (const [value, expected] of [['hide', []], ['show', ['first']]] as const) {
      const visibility = dynamicFieldVisibility(fields, { control: value })
      expect([...formSectionDividerKeys(fields.filter((field) => visibility.get(field.key) !== false))]).toEqual(expected)
    }
  })

  it('retains separation after visible data even when an intervening section is hidden', () => {
    const fields = [section('first'), text('control'), { ...section('hidden'), visibilityCondition: { fieldKey: 'control', operator: 'EQUALS' as const, value: 'show' } }, section('last')]
    const visibility = dynamicFieldVisibility(fields, { control: 'hide' })
    expect([...formSectionDividerKeys(fields.filter((field) => visibility.get(field.key) !== false))]).toEqual(['last'])
  })
})
