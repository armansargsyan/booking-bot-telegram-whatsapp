import type { AdminStats, LocalDate } from '@booking-bot/shared';
import { DateTime } from 'luxon';
import type { Booking } from '../bookings/booking.model';

/**
 * Owner stats for an inclusive date range, from the bookings in it. Every
 * date in the range appears in `perDay` (zeros included); hours are
 * business-local.
 */
export function computeStats(
  bookings: readonly Booking[],
  from: LocalDate,
  to: LocalDate,
  timezone: string,
): AdminStats {
  const inRange = bookings.filter((b) => b.date >= from && b.date <= to);
  const count = (status: Booking['status']) =>
    inRange.filter((b) => b.status === status).length;
  const total = inRange.length;
  const cancelled = count('cancelled');
  const noShow = count('no_show');
  // Visits that happened or are expected: no-shows and cancellations left out.
  const visits = inRange.filter(
    (b) => b.status === 'confirmed' || b.status === 'done',
  );

  const perDay: AdminStats['perDay'] = [];
  const last = DateTime.fromISO(to, { zone: 'UTC' });
  for (
    let day = DateTime.fromISO(from, { zone: 'UTC' });
    day <= last;
    day = day.plus({ days: 1 })
  ) {
    const date = day.toISODate() as LocalDate;
    const onDay = inRange.filter((b) => b.date === date);
    perDay.push({
      date,
      total: onDay.length,
      cancelled: onDay.filter((b) => b.status === 'cancelled').length,
      noShow: onDay.filter((b) => b.status === 'no_show').length,
    });
  }

  const hours = new Map<number, number>();
  const staff = new Map<string, number>();
  for (const b of visits) {
    const hour = DateTime.fromJSDate(b.startAt, { zone: timezone }).hour;
    hours.set(hour, (hours.get(hour) ?? 0) + 1);
    staff.set(b.staffId, (staff.get(b.staffId) ?? 0) + 1);
  }

  const rate = (n: number) => (total === 0 ? 0 : n / total);
  return {
    from,
    to,
    totals: {
      bookings: total,
      confirmed: count('confirmed'),
      done: count('done'),
      cancelled,
      noShow,
    },
    cancellationRate: rate(cancelled),
    noShowRate: rate(noShow),
    perDay,
    busiestHours: [...hours]
      .map(([hour, n]) => ({ hour, count: n }))
      .sort((a, b) => b.count - a.count || a.hour - b.hour),
    perStaff: [...staff]
      .map(([staffId, n]) => ({ staffId, count: n }))
      .sort((a, b) => b.count - a.count || a.staffId.localeCompare(b.staffId)),
  };
}
