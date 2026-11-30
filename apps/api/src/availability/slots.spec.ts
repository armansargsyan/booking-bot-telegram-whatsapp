import { describe, expect, it } from 'vitest';
import {
  isWithinHorizon,
  localDateOf,
  localInstant,
  type SlotRules,
  slotsForAny,
  staffSlots,
  type StaffDay,
  weekdayOf,
} from './slots';

const YEREVAN = 'Asia/Yerevan'; // UTC+4 all year
const rules: SlotRules = {
  timezone: YEREVAN,
  slotStepMin: 15,
  minLeadMin: 60,
  horizonDays: 14,
};
// Monday 2026-11-30, 09:00 in Yerevan.
const NOW = new Date('2026-11-30T05:00:00Z');
const TUE = '2026-12-01';

/** `HH:mm` on 2026-12-01 in Yerevan, as an instant. */
const tue = (time: string) => new Date(`${TUE}T${time}:00+04:00`);
const times = (slots: { startAt: Date }[]) =>
  slots.map((s) =>
    s.startAt.toLocaleTimeString('en-GB', {
      timeZone: YEREVAN,
      hour: '2-digit',
      minute: '2-digit',
    }),
  );

const day = (overrides: Partial<StaffDay> = {}): StaffDay => ({
  staffId: 'aram',
  order: 1,
  intervals: [{ start: '10:00', end: '12:00' }],
  busy: [],
  ...overrides,
});

describe('time zone helpers', () => {
  it('converts local wall times to instants and back', () => {
    expect(localInstant(TUE, 10 * 60, YEREVAN)).toEqual(
      new Date('2026-12-01T06:00:00Z'),
    );
    expect(weekdayOf(TUE, YEREVAN)).toBe(2);
    // 21:30Z on Monday is already Tuesday 01:30 in Yerevan.
    expect(localDateOf(new Date('2026-11-30T21:30:00Z'), YEREVAN)).toBe(TUE);
    expect(localDateOf(new Date('2026-11-30T19:59:00Z'), YEREVAN)).toBe(
      '2026-11-30',
    );
  });

  it('handles a DST zone: same wall time, different UTC offset', () => {
    // Berlin: CET (+1) in winter, CEST (+2) from 2027-03-28.
    expect(localInstant('2027-03-27', 10 * 60, 'Europe/Berlin')).toEqual(
      new Date('2027-03-27T09:00:00Z'),
    );
    expect(localInstant('2027-03-28', 10 * 60, 'Europe/Berlin')).toEqual(
      new Date('2027-03-28T08:00:00Z'),
    );
  });

  it('horizon: today through today + horizonDays − 1, in business time', () => {
    expect(isWithinHorizon('2026-11-30', NOW, rules)).toBe(true);
    expect(isWithinHorizon('2026-12-13', NOW, rules)).toBe(true);
    expect(isWithinHorizon('2026-12-14', NOW, rules)).toBe(false);
    expect(isWithinHorizon('2026-11-29', NOW, rules)).toBe(false);
    // Late Monday UTC is Tuesday in Yerevan, so Monday is already past.
    expect(
      isWithinHorizon('2026-11-30', new Date('2026-11-30T21:00:00Z'), rules),
    ).toBe(false);
  });
});

