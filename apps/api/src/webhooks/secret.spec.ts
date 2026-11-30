import { describe, expect, it } from 'vitest';
import { secretMatches } from './secret';

describe('secretMatches', () => {
  it('only the exact secret matches', () => {
    expect(secretMatches('s3cret-value', 's3cret-value')).toBe(true);
    for (const given of [
      's3cret-valu',
      's3cret-value!',
      '',
      undefined,
      ['s3cret-value'],
      1,
    ]) {
      expect(secretMatches(given, 's3cret-value')).toBe(false);
    }
  });
});
