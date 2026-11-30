import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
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
import type {
  AdminBooking,
  AdminService,
  AdminStaff,
} from '@booking-bot/shared';
import { settle } from '../../core/auth/testing/settle';
import { Clock, FixedClock } from '../../core/time/business-time';
import { BookingsPage } from './bookings-page';

// 22:00 UTC on Mon 30 Nov 2026 is already Tue 1 Dec in Yerevan (UTC+4).
const NOW = new Date('2026-11-30T22:00:00Z');
const TODAY = '2026-12-01';

const STAFF: AdminStaff[] = [
  { id: 'davit', name: 'Davit', serviceIds: ['cut'], active: true, order: 1 },
  { id: 'aram', name: 'Aram', serviceIds: ['cut'], active: true, order: 0 },
  { id: 'old', name: 'Retired', serviceIds: [], active: false, order: 2 },
];
const SERVICES: AdminService[] = [
  {
    id: 'cut',
    name: 'Haircut',
    durationMin: 30,
    price: 8000,
    active: true,
    order: 0,
  },
];

function booking(
  overrides: Partial<AdminBooking> & { id: string },
): AdminBooking {
  return {
    serviceId: 'cut',
    staffId: 'aram',
    customer: { id: 'telegram_1', name: 'Anna', channel: 'telegram' },
    // 10:00–10:30 in Yerevan.
    startAt: '2026-12-01T06:00:00.000Z',
    endAt: '2026-12-01T06:30:00.000Z',
    date: TODAY,
    status: 'confirmed',
    source: 'telegram',
    price: 8000,
    cancelledBy: null,
    ...overrides,
  };
}

const ANNA = booking({ id: 'b1' });
/** 10:10 in Yerevan on TODAY: Anna's 10:00 visit has started. */
const AFTER_START = new Date('2026-12-01T06:10:00Z');
const LATE = booking({
  id: 'b2',
  staffId: 'davit',
  customer: { id: 'whatsapp_374', name: 'Hayk', channel: 'whatsapp' },
  // 23:30–24:00 in Yerevan, still "today" there although 19:30 UTC.
  startAt: '2026-12-01T19:30:00.000Z',
  endAt: '2026-12-01T20:00:00.000Z',
  status: 'done',
  source: 'whatsapp',
});
const CANCELLED = booking({
  id: 'b3',
  customer: { id: 'telegram_2', name: 'Lilit', channel: 'telegram' },
  status: 'cancelled',
  cancelledBy: 'customer',
});

