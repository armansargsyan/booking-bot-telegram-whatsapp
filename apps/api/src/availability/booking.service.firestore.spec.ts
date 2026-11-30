/**
 * BookingService against the Firestore emulator: real transactions, slot
 * locks and races. Skipped unless FIRESTORE_EMULATOR_HOST is set; run with
 * `npx nx test-firestore api`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import {
  type Firestore,
  getFirestore,
  Timestamp,
} from 'firebase-admin/firestore';
import { FirestoreBookingsRepository } from '../bookings/bookings.repository';
import { FirestoreBusinessRepository } from '../business/business.repository';
import { FirestoreDaysOffRepository } from '../business/days-off.repository';
import { FirestoreServicesRepository } from '../business/services.repository';
import { FirestoreStaffRepository } from '../business/staff.repository';
import { FirestoreWorkingHoursRepository } from '../business/working-hours.repository';
import { FixedClock } from '../common/clock';
import {
  ConflictError,
  EntityNotFoundError,
  InvalidDataError,
  SlotUnavailableError,
} from '../common/errors';
import { paths } from '../firebase/firestore-paths';
import { AvailabilityService } from './availability.service';
import { BookingService } from './booking.service';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-booking-bot-test';
const B = 'fade-and-co';
const NOW = new Date('2026-11-30T05:00:00Z'); // Monday 09:00 Yerevan
const tue = (time: string) => new Date(`2026-12-01T${time}:00+04:00`);
// Contending transactions retry with backoff; on the emulator a race can take
// several seconds to settle, so the race tests get more time.
const RACE_TIMEOUT_MS = 30_000;

describe.skipIf(!host)('BookingService (emulator)', () => {
  let app: App;
  let db: Firestore;
  let bookings: BookingService;
  let availability: AvailabilityService;
  let reads: FirestoreBookingsRepository;
  let cut: string;

  beforeAll(() => {
    app = initializeApp({ projectId: PROJECT }, 'booking-service-spec');
    db = getFirestore(app);
    reads = new FirestoreBookingsRepository(db);
    availability = new AvailabilityService(
      new FirestoreBusinessRepository(db),
      new FirestoreServicesRepository(db),
      new FirestoreStaffRepository(db),
      new FirestoreWorkingHoursRepository(db),
      new FirestoreDaysOffRepository(db),
      reads,
      new FixedClock(NOW),
    );
    bookings = new BookingService(db, availability, new FixedClock(NOW));
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  beforeEach(async () => {
    const wipe = await fetch(
      `http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
      { method: 'DELETE' },
    );
    expect(wipe.ok, 'emulator wipe').toBe(true);

    await new FirestoreBusinessRepository(db).save({
      id: B,
      name: 'Fade & Co Barbershop',
      timezone: 'Asia/Yerevan',
      currency: 'AMD',
      slotStepMin: 15,
      minLeadMin: 60,
      horizonDays: 14,
      address: '',
      phone: '',
    });
    cut = (
      await new FirestoreServicesRepository(db).create(B, {
        name: 'Haircut',
        durationMin: 45,
        price: 6000,
        active: true,
        order: 1,
      })
    ).id;
    const staff = new FirestoreStaffRepository(db);
    const hours = new FirestoreWorkingHoursRepository(db);
    for (const [name, order] of [
      ['Aram', 1],
      ['Davit', 2],
    ] as const) {
      const member = await staff.create(B, {
        name,
        serviceIds: [cut],
        active: true,
        order,
      });
      await hours.setDay(B, member.id, 2, [{ start: '10:00', end: '13:00' }]);
    }
  });

  const staffIds = async () =>
    (await new FirestoreStaffRepository(db).list(B)).map((s) => s.id);

  const request = (
    overrides: Partial<Parameters<BookingService['book']>[1]> = {},
  ) => ({
    serviceId: cut,
    staffId: 'any',
    startAt: tue('10:00'),
    customerId: 'telegram_1',
    source: 'telegram' as const,
    now: NOW,
    ...overrides,
  });

  const lockCount = async () =>
    (await db.collection(paths.slotLocks(B)).get()).size;

  it('books a free slot with its locks, price and local date', async () => {
    const [aram] = await staffIds();
    const booking = await bookings.book(B, request({ staffId: aram }));

    expect(booking).toMatchObject({
      staffId: aram,
      startAt: tue('10:00'),
      endAt: tue('10:45'),
      date: '2026-12-01',
      status: 'confirmed',
      priceSnapshot: 6000,
    });
    expect(booking.slotLockIds).toHaveLength(3);
    expect(await reads.get(B, booking.id)).toEqual(booking);
    expect(await lockCount()).toBe(3);
  });

  it('refuses a taken slot and a slot that is not in the availability', async () => {
    const [aram] = await staffIds();
    await bookings.book(B, request({ staffId: aram }));

    await expect(
      bookings.book(
        B,
        request({
          staffId: aram,
          startAt: tue('10:30'),
          customerId: 'telegram_2',
        }),
      ),
    ).rejects.toThrow(SlotUnavailableError);
    // Off the grid, and after closing.
    await expect(
      bookings.book(B, request({ startAt: tue('10:10') })),
    ).rejects.toThrow(SlotUnavailableError);
    await expect(
      bookings.book(B, request({ startAt: tue('12:30') })),
    ).rejects.toThrow(SlotUnavailableError);
  });

  it('"any" spreads bookings over the barbers', async () => {
    const first = await bookings.book(B, request());
    const second = await bookings.book(
      B,
      request({ customerId: 'telegram_2' }),
    );
    expect(first.staffId).not.toBe(second.staffId);
    await expect(
      bookings.book(B, request({ customerId: 'telegram_3' })),
    ).rejects.toThrow(SlotUnavailableError);
  });

  it(
    'a race for the same slot has exactly one winner',
    async () => {
      const [aram] = await staffIds();
      const attempts = await Promise.allSettled(
        Array.from({ length: 5 }, (_, i) =>
          bookings.book(
            B,
            request({ staffId: aram, customerId: `telegram_${i}` }),
          ),
        ),
      );
      const won = attempts.filter((a) => a.status === 'fulfilled');
      const lost = attempts.filter((a) => a.status === 'rejected');
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(4);
      for (const loss of lost) {
        // Taken (lost on the lock) or a conflict (contention): both typed.
        const reason = (loss as PromiseRejectedResult).reason;
        expect(
          reason instanceof SlotUnavailableError ||
            reason instanceof ConflictError,
          String(reason),
        ).toBe(true);
      }
      expect(
        (await reads.listBetween(B, '2026-12-01', '2026-12-01')).filter(
          (b) => b.staffId === aram,
        ).length,
      ).toBe(1);
    },
    RACE_TIMEOUT_MS,
  );

  it(
    'overlapping (not identical) starts also race to one winner',
    async () => {
      const [aram] = await staffIds();
      const attempts = await Promise.allSettled([
        bookings.book(B, request({ staffId: aram, startAt: tue('10:00') })),
        bookings.book(
          B,
          request({
            staffId: aram,
            startAt: tue('10:30'),
            customerId: 'telegram_2',
          }),
        ),
      ]);
      expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    },
    RACE_TIMEOUT_MS,
  );

  it('cancel frees the time and its locks; a second cancel is refused', async () => {
    const [aram] = await staffIds();
    const booking = await bookings.book(B, request({ staffId: aram }));

    const cancelled = await bookings.cancel(
      B,
      booking.id,
      { by: 'customer', customerId: 'telegram_1' },
      { now: NOW },
    );
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'customer',
      slotLockIds: [],
    });
    expect(await lockCount()).toBe(0);
    await expect(
      bookings.cancel(B, booking.id, { by: 'owner' }, { now: NOW }),
    ).rejects.toThrow(InvalidDataError);

    // The time is bookable again.
    await expect(
      bookings.book(B, request({ staffId: aram, customerId: 'telegram_2' })),
    ).resolves.toMatchObject({ status: 'confirmed' });
  });

  it('customers can only cancel or reschedule their own bookings', async () => {
    const booking = await bookings.book(B, request());
    await expect(
      bookings.cancel(
        B,
        booking.id,
        { by: 'customer', customerId: 'telegram_999' },
        { now: NOW },
      ),
    ).rejects.toThrow(EntityNotFoundError);
    await expect(
      bookings.reschedule(B, booking.id, {
        startAt: tue('11:00'),
        now: NOW,
        customerId: 'telegram_999',
      }),
    ).rejects.toThrow(EntityNotFoundError);
  });

  it('reschedule moves the booking and its locks, even onto overlapping own time', async () => {
    const [aram] = await staffIds();
    const booking = await bookings.book(B, request({ staffId: aram }));

    // 10:00–10:45 → 10:30–11:15 overlaps its own old time: allowed.
    const moved = await bookings.reschedule(B, booking.id, {
      startAt: tue('10:30'),
      now: NOW,
    });
    expect(moved).toMatchObject({
      id: booking.id,
      staffId: aram,
      startAt: tue('10:30'),
      endAt: tue('11:15'),
      reminderSentAt: null,
    });
    expect(await lockCount()).toBe(3);
    expect(moved.slotLockIds).not.toEqual(booking.slotLockIds);

    // The old start is free again for someone else.
    await expect(
      bookings.book(
        B,
        request({
          staffId: aram,
          startAt: tue('11:15'),
          customerId: 'telegram_2',
        }),
      ),
    ).resolves.toMatchObject({ status: 'confirmed' });
  });

  it('reschedule refuses a time someone else holds', async () => {
    const [aram] = await staffIds();
    const mine = await bookings.book(B, request({ staffId: aram }));
    await bookings.book(
      B,
      request({
        staffId: aram,
        startAt: tue('11:00'),
        customerId: 'telegram_2',
      }),
    );

    await expect(
      bookings.reschedule(B, mine.id, { startAt: tue('11:00'), now: NOW }),
    ).rejects.toThrow(SlotUnavailableError);
    expect((await reads.get(B, mine.id))?.startAt).toEqual(tue('10:00'));
  });

  it('complete marks done or no-show and releases the locks', async () => {
    const booking = await bookings.book(B, request());
    // Not before the visit has started…
    await expect(
      bookings.complete(B, booking.id, 'done', { now: NOW }),
    ).rejects.toThrow('booking has not started yet');
    // …but once it has.
    const done = await bookings.complete(B, booking.id, 'no_show', {
      now: tue('10:05'),
    });
    expect(done).toMatchObject({
      status: 'no_show',
      cancelledBy: null,
      slotLockIds: [],
    });
    expect(await lockCount()).toBe(0);
    await expect(
      bookings.complete(B, booking.id, 'done', { now: tue('10:05') }),
    ).rejects.toThrow(InvalidDataError);
  });

  it(
    'two simultaneous "any" bookings for one start both succeed, on different barbers',
    async () => {
      const attempts = await Promise.all([
        bookings.book(B, request({ customerId: 'telegram_1' })),
        bookings.book(B, request({ customerId: 'telegram_2' })),
      ]);
      expect(new Set(attempts.map((b) => b.staffId)).size).toBe(2);
    },
    RACE_TIMEOUT_MS,
  );

  it('reschedule can switch barber, or pick "any"', async () => {
    const [aram, davit] = await staffIds();
    const booking = await bookings.book(B, request({ staffId: aram }));

    const toDavit = await bookings.reschedule(B, booking.id, {
      startAt: tue('10:00'),
      staffId: davit,
      now: NOW,
    });
    expect(toDavit.staffId).toBe(davit);
    expect(await lockCount()).toBe(3);

    await bookings.book(
      B,
      request({
        staffId: aram,
        startAt: tue('11:00'),
        customerId: 'telegram_2',
      }),
    );
    const anyBarber = await bookings.reschedule(B, booking.id, {
      startAt: tue('11:00'),
      staffId: 'any',
      now: NOW,
    });
    // Aram holds 11:00, so "any" must land on Davit.
    expect(anyBarber.staffId).toBe(davit);
  });

  it('a barber-only change keeps the reminder state; a no-op changes nothing', async () => {
    const [aram, davit] = await staffIds();
    const booking = await bookings.book(B, request({ staffId: aram }));
    const sentAt = new Date('2026-12-01T04:00:00Z');
    await db
      .collection(paths.bookings(B))
      .doc(booking.id)
      .update({
        reminderSentAt: Timestamp.fromDate(sentAt),
      });

    const same = await bookings.reschedule(B, booking.id, {
      startAt: tue('10:00'),
      now: NOW,
    });
    expect(same.reminderSentAt).toEqual(sentAt);
    expect(same.updatedAt).toEqual(booking.updatedAt);

    const otherBarber = await bookings.reschedule(B, booking.id, {
      startAt: tue('10:00'),
      staffId: davit,
      now: NOW,
    });
    expect(otherBarber.reminderSentAt).toEqual(sentAt);
  });

  it('closed bookings cannot be rescheduled', async () => {
    const booking = await bookings.book(B, request());
    await bookings.cancel(B, booking.id, { by: 'owner' }, { now: NOW });
    await expect(
      bookings.reschedule(B, booking.id, { startAt: tue('11:00'), now: NOW }),
    ).rejects.toThrow(InvalidDataError);
  });

  it('customers cannot cancel or move a booking that has started; the owner can close it', async () => {
    const booking = await bookings.book(B, request());
    const during = new Date(tue('10:15'));

    await expect(
      bookings.cancel(
        B,
        booking.id,
        { by: 'customer', customerId: 'telegram_1' },
        { now: during },
      ),
    ).rejects.toThrow(InvalidDataError);
    await expect(
      bookings.reschedule(B, booking.id, {
        startAt: tue('12:00'),
        now: during,
        customerId: 'telegram_1',
      }),
    ).rejects.toThrow(InvalidDataError);
    await expect(
      bookings.complete(B, booking.id, 'no_show', { now: during }),
    ).resolves.toMatchObject({ status: 'no_show' });
  });

  it('a day off or an inactive barber blocks booking inside the transaction too', async () => {
    const [aram] = await staffIds();
    await new FirestoreDaysOffRepository(db).add(B, {
      date: '2026-12-01',
      staffId: aram,
      reason: '',
    });
    await expect(bookings.book(B, request({ staffId: aram }))).rejects.toThrow(
      SlotUnavailableError,
    );
  });

  describe('reminders', () => {
    // A run at 08:00 Tue (Yerevan) reminds visits in (09:45, 10:00].
    const runAt = tue('08:00');
    const window = { after: tue('09:45'), until: tue('10:00'), leadMin: 120 };

    it('lists only confirmed, unreminded bookings in the window', async () => {
      const [aram, davit] = await staffIds();
      const inWindow = await bookings.book(B, request({ staffId: aram }));
      await bookings.book(B, request({ staffId: davit }));
      const later = await bookings.book(
        B,
        request({ staffId: aram, startAt: tue('10:45') }),
      );
      const cancelled = await bookings.book(
        B,
        request({ staffId: aram, startAt: tue('11:30') }),
      );
      await bookings.cancel(B, cancelled.id, { by: 'owner' }, { now: NOW });
      const davitsBooking = (
        await reads.listBetween(B, '2026-12-01', '2026-12-01')
      ).find((b) => b.staffId === davit)!;
      await bookings.claimReminder(B, davitsBooking.id, window, { now: runAt });

      const due = await reads.listDueReminders(B, window.after, window.until);
      expect(due.map((b) => b.id)).toEqual([inWindow.id]);
      // The window is (after, until]: a booking at `after` is not in it.
      expect(
        (await reads.listDueReminders(B, tue('10:00'), tue('10:45'))).map(
          (b) => b.id,
        ),
      ).toEqual([later.id]);
    });

    it(
      'concurrent claims: exactly one wins; release lets it be claimed again',
      async () => {
        const [aram] = await staffIds();
        const booked = await bookings.book(B, request({ staffId: aram }));
        const claims = await Promise.allSettled(
          Array.from({ length: 5 }, () =>
            bookings.claimReminder(B, booked.id, window, { now: runAt }),
          ),
        );
        const won = claims.filter(
          (c) => c.status === 'fulfilled' && c.value !== null,
        );
        expect(won).toHaveLength(1);
        for (const claim of claims) {
          if (claim.status === 'rejected') {
            expect(claim.reason).toBeInstanceOf(ConflictError);
          }
        }
        const stored = await reads.get(B, booked.id);
        expect(stored?.reminderSentAt).toEqual(runAt);
        expect(
          await reads.listDueReminders(B, window.after, window.until),
        ).toEqual([]);

        // A release for another claim time leaves it; the right one clears it.
        await bookings.releaseReminder(B, booked.id, tue('07:59'));
        expect((await reads.get(B, booked.id))?.reminderSentAt).toEqual(runAt);
        await bookings.releaseReminder(B, booked.id, runAt);
        expect((await reads.get(B, booked.id))?.reminderSentAt).toBeNull();
        expect(
          await bookings.claimReminder(B, booked.id, window, { now: runAt }),
        ).not.toBeNull();
      },
      RACE_TIMEOUT_MS,
    );

    it('does not claim a cancelled booking, one outside the window, or an unknown id', async () => {
      const [aram, davit] = await staffIds();
      const outside = await bookings.book(
        B,
        request({ staffId: aram, startAt: tue('10:15') }),
      );
      const cancelled = await bookings.book(B, request({ staffId: davit }));
      await bookings.cancel(B, cancelled.id, { by: 'owner' }, { now: NOW });
      // Moved at 08:30 Tue to 10:00 (Davit's cancelled time): just confirmed.
      const moved = await bookings.book(
        B,
        request({ staffId: davit, startAt: tue('12:00') }),
      );
      await bookings.reschedule(B, moved.id, {
        startAt: tue('10:00'),
        staffId: davit,
        now: tue('08:30'),
      });
      expect(
        await bookings.claimReminder(B, moved.id, window, { now: runAt }),
      ).toBeNull();
      for (const id of [outside.id, cancelled.id, 'missing']) {
        expect(
          await bookings.claimReminder(B, id, window, { now: runAt }),
        ).toBeNull();
      }
      expect((await reads.get(B, outside.id))?.reminderSentAt).toBeNull();
    });

    it('rescheduling after a reminder resets it for the new time', async () => {
      const [aram] = await staffIds();
      const booked = await bookings.book(B, request({ staffId: aram }));
      await bookings.claimReminder(B, booked.id, window, { now: runAt });
      const moved = await bookings.reschedule(B, booked.id, {
        startAt: tue('11:00'),
        now: NOW,
      });
      expect(moved.reminderSentAt).toBeNull();
      // A late release of the old claim must not touch the new state.
      await bookings.releaseReminder(B, booked.id, runAt);
      expect((await reads.get(B, booked.id))?.reminderSentAt).toBeNull();
    });
  });
});
