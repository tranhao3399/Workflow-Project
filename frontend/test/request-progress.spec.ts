import { describe, expect, it } from 'vitest'
import type { ApprovalHistory, Request, WorkflowStep } from '../src/types/workflow'
import { buildWorkflowProgressSteps } from '../src/utils/request-progress'

const approvals: WorkflowStep[] = [
  { stepKey: 'FIRST', name: 'Quản lý phê duyệt', type: 'APPROVAL', onNextStepKey: 'ACCOUNTING', onRejectStepKey: 'FAIL' },
  { stepKey: 'ACCOUNTING', name: 'Kế toán kiểm tra &#10;chứng từ', type: 'APPROVAL', onNextStepKey: 'DIRECTOR', onRejectStepKey: 'FAIL' },
  { stepKey: 'DIRECTOR', name: 'Giám đốc phê duyệt', type: 'APPROVAL', onNextStepKey: 'END', onRejectStepKey: 'FAIL' },
  { stepKey: 'END', name: 'Hoàn tất', type: 'END', endResult: 'APPROVED' },
  { stepKey: 'FAIL', name: 'Kết thúc từ chối', type: 'END', endResult: 'REJECTED' },
]
const record = (status: Request['status'], currentStepKey?: string, steps = approvals) => ({
  status, currentStepKey, formData: {}, requesterSnapshot: {},
  workflowSnapshot: { startStepKey: 'FIRST', steps },
}) as Request
const event = (stepKey: string, action: ApprovalHistory['action'], sequenceNo: number): ApprovalHistory => ({
  _id: `event-${sequenceNo}`, requestId: 'request', stepKey, action, sequenceNo,
  occurredAt: '2026-12-23T03:00:00Z', createdAt: '2026-12-23T03:00:00Z',
})
const firstApproval = event('FIRST', 'APPROVED', 1)

