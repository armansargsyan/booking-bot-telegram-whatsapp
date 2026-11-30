/**
 * Slot generation: a pure function over plain data (docs/PLAN.md →
 * Availability). All calendar math happens in the business time zone; the
 * results are UTC instants.
 */
import {
  isLocalDate,
  minutesOfDay,
  type LocalDate,
  type TimeInterval,
} from '@booking-bot/shared';
import { DateTime } from 'luxon';

export interface SlotRules {
  /** IANA zone, e.g. `Asia/Yerevan`. */
  timezone: string;
  /** Start times are multiples of this many minutes after local midnight. */
  slotStepMin: number;
  /** Earliest start, in minutes from `now`. */
  minLeadMin: number;
  /** Bookable dates: today … today + horizonDays − 1 (business-local). */
  horizonDays: number;
}

/** One barber's day, already loaded. */
export interface StaffDay {
  staffId: string;
  /** Tie-breaker for "any" (lower first). */
  order: number;
  /** Working intervals that day; `[]` for a day off. */
  intervals: readonly TimeInterval[];
  /** Times already taken (confirmed bookings), as `[startAt, endAt)`. */
  busy: readonly { startAt: Date; endAt: Date }[];
}

export interface Slot {
  startAt: Date;
  endAt: Date;
  staffId: string;
}

export interface SlotRequest {
  date: LocalDate;
  durationMin: number;
  now: Date;
}

/** The business-local date of an instant. */
export function localDateOf(instant: Date, timezone: string): LocalDate {
  return DateTime.fromJSDate(instant, {
    zone: timezone,
  }).toISODate() as LocalDate;
}

/** The ISO weekday (1 = Monday) of a business-local date. */
export function weekdayOf(date: LocalDate, timezone: string): number {
  return DateTime.fromISO(date, { zone: timezone }).weekday;
}

/**
 * The instant of the wall-clock time `minutes` after midnight on `date`
 * (e.g. 600 = 10:00 local). Sets hour and minute rather than adding elapsed
 * time, so it stays right on days when the clocks change.
 */
export function localInstant(
  date: LocalDate,
  minutes: number,
  timezone: string,
): Date {
  return DateTime.fromISO(date, { zone: timezone })
    .set({ hour: Math.floor(minutes / 60), minute: minutes % 60 })
    .toJSDate();
}

/** Whether `instant` shows `minutes` after midnight on the local clock. */
function isWallTime(instant: Date, minutes: number, timezone: string): boolean {
  const local = DateTime.fromJSDate(instant, { zone: timezone });
  return local.hour * 60 + local.minute === minutes;
}

/** Whether `date` is inside the booking horizon as seen at `now`. */
export function isWithinHorizon(
  date: LocalDate,
  now: Date,
  rules: Pick<SlotRules, 'timezone' | 'horizonDays'>,
): boolean {
  const today = DateTime.fromJSDate(now, { zone: rules.timezone }).startOf(
    'day',
  );
  const day = DateTime.fromISO(date, { zone: rules.timezone }).startOf('day');
  const offset = Math.round(day.diff(today, 'days').days);
  return offset >= 0 && offset < rules.horizonDays;
}

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && bStart < aEnd;

/** Free starts for one barber, soonest first. */
export function staffSlots(
  rules: SlotRules,
  request: SlotRequest,
  day: StaffDay,
): Slot[] {
  const { date, durationMin, now } = request;
  if (!isLocalDate(date) || durationMin <= 0) return [];
  if (!isWithinHorizon(date, now, rules)) return [];

  const earliest = now.getTime() + rules.minLeadMin * 60_000;
  const busy = day.busy.map((b) => [b.startAt.getTime(), b.endAt.getTime()]);
  const slots: Slot[] = [];
  const step = rules.slotStepMin;

  for (const interval of day.intervals) {
    const open = minutesOfDay(interval.start);
    const close = minutesOfDay(interval.end);
    const intervalEnd = localInstant(date, close, rules.timezone).getTime();
    // First grid point at or after the interval start.
    for (
      let minute = Math.ceil(open / step) * step;
      minute + durationMin <= close;
      minute += step
    ) {
      const startAt = localInstant(date, minute, rules.timezone);
      // A wall time inside a spring-forward gap (e.g. 02:30 in Berlin) doesn't
      // exist; Luxon moves it to the next real time, which would duplicate a
      // later grid start. Skip it.
      if (!isWallTime(startAt, minute, rules.timezone)) continue;
      const start = startAt.getTime();
      const end = start + durationMin * 60_000;
      if (start < earliest || end > intervalEnd) continue;
      if (busy.some(([bStart, bEnd]) => overlaps(start, end, bStart, bEnd))) {
        continue;
      }
      slots.push({ startAt, endAt: new Date(end), staffId: day.staffId });
    }
  }
  return slots.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * Free starts across barbers, one per start time, soonest first. When several
 * barbers are free at a start, the one with the fewest bookings that day gets
 * it (then the lower `order`): "any barber" spreads the load. With one barber
 * this is just their slots.
 */
export function slotsForAny(
  rules: SlotRules,
  request: SlotRequest,
  days: readonly StaffDay[],
): Slot[] {
  const load = new Map(days.map((d) => [d.staffId, d.busy.length]));
  const order = new Map(days.map((d) => [d.staffId, d.order]));
  const best = new Map<number, Slot>();

  for (const day of days) {
    for (const slot of staffSlots(rules, request, day)) {
      const key = slot.startAt.getTime();
      const current = best.get(key);
      if (!current || isBetter(slot.staffId, current.staffId)) {
        best.set(key, slot);
      }
    }
  }
  return [...best.values()].sort(
    (a, b) => a.startAt.getTime() - b.startAt.getTime(),
  );

  function isBetter(candidate: string, current: string): boolean {
    const byLoad = (load.get(candidate) ?? 0) - (load.get(current) ?? 0);
    if (byLoad !== 0) return byLoad < 0;
    return (order.get(candidate) ?? 0) < (order.get(current) ?? 0);
  }
}
