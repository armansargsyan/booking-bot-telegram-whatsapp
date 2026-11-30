import type { TimeInterval, Weekday } from '@booking-bot/shared';
import { isTimeOfDay, minutesOfDay } from '../../core/api/admin-limits';

/** Monday first, as the api numbers them (1 = Monday). */
export const WEEKDAY_NAMES: readonly { weekday: Weekday; name: string }[] = [
  { weekday: 1, name: 'Monday' },
  { weekday: 2, name: 'Tuesday' },
  { weekday: 3, name: 'Wednesday' },
  { weekday: 4, name: 'Thursday' },
  { weekday: 5, name: 'Friday' },
  { weekday: 6, name: 'Saturday' },
  { weekday: 7, name: 'Sunday' },
];

/**
 * What is wrong with the interval at `index` of one day, or `null`. Same
 * rules as the api (`isValidDayIntervals`): `HH:mm`, start before end, no
 * overlaps (touching is fine: 10:00–14:00 then 14:00–19:00). Order doesn't
 * matter here; the intervals are sorted before they are sent.
 */
export function intervalError(
  intervals: readonly TimeInterval[],
  index: number,
): string | null {
  const interval = intervals[index];
  if (!interval) return null;
  if (!isTimeOfDay(interval.start)) return 'Enter a start time.';
  if (!isTimeOfDay(interval.end)) return 'Enter an end time.';
  const start = minutesOfDay(interval.start);
  const end = minutesOfDay(interval.end);
  if (start >= end) return 'The end must be after the start.';
  for (const [i, other] of intervals.entries()) {
    if (i === index || !isTimeOfDay(other.start) || !isTimeOfDay(other.end)) {
      continue;
    }
    const otherStart = minutesOfDay(other.start);
    const otherEnd = minutesOfDay(other.end);
    if (otherStart >= otherEnd) continue;
    if (start < otherEnd && otherStart < end) {
      return `Overlaps ${other.start}–${other.end}.`;
    }
  }
  return null;
}

/** Sorted by start time, as the api wants them. */
export function sortIntervals(
  intervals: readonly TimeInterval[],
): TimeInterval[] {
  return [...intervals]
    .map(({ start, end }) => ({ start, end }))
    .sort((a, b) => minutesOfDay(a.start) - minutesOfDay(b.start));
}

export function sameIntervals(
  a: readonly TimeInterval[] | undefined,
  b: readonly TimeInterval[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((x, i) => x.start === b[i].start && x.end === b[i].end);
}

/**
 * A sensible next interval: an hour after the last one (cut at 23:59), or a
 * usual working day; `null` when the day is full up to 23:59.
 */
export function nextInterval(
  intervals: readonly TimeInterval[],
): TimeInterval | null {
  const ends = intervals
    .map((i) => i.end)
    .filter(isTimeOfDay)
    .map(minutesOfDay);
  if (ends.length === 0) return { start: '10:00', end: '19:00' };
  const start = Math.max(...ends);
  const lastMinute = 23 * 60 + 59;
  if (start >= lastMinute) return null;
  return {
    start: timeOf(start),
    end: timeOf(Math.min(start + 60, lastMinute)),
  };
}

function timeOf(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}
