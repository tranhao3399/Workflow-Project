import { describe, expect, it } from 'vitest';
import { boundAutomaticNotificationText } from './notification-request-format.helper.js';

describe('Bounded automatic notification copy', () => {
  it('given text within the database limit, when formatting, then preserve its complete content', () => {
    expect(boundAutomaticNotificationText('  Full request reference (CODE-000001)  ', 500)).toBe('Full request reference (CODE-000001)');
  });
  it.each([160, 500])('given automatic text longer than %i, when formatting, then fit the schema limit and indicate truncation', (limit) => {
    const result = boundAutomaticNotificationText('A'.repeat(limit + 20), limit);
    expect(result).toHaveLength(limit);
    expect(result.endsWith('…')).toBe(true);
  });
  it('given an emoji at the truncation boundary, when formatting, then never leave an incomplete surrogate pair', () => {
    const result = boundAutomaticNotificationText(`${'A'.repeat(498)}😀extra`, 500);
    expect(result).toHaveLength(499);
    expect(result).toBe(`${'A'.repeat(498)}…`);
  });
});
