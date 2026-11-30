import type { AdminBooking } from '@booking-bot/shared';
import { assignLanes, dayGrid, weekDays } from './calendar-layout';

function booking(
  id: string,
  startAt: string,
  endAt: string,
  extra: Partial<AdminBooking> = {},
): AdminBooking {
  return {
    id,
    serviceId: 'cut',
    staffId: 'aram',
    customer: { id: 'telegram_1', name: 'Anna', channel: 'telegram' },
    startAt,
    endAt,
    date: '2026-12-01',
    status: 'confirmed',
    source: 'telegram',
    price: 8000,
    cancelledBy: null,
    ...extra,
  };
}

const directory = {
  staff: [{ id: 'aram', name: 'Aram', serviceIds: [], active: true, order: 0 }],
  services: [
    {
      id: 'cut',
      name: 'Haircut',
      durationMin: 30,
      price: 8000,
      active: true,
      order: 0,
    },
  ],
};

describe('calendar layout', () => {
  it('assigns lanes to overlapping intervals only', () => {
    expect(
      assignLanes([
        { start: 600, end: 630 },
        { start: 600, end: 630 },
        { start: 615, end: 660 },
        { start: 700, end: 730 },
      ]),
    ).toEqual([
      { lane: 0, lanes: 3 },
      { lane: 1, lanes: 3 },
      { lane: 2, lanes: 3 }, // overlaps both
      { lane: 0, lanes: 1 },
    ]);
  });

  it('widens the day grid for early bookings and cuts at midnight', () => {
    const grid = dayGrid(
      '2026-12-01',
      [
        // 07:30–08:00 and 23:30–00:30 in Yerevan.
        booking('early', '2026-12-01T03:30:00Z', '2026-12-01T04:00:00Z'),
        booking('late', '2026-12-01T19:30:00Z', '2026-12-01T20:30:00Z'),
      ],
      directory,
    );
    expect(grid.startHour).toBe(7);
    expect(grid.endHour).toBe(24);
    const [early, late] = grid.columns[0].bookings;
    expect(early.top).toBe(30);
    expect(late.start).toBe('23:30');
    expect(late.height).toBe(30); // cut at the end of the day
  });

  it('keeps unknown barbers and services visible', () => {
    const grid = dayGrid(
      '2026-12-01',
      [
        booking('x', '2026-12-01T06:00:00Z', '2026-12-01T06:30:00Z', {
          staffId: 'gone',
          serviceId: 'gone',
        }),
      ],
      directory,
    );
    expect(grid.columns.map((c) => c.name)).toEqual(['Aram', 'Unknown barber']);
    expect(grid.columns[1].bookings[0].serviceName).toBe('Unknown service');
  });

  it("groups the week by each booking's business date", () => {
    const days = weekDays(
      ['2026-11-30', '2026-12-01'],
      [
        booking('b', '2026-12-01T08:00:00Z', '2026-12-01T08:30:00Z'),
        booking('a', '2026-12-01T06:00:00Z', '2026-12-01T06:30:00Z'),
      ],
      directory,
    );
    expect(days[0].bookings).toEqual([]);
    expect(days[1].bookings.map((b) => b.start)).toEqual(['10:00', '12:00']);
  });
});
