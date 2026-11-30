import { Injectable } from '@angular/core';
// Type-only: a value import of the shared barrel would pull zod (admin.ts)
// into the bundle.
import type { LocalDate } from '@booking-bot/shared';

/**
 * The business timezone. The admin shows every time here, whatever the
 * viewer's browser timezone is (docs/PLAN.md → Principles → Time). One demo
 * business for now; the api has no business-settings endpoint yet.
 */
export const BUSINESS_TIME_ZONE = 'Asia/Yerevan';

/** The current time, injectable so specs can fix "now". */
@Injectable({ providedIn: 'root' })
export class Clock {
  now(): Date {
    return new Date();
  }
}

/** A clock stuck at one instant, for specs. */
export class FixedClock extends Clock {
  constructor(private instant: Date) {
    super();
  }

  /** Moves the clock (e.g. across midnight). */
  set(instant: Date): void {
    this.instant = new Date(instant);
  }

  override now(): Date {
    return new Date(this.instant);
  }
}

const partsFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

interface BusinessParts {
  date: LocalDate;
  hour: number;
  minute: number;
}

/** An instant's calendar date and wall-clock time in the business timezone. */
function businessParts(instant: Date | string): BusinessParts {
  const parts: Record<string, string> = {};
  for (const part of partsFormat.formatToParts(new Date(instant))) {
    parts[part.type] = part.value;
  }
  return {
    date: `${parts['year']}-${parts['month']}-${parts['day']}`,
    hour: Number(parts['hour']),
    minute: Number(parts['minute']),
  };
}

/** The business-local date (`YYYY-MM-DD`) of an instant. */
export function businessDateOf(instant: Date | string): LocalDate {
  return businessParts(instant).date;
}

/** The business-local wall-clock time (`HH:mm`) of an instant. */
export function businessTimeOf(instant: Date | string): string {
  const { hour, minute } = businessParts(instant);
  return `${pad(hour)}:${pad(minute)}`;
}

/** Minutes since business-local midnight of an instant. */
export function businessMinutesOf(instant: Date | string): number {
  const { hour, minute } = businessParts(instant);
  return hour * 60 + minute;
}

// Calendar-date math on `YYYY-MM-DD` strings. A local date has no timezone,
// so it is computed on UTC midnights, never in the browser's zone.

function utcMidnight(date: LocalDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

function toLocalDate(utc: Date): LocalDate {
  return utc.toISOString().slice(0, 10);
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const utc = utcMidnight(date);
  utc.setUTCDate(utc.getUTCDate() + days);
  return toLocalDate(utc);
}

/** The Monday of the (ISO) week that contains `date`. */
export function startOfWeek(date: LocalDate): LocalDate {
  const weekday = (utcMidnight(date).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(date, -weekday);
}

/** `date` and the next `count - 1` days. */
export function daysFrom(date: LocalDate, count: number): LocalDate[] {
  return Array.from({ length: count }, (_, i) => addDays(date, i));
}

/**
 * A real calendar date in `YYYY-MM-DD` form, or `null` (rejects e.g.
 * 2026-02-30). Same rule as `isLocalDate` in `@booking-bot/shared`.
 */
export function parseLocalDate(value: unknown): LocalDate | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const utc = utcMidnight(value);
  return !Number.isNaN(utc.getTime()) && toLocalDate(utc) === value
    ? value
    : null;
}

const longDayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const shortDayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

/** "Monday 30 November 2026" */
export function formatLongDate(date: LocalDate): string {
  return longDayFormat.format(utcMidnight(date)).replace(',', '');
}

/** "Mon 30 Nov" */
export function formatShortDate(date: LocalDate): string {
  return shortDayFormat.format(utcMidnight(date)).replace(',', '');
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
