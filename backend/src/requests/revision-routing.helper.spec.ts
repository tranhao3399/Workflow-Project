import { describe, expect, it } from 'vitest';
import { captureRevisionRoutingData, hasRevisionRoutingChanged } from './revision-routing.helper.js';

const workflow = { steps: [
  { type: 'CONDITION', condition: { source: 'FORM_FIELD', fieldKey: 'kind' } },
  { type: 'CONDITION', condition: { source: 'FORM_FIELD', fieldKey: 'amount' } },
  { type: 'CONDITION', condition: { source: 'APPROVAL_OUTCOME', fieldKey: 'decision' } },
] };

describe('Workflow revision routing', () => {
  it('given captured routing fields, when only a comment changes, then preserve the configured resume step', () => {
    const previous = captureRevisionRoutingData(workflow, { kind: 'ANNUAL', amount: 100, comment: 'old' });
    expect(hasRevisionRoutingChanged(workflow, previous, { kind: 'ANNUAL', amount: 100, comment: 'new' })).toBe(false);
  });

  it.each([{ kind: 'UNPAID', amount: 100 }, { kind: 'ANNUAL', amount: 1000 }])('given changed condition data $kind / $amount, when resubmitting, then restart routing', (next) => {
    const previous = captureRevisionRoutingData(workflow, { kind: 'ANNUAL', amount: 100 });
    expect(hasRevisionRoutingChanged(workflow, previous, next)).toBe(true);
  });

  it('given a legacy revision without routing data, when its workflow has form conditions, then re-evaluate safely', () => {
    expect(hasRevisionRoutingChanged(workflow, undefined, { kind: 'ANNUAL' })).toBe(true);
    expect(hasRevisionRoutingChanged({ steps: [] }, undefined, {})).toBe(false);
  });

  it('given array condition data, when form data changes in place, then retain the original routing snapshot', () => {
    const formData = { kind: ['A'], amount: 100 };
    const previous = captureRevisionRoutingData(workflow, formData);
    formData.kind.push('B');
    expect(previous.kind).toEqual(['A']);
    expect(hasRevisionRoutingChanged(workflow, previous, formData)).toBe(true);
  });
});
