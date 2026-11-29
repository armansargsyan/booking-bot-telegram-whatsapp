import { describe, expect, it } from 'vitest';
import { customerKey } from '@booking-bot/shared';
import { InvalidDataError } from '../common/errors';
import { assertId, paths } from './firestore-paths';

describe('firestore paths', () => {
  it('builds nested paths under the business', () => {
    expect(paths.bookings('fade-and-co')).toBe(
      'businesses/fade-and-co/bookings',
    );
    expect(paths.workingHours('fade-and-co', 'staff_1')).toBe(
      'businesses/fade-and-co/staff/staff_1/workingHours',
    );
  });

  it('rejects ids that could escape their collection', () => {
    for (const bad of ['', 'a/b', '..', '../x', 'a b', 'x'.repeat(129)]) {
      expect(() => assertId(bad)).toThrow(InvalidDataError);
    }
    expect(() => paths.services('a/b')).toThrow(InvalidDataError);
    expect(() => paths.workingHours('ok', '../../x')).toThrow(InvalidDataError);
  });

  it('accepts generated and readable ids', () => {
    expect(assertId('Ab3_x-9')).toBe('Ab3_x-9');
    expect(assertId('telegram_123456')).toBe('telegram_123456');
  });

  it('accepts every customer key as a document id', () => {
    for (const key of [
      customerKey('telegram', '123456'),
      customerKey('telegram', '-1001234567890'),
      customerKey('whatsapp', '37499000000'),
    ]) {
      expect(assertId(key)).toBe(key);
    }
  });
});
