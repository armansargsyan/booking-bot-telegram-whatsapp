/**
 * Reminders runs over in-memory fakes with a fixed clock: the window, the
 * claim (once per booking, released on a failed send) and the message.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { Channel } from '@booking-bot/shared';
import { AvailabilityService } from '../availability/availability.service';
import type { BookingService } from '../availability/booking.service';
import type { Booking } from '../bookings/booking.model';
import { FixedClock } from '../common/clock';
import { ConflictError } from '../common/errors';
import type { AppConfigService } from '../config/app-config.service';
import {
  reminderFacts,
  reminderMessage,
} from '../conversation/reminder-message';
import {
  FakeAdapter,
  FakeBookings,
  FakeBookingService,
  FakeBusinesses,
  FakeCustomers,
  FakeDaysOff,
  FakeHours,
  FakeServices,
  FakeStaff,
  Store,
} from '../testing/fakes';
import { ChannelAdapters } from './channel-adapters';
import {
  adapterReminderSender,
  type Reminder,
  type ReminderSender,
} from './reminder-sender';
import { RemindersService } from './reminders.service';

const B = 'fade-and-co';
const NOW = new Date('2026-11-30T05:00:00Z'); // Monday 09:00 in Yerevan
const at = (iso: string) => new Date(iso);
const minutes = (n: number) => n * 60_000;

describe('RemindersService', () => {
  let d: Store;
  let clock: FixedClock;
  let bookingService: FakeBookingService;
  let telegram: FakeAdapter;
  let reminders: RemindersService;
  let adapters: Partial<Record<Channel, ReminderSender>>;

  function booking(id: string, startAt: Date, extra: Partial<Booking> = {}) {
    const b: Booking = {
      id,
      serviceId: 'cut',
      staffId: 'aram',
      customerId: 'telegram_1001',
      startAt,
      endAt: new Date(startAt.getTime() + minutes(45)),
      date: startAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Yerevan' }),
      status: 'confirmed',
      source: 'telegram',
      priceSnapshot: 6000,
      reminderSentAt: null,
      slotLockIds: [],
      cancelledBy: null,
      // Booked well ahead unless a test says otherwise.
      createdAt: at('2026-11-29T05:00:00Z'),
      updatedAt: at('2026-11-29T05:00:00Z'),
      ...extra,
    };
    d.bookings.push(b);
    return b;
  }

  let logged: string[];

  beforeEach(() => {
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((message) => {
        logged.push(String(message));
      });
    }
    d = new Store();
    d.business = {
      id: B,
      name: 'Fade & Co Barbershop',
      timezone: 'Asia/Yerevan',
      currency: 'AMD',
      slotStepMin: 15,
      minLeadMin: 60,
      horizonDays: 14,
      address: '1 Example St, Yerevan',
      phone: '',
    };
    d.services = [
      {
        id: 'cut',
        name: 'Haircut',
        durationMin: 45,
        price: 6000,
        active: true,
        order: 1,
      },
    ];
    d.staff = [
      {
        id: 'aram',
        name: 'Aram',
        serviceIds: ['cut'],
        active: true,
        order: 1,
      },
    ];
    for (const [chatId, channel] of [
      ['1001', 'telegram'],
      ['2002', 'telegram'],
      ['37499000000', 'whatsapp'],
    ] as const) {
      d.customers.set(`${channel}_${chatId}`, {
        id: `${channel}_${chatId}`,
        channel,
        chatId,
        name: 'Anna',
        phone: null,
        language: 'en',
        createdAt: NOW,
        lastSeenAt: NOW,
      });
    }

    clock = new FixedClock(NOW);
    const availability = new AvailabilityService(
      new FakeBusinesses(d),
      new FakeServices(d),
      new FakeStaff(d),
      new FakeHours(d),
      new FakeDaysOff(d),
      new FakeBookings(d),
      clock,
    );
    bookingService = new FakeBookingService(d, availability);
    telegram = new FakeAdapter('telegram');
    adapters = { telegram: adapterReminderSender(telegram) };
    const channelAdapters: ChannelAdapters = {
      for: (channel) => adapters[channel] ?? null,
    };
    reminders = new RemindersService(
      { businessId: B } as AppConfigService,
      new FakeBusinesses(d),
      new FakeBookings(d),
      new FakeCustomers(d),
      new FakeServices(d),
      new FakeStaff(d),
      bookingService as unknown as BookingService,
      channelAdapters,
      clock,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reminds bookings starting by now + 2h (looking back 45 min), once', async () => {
    booking('edge-out', at('2026-11-30T06:15:00Z')); // now + 1h15: excluded
    booking('caught-up', at('2026-11-30T06:20:00Z')); // a missed run's
    booking('in', at('2026-11-30T06:50:00Z'));
    booking('edge-in', at('2026-11-30T07:00:00Z')); // now + 2h: included
    booking('later', at('2026-11-30T07:15:00Z')); // next run's
    booking('sooner', at('2026-11-30T05:30:00Z')); // too late to remind

    expect(await reminders.run()).toEqual({
      due: 3,
      sent: 3,
      skipped: 0,
      failed: 0,
    });
    expect(telegram.sent.map((s) => s.message.options?.[0].id)).toEqual([
      'rem:k:caught-up',
      'rem:k:in',
      'rem:k:edge-in',
    ]);
    expect(telegram.sent[0].chatId).toBe('1001');
    const reminded = d.bookings.filter((b) => b.reminderSentAt !== null);
    expect(reminded.map((b) => b.id)).toEqual(['caught-up', 'in', 'edge-in']);
    expect(reminded[0].reminderSentAt).toEqual(NOW);

    // The same run again (a scheduler retry) sends nothing new.
    expect(await reminders.run()).toMatchObject({ due: 0, sent: 0 });
    expect(telegram.sent).toHaveLength(3);

    // 15 minutes later the next window picks up the 07:15 booking only.
    clock.set(new Date(NOW.getTime() + minutes(15)));
    expect(await reminders.run()).toMatchObject({ due: 1, sent: 1 });
    expect(telegram.sent.at(-1)?.message.options?.[0].id).toBe('rem:k:later');
  });

  it('a retry a few minutes later still sends a booking at the old lower edge', async () => {
    booking('edge', at('2026-11-30T06:46:00Z')); // just inside the 15-min window
    vi.spyOn(telegram, 'send').mockRejectedValueOnce(new Error('down'));
    expect(await reminders.run()).toMatchObject({ failed: 1 });
    clock.set(new Date(NOW.getTime() + minutes(3)));
    expect(await reminders.run()).toMatchObject({ sent: 1 });
  });

  it('a skipped run is caught up by the next one', async () => {
    booking('missed', at('2026-11-30T06:50:00Z')); // the 05:00 run's
    clock.set(new Date(NOW.getTime() + minutes(15))); // 05:00 never ran
    expect(await reminders.run()).toMatchObject({ due: 1, sent: 1 });
  });

  it('skips bookings made or moved after their reminder time (just confirmed)', async () => {
    booking('late', at('2026-11-30T06:30:00Z'), {
      createdAt: at('2026-11-30T04:50:00Z'), // 1h40 before the visit
      updatedAt: at('2026-11-30T04:50:00Z'),
    });
    // An old booking rescheduled at 04:55 to 06:25, 1h30 ahead.
    booking('moved', at('2026-11-30T06:25:00Z'), {
      updatedAt: at('2026-11-30T04:55:00Z'),
    });
    expect(await reminders.run()).toMatchObject({ due: 2, skipped: 2 });
    expect(d.bookings.every((b) => b.reminderSentAt === null)).toBe(true);
    expect(telegram.sent).toHaveLength(0);
  });

  it('sends the visit with Keep / Cancel / Reschedule buttons', async () => {
    booking('bk1', at('2026-11-30T07:00:00Z'));
    await reminders.run();
    expect(telegram.last).toEqual({
      text: 'Reminder: Haircut with Aram, today at 11:00, Fade & Co Barbershop, 1 Example St, Yerevan. See you soon!',
      options: [
        { id: 'rem:k:bk1', label: 'Keep' },
        { id: 'rem:c:bk1', label: 'Cancel' },
        { id: 'rem:r:bk1', label: 'Reschedule' },
      ],
    });
  });

  it('skips bookings already reminded, cancelled or completed', async () => {
    booking('sent', at('2026-11-30T07:00:00Z'), {
      reminderSentAt: at('2026-11-30T04:50:00Z'),
    });
    booking('cancelled', at('2026-11-30T07:00:00Z'), { status: 'cancelled' });
    booking('done', at('2026-11-30T07:00:00Z'), { status: 'done' });
    expect(await reminders.run()).toEqual({
      due: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
    });
    expect(telegram.sent).toHaveLength(0);
  });

  it('overlapping runs send each reminder once', async () => {
    booking('bk1', at('2026-11-30T06:50:00Z'));
    booking('bk2', at('2026-11-30T07:00:00Z'));
    const results = await Promise.all([reminders.run(), reminders.run()]);
    expect(telegram.sent).toHaveLength(2);
    expect(results.reduce((sum, r) => sum + r.sent, 0)).toBe(2);
    expect(results.reduce((sum, r) => sum + r.skipped, 0)).toBe(2);
  });

  it('a booking cancelled or moved between the query and the claim is skipped', async () => {
    const b = booking('bk1', at('2026-11-30T07:00:00Z'));
    const claim = bookingService.claimReminder.bind(bookingService);
    vi.spyOn(bookingService, 'claimReminder').mockImplementation(
      async (...args) => {
        b.status = 'cancelled';
        return claim(...args);
      },
    );
    expect(await reminders.run()).toMatchObject({ due: 1, skipped: 1 });
    expect(telegram.sent).toHaveLength(0);
  });

  it('a failed send releases the claim, so a retry sends it', async () => {
    booking('bk1', at('2026-11-30T07:00:00Z'));
    booking('bk2', at('2026-11-30T06:55:00Z'));
    const send = vi
      .spyOn(telegram, 'send')
      .mockRejectedValueOnce(new Error('Bot API down'));

    expect(await reminders.run()).toEqual({
      due: 2,
      sent: 1,
      skipped: 0,
      failed: 1,
    });
    // bk2 (sooner) went first and failed; bk1 was still sent.
    expect(d.bookings.find((b) => b.id === 'bk2')?.reminderSentAt).toBeNull();
    expect(d.bookings.find((b) => b.id === 'bk1')?.reminderSentAt).toEqual(NOW);

    expect(logged).toContain('sending a reminder failed (telegram, Error)');
    // Counts and error names only: no chat ids, booking ids or messages.
    expect(logged.join('\n')).not.toMatch(/1001|bk\d|Bot API down/);

    // The scheduler retries a minute later: only bk2 goes out.
    clock.set(new Date(NOW.getTime() + minutes(1)));
    expect(await reminders.run()).toMatchObject({ due: 1, sent: 1 });
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls.at(-1)?.[1].options?.[0].id).toBe('rem:k:bk2');
  });

  it('a release that finds the booking moved (reminder reset) leaves it alone', async () => {
    const b = booking('bk1', at('2026-11-30T07:00:00Z'));
    vi.spyOn(telegram, 'send').mockImplementation(async () => {
      // Rescheduled while sending: BookingService resets the reminder…
      b.reminderSentAt = null;
      // …and another run claimed the new time already.
      b.reminderSentAt = new Date(NOW.getTime() + 1);
      throw new Error('send failed');
    });
    await reminders.run();
    expect(b.reminderSentAt).toEqual(new Date(NOW.getTime() + 1));
  });

  it('a claim lost to contention counts as failed (retry), nothing sent', async () => {
    booking('bk1', at('2026-11-30T07:00:00Z'));
    vi.spyOn(bookingService, 'claimReminder').mockRejectedValueOnce(
      new ConflictError(),
    );
    expect(await reminders.run()).toMatchObject({ due: 1, failed: 1 });
    expect(telegram.sent).toHaveLength(0);
    expect(d.bookings[0].reminderSentAt).toBeNull();
  });

  it('a failed release is logged and the claim stays (no double send)', async () => {
    booking('bk1', at('2026-11-30T07:00:00Z'));
    vi.spyOn(telegram, 'send').mockRejectedValueOnce(new Error('down'));
    vi.spyOn(bookingService, 'releaseReminder').mockRejectedValueOnce(
      new Error('Firestore down'),
    );
    expect(await reminders.run()).toMatchObject({ failed: 1 });
    expect(d.bookings[0].reminderSentAt).toEqual(NOW);
  });

  it('skips customers whose channel is not configured, without claiming', async () => {
    booking('wa', at('2026-11-30T07:00:00Z'), {
      customerId: 'whatsapp_37499000000',
      source: 'whatsapp',
    });
    booking('ghost', at('2026-11-30T07:00:00Z'), {
      customerId: 'telegram_404',
    });
    expect(await reminders.run()).toEqual({
      due: 2,
      sent: 0,
      skipped: 2,
      failed: 0,
    });
    expect(d.bookings.every((b) => b.reminderSentAt === null)).toBe(true);
  });

  it('a channel that can’t reach the customer now is skipped, unclaimed and logged', async () => {
    booking('wa', at('2026-11-30T07:00:00Z'), {
      customerId: 'whatsapp_37499000000',
      source: 'whatsapp',
    });
    const sent: Reminder[] = [];
    let reachable = false;
    adapters.whatsapp = {
      canRemind: () => reachable,
      send: async (_customer, reminder) => {
        sent.push(reminder);
      },
    };
    expect(await reminders.run()).toMatchObject({ due: 1, skipped: 1 });
    expect(d.bookings[0].reminderSentAt).toBeNull();
    expect(logged).toContain(
      "reminder skipped: whatsapp can't reach the customer now",
    );

    reachable = true;
    expect(await reminders.run()).toMatchObject({ due: 1, sent: 1 });
    // The sender gets the message and its parts (for a template).
    expect(sent[0]).toMatchObject({
      bookingId: 'wa',
      facts: {
        what: 'Haircut with Aram',
        when: 'today at 11:00',
        where: 'Fade & Co Barbershop, 1 Example St, Yerevan',
      },
    });
    expect(sent[0].message.options?.map((o) => o.id)).toEqual([
      'rem:k:wa',
      'rem:c:wa',
      'rem:r:wa',
    ]);
  });

  it('a failed name lookup still sends a plainer reminder', async () => {
    booking('bk1', at('2026-11-30T07:00:00Z'));
    d.services = [];
    await reminders.run();
    expect(telegram.last.text).toBe(
      'Reminder: Your appointment with Aram, today at 11:00, Fade & Co Barbershop, 1 Example St, Yerevan. See you soon!',
    );
  });

  it('only touches the configured business', async () => {
    booking('bk1', at('2026-11-30T07:00:00Z'));
    const list = vi.spyOn(FakeBookings.prototype, 'listDueReminders');
    const claim = vi.spyOn(bookingService, 'claimReminder');
    await reminders.run();
    expect(list.mock.calls.every(([b]) => b === B)).toBe(true);
    expect(claim.mock.calls.every(([b]) => b === B)).toBe(true);
  });
});

describe('reminderMessage', () => {
  const business = {
    name: 'Fade & Co Barbershop',
    timezone: 'Asia/Yerevan',
    address: '',
  };

  it('says "tomorrow" across Yerevan midnight, not UTC', () => {
    // 23:30 Yerevan on Mon (19:30Z) → a visit at 01:00 Tue (21:00Z Mon UTC).
    const message = reminderMessage(
      business,
      { id: 'bk1', startAt: at('2026-11-30T21:00:00Z') },
      at('2026-11-30T19:30:00Z'),
      { service: 'Haircut', barber: 'Aram' },
    );
    expect(message.text).toBe(
      'Reminder: Haircut with Aram, tomorrow at 01:00, Fade & Co Barbershop. See you soon!',
    );
  });

  it('says "today" for the same Yerevan day, even across UTC midnight', () => {
    // 03:00 Yerevan Tue (23:00Z Mon) → a visit at 05:00 Tue (01:00Z Tue).
    const message = reminderMessage(
      business,
      { id: 'bk1', startAt: at('2026-12-01T01:00:00Z') },
      at('2026-11-30T23:00:00Z'),
    );
    expect(message.text).toBe(
      'Reminder: Your appointment, today at 05:00, Fade & Co Barbershop. See you soon!',
    );
  });

  it('exposes its parts for templates, without the address when there is none', () => {
    expect(
      reminderFacts(
        business,
        { startAt: at('2026-12-01T01:00:00Z') },
        at('2026-11-30T23:00:00Z'),
        { service: 'Beard trim' },
      ),
    ).toEqual({
      what: 'Beard trim',
      when: 'today at 05:00',
      where: 'Fade & Co Barbershop',
    });
  });

  it('falls back to the full date further out', () => {
    const message = reminderMessage(
      business,
      { id: 'bk1', startAt: at('2026-12-03T07:00:00Z') },
      NOW,
    );
    expect(message.text).toContain('Thu 3 Dec, 11:00');
  });
});
