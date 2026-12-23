import { describe, expect, it } from 'vitest'
import type { ApprovalHistory } from '../src/types/workflow'
import type { NotificationRecord } from '../src/types/notifications'
import { toSystemNotification } from '../src/services/notifications.service'
import { buildRequestTimeline, resolveHistoryStepName } from '../src/utils/request-history-display'
import { normalizeWorkflowText, workflowNotificationText } from '../src/utils/workflow-display'

describe('workflow display text', () => {
  it.each(['&#10;', '&#xA;', '&amp;#10;', '\n\t', '&nbsp;'])('normalizes encoded line breaks/whitespace %s without a DOM', (separator) => {
    expect(normalizeWorkflowText(`  Kế toán kiểm tra ${separator}chứng từ  `)).toBe('Kế toán kiểm tra chứng từ')
  })

  it('decodes XML punctuation and Unicode references as plain text', () => {
    expect(normalizeWorkflowText('&quot;Kế toán&quot; &amp; Kho &lt;10&gt; &apos;A&apos; &#x1F4DD;')).toBe('"Kế toán" & Kho <10> \'A\' 📝')
    expect(normalizeWorkflowText('&lt;img src=x onerror=alert(1)&gt;')).toBe('<img src=x onerror=alert(1)>')
    expect(normalizeWorkflowText('A &#99999999999; &#xD800; &custom;')).toBe('A &#99999999999; &#xD800; &custom;')
  })

  it('normalizes names from metadata, snapshots and legacy current-step fallbacks', () => {
    const item = { _id: '1', action: 'REJECTED', stepKey: 'REVIEW', metadata: { stepName: 'Kế toán&#10; kiểm tra' }, actorSnapshot: { fullName: 'Người duyệt' }, sequenceNo: 1 } as ApprovalHistory
    const before = structuredClone(item)
    expect(resolveHistoryStepName(item, {})).toBe('Kế toán kiểm tra')
    expect(resolveHistoryStepName({ ...item, metadata: undefined }, { currentStepKey: 'REVIEW', currentStepName: 'Kế toán&#xA; kiểm tra' })).toBe('Kế toán kiểm tra')
    expect(buildRequestTimeline([item], { currentUserId: 'viewer' })[0].stepName).toBe('Kế toán kiểm tra')
    expect(item).toEqual(before)
  })

  it('normalizes automatic notifications consistently while keeping comments and manual messages intact', () => {
    const text = 'Bước Kế toán&#10; chứng từ.'
    for (const type of ['APPROVAL', 'REVISION', 'DECISION', 'SLA', 'WORKFLOW']) expect(workflowNotificationText(type, text)).toBe('Bước Kế toán chứng từ.')
    for (const type of ['SYSTEM', 'COMMENT']) expect(workflowNotificationText(type, text)).toBe(text)
    const record = { _id: 'notification', type: 'APPROVAL', title: text, description: text, isRead: false, createdAt: new Date().toISOString() } as NotificationRecord
    expect(toSystemNotification(record)).toMatchObject({ title: 'Bước Kế toán chứng từ.', description: 'Bước Kế toán chứng từ.' })
    expect(record.description).toBe(text)
  })
})
