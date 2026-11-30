import type { AdminStaff, AdminStats } from '@booking-bot/shared';
import {
  barberRows,
  countTicks,
  dayChart,
  dayVisits,
  formatPercent,
  hourChart,
  lastDays,
  parseRangeDays,
} from './stats-charts';

const zeroDay = (date: string): AdminStats['perDay'][number] => ({
  date,
  total: 0,
  cancelled: 0,
  noShow: 0,
});

describe('stats charts', () => {
  it('parses only the 7 and 30 day presets', () => {
    expect(parseRangeDays('7')).toBe(7);
    expect(parseRangeDays('30')).toBe(30);
    expect(parseRangeDays('14')).toBeNull();
    expect(parseRangeDays(undefined)).toBeNull();
  });

  it('ranges end today, across month and year ends', () => {
    expect(lastDays('2026-12-01', 7)).toEqual({
      from: '2026-11-25',
      to: '2026-12-01',
    });
    expect(lastDays('2027-01-05', 30)).toEqual({
      from: '2026-12-07',
      to: '2027-01-05',
    });
  });

  it('picks whole-number ticks of 1 / 2 / 5 × 10ⁿ up to the max', () => {
    expect(countTicks(0)).toEqual([0, 1]);
    expect(countTicks(3)).toEqual([0, 1, 2, 3]);
    expect(countTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(countTicks(13)).toEqual([0, 5, 10, 15]);
    expect(countTicks(120)).toEqual([0, 50, 100, 150]);
  });

  it('formats shares as percentages, never NaN', () => {
    expect(formatPercent(0.25)).toBe('25%');
    expect(formatPercent(1 / 3)).toBe('33.3%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(Number.NaN)).toBe('0%');
  });

  it('stacks visits, no-shows and cancellations per day and marks the peak', () => {
    const chart = dayChart([
      { date: '2026-11-30', total: 4, cancelled: 1, noShow: 1 },
      zeroDay('2026-12-01'),
      { date: '2026-12-02', total: 4, cancelled: 0, noShow: 0 },
    ]);
    expect(chart.ticks).toEqual([0, 1, 2, 3, 4]);
    const [first, empty, last] = chart.columns;
    expect(first).toMatchObject({
      axisLabel: 'Mon\n30',
      heading: 'Mon 30 Nov',
      totalLabel: '4 bookings',
      pct: 100,
      peak: true,
      segments: [
        { series: 'visits', value: 2 },
        { series: 'noShow', value: 1 },
        { series: 'cancelled', value: 1 },
      ],
    });
    expect(empty).toMatchObject({ pct: 0, segments: [], peak: false });
    // Ties: the first busiest day is labelled.
    expect(last.peak).toBe(false);
  });

  it('labels every seventh day of a long range, ending on the last day', () => {
    const days = Array.from({ length: 30 }, (_, i) =>
      zeroDay(`2026-11-${String(i + 1).padStart(2, '0')}`),
    );
    const labels = dayChart(days)
      .columns.map((c) => c.axisLabel)
      .filter(Boolean);
    expect(labels).toEqual(['2 Nov', '9 Nov', '16 Nov', '23 Nov', '30 Nov']);
    expect(dayChart(days).columns.some((c) => c.peak)).toBe(false);
  });

  it('lays hours out in clock order with the gaps filled', () => {
    const chart = hourChart([
      { hour: 12, count: 3 },
      { hour: 9, count: 1 },
      { hour: 14, count: 1 },
    ]);
    expect(chart.columns.map((c) => [c.axisLabel, c.total])).toEqual([
      ['09', 1],
      ['10', 0],
      ['11', 0],
      ['12', 3],
      ['13', 0],
      ['14', 1],
    ]);
    expect(chart.columns.find((c) => c.peak)?.heading).toBe('12:00–13:00');
    expect(chart.columns[1].totalLabel).toBe('0 visits');
    expect(hourChart([])).toEqual({ columns: [], ticks: [] });
  });

  it('labels only even hours when there are more than 14', () => {
    const chart = hourChart([
      { hour: 6, count: 1 },
      { hour: 21, count: 1 },
    ]);
    expect(chart.columns).toHaveLength(16);
    expect(chart.columns.map((c) => c.axisLabel).filter(Boolean)).toEqual([
      '06',
      '08',
      '10',
      '12',
      '14',
      '16',
      '18',
      '20',
    ]);
  });

  it("counts a day's visits without cancellations and no-shows", () => {
    expect(
      dayVisits({ date: '2026-12-01', total: 5, cancelled: 1, noShow: 2 }),
    ).toBe(2);
  });

  it('names barbers from the staff list, with shares of all visits', () => {
    const staff: AdminStaff[] = [
      { id: 'aram', name: 'Aram', serviceIds: [], active: true, order: 0 },
    ];
    expect(
      barberRows(
        [
          { staffId: 'aram', count: 3 },
          { staffId: 'gone', count: 1 },
        ],
        staff,
      ),
    ).toEqual([
      { staffId: 'aram', name: 'Aram', count: 3, share: 0.75, pct: 100 },
      {
        staffId: 'gone',
        name: 'Unknown barber',
        count: 1,
        share: 0.25,
        pct: (1 / 3) * 100,
      },
    ]);
    expect(barberRows([], staff)).toEqual([]);
  });
});
