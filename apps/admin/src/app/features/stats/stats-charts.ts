import type {
  AdminStaff,
  AdminStats,
  DateRangeQuery,
  LocalDate,
} from '@booking-bot/shared';
import { addDays, formatShortDate } from '../../core/time/business-time';

/** The range presets of the stats page (`?range=7|30`). */
export const RANGE_DAYS = [7, 30] as const;
export type RangeDays = (typeof RANGE_DAYS)[number];

/** `?range=` as a preset, or `null` when it isn't one. */
export function parseRangeDays(value: unknown): RangeDays | null {
  return RANGE_DAYS.find((days) => String(days) === value) ?? null;
}

/** The last `days` days, ending today (inclusive). */
export function lastDays(today: LocalDate, days: RangeDays): DateRangeQuery {
  return { from: addDays(today, -(days - 1)), to: today };
}

/** `GET /api/admin/stats?from&to` for `httpResource`. */
export function statsRequest(range: DateRangeQuery) {
  return { url: '/api/admin/stats', params: { ...range } };
}

/**
 * Gridline values for a count axis from 0: whole numbers in steps of
 * 1 / 2 / 5 × 10ⁿ, at most five lines, the top one at or above `max`.
 */
export function countTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  let step = 1;
  for (let magnitude = 1; ; magnitude *= 10) {
    const found = [1, 2, 5].find((m) => Math.ceil(max / (m * magnitude)) <= 4);
    if (found) {
      step = found * magnitude;
      break;
    }
  }
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

const percentFormat = new Intl.NumberFormat('en-US', {
  style: 'percent',
  maximumFractionDigits: 1,
});

/** A 0–1 share as "12.5%" (0 for anything that isn't a finite number). */
export function formatPercent(share: number): string {
  return percentFormat.format(Number.isFinite(share) ? share : 0);
}

/** "1 booking" / "3 bookings" */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

const dayMonthFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
});

/** "1 Dec" (a local date has no timezone: formatted at UTC midnight). */
export function formatDayMonth(date: LocalDate): string {
  return dayMonthFormat.format(new Date(`${date}T00:00:00Z`));
}

/** "10:00–11:00" for the hour starting at `hour`. */
export function hourSpan(hour: number): string {
  const pad = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;
  return `${pad(hour)}–${pad(hour + 1)}`;
}

/** A series of the column charts; colors are theme tokens (styles.css). */
export type Series = 'visits' | 'noShow' | 'cancelled';

export const SERIES_META: Record<Series, { label: string; swatch: string }> = {
  visits: { label: 'Visits', swatch: 'bg-chart-visits' },
  noShow: { label: 'No-shows', swatch: 'bg-chart-no-show' },
  cancelled: { label: 'Cancelled', swatch: 'bg-chart-cancelled' },
};

/** One stacked segment of a column, bottom first. */
export interface Segment {
  series: Series;
  value: number;
}

/** One column of a column chart (per day, per hour). */
export interface Column {
  key: string;
  /** Axis label (may break into lines at `\n`), or '' where the axis skips it. */
  axisLabel: string;
  /** Tooltip heading, e.g. "Tue 1 Dec" or "10:00–11:00". */
  heading: string;
  total: number;
  /** "5 bookings" */
  totalLabel: string;
  /** Column height, % of the axis top. */
  pct: number;
  /** Non-empty segments, bottom first. */
  segments: Segment[];
  /** The busiest column (first of equals): its value is printed on the cap. */
  peak: boolean;
}

export interface ColumnChart {
  columns: Column[];
  /** Gridline values, 0 first; the last is the axis top. */
  ticks: number[];
}

