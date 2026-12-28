import { act, createRef, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FormFieldProperties } from '../src/components/form-builder/FormFieldProperties'
import { FormulaEditorPanel } from '../src/components/form-builder/FormulaTokenInput'
import { DynamicFormRenderer, type DynamicFormRendererHandle } from '../src/components/dynamic-form/DynamicFormRenderer'
import { currencyUnit, formatCurrency } from '../src/utils/formatters'
import { DefinitionChangeHistory } from '../src/components/DefinitionChangeHistory'
import { evaluateFormCalculations } from '../src/utils/form-calculation'
import type { FormDefinition, FormField } from '../src/types/workflow'
import '../src/index.css'
import '../src/App.css'
import '../src/components/form-builder/form-builder-preview.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const root = createRoot(document.getElementById('root')!)
const result = document.getElementById('result')!
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
const click = (node: HTMLElement) => act(async () => { node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); node.click() })
async function enter(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function nativeInput(phase: string) {
  await act(async () => {
    const done = new Promise<void>((resolve) => window.addEventListener('form-controls:native-entered', () => resolve(), { once: true }))
    result.dataset.phase = phase
    await done
  })
}
function numberControl(label: string) {
  const property = [...document.querySelectorAll('.form-builder-property-field')].find((node) => node.querySelector(':scope > span')?.textContent?.trim() === label)
  const input = property?.querySelector<HTMLInputElement>('input[type="number"]')
  check(input, `Missing numeric property ${label}`)
  return input!
}
const baseField: FormField = { key: 'amount', label: 'Số tiền', type: 'NUMBER', required: false, order: 1, defaultValue: 1, validation: { min: 0, max: 1000 } }
let numericModel = baseField
export function NumericProperties() {
  const [field, setField] = useState(baseField)
  const [revision, setRevision] = useState(0)
  useEffect(() => { numericModel = field }, [field])
  return <div style={{ width: Math.min(336, innerWidth - 32) }}><FormFieldProperties field={field} allFields={[field]} fieldIndex={0} issues={[]} disabled={false} numericDisplayRevision={revision} onChange={setField} /><button id="saved-revision" type="button" onClick={() => setRevision((value) => value + 1)}>Nhận kết quả lưu</button></div>
}
async function numbers() {
  await act(async () => root.render(<NumericProperties />))
  for (const label of ['Giá trị mặc định', 'Giá trị tối thiểu', 'Giá trị tối đa']) {
    const input = numberControl(label)
    await enter(input, '1.2500')
    check(input.value === '1.2500', `${label}: preserve decimal drafts while focused`)
    const stored = JSON.stringify(numericModel)
    check(document.activeElement === input, `Numeric input must keep focus while typing: ${document.activeElement?.outerHTML}`)
    await act(async () => input.blur())
    check(input.value === '1.25' && JSON.stringify(numericModel) === stored, `${label}: normalize on blur without changing business values`)
    await enter(input, '1.000')
    await click(document.getElementById('saved-revision')!)
    check(input.value === '1', `${label}: normalize after a save returning the same number`)
  }
  const input = numberControl('Giá trị tối thiểu')
  await enter(input, '')
  await nativeInput('native-number-start')
  check(numericModel.validation?.min === 1, 'Native 1. must retain numeric 1')
  await nativeInput('native-number-end')
  check(input.value === '1.5' && numericModel.validation?.min === 1.5, 'Typing fractional digits must not be interrupted')
  await act(async () => input.blur())
  await enter(input, '')
  await nativeInput('native-number-blur')
  await act(async () => input.blur())
  check(input.value === '1', 'Native 1. must display canonical 1 on blur')
  await enter(input, '')
  await act(async () => input.blur())
  check(input.value === '' && numericModel.validation?.min === undefined, 'Optional limits must remain empty')
}

const longName = 'Khoản phân bổ chi phí cho toàn bộ hệ thống cửa hàng và các đơn vị kinh doanh '.repeat(2)
const table: FormField = { key: 'items', label: longName, type: 'TABLE', required: false, order: 1, tableConfig: { minRows: 1, maxRows: 3, allowAddRows: true, allowRemoveRows: true, columns: [{ key: 'amount', label: 'SốTiềnĐềNghịThanhToánKhôngKhoảngTrắng'.repeat(4), type: 'NUMBER', required: false, order: 1 }] } }
let formulaValue = ''
export function FormulaHarness({ width }: { width: number }) {
  const [value, setValue] = useState('SUM([items].[amount])+[allocation]*2')
  useEffect(() => { formulaValue = value }, [value])
  return <div id="formula-panel" style={{ width }}><FormulaEditorPanel label="Công thức" value={value} disabled={false} placeholder="Nhập công thức" emptyHint="" allFields={[table, { ...baseField, key: 'allocation', label: longName }]} variables={[{ id: 'sum', label: longName, token: 'SUM([items].[amount])', kind: 'SUM' }]} onChange={setValue} /></div>
}
async function formulas() {
  for (const width of [Math.min(336, innerWidth - 32), 240]) {
    await act(async () => root.render(<FormulaHarness key={width} width={width} />))
    await act(async () => { await document.fonts.ready })
    const panel = document.getElementById('formula-panel')!
    const editor = panel.querySelector<HTMLElement>('.form-builder-formula-chip-input')!
    check(editor.getBoundingClientRect().height > 60, 'Formula editor must grow with long names')
    for (const chip of panel.querySelectorAll<HTMLElement>('.form-builder-formula-input-tag')) {
      const text = chip.querySelector<HTMLElement>('.form-builder-formula-input-tag-text')!
      const remove = chip.querySelector<HTMLElement>('button')!
      check(text.getBoundingClientRect().height > 20, 'Long tokens must wrap')
      check(chip.title.includes(text.textContent!) && chip.title.includes('['), 'Tooltip must include full labels and syntax')
      check(remove.getBoundingClientRect().width >= 16 && remove.getBoundingClientRect().right <= chip.getBoundingClientRect().right + 1, 'Token removal must remain visible')
    }
    check(panel.scrollWidth <= panel.clientWidth && editor.scrollWidth <= editor.clientWidth, 'Formula editor must not scroll horizontally')
    check(formulaValue === 'SUM([items].[amount])+[allocation]*2', 'Layout must preserve formula syntax')
    const slot = editor.querySelector<HTMLTextAreaElement>('.form-builder-formula-slot-input')!
    await enter(slot, `${Array.from({ length: 40 }, () => '1').join('+')}+`)
    await settle()
    check(slot.scrollHeight <= slot.clientHeight + 1, 'Operators must wrap and expand their input')
    const fields: FormField[] = [table, { ...baseField, key: 'allocation' }, { ...baseField, key: 'total', formula: formulaValue }]
    check(evaluateFormCalculations(fields, { items: [{ amount: 150 }], allocation: 3 }).total === 196, 'Wrapped formulas must preserve calculation results')
    await click(editor.querySelector<HTMLElement>('.form-builder-formula-input-tag-remove')!)
    check(!formulaValue.includes('SUM('), 'Deleting a wrapped token must work')
  }
}

let longHistory = false
window.fetch = async () => new Response(JSON.stringify({ data: [{ _id: 'history-row', occurredAt: '2026-12-22T08:00:00Z', action: 'FORM.UPDATED', actor: {}, resource: { type: 'FORM_DEFINITION', name: 'Mua sắm' }, outcome: 'SUCCESS', changes: { before: { description: 'Mô tả cũ' }, after: { description: longHistory ? longName.repeat(30) : 'Mô tả mới' } } }], pagination: { page: 1, totalPages: 1, total: 1, limit: 5 } }), { headers: { 'Content-Type': 'application/json' } })
async function historyTable() {
  for (const long of [false, true]) {
    longHistory = long
    await act(async () => root.render(<div style={{ width: Math.min(720, innerWidth - 32) }}><DefinitionChangeHistory key={String(long)} resourceId="fixture" resourceType="FORM_DEFINITION" resourceName="Mua sắm" /></div>))
    await settle()
    await click(document.querySelector<HTMLElement>('.definition-history-details > summary')!)
    const wrap = document.querySelector<HTMLElement>('.definition-history-detail-scroll')!
    check(Math.abs(wrap.clientWidth - wrap.querySelector('table')!.getBoundingClientRect().width) < 2, `History table must fill available width without an empty scrollbar gutter (long=${long}, wrap=${wrap.clientWidth}, table=${wrap.querySelector('table')!.getBoundingClientRect().width})`)
    check(wrap.scrollWidth <= wrap.clientWidth, 'History must not scroll horizontally')
    if (long) check(wrap.scrollHeight > wrap.clientHeight && wrap.clientHeight <= 320, 'Long changes still need bounded vertical scrolling')
  }
}

const options = Array.from({ length: 12 }, (_, index) => ({ value: `OPT_${index}`, label: `Lựa chọn ${index + 1}`, order: index, isActive: true }))
const selectField: FormField = { key: 'choice', label: 'Lựa chọn', type: 'SELECT', required: false, order: 1, options }
const dateField: FormField = { key: 'date', label: 'Ngày nhận', type: 'DATE', required: false, order: 2 }
const definition = (fields: FormField[]): FormDefinition => ({ id: 'controls-fixture', code: 'CONTROLS', name: 'Kiểm tra', version: 1, status: 'DRAFT', fields, settings: {}, createdAt: '', updatedAt: '' })
function popupFits(menu: HTMLElement) {
  const rect = menu.getBoundingClientRect()
  check(rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1, 'Floating popup must fit the viewport')
  check(menu.parentElement === document.body, 'Popup must be portalled outside the table')
}
async function popups() {
  for (const mode of ['edit', 'preview'] as const) {
    const fields: FormField[] = [{ ...table, key: `table_${mode}`, label: 'Chi tiết', tableConfig: { ...table.tableConfig!, columns: [{ ...selectField, type: 'SELECT' }, { ...dateField, type: 'DATE' }] } }]
    await act(async () => root.render(<div style={{ width: Math.min(620, innerWidth - 32), paddingTop: innerHeight - 200 }}><DynamicFormRenderer key={mode} mode={mode} formDefinition={definition(fields)} /></div>))
    const scroll = document.querySelector<HTMLElement>('.dynamic-table-scroll')!
    scroll.style.maxHeight = '120px'
    scroll.querySelector('table')!.style.minWidth = '720px'
    await act(async () => scroll.scrollIntoView({ block: 'end', behavior: 'instant' }))
    const trigger = scroll.querySelector<HTMLElement>('[role="combobox"]')!
    const row = scroll.querySelector('tbody tr')!
    const before = [row.getBoundingClientRect().height, scroll.clientHeight, scroll.scrollHeight, scroll.scrollWidth]
    await click(trigger)
    await settle()
    const menu = document.querySelector<HTMLElement>('.filter-select-menu[role="listbox"]')!
    popupFits(menu)
    check(menu.getBoundingClientRect().bottom <= trigger.getBoundingClientRect().top + 1, 'Dropdown near the viewport bottom must open upward')
    check(JSON.stringify(before) === JSON.stringify([row.getBoundingClientRect().height, scroll.clientHeight, scroll.scrollHeight, scroll.scrollWidth]), 'Opening dropdown must not change rows or table scroll ranges')
    await act(async () => { scroll.scrollLeft = 60; scroll.dispatchEvent(new Event('scroll', { bubbles: true })) })
    await settle()
    popupFits(menu)
    await click(menu.querySelector<HTMLElement>('[role="option"]')!)
    check(!document.querySelector('.filter-select-menu'), 'Selecting an option must close its menu')
    await click(scroll.querySelector<HTMLElement>('.date-picker-trigger')!)
    await settle()
    const calendar = document.querySelector<HTMLElement>('.date-picker-popover')!
    popupFits(calendar)
    check(row.getBoundingClientRect().height === before[0], 'Date popup must not change row height')
    await click(calendar.querySelector<HTMLElement>('.date-picker-day:not(:disabled)')!)
    check(!document.querySelector('.date-picker-popover'), 'Selecting a date must close the calendar')

    await act(async () => root.render(<div style={{ width: Math.min(400, innerWidth - 32), paddingTop: innerHeight - 160 }}><div id="multi-table" style={{ overflow: 'auto', maxHeight: 120 }}><table style={{ width: '100%' }}><tbody><tr><td><DynamicFormRenderer key={`multi-${mode}`} mode={mode} formDefinition={definition([{ ...selectField, type: 'MULTI_SELECT' }])} /></td></tr></tbody></table></div></div>))
    await act(async () => document.getElementById('multi-table')!.scrollIntoView({ block: 'end', behavior: 'instant' }))
    await click(document.querySelector<HTMLElement>('.dynamic-multi-select-trigger')!)
    await settle()
    const multiMenu = document.querySelector<HTMLElement>('.dynamic-multi-select-menu')!
    popupFits(multiMenu)
    await click(multiMenu.querySelector<HTMLElement>('[role="option"]')!)
    check(document.querySelectorAll('.dynamic-multi-select-chip').length === 1 && document.querySelector('.dynamic-multi-select-menu'), 'Multi-select must retain selection and stay open')
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    check(!document.querySelector('.dynamic-multi-select-menu'), 'Escape must close multi-select')
  }
}
async function numericTypography() {
  const fields: FormField[] = [
    { key: 'text', label: 'Văn bản thường', type: 'TEXT', required: false, order: 1 },
    { ...baseField, key: 'number', label: 'Giá trị số', order: 2 },
    { ...baseField, key: 'money', label: 'Số tiền', type: 'CURRENCY', order: 3 },
    { ...baseField, key: 'result', label: 'Kết quả số', formula: '[number]*2', order: 4 },
    { ...baseField, key: 'money_result', label: 'Kết quả tiền', type: 'CURRENCY', formula: '[money]*2', order: 5 },
    { ...table, key: 'items', label: 'Chi tiết', order: 6, tableConfig: { ...table.tableConfig!, columns: [
      { key: 'label', label: 'Hạng mục', type: 'TEXT', required: false, order: 1 },
      { key: 'number', label: 'Số lượng', type: 'NUMBER', required: false, order: 2 },
      { key: 'money', label: 'Đơn giá', type: 'CURRENCY', required: false, order: 3 },
      { key: 'result', label: 'Tổng số', type: 'NUMBER', required: false, order: 4, formula: '[number]*2' },
      { key: 'money_result', label: 'Thành tiền', type: 'CURRENCY', required: false, order: 5, formula: '[money]*2' },
    ] } },
  ]
  const initialValues = { text: 'Văn bản mẫu', number: 1234.5, money: 1234567, items: [{ label: 'Thiết bị mẫu', number: 1234.5, money: 1234567 }] }
  const fixture = definition(fields)
  const typography = (element: Element) => {
    const style = getComputedStyle(element)
    return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight]
  }
  for (const mode of ['edit', 'preview', 'readonly'] as const) {
    const renderer = createRef<DynamicFormRendererHandle>()
    await act(async () => root.render(<div className={mode === 'preview' ? 'form-builder-request-preview' : 'request-detail-form-card request-preview-matched-sheet'}><div className={mode === 'preview' ? 'form-preview-dynamic-fields' : 'request-sheet-dynamic-fields'}><DynamicFormRenderer ref={renderer} key={`typography-${mode}`} mode={mode} formDefinition={fixture} initialValues={initialValues} /></div></div>))
    const readonly = mode === 'readonly'
    const standalone = [...document.querySelectorAll<HTMLElement>('.dynamic-form-field')].filter((field) => !field.closest('td'))
    const text = standalone[0].querySelector(readonly ? '.dynamic-readonly-value' : 'input')!
    const textFont = typography(text)
    for (const field of standalone.slice(1, 5)) {
      const value = field.querySelector(readonly ? '.dynamic-readonly-value' : 'input')!
      check(JSON.stringify(typography(value)) === JSON.stringify(textFont), `${mode}: standalone numeric typography must match text (${JSON.stringify(typography(value))} vs ${JSON.stringify(textFont)})`)
      check(getComputedStyle(value).fontVariantNumeric.includes('tabular-nums'), `${mode}: standalone digits must use tabular-nums`)
    }
    const cells = [...document.querySelectorAll('.dynamic-table-field tbody tr:first-child td')]
    const tableText = readonly ? cells[1] : cells[1].querySelector('input')!
    for (const cell of cells.slice(2, 6)) {
      const value = readonly ? cell : cell.querySelector('input')!
      check(JSON.stringify(typography(value)) === JSON.stringify(typography(tableText)), `${mode}: table numeric typography must match text (${JSON.stringify(typography(value))} vs ${JSON.stringify(typography(tableText))})`)
      check(getComputedStyle(value).textAlign === 'right' && getComputedStyle(value).fontVariantNumeric.includes('tabular-nums'), `${mode}: numeric columns remain right aligned with tabular digits`)
    }
    const displayed = (index: number) => readonly ? cells[index].textContent : cells[index].querySelector<HTMLInputElement>('input')!.value
    check(displayed(2) === '1.234,5' && displayed(4) === '2.469', `${mode}: number formatting and row calculations remain intact`)
    check(displayed(3) === formatCurrency(1234567, { withUnit: readonly }) && displayed(5) === formatCurrency(2469134, { withUnit: readonly }), `${mode}: all currency values follow the shared formatter`)
    check(!standalone[1].textContent?.includes(currencyUnit) && !standalone[3].textContent?.includes(currencyUnit), `${mode}: NUMBER and numeric formulas must not acquire units`)
    const values = renderer.current!.getValues()
    const row = (values.items as Record<string, unknown>[])[0]
    check(typeof values.money === 'number' && typeof values.money_result === 'number' && typeof row.money === 'number' && typeof row.money_result === 'number', `${mode}: formatting must not convert persisted values or calculated values to strings`)
    if (!readonly) {
      check(document.querySelectorAll('.dynamic-currency-control > span').length === 4 && [...document.querySelectorAll('.dynamic-currency-control > span')].every((unit) => unit.textContent === currencyUnit), `${mode}: only CURRENCY inputs display the shared unit`)
      await enter(standalone[2].querySelector<HTMLInputElement>('input')!, '9876543')
      await enter(cells[3].querySelector<HTMLInputElement>('input')!, '12345')
      const updated = renderer.current!.getValues()
      const updatedRow = (updated.items as Record<string, unknown>[])[0]
      check(updated.money === 9876543 && updated.money_result === 19753086 && updatedRow.money === 12345 && updatedRow.money_result === 24690, `${mode}: editing formatted amounts must preserve numeric payloads and formula results`)
    }
  }
  for (const unit of [currencyUnit, 'VNĐ', 'VND']) {
    const withUnitLabels = fields.map((field) => field.type === 'CURRENCY' ? { ...field, label: `${field.label} (${unit})` }
      : field.type === 'TABLE' ? { ...field, tableConfig: { ...field.tableConfig!, columns: field.tableConfig!.columns.map((column) => ({ ...column, label: `${column.label} (${unit})` })) } }
      : { ...field, label: `${field.label} (${unit})` })
    for (const mode of ['edit', 'preview', 'readonly'] as const) {
      await act(async () => root.render(<DynamicFormRenderer key={`unit-label-${unit}-${mode}`} mode={mode} formDefinition={definition(withUnitLabels)} initialValues={initialValues} />))
      check(!document.querySelector('.dynamic-currency-control > span'), `${mode}: units already present in labels must not be duplicated`)
      const row = document.querySelectorAll('.dynamic-table-field tbody tr:first-child td')
      if (mode === 'readonly') {
        check(row[3].textContent === '1.234.567' && row[5].textContent === '2.469.134', 'Readonly amounts must also avoid duplicating label units')
        check(row[2].textContent === '1.234,5' && row[4].textContent === '2.469', 'Money-like labels must never change NUMBER formatting')
      }
    }
  }
}