describe('BookingsPage', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness;
  let clock: FixedClock;

  beforeEach(async () => {
    clock = new FixedClock(NOW);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'bookings', component: BookingsPage }],
          withComponentInputBinding(),
        ),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Clock, useValue: clock },
        { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const page = () => harness.routeNativeElement as HTMLElement;
  const url = () => TestBed.inject(Router).url;
  const all = (selector: string, root: ParentNode = page()) =>
    Array.from(root.querySelectorAll<HTMLElement>(selector));
  const one = (selector: string, root: ParentNode = page()) =>
    root.querySelector<HTMLElement>(selector);
  /** The visible text, with a space between separate text nodes. */
  const text = (el: Element | null | undefined): string => {
    if (!el) return '';
    const parts: string[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '');
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  };

  function expectBookings(from: string, to = from): TestRequest {
    return backend.expectOne(`/api/admin/bookings?from=${from}&to=${to}`);
  }

  /** Opens `path` and answers the calendar's three requests. */
  async function open(
    path: string,
    bookings: AdminBooking[],
    range: [string, string?] = [TODAY],
  ): Promise<void> {
    await harness.navigateByUrl(path);
    await settle();
    expectBookings(...range).flush(bookings);
    backend.expectOne('/api/admin/staff').flush(STAFF);
    backend.expectOne('/api/admin/services').flush(SERVICES);
    await settle();
  }

  async function click(el: HTMLElement | null): Promise<void> {
    expect(el).not.toBeNull();
    el?.click();
    await settle();
  }

  describe('day view', () => {
    it("shows today's bookings in Asia/Yerevan, one column per active barber", async () => {
      await open('/bookings', [ANNA, LATE]);

      expect(text(one('[data-testid="range-title"]'))).toContain(
        'Tuesday 1 December 2026',
      );
      const columns = all('[data-testid="staff-column"]');
      expect(columns.map((c) => c.getAttribute('aria-label'))).toEqual([
        'Aram',
        'Davit',
      ]);

      const [aram, davit] = columns;
      // A 30-minute block has room for two lines: "10:00 Anna" and the
      // service; the full text is in its label and hover title.
      const anna = one('[data-testid="booking"]', aram);
      expect(text(anna)).toContain('10:00 Anna Haircut');
      expect(anna?.getAttribute('data-lines')).toBe('2');
      expect(anna?.getAttribute('title')).toBe(
        '10:00–10:30, Anna, Haircut with Aram, Confirmed',
      );
      // 19:30 UTC is 23:30 in Yerevan, whatever the test runner's timezone.
      const late = one('[data-testid="booking"]', davit);
      expect(text(late)).toContain('23:30 Hayk');
      expect(late?.getAttribute('aria-label')).toBe(
        '23:30–00:00, Hayk, Haircut with Davit, Done',
      );
      // Status colors come from theme tokens.
      expect(late?.className).toContain('border-status-done');
      expect(one('[data-testid="booking"]', aram)?.className).toContain(
        'border-status-confirmed',
      );
    });

    it('places bookings by their Yerevan start time and widens the grid for late ones', async () => {
      await open('/bookings', [ANNA, LATE]);
      const [aram, davit] = all('[data-testid="staff-column"]');
      // The grid starts at 09:00 and 80px is one hour: 10:00 is 80px down.
      expect(one('[data-testid="booking"]', aram)?.style.top).toBe('80px');
      expect(one('[data-testid="booking"]', davit)?.style.top).toBe(
        `${(23.5 - 9) * 80}px`,
      );
    });

    it('puts a cancelled booking beside the one that took its slot', async () => {
      await open('/bookings', [ANNA, CANCELLED]);
      const blocks = all('[data-testid="booking"]');
      expect(blocks.map((b) => b.style.width)).toEqual([
        'calc(50% - 4px)',
        'calc(50% - 4px)',
      ]);
      expect(blocks[1].className).toContain('line-through');
      expect(blocks[1].className).toContain('border-status-cancelled');
    });

    it('shows inactive barbers only when they have bookings that day', async () => {
      await open('/bookings', [booking({ id: 'b9', staffId: 'old' })]);
      expect(
        all('[data-testid="staff-column"]').map((c) =>
          c.getAttribute('aria-label'),
        ),
      ).toEqual(['Aram', 'Davit', 'Retired']);
      expect(text(page())).toContain('(inactive)');
    });

    it('shows an empty state', async () => {
      await open('/bookings', []);
      expect(text(one('[data-testid="empty"]'))).toBe(
        'No bookings on this day.',
      );
      expect(all('[data-testid="staff-column"]')).toHaveLength(2);
    });
  });

  describe('loading and errors', () => {
    it('shows a skeleton while loading', async () => {
      await harness.navigateByUrl('/bookings');
      await settle();
      expect(one('[data-testid="loading"]')).not.toBeNull();
      expectBookings(TODAY).flush([]);
      backend.expectOne('/api/admin/staff').flush(STAFF);
      backend.expectOne('/api/admin/services').flush(SERVICES);
      await settle();
      expect(one('[data-testid="loading"]')).toBeNull();
    });

    it('shows an error with a retry when a request fails', async () => {
      await harness.navigateByUrl('/bookings');
      await settle();
      expectBookings(TODAY).flush(
        { statusCode: 500, message: 'Something went wrong' },
        { status: 500, statusText: 'Server Error' },
      );
      backend.expectOne('/api/admin/staff').flush(STAFF);
      backend.expectOne('/api/admin/services').flush(SERVICES);
      await settle();
      expect(text(one('[data-testid="load-error"]'))).toContain(
        "Couldn't load the bookings",
      );

      await click(one('[data-testid="load-error"] button'));
      expectBookings(TODAY).flush([ANNA]);
      backend.expectOne('/api/admin/staff').flush(STAFF);
      backend.expectOne('/api/admin/services').flush(SERVICES);
      await settle();
      expect(one('[data-testid="load-error"]')).toBeNull();
      expect(all('[data-testid="booking"]')).toHaveLength(1);
    });
  });

  describe('navigation', () => {
    it('moves a day at a time and back to today, keeping the URL in sync', async () => {
      await open('/bookings?view=day&date=2026-12-10', [], ['2026-12-10']);
      expect(
        one('[data-testid="today"]')?.getAttribute('aria-current'),
      ).toBeNull();

      await click(one('[data-testid="next"]'));
      expect(url()).toBe('/bookings?view=day&date=2026-12-11');
      expectBookings('2026-12-11').flush([]);
      await settle();
      expect(text(one('[data-testid="range-title"]'))).toContain(
        'Friday 11 December 2026',
      );

      await click(one('[data-testid="prev"]'));
      expectBookings('2026-12-10').flush([]);
      await settle();
      await click(one('[data-testid="prev"]'));
      expect(url()).toBe('/bookings?view=day&date=2026-12-09');
      expectBookings('2026-12-09').flush([]);
      await settle();

      await click(one('[data-testid="today"]'));
      expect(url()).toBe(`/bookings?view=day&date=${TODAY}`);
      expectBookings(TODAY).flush([]);
      await settle();
      expect(one('[data-testid="today"]')?.getAttribute('aria-current')).toBe(
        'date',
      );
    });

    it('switches to the week (Monday to Sunday) and moves a week at a time', async () => {
      await open('/bookings', [ANNA]);

      await click(one('[data-testid="view-week"]'));
      expect(url()).toBe(`/bookings?view=week&date=${TODAY}`);
      expectBookings('2026-11-30', '2026-12-06').flush([ANNA, LATE]);
      await settle();

      expect(
        one('[data-testid="view-week"]')?.getAttribute('aria-current'),
      ).toBe('page');
      const days = all('[data-testid="week-day"]');
      expect(days.map((d) => d.getAttribute('aria-label'))).toEqual([
        'Mon 30 Nov',
        'Tue 1 Dec',
        'Wed 2 Dec',
        'Thu 3 Dec',
        'Fri 4 Dec',
        'Sat 5 Dec',
        'Sun 6 Dec',
      ]);
      expect(text(days[0])).toContain('No bookings');
      expect(all('[data-testid="booking"]', days[1]).map(text)).toEqual([
        '10:00–10:30 Anna Haircut · Aram',
        '23:30–00:00 Hayk Haircut · Davit',
      ]);

      await click(one('[data-testid="next"]'));
      expect(url()).toBe('/bookings?view=week&date=2026-12-08');
      expectBookings('2026-12-07', '2026-12-13').flush([]);
      await settle();
      expect(text(one('[data-testid="empty"]'))).toBe('No bookings this week.');

      // A day heading opens that day.
      await click(one('[data-testid="week-day"] a'));
      expect(url()).toBe('/bookings?view=day&date=2026-12-07');
      expectBookings('2026-12-07').flush([]);
      await settle();
      expect(one('[data-testid="day-view"]')).not.toBeNull();
    });

    it('falls back to the day view and today for unknown params', async () => {
      await open('/bookings?view=month&date=2026-02-30', []);
      expect(
        one('[data-testid="view-day"]')?.getAttribute('aria-current'),
      ).toBe('page');
      // The URL shows what the page shows.
      expect(url()).toBe(`/bookings?view=day&date=${TODAY}`);
    });

    it('moves today on at Yerevan midnight while the page stays open', async () => {
      // Only the minute timer is faked; settle() still uses real timeouts.
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        await open('/bookings', []);
        clock.set(new Date('2026-12-01T20:00:30Z')); // 00:00:30 on 2 Dec
        vi.advanceTimersByTime(60_000);
        await settle();
        expectBookings('2026-12-02').flush([]);
        await settle();
        expect(text(one('[data-testid="range-title"]'))).toContain(
          'Wednesday 2 December 2026',
        );
        expect(one('[data-testid="today"]')?.getAttribute('aria-current')).toBe(
          'date',
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('follows the clock past Yerevan midnight on navigation', async () => {
      await open('/bookings', []);
      // 20:30 UTC on 1 Dec is 00:30 on 2 Dec in Yerevan.
      clock.set(new Date('2026-12-01T20:30:00Z'));
      await click(one('[data-testid="next"]'));
      expect(url()).toBe('/bookings?view=day&date=2026-12-02');
      expectBookings('2026-12-02').flush([]);
      await settle();
      expect(one('[data-testid="today"]')?.getAttribute('aria-current')).toBe(
        'date',
      );
    });
  });

  describe('details and actions', () => {
    const dialog = () => one('[data-testid="booking-details"]', document);
    const confirmDialog = () => one('[data-testid="confirm-dialog"]', document);

    async function openDetails(bookings: AdminBooking[], index = 0) {
      await open('/bookings', bookings);
      await click(all('[data-testid="booking"]')[index]);
      expect(dialog()).not.toBeNull();
    }

    it('shows the customer, service, channel and status', async () => {
      await openDetails([LATE]);
      const details = text(dialog());
      expect(details).toContain('Hayk');
      expect(details).toContain('Tue 1 Dec, 23:30–00:00 (Yerevan time)');
      expect(details).toContain('Haircut');
      expect(details).toContain('Davit');
      expect(text(one('[data-testid="details-channel"]', document))).toBe(
        'WhatsApp',
      );
      expect(text(one('[data-testid="details-status"]', document))).toBe(
        'Done',
      );
    });

    it('offers no actions for bookings that are not confirmed', async () => {
      await openDetails([CANCELLED]);
      expect(text(one('[data-testid="details-status"]', document))).toBe(
        'Cancelled by customer',
      );
      expect(one('[data-testid="not-actionable"]', document)).not.toBeNull();
      expect(one('[data-testid="action-cancel"]', document)).toBeNull();
      expect(one('[data-testid="action-done"]', document)).toBeNull();
    });

    it('offers only Cancel before the visit has started', async () => {
      await openDetails([ANNA]); // 10:00 today; it is 02:00 now
      expect(one('[data-testid="action-cancel"]', document)).not.toBeNull();
      expect(one('[data-testid="action-done"]', document)).toBeNull();
      expect(one('[data-testid="action-no-show"]', document)).toBeNull();
    });

    it('shows the price with thousands separators', async () => {
      await openDetails([ANNA]);
      expect(
        text(one('[data-testid="dialog"], [role="dialog"]', document)),
      ).toContain('8,000 AMD');
    });

    it('cancels after confirmation and refreshes the calendar', async () => {
      await openDetails([ANNA]);
      await click(one('[data-testid="action-cancel"]', document));
      expect(text(confirmDialog())).toContain('Cancel this booking?');
      expect(text(confirmDialog())).toContain('Anna, Haircut with Aram');

      await click(one('[data-testid="confirm-action"]', document));
      const post = backend.expectOne('/api/admin/bookings/b1/cancel');
      expect(post.request.method).toBe('POST');
      post.flush({ ...ANNA, status: 'cancelled', cancelledBy: 'owner' });
      await settle();

      expectBookings(TODAY).flush([
        { ...ANNA, status: 'cancelled', cancelledBy: 'owner' },
      ]);
      await settle(10);
      expect(confirmDialog()).toBeNull();
      expect(dialog()).toBeNull();
      expect(one('[data-testid="booking"]')?.className).toContain(
        'border-status-cancelled',
      );
    });

    it.each([
      ['action-done', 'done', 'Mark this booking as done?'],
      ['action-no-show', 'no_show', 'Mark this booking as a no-show?'],
    ] as const)('%s posts complete with %s', async (button, status, title) => {
      clock.set(AFTER_START);
      await openDetails([ANNA]);
      await click(one(`[data-testid="${button}"]`, document));
      expect(text(confirmDialog())).toContain(title);

      await click(one('[data-testid="confirm-action"]', document));
      const post = backend.expectOne('/api/admin/bookings/b1/complete');
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({ status });
      post.flush({ ...ANNA, status });
      await settle();
      expectBookings(TODAY).flush([{ ...ANNA, status }]);
      await settle(10);
      expect(confirmDialog()).toBeNull();
    });

    it('going back from the confirmation returns to the details without a request', async () => {
      clock.set(AFTER_START);
      await openDetails([ANNA]);
      await click(one('[data-testid="action-no-show"]', document));
      await click(one('[data-testid="confirm-back"]', document));
      await settle(10);
      expect(confirmDialog()).toBeNull();
      expect(dialog()).not.toBeNull();
    });

    it('explains a 409 conflict and refreshes the calendar', async () => {
      await openDetails([ANNA]);
      await click(one('[data-testid="action-cancel"]', document));
      await click(one('[data-testid="confirm-action"]', document));
      backend
        .expectOne('/api/admin/bookings/b1/cancel')
        .flush(
          { statusCode: 409, error: 'Conflict', message: 'conflict' },
          { status: 409, statusText: 'Conflict' },
        );
      await settle();
      expectBookings(TODAY).flush([ANNA]);
      await settle();

      expect(text(one('[data-testid="action-error"]', document))).toContain(
        '409 Conflict',
      );
      expect(confirmDialog()).not.toBeNull();
      expect(
        one('[data-testid="confirm-action"]', document)?.hasAttribute(
          'disabled',
        ),
      ).toBe(false);
    });

    it("shows the api's reason for a booking that can't be changed (400)", async () => {
      clock.set(AFTER_START);
      await openDetails([ANNA]);
      await click(one('[data-testid="action-done"]', document));
      await click(one('[data-testid="confirm-action"]', document));
      backend.expectOne('/api/admin/bookings/b1/complete').flush(
        {
          statusCode: 400,
          error: 'Bad Request',
          message: 'booking is already cancelled',
        },
        { status: 400, statusText: 'Bad Request' },
      );
      await settle();
      expectBookings(TODAY).flush([
        { ...ANNA, status: 'cancelled', cancelledBy: 'customer' },
      ]);
      await settle();
      expect(text(one('[data-testid="action-error"]', document))).toBe(
        "This booking can't be changed: booking is already cancelled.",
      );

      // Trying again would only repeat the error.
      expect(
        one('[data-testid="confirm-action"]', document)?.hasAttribute(
          'disabled',
        ),
      ).toBe(true);

      // Back to the refreshed details: nothing left to do.
      await click(one('[data-testid="confirm-back"]', document));
      await settle(10);
      expect(text(one('[data-testid="details-status"]', document))).toBe(
        'Cancelled by customer',
      );
      expect(one('[data-testid="not-actionable"]', document)).not.toBeNull();
    });

    it('shows the error on the page when the booking is gone (404)', async () => {
      await openDetails([ANNA]);
      await click(one('[data-testid="action-cancel"]', document));
      await click(one('[data-testid="confirm-action"]', document));
      backend
        .expectOne('/api/admin/bookings/b1/cancel')
        .flush(
          { statusCode: 404, error: 'Not Found', message: 'Not found' },
          { status: 404, statusText: 'Not Found' },
        );
      await settle();
      expectBookings(TODAY).flush([]);
      await settle(10);

      expect(confirmDialog()).toBeNull();
      expect(dialog()).toBeNull();
      expect(text(one('[data-testid="page-action-error"]'))).toContain(
        'This booking no longer exists.',
      );
      await click(one('[data-testid="page-action-error"] button'));
      expect(one('[data-testid="page-action-error"]')).toBeNull();
    });

    it('closing the confirmation mid-request still reports the outcome', async () => {
      await openDetails([ANNA]);
      await click(one('[data-testid="action-cancel"]', document));
      await click(one('[data-testid="confirm-action"]', document));
      const post = backend.expectOne('/api/admin/bookings/b1/cancel');

      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await settle(10);
      expect(confirmDialog()).toBeNull();
      expect(dialog()).not.toBeNull();

      post.flush(null, { status: 0, statusText: 'Unknown Error' });
      await settle();
      expectBookings(TODAY).flush([ANNA]);
      await settle();
      expect(text(one('[data-testid="action-error"]', document))).toContain(
        "Can't reach the server",
      );

      // Closing the details after reading it doesn't repeat it on the page.
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await settle(10);
      expect(dialog()).toBeNull();
      expect(one('[data-testid="page-action-error"]')).toBeNull();
    });
  });
});
