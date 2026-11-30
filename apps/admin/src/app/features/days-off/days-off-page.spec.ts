import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  Router,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { AdminDayOff, AdminStaff } from '@booking-bot/shared';
import { settle } from '../../core/auth/testing/settle';
import {
  all,
  choose,
  click,
  one,
  submitForm,
  text,
  type,
} from '../../core/testing/dom';
import { Clock, FixedClock } from '../../core/time/business-time';
import { DaysOffPage } from './days-off-page';

// 22:00 UTC on Mon 30 Nov 2026 is already Tue 1 Dec in Yerevan (UTC+4).
const NOW = new Date('2026-11-30T22:00:00Z');
const TODAY = '2026-12-01';
const WINDOW_END = '2027-01-31'; // 62 days, today included

const STAFF: AdminStaff[] = [
  { id: 'aram', name: 'Aram', serviceIds: [], active: true, order: 0 },
  { id: 'davit', name: 'Davit', serviceIds: [], active: false, order: 1 },
];
const NEW_YEAR: AdminDayOff = {
  id: '2027-01-01_all',
  date: '2027-01-01',
  staffId: null,
  reason: 'New Year',
};
const ARAM_OFF: AdminDayOff = {
  id: '2026-12-05_aram',
  date: '2026-12-05',
  staffId: 'aram',
  reason: '',
};

