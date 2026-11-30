import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  Router,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { AdminStaff, AdminStats } from '@booking-bot/shared';
import { settle } from '../../core/auth/testing/settle';
import { all, click, one, text } from '../../core/testing/dom';
import { Clock, FixedClock } from '../../core/time/business-time';
import { StatsPage } from './stats-page';

// 22:00 UTC on Mon 30 Nov 2026 is already Tue 1 Dec in Yerevan (UTC+4).
const NOW = new Date('2026-11-30T22:00:00Z');

const STAFF: AdminStaff[] = [
  { id: 'aram', name: 'Aram', serviceIds: [], active: true, order: 0 },
  { id: 'davit', name: 'Davit', serviceIds: [], active: true, order: 1 },
];

const day = (
  date: string,
  total = 0,
  cancelled = 0,
  noShow = 0,
): AdminStats['perDay'][number] => ({ date, total, cancelled, noShow });

const WEEK: AdminStats = {
  from: '2026-11-25',
  to: '2026-12-01',
  totals: { bookings: 8, confirmed: 2, done: 3, cancelled: 2, noShow: 1 },
  cancellationRate: 0.25,
  noShowRate: 0.125,
  perDay: [
    day('2026-11-25', 2, 1, 0),
    day('2026-11-26'),
    day('2026-11-27', 3, 0, 1),
    day('2026-11-28'),
    day('2026-11-29'),
    day('2026-11-30', 1),
    day('2026-12-01', 2, 1, 0),
  ],
  busiestHours: [
    { hour: 11, count: 3 },
    { hour: 9, count: 1 },
    { hour: 13, count: 1 },
  ],
  perStaff: [
    { staffId: 'davit', count: 3 },
    { staffId: 'aram', count: 1 },
    { staffId: 'removed', count: 1 },
  ],
};

function emptyStats(from: string, to: string, days: string[]): AdminStats {
  return {
    from,
    to,
    totals: { bookings: 0, confirmed: 0, done: 0, cancelled: 0, noShow: 0 },
    cancellationRate: 0,
    noShowRate: 0,
    perDay: days.map((d) => day(d)),
    busiestHours: [],
    perStaff: [],
  };
}

