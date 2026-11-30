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

  it('an empty range has zero rates', () => {
    const stats = computeStats([], '2026-12-01', '2026-12-01', 'Asia/Yerevan');
    expect(stats.cancellationRate).toBe(0);
    expect(stats.perDay).toHaveLength(1);
  });
});
