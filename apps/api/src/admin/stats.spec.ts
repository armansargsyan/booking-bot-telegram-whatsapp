import { describe, expect, it } from 'vitest';
import type { Booking } from '../bookings/booking.model';
import { computeStats } from './stats';

const booking = (
  id: string,
  date: string,
  time: string,
  status: Booking['status'],
  staffId = 'aram',
): Booking => {
  const startAt = new Date(`${date}T${time}:00+04:00`);
  return {
    id,
    serviceId: 'haircut',
    staffId,
    customerId: 'telegram_1',
    startAt,
    endAt: new Date(startAt.getTime() + 45 * 60_000),
    date,
    status,
    source: 'telegram',
    priceSnapshot: 6000,
    reminderSentAt: null,
    slotLockIds: [],
    cancelledBy: null,
    createdAt: startAt,
    updatedAt: startAt,
  };
};

describe('computeStats', () => {
  it('counts per status, per day (zeros included), per hour and per barber', () => {
    const stats = computeStats(
      [
        booking('a', '2026-12-01', '10:00', 'done'),
        booking('b', '2026-12-01', '10:30', 'no_show', 'davit'),
        booking('c', '2026-12-01', '18:00', 'cancelled'),
        booking('d', '2026-12-03', '10:15', 'confirmed', 'davit'),
        booking('outside', '2026-12-09', '10:00', 'done'),
      ],
      '2026-12-01',
      '2026-12-03',
      'Asia/Yerevan',
    );
    expect(stats.totals).toEqual({
      bookings: 4,
      confirmed: 1,
      done: 1,
      cancelled: 1,
      noShow: 1,
    });
    expect(stats.cancellationRate).toBe(0.25);
    expect(stats.noShowRate).toBe(0.25);
    expect(stats.perDay).toEqual([
      { date: '2026-12-01', total: 3, cancelled: 1, noShow: 1 },
      { date: '2026-12-02', total: 0, cancelled: 0, noShow: 0 },
      { date: '2026-12-03', total: 1, cancelled: 0, noShow: 0 },
    ]);
    // Local hours; the cancelled 18:00 and the no-show don't count.
    expect(stats.busiestHours).toEqual([{ hour: 10, count: 2 }]);
    expect(stats.perStaff).toEqual([
      { staffId: 'aram', count: 1 },
      { staffId: 'davit', count: 1 },
    ]);
  });

  it('an empty range has zero rates (no NaN) and a zero row per day', () => {
    const stats = computeStats([], '2026-11-24', '2026-11-30', 'Asia/Yerevan');
    expect(stats.cancellationRate).toBe(0);
    expect(stats.noShowRate).toBe(0);
    expect(stats.totals.bookings).toBe(0);
    expect(stats.perDay.map((d) => d.date)).toEqual([
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
    ]);
    expect(stats.perDay.every((d) => d.total === 0)).toBe(true);
    expect(stats.busiestHours).toEqual([]);
    expect(stats.perStaff).toEqual([]);
  });

  it('counts only cancellations: rate 1, no visits, no hours', () => {
    const stats = computeStats(
      [
        booking('a', '2026-12-01', '10:00', 'cancelled'),
        booking('b', '2026-12-01', '11:00', 'cancelled'),
      ],
      '2026-12-01',
      '2026-12-01',
      'Asia/Yerevan',
    );
    expect(stats.cancellationRate).toBe(1);
    expect(stats.noShowRate).toBe(0);
    expect(stats.busiestHours).toEqual([]);
    expect(stats.perStaff).toEqual([]);
  });

  it('buckets hours and days in Yerevan time across the UTC day boundary', () => {
    const stats = computeStats(
      [
        // 00:30 on 1 Dec in Yerevan is still 30 Nov 20:30 UTC.
        booking('early', '2026-12-01', '00:30', 'done'),
        // 23:45 on 1 Dec in Yerevan is 19:45 UTC the same day.
        booking('late', '2026-12-01', '23:45', 'confirmed'),
        // 03:15 on 2 Dec in Yerevan is 1 Dec 23:15 UTC.
        booking('night', '2026-12-02', '03:15', 'done'),
      ],
      '2026-12-01',
      '2026-12-02',
      'Asia/Yerevan',
    );
    expect(stats.perDay).toEqual([
      { date: '2026-12-01', total: 2, cancelled: 0, noShow: 0 },
      { date: '2026-12-02', total: 1, cancelled: 0, noShow: 0 },
    ]);
    expect(stats.busiestHours).toEqual([
      { hour: 0, count: 1 },
      { hour: 3, count: 1 },
      { hour: 23, count: 1 },
    ]);
  });

  it('ranks hours and barbers busiest first, ties by hour / id', () => {
    const stats = computeStats(
      [
        booking('a', '2026-12-01', '12:00', 'done', 'davit'),
        booking('b', '2026-12-01', '12:30', 'done', 'davit'),
        booking('c', '2026-12-01', '09:00', 'done', 'aram'),
        booking('d', '2026-12-01', '15:00', 'confirmed', 'narek'),
      ],
      '2026-12-01',
      '2026-12-01',
      'Asia/Yerevan',
    );
    expect(stats.busiestHours).toEqual([
      { hour: 12, count: 2 },
      { hour: 9, count: 1 },
      { hour: 15, count: 1 },
    ]);
    expect(stats.perStaff).toEqual([
      { staffId: 'davit', count: 2 },
      { staffId: 'aram', count: 1 },
      { staffId: 'narek', count: 1 },
    ]);
  });
});
