import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { AdminStaff, AdminWorkingWeek } from '@booking-bot/shared';
import { settle } from '../../core/auth/testing/settle';
import {
  all,
  click,
  one,
  submitForm,
  text,
  type,
} from '../../core/testing/dom';
import { WorkingHoursPage } from './working-hours-page';

const ARAM: AdminStaff = {
  id: 'aram',
  name: 'Aram',
  serviceIds: ['cut'],
  active: true,
  order: 0,
};
const WEEK: AdminWorkingWeek = {
  1: [{ start: '10:00', end: '19:00' }],
  2: [
    { start: '10:00', end: '14:00' },
    { start: '15:00', end: '20:00' },
  ],
  3: [{ start: '10:00', end: '19:00' }],
  4: [{ start: '10:00', end: '19:00' }],
  5: [{ start: '10:00', end: '19:00' }],
  6: [{ start: '11:00', end: '17:00' }],
  7: [],
};

describe('WorkingHoursPage', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'staff/:id/hours', component: WorkingHoursPage }],
          withComponentInputBinding(),
        ),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const page = () => harness.routeNativeElement as HTMLElement;
  const days = () => all('[data-testid="working-day"]', page());
  const day = (index: number) => days()[index];
  const value = (el: HTMLElement | null) => (el as HTMLInputElement).value;
  const intervals = (dayEl: HTMLElement) =>
    all('[data-testid="interval"]', dayEl).map(
      (row) =>
        `${value(one('[data-testid="interval-start"]', row))}–${value(one('[data-testid="interval-end"]', row))}`,
    );

  async function open(week: AdminWorkingWeek = WEEK): Promise<void> {
    await harness.navigateByUrl('/staff/aram/hours');
    await settle();
    backend.expectOne('/api/admin/staff/aram/hours').flush(week);
    backend.expectOne('/api/admin/staff').flush([ARAM]);
    await settle();
  }

  it("shows the barber's week, Monday first", async () => {
    await open();
    expect(text(one('[data-testid="title"]', page()))).toBe(
      'Aram · working hours',
    );
    expect(days().map((d) => text(one('h2', d)))).toEqual([
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ]);
    expect(intervals(day(1))).toEqual(['10:00–14:00', '15:00–20:00']);
    expect(text(one('[data-testid="day-off"]', day(6)))).toBe('Not working');
    expect(
      one('[data-testid="interval-start"]', day(0))?.getAttribute('aria-label'),
    ).toBe('Monday interval 1 start');
    // Nothing changed yet.
    expect(
      (one('[data-testid="save-day"]', day(0)) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('shows a skeleton while loading, and a 404 for an unknown barber', async () => {
    await harness.navigateByUrl('/staff/ghost/hours');
    await settle();
    expect(one('[data-testid="loading"]', page())).not.toBeNull();
    backend
      .expectOne('/api/admin/staff/ghost/hours')
      .flush(
        { statusCode: 404, message: 'Not found' },
        { status: 404, statusText: 'Not Found' },
      );
    backend.expectOne('/api/admin/staff').flush([ARAM]);
    await settle();
    expect(text(one('[data-testid="not-found"]', page()))).toContain(
      "This barber doesn't exist",
    );
  });

  it('rejects an end before the start, without saving', async () => {
    await open();
    const monday = day(0);
    await type(one('[data-testid="interval-end"]', monday), '09:00');
    await submitForm(monday);
    expect(text(one('[data-testid="field-error"]', monday))).toBe(
      'The end must be after the start.',
    );
    expect(
      one('[data-testid="interval-start"]', monday)?.getAttribute(
        'aria-describedby',
      ),
    ).toBe('weekday-1-interval-0-errors');
    backend.expectNone({ method: 'PUT' });
  });

  it('rejects overlapping intervals, without saving', async () => {
    await open();
    const tuesday = day(1);
    await type(all('[data-testid="interval-start"]', tuesday)[1], '13:00');
    await submitForm(tuesday);
    expect(all('[data-testid="field-error"]', tuesday).map(text)).toEqual([
      'Overlaps 13:00–20:00.',
      'Overlaps 10:00–14:00.',
    ]);
    backend.expectNone({ method: 'PUT' });
  });

  it('saves one weekday, sorted, without resetting the other days', async () => {
    await open();
    // An unsaved edit on Monday…
    await type(one('[data-testid="interval-end"]', day(0)), '18:00');

    // …while Sunday gets two intervals, added out of order.
    const sunday = day(6);
    await click(one('[data-testid="add-interval"]', sunday));
    expect(intervals(sunday)).toEqual(['10:00–19:00']);
    await type(one('[data-testid="interval-start"]', sunday), '15:00');
    await type(one('[data-testid="interval-end"]', sunday), '18:00');
    await click(one('[data-testid="add-interval"]', sunday));
    const starts = all('[data-testid="interval-start"]', sunday);
    const ends = all('[data-testid="interval-end"]', sunday);
    await type(starts[1], '11:00');
    await type(ends[1], '14:00');
    await submitForm(sunday);

    const put = backend.expectOne({
      method: 'PUT',
      url: '/api/admin/staff/aram/hours/7',
    });
    expect(put.request.body).toEqual({
      intervals: [
        { start: '11:00', end: '14:00' },
        { start: '15:00', end: '18:00' },
      ],
    });
    put.flush({ ...WEEK, 7: put.request.body.intervals });
    await settle();

    expect(intervals(day(6))).toEqual(['11:00–14:00', '15:00–18:00']);
    expect(text(one('[data-testid="saved"]', day(6)))).toBe('Saved');
    // Until the next edit.
    await type(one('[data-testid="interval-end"]', day(6)), '13:30');
    expect(text(one('[data-testid="saved"]', day(6)))).toBe('');
    // Monday keeps its unsaved edit.
    expect(intervals(day(0))).toEqual(['10:00–18:00']);
    expect(
      (one('[data-testid="save-day"]', day(0)) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('makes a weekday a day off by removing its intervals', async () => {
    await open();
    const saturday = day(5);
    await click(one('[data-testid="remove-interval"]', saturday));
    expect(text(one('[data-testid="day-off"]', saturday))).toBe('Not working');
    await submitForm(saturday);
    const put = backend.expectOne('/api/admin/staff/aram/hours/6');
    expect(put.request.body).toEqual({ intervals: [] });
    put.flush({ ...WEEK, 6: [] });
    await settle();
  });

  it('offers no more hours after 23:59', async () => {
    await open({ ...WEEK, 7: [{ start: '12:00', end: '23:59' }] });
    expect(
      (one('[data-testid="add-interval"]', day(6)) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('allows at most 6 intervals a day', async () => {
    await open();
    const sunday = day(6);
    for (let i = 0; i < 6; i++) {
      await click(one('[data-testid="add-interval"]', sunday));
    }
    expect(all('[data-testid="interval"]', sunday)).toHaveLength(6);
    expect(
      (one('[data-testid="add-interval"]', sunday) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("shows the api's errors for a failed save", async () => {
    await open();
    const monday = day(0);
    await type(one('[data-testid="interval-start"]', monday), '09:00');
    await submitForm(monday);
    backend.expectOne('/api/admin/staff/aram/hours/1').flush(
      {
        statusCode: 400,
        message: 'Validation failed',
        issues: [{ path: 'intervals', message: 'must not overlap' }],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    expect(text(one('[data-testid="save-error"]', monday))).toBe(
      "The server didn't accept this: Working hours: must not overlap.",
    );
  });
});