describe('DaysOffPage', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'days-off', component: DaysOffPage }],
          withComponentInputBinding(),
        ),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Clock, useValue: new FixedClock(NOW) },
        { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const page = () => harness.routeNativeElement as HTMLElement;
  const form = () => one('[data-testid="day-off-form"]', page());
  const select = () =>
    one('[data-testid="day-off-staff"] select', page()) as HTMLSelectElement;
  const rows = () =>
    all('[data-testid="day-off"]', page()).map((row) =>
      text(row.querySelector('div')),
    );

  function expectList(from = TODAY, to = WINDOW_END) {
    return backend.expectOne(`/api/admin/days-off?from=${from}&to=${to}`);
  }

  async function open(
    url = '/days-off',
    daysOff: AdminDayOff[] = [NEW_YEAR, ARAM_OFF],
    range: [string?, string?] = [],
  ): Promise<void> {
    await harness.navigateByUrl(url);
    await settle();
    expectList(...range).flush(daysOff);
    backend.expectOne('/api/admin/staff').flush(STAFF);
    await settle();
  }

  it('lists the upcoming days off from today in Asia/Yerevan, by date', async () => {
    await open();
    expect(text(one('[data-testid="range-title"]', page()))).toBe(
      'Tue 1 Dec – Sun 31 Jan',
    );
    expect(rows()).toEqual([
      'Saturday 5 December 2026 Aram',
      'Friday 1 January 2027 Whole shop · New Year',
    ]);
    // The date picker starts at today (Yerevan), not the browser's day.
    expect(one('#day-off-date', page())?.getAttribute('min')).toBe(TODAY);
    expect(
      Array.from(select().options).map((o) => o.textContent?.trim()),
    ).toEqual(['Whole shop', 'Aram', 'Davit (inactive)']);
  });

  it('pages to later dates through the URL', async () => {
    await open();
    await click(one('[data-testid="later"]', page()));
    expect(TestBed.inject(Router).url).toBe('/days-off?from=2027-02-01');
    expectList('2027-02-01', '2027-04-03').flush([]);
    await settle();
    expect(text(one('[data-testid="empty"]', page()))).toBe(
      'No days off in these dates.',
    );

    await click(one('[data-testid="earlier"]', page()));
    // Never before today.
    expect(TestBed.inject(Router).url).toBe('/days-off?from=2026-12-01');
    expectList().flush([]);
    await settle();
    expect(one('[data-testid="earlier"]', page())).toBeNull();
  });

  it('treats a past or invalid ?from= as today', async () => {
    await open('/days-off?from=2026-11-01');
    expect(one('[data-testid="earlier"]', page())).toBeNull();
    await harness.navigateByUrl('/days-off?from=2026-02-30');
    await settle();
    expectList().flush([NEW_YEAR, ARAM_OFF]);
    await settle();
    expect(text(one('[data-testid="range-title"]', page()))).toBe(
      'Tue 1 Dec – Sun 31 Jan',
    );
    expect(rows()).toHaveLength(2);
  });

  it('shows loading and error states', async () => {
    await harness.navigateByUrl('/days-off');
    await settle();
    expect(one('[data-testid="loading"]', page())).not.toBeNull();
    expectList().flush(null, { status: 500, statusText: 'Server Error' });
    backend.expectOne('/api/admin/staff').flush(STAFF);
    await settle();
    expect(text(one('[data-testid="load-error"]', page()))).toContain(
      "Couldn't load the days off",
    );
    await click(one('[data-testid="load-error"] button', page()));
    expectList().flush([]);
    backend.expectOne('/api/admin/staff').flush(STAFF);
    await settle();
    expect(one('[data-testid="load-error"]', page())).toBeNull();
  });

  it('checks the form: a date is needed, not in the past, reason not too long', async () => {
    await open();
    await submitForm(form());
    expect(all('[data-testid="field-error"]', page()).map(text)).toEqual([
      'Pick a date.',
    ]);

    // Yesterday in Yerevan (although still "today" in UTC).
    await type(one('#day-off-date', page()), '2026-11-30');
    await type(one('#day-off-reason', page()), 'x'.repeat(201));
    expect(all('[data-testid="field-error"]', page()).map(text)).toEqual([
      'Pick today or a later date (Yerevan time).',
      'Use at most 200 characters.',
    ]);
    backend.expectNone({ method: 'POST' });
  });

  it('adds a day off for the whole shop', async () => {
    await open();
    await type(one('#day-off-date', page()), TODAY);
    await type(one('#day-off-reason', page()), '  Inventory  ');
    await submitForm(form());

    const post = backend.expectOne({
      method: 'POST',
      url: '/api/admin/days-off',
    });
    expect(post.request.body).toEqual({
      date: TODAY,
      staffId: null,
      reason: 'Inventory',
    });
    post.flush({ ...post.request.body, id: `${TODAY}_all` });
    await settle();
    expectList().flush([
      { ...post.request.body, id: `${TODAY}_all` },
      ARAM_OFF,
      NEW_YEAR,
    ]);
    await settle();

    expect(text(one('[data-testid="added"]', page()))).toBe(
      'Added Tuesday 1 December 2026 (Whole shop).',
    );
    expect(rows()[0]).toBe('Tuesday 1 December 2026 Whole shop · Inventory');
    // The form is ready for the next one.
    expect((one('#day-off-date', page()) as HTMLInputElement).value).toBe('');
  });

  it("adds a barber's day off after the window and shows that window", async () => {
    await open();
    await type(one('#day-off-date', page()), '2027-03-08');
    await choose(select(), 'aram');
    await submitForm(form());

    const post = backend.expectOne({
      method: 'POST',
      url: '/api/admin/days-off',
    });
    expect(post.request.body).toEqual({
      date: '2027-03-08',
      staffId: 'aram',
      reason: '',
    });
    post.flush({ ...post.request.body, id: '2027-03-08_aram' });
    await settle();
    expect(TestBed.inject(Router).url).toBe('/days-off?from=2027-03-08');
    expectList('2027-03-08', '2027-05-08').flush([
      { ...post.request.body, id: '2027-03-08_aram' },
    ]);
    await settle();
    expect(rows()).toEqual(['Monday 8 March 2027 Aram']);
  });

  it('explains a 404 when the barber is gone', async () => {
    await open();
    await type(one('#day-off-date', page()), '2026-12-10');
    await choose(select(), 'davit');
    await submitForm(form());
    backend
      .expectOne('/api/admin/days-off')
      .flush(
        { statusCode: 404, message: 'Not found' },
        { status: 404, statusText: 'Not Found' },
      );
    await settle();
    backend.expectOne('/api/admin/staff').flush([STAFF[0]]);
    expectList().flush([]);
    await settle();
    expect(text(one('[data-testid="add-error"]', page()))).toContain(
      'This barber no longer exists.',
    );
  });

  it('removes a day off after confirming', async () => {
    await open();
    await click(all('[data-testid="remove"]', page())[0]);
    expect(text(one('[data-testid="confirm-dialog"]'))).toContain(
      'Saturday 5 December 2026, Aram.',
    );

    await click(one('[data-testid="confirm-remove"]'));
    const del = backend.expectOne({
      method: 'DELETE',
      url: '/api/admin/days-off/2026-12-05_aram',
    });
    del.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    expectList().flush([NEW_YEAR]);
    await settle();
    expect(one('[data-testid="confirm-dialog"]')).toBeNull();
    expect(rows()).toEqual(['Friday 1 January 2027 Whole shop · New Year']);
  });

  it('keeps the dialog open with the error when removing fails', async () => {
    await open();
    await click(all('[data-testid="remove"]', page())[1]);
    await click(one('[data-testid="confirm-remove"]'));
    backend
      .expectOne('/api/admin/days-off/2027-01-01_all')
      .error(new ProgressEvent('error'));
    await settle();
    expectList().flush([NEW_YEAR, ARAM_OFF]);
    await settle();
    expect(text(one('[data-testid="remove-error"]'))).toContain(
      "Can't reach the server",
    );

    await click(one('[data-testid="confirm-back"]'));
    expect(one('[data-testid="confirm-dialog"]')).toBeNull();
  });
});