describe('StatsPage', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness;
  let clock: FixedClock;

  beforeEach(async () => {
    clock = new FixedClock(NOW);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'stats', component: StatsPage }],
          withComponentInputBinding(),
        ),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Clock, useValue: clock },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const page = () => harness.routeNativeElement as HTMLElement;
  const url = () => TestBed.inject(Router).url;
  const find = (testId: string) => one(`[data-testid="${testId}"]`, page());
  const findAll = (testId: string, root: ParentNode = page()) =>
    all(`[data-testid="${testId}"]`, root);

  function expectStats(from: string, to: string): TestRequest {
    return backend.expectOne(`/api/admin/stats?from=${from}&to=${to}`);
  }

  /** Opens `path` and answers the stats (for the 7-day range) and staff. */
  async function open(
    path: string,
    stats: AdminStats = WEEK,
    range: [string, string] = ['2026-11-25', '2026-12-01'],
  ): Promise<void> {
    await harness.navigateByUrl(path);
    await settle();
    expectStats(...range).flush(stats);
    backend.expectOne('/api/admin/staff').flush(STAFF);
    await settle();
  }

  it('shows the last 7 days, ending today in Yerevan, by default', async () => {
    await open('/stats');

    expect(text(find('range-title'))).toBe(
      'Last 7 days · 25 Nov – 1 Dec · Yerevan time',
    );
    expect(find('range-7')?.getAttribute('aria-current')).toBe('page');
    expect(find('range-30')?.getAttribute('aria-current')).toBeNull();
    expect(find('range-30')?.getAttribute('href')).toBe('/stats?range=30');
  });

  it('shows the totals and the cancellation and no-show rates', async () => {
    await open('/stats');

    expect(text(find('kpi-bookings'))).toBe('Bookings 8');
    expect(text(find('kpi-visits'))).toBe(
      'Visits 5 3 done · 2 upcoming or not marked',
    );
    expect(text(find('kpi-cancelled'))).toBe(
      'Cancellation rate 25% 2 of 8 bookings',
    );
    expect(text(find('kpi-no-show'))).toBe(
      'No-show rate 12.5% 1 of 8 bookings',
    );
  });

  it('charts bookings per day with a legend, tooltips and a table', async () => {
    await open('/stats');
    const section = find('per-day');
    if (!section) throw new Error('no per-day chart');

    const columns = findAll('chart-column', section);
    expect(columns).toHaveLength(7);
    // The busiest day's total is printed on its cap.
    expect(findAll('chart-peak', section).map((el) => text(el))).toEqual(['3']);
    expect(text(findAll('chart-tooltip', columns[2])[0])).toBe(
      'Fri 27 Nov 3 bookings 2 Visits 1 No-shows',
    );
    expect(
      one('[data-testid="chart-plot"]', section)?.getAttribute('aria-label'),
    ).toBe(
      'Bookings per day, 25 Nov to 1 Dec: 8 bookings in total; busiest Fri 27 Nov with 3. The table below lists every day.',
    );
    expect(text(one('[aria-label="Legend"]', section))).toBe(
      'Visits No-shows Cancelled',
    );
    const rows = all('tbody tr', find('per-day-table') ?? undefined);
    expect(rows).toHaveLength(7);
    expect(text(rows[0])).toBe('Wed 25 Nov 2 1 0 1');
    expect(text(rows[6])).toBe('Tue 1 Dec 2 1 0 1');
  });

  it('charts the busiest hours in clock order, gaps included', async () => {
    await open('/stats');
    const section = find('hours');
    if (!section) throw new Error('no hours chart');

    const columns = findAll('chart-column', section);
    expect(columns).toHaveLength(5); // 09 … 13
    expect(text(findAll('chart-tooltip', columns[2])[0])).toBe(
      '11:00–12:00 3 visits',
    );
    expect(
      all('tbody tr', find('hours-table') ?? undefined).map((r) => text(r)),
    ).toEqual([
      '09:00–10:00 1',
      '10:00–11:00 0',
      '11:00–12:00 3',
      '12:00–13:00 0',
      '13:00–14:00 1',
    ]);
  });

  it('lists visits per barber, busiest first, by name', async () => {
    await open('/stats');

    const rows = findAll('barber');
    expect(rows.map((r) => text(r))).toEqual([
      'Davit 3 visits · 60%',
      'Aram 1 visit · 20%',
      'Unknown barber 1 visit · 20%',
    ]);
  });

  it('keeps the range in the URL and loads the last 30 days', async () => {
    await open('/stats');

    await click(find('range-30'));
    expect(url()).toBe('/stats?range=30');
    // The previous range stays on screen, faded, while the new one loads,
    // titled as what it is.
    expect(find('stats')?.getAttribute('aria-busy')).toBe('true');
    expect(text(find('range-title'))).toBe(
      'Last 7 days · 25 Nov – 1 Dec · Yerevan time',
    );
    expectStats('2026-11-02', '2026-12-01').flush({
      ...WEEK,
      from: '2026-11-02',
      perDay: Array.from({ length: 30 }, (_, i) =>
        day(
          i < 29 ? `2026-11-${String(i + 2).padStart(2, '0')}` : '2026-12-01',
        ),
      ),
    });
    await settle();
    expect(find('stats')?.getAttribute('aria-busy')).toBe('false');
    expect(text(find('range-title'))).toBe(
      'Last 30 days · 2 Nov – 1 Dec · Yerevan time',
    );
    expect(find('range-30')?.getAttribute('aria-current')).toBe('page');
  });

  it('replaces an unknown range with 7 days', async () => {
    await open('/stats?range=14');
    expect(url()).toBe('/stats?range=7');
  });

  it('follows the Yerevan date, not UTC, and moves on at Yerevan midnight', async () => {
    // Only the minute timer is faked; settle() still uses real timeouts.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      // 19:59 UTC is 23:59 on 30 Nov in Yerevan.
      clock.set(new Date('2026-11-30T19:59:00Z'));
      await open('/stats', WEEK, ['2026-11-24', '2026-11-30']);

      // A minute later it's 1 Dec there: the range moves with it.
      clock.set(new Date('2026-11-30T20:00:30Z'));
      vi.advanceTimersByTime(60_000);
      await settle();
      expectStats('2026-11-25', '2026-12-01').flush(WEEK);
      await settle();
      expect(text(find('range-title'))).toBe(
        'Last 7 days · 25 Nov – 1 Dec · Yerevan time',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('says when the range has no bookings', async () => {
    await open(
      '/stats',
      emptyStats(
        '2026-11-25',
        '2026-12-01',
        WEEK.perDay.map((d) => d.date),
      ),
    );

    expect(text(find('empty'))).toBe(
      'No bookings in the last 7 days. Charts appear here once customers book.',
    );
    expect(text(find('kpi-cancelled'))).toBe(
      'Cancellation rate 0% 0 of 0 bookings',
    );
    expect(find('per-day')).toBeNull();
    expect(find('hours')).toBeNull();
  });

  it('says when no booking became a visit', async () => {
    await open('/stats', {
      ...WEEK,
      totals: { bookings: 2, confirmed: 0, done: 0, cancelled: 2, noShow: 0 },
      cancellationRate: 1,
      noShowRate: 0,
      busiestHours: [],
      perStaff: [],
    });

    expect(find('hours-empty')).not.toBeNull();
    expect(find('barbers-empty')).not.toBeNull();
    expect(text(find('kpi-cancelled'))).toBe(
      'Cancellation rate 100% 2 of 2 bookings',
    );
  });

  it('shows a loading state, then an error with a retry', async () => {
    await harness.navigateByUrl('/stats');
    await settle();
    expect(find('loading')).not.toBeNull();

    expectStats('2026-11-25', '2026-12-01').flush(null, {
      status: 500,
      statusText: 'Server Error',
    });
    backend.expectOne('/api/admin/staff').flush(STAFF);
    await settle();
    expect(find('loading')).toBeNull();
    expect(text(find('load-error'))).toContain("Couldn't load the stats");

    await click(one('button', find('load-error') ?? undefined));
    expectStats('2026-11-25', '2026-12-01').flush(WEEK);
    await settle();
    expect(find('load-error')).toBeNull();
    expect(text(find('kpi-bookings'))).toBe('Bookings 8');
  });

  it('still shows the stats when the staff list fails, with generic names', async () => {
    await harness.navigateByUrl('/stats');
    await settle();
    expectStats('2026-11-25', '2026-12-01').flush(WEEK);
    backend
      .expectOne('/api/admin/staff')
      .flush(null, { status: 500, statusText: 'Server Error' });
    await settle();

    expect(findAll('barber-name').map((el) => text(el))).toEqual([
      'Unknown barber',
      'Unknown barber',
      'Unknown barber',
    ]);
  });
});