function columnChart(rows: Omit<Column, 'pct' | 'peak'>[]): ColumnChart {
  const ticks = countTicks(Math.max(0, ...rows.map((r) => r.total)));
  const top = ticks[ticks.length - 1];
  let peak: Omit<Column, 'pct' | 'peak'> | null = null;
  for (const row of rows) {
    if (row.total > 0 && (!peak || row.total > peak.total)) peak = row;
  }
  return {
    ticks,
    columns: rows.map((row) => ({
      ...row,
      pct: (row.total / top) * 100,
      peak: row === peak,
    })),
  };
}

/** Visits (confirmed or done) of a day: its bookings less cancellations and no-shows. */
export function dayVisits(day: AdminStats['perDay'][number]): number {
  return Math.max(0, day.total - day.cancelled - day.noShow);
}

/**
 * Bookings per day, stacked: visits (confirmed or done), no-shows,
 * cancellations. Seven days label every day (weekday over day, so they fit
 * on a phone); longer ranges every seventh,
 * counted back from the last day so today always has a label.
 */
export function dayChart(perDay: AdminStats['perDay']): ColumnChart {
  const every = perDay.length <= 7 ? 1 : 7;
  return columnChart(
    perDay.map((day, i) => {
      const visits = dayVisits(day);
      const heading = formatShortDate(day.date); // "Tue 1 Dec"
      const [weekday, dayOfMonth] = heading.split(' ');
      const segments: Segment[] = [
        { series: 'visits' as const, value: visits },
        { series: 'noShow' as const, value: day.noShow },
        { series: 'cancelled' as const, value: day.cancelled },
      ].filter((s) => s.value > 0);
      return {
        key: day.date,
        axisLabel:
          (perDay.length - 1 - i) % every !== 0
            ? ''
            : every === 1
              ? `${weekday}\n${dayOfMonth}`
              : formatDayMonth(day.date),
        heading,
        total: day.total,
        totalLabel: plural(day.total, 'booking'),
        segments,
      };
    }),
  );
}

/**
 * Visits by local start hour, in clock order from the first to the last hour
 * with a visit (hours in between included as zeros). Empty without visits.
 * Past 14 hours only even hours are labelled, so labels fit on a phone.
 */
export function hourChart(
  busiestHours: AdminStats['busiestHours'],
): ColumnChart {
  if (busiestHours.length === 0) return { columns: [], ticks: [] };
  const counts = new Map(busiestHours.map((h) => [h.hour, h.count]));
  const hours = busiestHours.map((h) => h.hour);
  const first = Math.min(...hours);
  const last = Math.max(...hours);
  const thin = last - first + 1 > 14;
  const rows: Omit<Column, 'pct' | 'peak'>[] = [];
  for (let hour = first; hour <= last; hour++) {
    const count = counts.get(hour) ?? 0;
    rows.push({
      key: String(hour),
      axisLabel: thin && hour % 2 === 1 ? '' : String(hour).padStart(2, '0'),
      heading: hourSpan(hour),
      total: count,
      totalLabel: plural(count, 'visit'),
      segments: count > 0 ? [{ series: 'visits', value: count }] : [],
    });
  }
  return columnChart(rows);
}

/** One row of the visits-per-barber bars. */
export interface BarberRow {
  staffId: string;
  name: string;
  count: number;
  /** Share of all visits, 0–1. */
  share: number;
  /** Bar length, % of the busiest barber. */
  pct: number;
}

/**
 * Visits per barber, busiest first, named from the staff list (a barber the
 * list doesn't know, e.g. removed since, keeps a generic name).
 */
export function barberRows(
  perStaff: AdminStats['perStaff'],
  staff: readonly AdminStaff[],
): BarberRow[] {
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const visits = perStaff.reduce((sum, s) => sum + s.count, 0);
  const max = Math.max(0, ...perStaff.map((s) => s.count));
  return perStaff.map((s) => ({
    staffId: s.staffId,
    name: names.get(s.staffId) ?? 'Unknown barber',
    count: s.count,
    share: visits === 0 ? 0 : s.count / visits,
    pct: max === 0 ? 0 : (s.count / max) * 100,
  }));
}
