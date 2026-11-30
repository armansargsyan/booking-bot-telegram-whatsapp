import { describe, expect, it } from 'vitest';
import {
  customerKey,
  isBookingStatus,
  isChannel,
  isConversationState,
  isLocalDate,
  isTimeOfDay,
  isValidDayIntervals,
  isWeekday,
  minutesOfDay,
} from './booking';

describe('type guards', () => {
  it('recognises channels, statuses and weekdays', () => {
    expect(isChannel('telegram')).toBe(true);
    expect(isChannel('admin')).toBe(false);
    expect(isBookingStatus('no_show')).toBe(true);
    expect(isBookingStatus('pending')).toBe(false);
    expect(isWeekday(7)).toBe(true);
    expect(isWeekday(0)).toBe(false);
    expect(isWeekday('1')).toBe(false);
    expect(isConversationState('chooseSlot')).toBe(true);
    expect(isConversationState('booked')).toBe(false);
  });
});

describe('isTimeOfDay / minutesOfDay', () => {
  it('accepts 24h HH:mm only', () => {
    for (const ok of ['00:00', '09:30', '23:59']) {
      expect(isTimeOfDay(ok)).toBe(true);
    }
    for (const bad of ['24:00', '9:30', '12:60', '12:00:00', '', 930]) {
      expect(isTimeOfDay(bad)).toBe(false);
    }
  });

  it('converts to minutes since midnight', () => {
    expect(minutesOfDay('00:00')).toBe(0);
    expect(minutesOfDay('10:15')).toBe(615);
    expect(minutesOfDay('23:59')).toBe(1439);
    expect(() => minutesOfDay('25:00')).toThrow(RangeError);
  });
});

describe('isLocalDate', () => {
  it('accepts real calendar dates', () => {
    expect(isLocalDate('2026-11-30')).toBe(true);
    expect(isLocalDate('2028-02-29')).toBe(true);
  });

  it('rejects impossible dates and other shapes', () => {
    for (const bad of [
      '2026-02-29',
      '2026-13-01',
      '2026-11-31',
      '2026-1-5',
      '20261130',
      null,
    ]) {
      expect(isLocalDate(bad)).toBe(false);
    }
  });
});

describe('isValidDayIntervals', () => {
  it('accepts a day off and sorted, non-overlapping intervals', () => {
    expect(isValidDayIntervals([])).toBe(true);
    expect(
      isValidDayIntervals([
        { start: '10:00', end: '14:00' },
        { start: '14:00', end: '20:00' },
      ]),
    ).toBe(true);
  });

  it('rejects empty, reversed, overlapping, unsorted or malformed intervals', () => {
    expect(isValidDayIntervals([{ start: '10:00', end: '10:00' }])).toBe(false);
    expect(isValidDayIntervals([{ start: '18:00', end: '10:00' }])).toBe(false);
    expect(
      isValidDayIntervals([
        { start: '10:00', end: '15:00' },
        { start: '14:00', end: '20:00' },
      ]),
    ).toBe(false);
    expect(
      isValidDayIntervals([
        { start: '15:00', end: '20:00' },
        { start: '10:00', end: '12:00' },
      ]),
    ).toBe(false);
    expect(isValidDayIntervals([{ start: '10:00', end: '24:00' }])).toBe(false);
  });
});

describe('customerKey', () => {
  it('joins channel and chat id', () => {
    expect(customerKey('telegram', '123456')).toBe('telegram_123456');
    expect(customerKey('whatsapp', '37499123456')).toBe('whatsapp_37499123456');
  });

  it('rejects unknown channels and unsafe chat ids', () => {
    expect(() => customerKey('sms' as never, '1')).toThrow(RangeError);
    for (const bad of ['', 'a/b', 'x'.repeat(65), '1 2', '+37499000000']) {
      expect(() => customerKey('telegram', bad)).toThrow(RangeError);
    }
  });
});