describe('staffSlots', () => {
  it('walks the grid and keeps starts where the service fits before closing', () => {
    const slots = staffSlots(
      rules,
      { date: TUE, durationMin: 45, now: NOW },
      day(),
    );
    expect(times(slots)).toEqual([
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
    ]);
    // The last one ends exactly at closing time.
    expect(slots.at(-1)?.endAt).toEqual(tue('12:00'));
    expect(slots[0]).toEqual({
      startAt: tue('10:00'),
      endAt: tue('10:45'),
      staffId: 'aram',
    });
  });

  it('aligns to the grid from midnight, not from an odd opening time', () => {
    const slots = staffSlots(
      rules,
      { date: TUE, durationMin: 30, now: NOW },
      day({ intervals: [{ start: '10:10', end: '11:00' }] }),
    );
    expect(times(slots)).toEqual(['10:15', '10:30']);
  });

  it('a service longer than the interval gets nothing', () => {
    expect(
      staffSlots(rules, { date: TUE, durationMin: 150, now: NOW }, day()),
    ).toEqual([]);
  });

  it('skips busy times but allows back-to-back bookings', () => {
    const slots = staffSlots(
      rules,
      { date: TUE, durationMin: 30, now: NOW },
      day({ busy: [{ startAt: tue('10:30'), endAt: tue('11:15') }] }),
    );
    // 10:00–10:30 ends as the booking starts; 11:15 starts as it ends.
    expect(times(slots)).toEqual(['10:00', '11:15', '11:30']);
  });

  it('uses every interval of a split day and never spans the break', () => {
    const slots = staffSlots(
      rules,
      { date: TUE, durationMin: 60, now: NOW },
      day({
        intervals: [
          { start: '10:00', end: '11:00' },
          { start: '11:30', end: '13:00' },
        ],
      }),
    );
    expect(times(slots)).toEqual(['10:00', '11:30', '11:45', '12:00']);
  });

  it('a day off has no slots', () => {
    expect(
      staffSlots(
        rules,
        { date: TUE, durationMin: 30, now: NOW },
        day({ intervals: [] }),
      ),
    ).toEqual([]);
  });

  it('drops past starts and starts inside the lead time, today', () => {
    // Monday 10:20 local; lead 60 → earliest 11:20 → first grid start 11:30.
    const now = new Date('2026-11-30T06:20:00Z');
    const slots = staffSlots(
      rules,
      { date: '2026-11-30', durationMin: 30, now },
      day(),
    );
    expect(times(slots)).toEqual(['11:30']);
  });

  it('nothing outside the horizon or on invalid input', () => {
    const request = { durationMin: 30, now: NOW };
    expect(
      staffSlots(rules, { ...request, date: '2026-11-29' }, day()),
    ).toEqual([]);
    expect(
      staffSlots(rules, { ...request, date: '2026-12-20' }, day()),
    ).toEqual([]);
    expect(
      staffSlots(rules, { ...request, date: '2026-02-30' }, day()),
    ).toEqual([]);
    expect(
      staffSlots(rules, { date: TUE, durationMin: 0, now: NOW }, day()),
    ).toEqual([]);
  });

  it('works late in the evening, right before local midnight', () => {
    const slots = staffSlots(
      rules,
      { date: TUE, durationMin: 30, now: NOW },
      day({ intervals: [{ start: '23:00', end: '23:59' }] }),
    );
    expect(times(slots)).toEqual(['23:00', '23:15']);
    // 23:15 local on Tuesday is still Tuesday 19:15Z.
    expect(slots[1].startAt).toEqual(new Date('2026-12-01T19:15:00Z'));
  });

  it('skips wall times that do not exist (spring-forward gap)', () => {
    // Berlin 2027-03-28: 02:00–02:59 never happens (clocks jump to 03:00).
    const berlin = {
      ...rules,
      timezone: 'Europe/Berlin',
      horizonDays: 365,
      slotStepMin: 30,
    };
    const slots = staffSlots(
      berlin,
      { date: '2027-03-28', durationMin: 30, now: NOW },
      day({ intervals: [{ start: '01:00', end: '04:00' }] }),
    );
    expect(slots.map((s) => s.startAt.toISOString())).toEqual([
      '2027-03-28T00:00:00.000Z', // 01:00 CET
      '2027-03-28T00:30:00.000Z', // 01:30 CET
      '2027-03-28T01:00:00.000Z', // 03:00 CEST
      '2027-03-28T01:30:00.000Z', // 03:30 CEST
    ]);
  });

  it('keeps the local grid across a DST change', () => {
    const berlin = { ...rules, timezone: 'Europe/Berlin', horizonDays: 365 };
    const slots = staffSlots(
      berlin,
      { date: '2027-03-28', durationMin: 60, now: NOW },
      day({ intervals: [{ start: '10:00', end: '11:00' }] }),
    );
    expect(slots.map((s) => s.startAt)).toEqual([
      new Date('2027-03-28T08:00:00Z'),
    ]);
  });
});

describe('slotsForAny', () => {
  const aram = day({
    staffId: 'aram',
    order: 1,
    intervals: [{ start: '10:00', end: '11:00' }],
  });
  const davit = day({
    staffId: 'davit',
    order: 2,
    intervals: [{ start: '10:30', end: '12:00' }],
  });

  it('unions starts across barbers, one per start time', () => {
    const slots = slotsForAny(rules, { date: TUE, durationMin: 30, now: NOW }, [
      aram,
      davit,
    ]);
    expect(times(slots)).toEqual([
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '11:30',
    ]);
    expect(
      slots.find((s) => s.startAt.getTime() === tue('11:00').getTime())
        ?.staffId,
    ).toBe('davit');
  });

  it('gives a shared start to the less busy barber, then the lower order', () => {
    const request = { date: TUE, durationMin: 30, now: NOW };
    const at1030 = (days: StaffDay[]) =>
      slotsForAny(rules, request, days).find(
        (s) => s.startAt.getTime() === tue('10:30').getTime(),
      )?.staffId;

    // Equal load: lower order wins.
    expect(at1030([davit, aram])).toBe('aram');
    // Aram already has two bookings that day (outside this window): Davit wins.
    const busyAram = {
      ...aram,
      intervals: [{ start: '10:00', end: '14:00' }],
      busy: [
        { startAt: tue('12:00'), endAt: tue('12:30') },
        { startAt: tue('13:00'), endAt: tue('13:30') },
      ],
    };
    expect(at1030([busyAram, davit])).toBe('davit');
  });

  it('with no barbers there are no slots', () => {
    expect(
      slotsForAny(rules, { date: TUE, durationMin: 30, now: NOW }, []),
    ).toEqual([]);
  });
});