async function dateTimeValidation() {
  for (const mode of ['edit', 'preview'] as const) {
    for (const oldValue of [undefined, '2026-12-25T09:00']) {
      const renderer = createRef<DynamicFormRendererHandle>()
      const field: FormField = { key: 'meeting', label: 'Ngày và giờ', type: 'DATETIME', required: Boolean(oldValue), order: 1 }
      await act(async () => root.render(<div key={`${mode}-${oldValue}`}><DynamicFormRenderer ref={renderer} mode={mode} formDefinition={definition([field])} initialValues={oldValue ? { meeting: oldValue } : {}} /><button id="datetime-blur" type="button">Lưu</button></div>))
      const input = document.querySelector<HTMLInputElement>('.date-time-picker-text')!
      for (const invalid of ['31/02/2026 09:00', '27/12/2026 25:00', '27/12/2026 09:']) {
        await enter(input, invalid)
        check(input.value === invalid, `${mode}: preserve incomplete date/time drafts while typing`)
        await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
        await settle()
        for (const validationMode of ['draft', 'submit'] as const) {
          let valid = true
          await act(async () => { valid = renderer.current!.validate({ mode: validationMode, focus: false }).valid })
          check(!valid, `${mode}/${validationMode}: reject invalid typed date/time even when an older stored value is valid`)
        }
        check(document.querySelectorAll('[role="alert"]').length === 1, `${mode}: show a single validation message for the date/time field`)
      }
      await enter(input, '27/12/2026 09:30')
      await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
      await settle()
      check(renderer.current!.getValues().meeting === '2026-12-27T09:30', `${mode}: save the corrected date/time rather than its previous value`)
      let valid = false
      await act(async () => { valid = renderer.current!.validate({ focus: false }).valid })
      check(valid && input.getAttribute('aria-invalid') === 'false', `${mode}: clear input validation after a valid correction`)
      await enter(input, '31/02/2026 09:00')
      await act(async () => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.getElementById('datetime-blur') })))
      await settle()
      await act(async () => { valid = renderer.current!.validate({ mode: 'draft', focus: false }).valid })
      check(!valid, `${mode}: blur must also block saving an invalid draft`)
      await enter(input, '')
      await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
      await settle()
      await act(async () => { valid = renderer.current!.validate({ mode: 'draft', focus: false }).valid })
      check(valid && renderer.current!.getValues().meeting === undefined, `${mode}: clearing a field removes stale input errors and its value`)
    }
  }
}

async function run() {
  await numbers()
  await formulas()
  await historyTable()
  await popups()
  await dateTimeValidation()
  await numericTypography()
  result.dataset.result = 'passed'
  result.textContent = JSON.stringify({ viewport: innerWidth, numericDraftAndSavedValues: true, formulaWrapAndCalculation: true, historyTableEdges: true, tablePortalsEditAndPreview: true, dateTimeDraftAndSubmitValidation: true, numericTypographyAndFormatting: true })
}
void run().catch((error: unknown) => { result.dataset.result = 'failed'; result.textContent = String(error) })