describe('request progress presentation', () => {
  it.each([
    { actual: ['SPECIAL'], operator: 'IN', expected: ['SPECIAL'], matches: true },
    { actual: ['OTHER', 'SPECIAL'], operator: 'IN', expected: ['SPECIAL'], matches: true },
    { actual: ['OTHER'], operator: 'IN', expected: ['SPECIAL'], matches: false },
    { actual: ['SPECIAL'], operator: 'EQUALS', expected: ['SPECIAL'], matches: true },
    { actual: ['SPECIAL'], operator: 'NOT_EQUALS', expected: ['SPECIAL'], matches: false },
    { actual: 10, operator: 'GREATER_THAN', expected: '2', matches: false },
    { actual: 'b', operator: 'GREATER_THAN', expected: 'a', matches: true },
    { actual: null, operator: 'EQUALS', expected: null, matches: true },
  ] as const)('matches backend condition semantics for $actual $operator $expected', ({ actual, operator, expected, matches }) => {
    const steps: WorkflowStep[] = [
      { ...approvals[0], onNextStepKey: 'BRANCH' },
      { stepKey: 'BRANCH', name: 'Branch', type: 'CONDITION', condition: { source: 'FORM_FIELD', fieldKey: 'choice', operator, value: expected }, onTrueStepKey: 'YES', onFalseStepKey: 'NO' },
      { stepKey: 'YES', name: 'Yes branch', type: 'APPROVAL', onNextStepKey: 'END' },
      { stepKey: 'NO', name: 'No branch', type: 'APPROVAL', onNextStepKey: 'END' },
      approvals[3],
    ]
    const request = { ...record('IN_PROGRESS', 'FIRST', steps), formData: { choice: actual } }
    const progress = buildWorkflowProgressSteps(request, [])
    expect(progress.some((step) => step.key === (matches ? 'YES' : 'NO'))).toBe(true)
    expect(progress.some((step) => step.key === (matches ? 'NO' : 'YES'))).toBe(false)
  })

  it('keeps completed steps and marks the actual revision source amber when routing returns to an earlier step', () => {
    const progress = buildWorkflowProgressSteps(record('REVISION_REQUESTED', 'FIRST'), [firstApproval, event('ACCOUNTING', 'REVISION_REQUESTED', 2)])
    expect(progress.find((step) => step.key === 'FIRST')?.state).toBe('done')
    expect(progress.find((step) => step.key === 'ACCOUNTING')).toMatchObject({ state: 'warning', label: 'Kế toán kiểm tra chứng từ' })
    expect(progress.find((step) => step.key === 'DIRECTOR')?.state).toBe('pending')
    expect(progress.some((step) => step.state === 'current')).toBe(false)
  })

  it('separates the red rejection decision from neutral lifecycle completion without pending future approvals', () => {
    const progress = buildWorkflowProgressSteps(record('REJECTED'), [firstApproval, event('ACCOUNTING', 'REJECTED', 2)])
    expect(progress.find((step) => step.key === 'ACCOUNTING')?.state).toBe('danger')
    expect(progress.at(-1)).toEqual({ key: '__END__', state: 'ended', label: 'Đã kết thúc' })
    expect(progress.some((step) => step.state === 'pending' || step.state === 'current')).toBe(false)
    expect(progress.some((step) => step.key === 'DIRECTOR')).toBe(false)
  })

  it('does not infer successful approvals from the final APPROVED status', () => {
    const progress = buildWorkflowProgressSteps(record('APPROVED'), [firstApproval, event('ACCOUNTING', 'AUTO_SKIPPED', 2)])
    expect(progress.find((step) => step.key === 'ACCOUNTING')?.state).toBe('skipped')
    expect(progress.some((step) => step.key === 'DIRECTOR')).toBe(false)
    expect(progress.at(-1)).toMatchObject({ state: 'done', sublabel: 'Đã phê duyệt' })
  })

  it('retains normal in-progress steps and current assignees', () => {
    const progress = buildWorkflowProgressSteps(record('IN_PROGRESS', 'ACCOUNTING'), [firstApproval], 'Nguyễn Kế Toán')
    expect(progress.find((step) => step.key === 'FIRST')?.state).toBe('done')
    expect(progress.find((step) => step.key === 'ACCOUNTING')).toMatchObject({ state: 'current', sublabel: 'Nguyễn Kế Toán' })
    expect(progress.find((step) => step.key === 'DIRECTOR')?.state).toBe('pending')
    expect(progress.at(-1)?.state).toBe('pending')
  })

  it('uses the latest recorded decision after revisions even if legacy history arrives out of order', () => {
    const history = [event('ACCOUNTING', 'APPROVED', 4), event('ACCOUNTING', 'REVISION_REQUESTED', 2), firstApproval]
    const before = structuredClone(history)
    const progress = buildWorkflowProgressSteps(record('IN_PROGRESS', 'DIRECTOR'), history)
    expect(progress.find((step) => step.key === 'ACCOUNTING')?.state).toBe('done')
    expect(progress.find((step) => step.key === 'DIRECTOR')?.state).toBe('current')
    expect(history).toEqual(before)
  })

  it('resolves legacy decision names without a workflow snapshot and preserves step identifiers', () => {
    const legacy = { ...event('ACCOUNTING', 'REJECTED', 1), metadata: { stepName: 'Kế toán &#xA; chứng từ' } }
    const request = { status: 'REJECTED' } as Request
    const progress = buildWorkflowProgressSteps(request, [legacy])
    expect(progress.find((step) => step.key === 'ACCOUNTING')).toMatchObject({ label: 'Kế toán chứng từ', state: 'danger' })
    expect(legacy.metadata.stepName).toBe('Kế toán &#xA; chứng từ')
  })

  it('does not invent approvals when legacy completed requests have no history', () => {
    const progress = buildWorkflowProgressSteps(record('APPROVED'), [])
    expect(progress.map((step) => step.key)).toEqual(['__SUBMIT__', '__END__'])
  })

  it('keeps the current step amber when revision history is unavailable', () => {
    const progress = buildWorkflowProgressSteps(record('REVISION_REQUESTED', 'ACCOUNTING'), [])
    expect(progress.find((step) => step.key === 'ACCOUNTING')?.state).toBe('warning')
  })

  it('keeps every actually approved step green on the normal successful path', () => {
    const progress = buildWorkflowProgressSteps(record('APPROVED'), [firstApproval, event('ACCOUNTING', 'APPROVED', 2), event('DIRECTOR', 'APPROVED', 3)])
    expect(progress).toHaveLength(5)
    expect(progress.every((step) => step.state === 'done')).toBe(true)
  })

  it('uses recorded condition outcomes to avoid displaying an unexecuted alternate branch', () => {
    const steps: WorkflowStep[] = [
      { ...approvals[0], onNextStepKey: 'CONDITION' },
      { stepKey: 'CONDITION', name: 'Kiểm tra', type: 'CONDITION', onTrueStepKey: 'DIRECTOR', onFalseStepKey: 'ACCOUNTING' },
      ...approvals.slice(1),
    ]
    const progress = buildWorkflowProgressSteps(record('REJECTED', undefined, steps), [firstApproval, { ...event('CONDITION', 'CONDITION_EVALUATED', 2), metadata: { result: false } }, event('ACCOUNTING', 'REJECTED', 3)])
    expect(progress.map((step) => step.key)).toEqual(['__SUBMIT__', 'FIRST', 'ACCOUNTING', '__END__'])
  })
})
