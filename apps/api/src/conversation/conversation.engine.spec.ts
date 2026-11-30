/**
 * Whole conversations through a fake adapter, over in-memory repositories and
 * the real AvailabilityService (testing/fakes.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AvailabilityService } from '../availability/availability.service';
import type { BookingService } from '../availability/booking.service';
import { FixedClock } from '../common/clock';
import type { AppConfigService } from '../config/app-config.service';
import {
  chat,
  FakeAdapter,
  FakeBookings,
  FakeBookingService,
  FakeBusinesses,
  FakeConversations,
  FakeCustomers,
  FakeDaysOff,
  FakeHours,
  FakeServices,
  FakeStaff,
  fakeFreeTextPlanner,
  Store,
} from '../testing/fakes';
import { ConversationEngine } from './conversation.engine';
import { ConversationService, redact, SORRY } from './conversation.service';
import type { InboundMessage } from './messaging';

const B = 'fade-and-co';
const NOW = new Date('2026-11-30T05:00:00Z'); // Monday 09:00 in Yerevan

describe('conversation engine', () => {
  let d: Store;
  let clock: FixedClock;
  let bookingService: FakeBookingService;
  let engine: ConversationEngine;
  let service: ConversationService;
  let adapter: FakeAdapter;

  beforeEach(async () => {
    d = new Store();
    d.business = {
      id: B,
      name: 'Fade & Co Barbershop',
      timezone: 'Asia/Yerevan',
      currency: 'AMD',
      slotStepMin: 15,
      minLeadMin: 60,
      horizonDays: 14,
      address: '',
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
      {
        id: 'beard',
        name: 'Beard trim',
        durationMin: 30,
        price: 4000,
        active: true,
        order: 2,
      },
    ];
    d.staff = [
      {
        id: 'aram',
        name: 'Aram',
        serviceIds: ['cut', 'beard'],
        active: true,
        order: 1,
      },
      {
        id: 'davit',
        name: 'Davit',
        serviceIds: ['cut'],
        active: true,
        order: 2,
      },
    ];
    const hours = new FakeHours(d);
    // Tuesdays only, 10:00–12:00.
    await hours.setDay(B, 'aram', 2, [{ start: '10:00', end: '12:00' }]);
    await hours.setDay(B, 'davit', 2, [{ start: '10:00', end: '12:00' }]);

    clock = new FixedClock(NOW);
    const availability = new AvailabilityService(
      new FakeBusinesses(d),
      new FakeServices(d),
      new FakeStaff(d),
      hours,
      new FakeDaysOff(d),
      new FakeBookings(d),
      clock,
    );
    bookingService = new FakeBookingService(d, availability);
    engine = new ConversationEngine(
      new FakeBusinesses(d),
      new FakeServices(d),
      new FakeStaff(d),
      new FakeBookings(d),
      new FakeCustomers(d),
      new FakeConversations(d),
      availability,
      bookingService as unknown as BookingService,
      clock,
      fakeFreeTextPlanner(d, availability),
    );
    service = new ConversationService(engine, {
      businessId: B,
    } as AppConfigService);
    adapter = new FakeAdapter();
  });

  const anna = chat('1001', 'Anna');
  const send = (message: InboundMessage) => service.receive(adapter, message);
  const press = (label: string, who = anna) =>
    send(who.button(adapter.payload(label)));

  async function bookHaircut(barber = 'Aram', time = '10:00', who = anna) {
    await send(who.command('book'));
    await press('Haircut', who);
    await press(barber, who);
    await press('Tue 1 Dec', who);
    await press(time, who);
    await press('✅ Confirm', who);
  }

  it('greets with the main menu', async () => {
    await send(anna.command('start'));
    expect(adapter.last.text).toBe(
      'Welcome to Fade & Co Barbershop! What would you like to do?',
    );
    expect(adapter.labels()).toEqual(['Book an appointment', 'My bookings']);
    expect(adapter.sent[0].chatId).toBe('1001');
  });

  it('books: service → barber → date → time → confirm', async () => {
    await send(anna.command('start'));
    await press('Book an appointment');
    expect(adapter.labels()).toEqual([
      'Haircut · 45 min · 6,000 AMD',
      'Beard trim · 30 min · 4,000 AMD',
      'Main menu',
    ]);

    await press('Haircut');
    expect(adapter.labels()).toEqual([
      'Any barber',
      'Aram',
      'Davit',
      '« Back',
      'Main menu',
    ]);

    await press('Aram');
    // Only Tuesdays are open: today is Monday, so 1 and 8 December.
    expect(adapter.labels()).toEqual([
      'Tue 1 Dec',
      'Tue 8 Dec',
      '« Back',
      'Main menu',
    ]);

    await press('Tue 1 Dec');
    expect(adapter.labels()).toEqual([
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '« Back',
      'Main menu',
    ]);

    await press('10:30');
    expect(adapter.last.text).toBe(
      'Book Haircut with Aram, Tue 1 Dec, 10:30 (45 min, 6,000 AMD)?',
    );

    await press('✅ Confirm');
    expect(adapter.last.text).toContain(
      '✅ Booked: Haircut with Aram, Tue 1 Dec, 10:30',
    );
    expect(adapter.labels()).toEqual(['Book an appointment', 'My bookings']);
    expect(d.bookings).toHaveLength(1);
    expect(d.bookings[0]).toMatchObject({
      customerId: 'telegram_1001',
      staffId: 'aram',
      source: 'telegram',
      startAt: new Date('2026-12-01T06:30:00Z'),
    });
  });

  it('"Any barber" books whoever is free', async () => {
    await bookHaircut('Any barber', '10:00');
    expect(adapter.last.text).toMatch(
      /✅ Booked: Haircut with (Aram|Davit), Tue 1 Dec, 10:00/,
    );
  });

  it('back goes one step up and keeps earlier choices; Main menu starts over', async () => {
    await send(anna.command('book'));
    await press('Haircut');
    await press('Aram');
    await press('Tue 1 Dec');
    await press('« Back');
    expect(adapter.last.text).toBe('Which day?');
    await press('« Back');
    expect(adapter.last.text).toBe('Haircut: with which barber?');
    await press('Main menu');
    expect(adapter.labels()).toEqual(['Book an appointment', 'My bookings']);
    expect(d.conversations.get('telegram_1001')?.state).toBe('idle');
  });

  it('a stale or forged button gets a friendly note and the current step', async () => {
    await send(anna.command('book'));
    const haircut = adapter.payload('Haircut');
    await press('Haircut');
    await press('Aram');

    // The service button again, now that we are choosing a date.
    await send(anna.button(haircut));
    expect(adapter.last.text).toBe(
      'That option is no longer available.\n\nWhich day?',
    );

    for (const forged of ['svc:../../x', 'slot:abc', 'whatever', 'bk:']) {
      await send(anna.button(forged));
      expect(adapter.last.text).toContain(
        'That option is no longer available.',
      );
    }
    // A barber who doesn't offer the service.
    await send(anna.command('book'));
    await press('Beard trim');
    await send(anna.button('staff:davit'));
    expect(adapter.last.text).toContain('That option is no longer available.');
  });

  it('a time taken while choosing is refused at pick time', async () => {
    await send(anna.command('book'));
    await press('Haircut');
    await press('Aram');
    await press('Tue 1 Dec');
    const at1000 = adapter.payload('10:00');
    await bookHaircut('Aram', '10:00', chat('2002', 'Bob'));

    adapter.sent.length = 0;
    await send(anna.button(at1000));
    expect(adapter.last.text).toContain('Sorry, that time is no longer free.');
    expect(adapter.labels()).not.toContain('10:00');
  });

  it('race lost at confirm: offers fresh times for the same day', async () => {
    await send(anna.command('book'));
    await press('Haircut');
    await press('Aram');
    await press('Tue 1 Dec');
    await press('10:00');
    bookingService.loseNextRace();

    await press('✅ Confirm');
    expect(adapter.last.text).toBe(
      'Sorry, that time was just taken. Here are the free times now:\n\nTue 1 Dec: which time?',
    );
    expect(d.bookings).toHaveLength(0);
    expect(d.conversations.get('telegram_1001')?.state).toBe('chooseSlot');
  });

  it('my bookings → cancel → confirm', async () => {
    await bookHaircut();
    await press('My bookings');
    expect(adapter.labels()).toEqual([
      'Tue 1 Dec, 10:00 · Haircut',
      'Main menu',
    ]);

    await press('Tue 1 Dec, 10:00 · Haircut');
    expect(adapter.labels()).toEqual([
      'Reschedule',
      'Cancel booking',
      '« Back',
      'Main menu',
    ]);
    await press('Cancel booking');
    expect(adapter.last.text).toBe(
      'Cancel Haircut with Aram, Tue 1 Dec, 10:00?',
    );
    await press('Yes, cancel it');
    expect(adapter.last.text).toContain(
      'Cancelled: Haircut with Aram, Tue 1 Dec, 10:00',
    );
    expect(d.bookings[0]).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'customer',
    });

    await press('My bookings');
    expect(adapter.last.text).toContain('You have no upcoming bookings.');
  });

  it('/cancel lists the bookings to pick from', async () => {
    await bookHaircut();
    await send(anna.command('cancel'));
    expect(adapter.last.text).toBe(
      'Which booking would you like to cancel?\n\nYour upcoming bookings:',
    );
  });

  it('my bookings → reschedule → new date and time → confirm', async () => {
    await bookHaircut('Aram', '10:00');
    await press('My bookings');
    await press('Tue 1 Dec, 10:00 · Haircut');
    await press('Reschedule');
    expect(adapter.last.text).toBe('Which day would you like to move it to?');
    await press('Tue 8 Dec');
    await press('11:00');
    expect(adapter.last.text).toBe(
      'Move your booking to Haircut with Aram, Tue 8 Dec, 11:00 (45 min, 6,000 AMD)?',
    );
    await press('✅ Confirm');
    expect(adapter.last.text).toContain(
      '✅ Moved: Haircut with Aram, Tue 8 Dec, 11:00',
    );
    expect(d.bookings).toHaveLength(1);
    expect(d.bookings[0].startAt).toEqual(new Date('2026-12-08T07:00:00Z'));
  });

  it('rescheduling can reuse the booking’s own time on the same day', async () => {
    await bookHaircut('Aram', '10:00');
    await press('My bookings');
    await press('Tue 1 Dec, 10:00 · Haircut');
    await press('Reschedule');
    await press('Tue 1 Dec');
    // 10:15 overlaps the booking's own 10:00–10:45: still offered. Its own
    // current time is not (moving there would change nothing).
    expect(adapter.labels()).toContain('10:15');
    expect(adapter.labels()).not.toContain('10:00');
  });

  it('customers only see and change their own bookings', async () => {
    const bob = chat('2002', 'Bob');
    await bookHaircut('Aram', '10:00', bob);
    const bobsBooking = d.bookings[0].id;

    await press('My bookings', anna);
    expect(adapter.last.text).toContain('You have no upcoming bookings.');

    // Anna forges Bob's booking id.
    await send(anna.command('mybookings'));
    await send(anna.button(`bk:${bobsBooking}`));
    expect(adapter.last.text).toContain('That option is no longer available.');
    expect(d.bookings[0].status).toBe('confirmed');
  });

  describe('reminder buttons', () => {
    const rem = (action: 'k' | 'c' | 'r', id: string, who = anna) =>
      send(who.button(`rem:${action}:${id}`));

    it('Keep just says see you, from any state', async () => {
      await bookHaircut();
      const id = d.bookings[0].id;
      await send(anna.command('book')); // mid-flow when the reminder arrives
      await rem('k', id);
      expect(adapter.last.text).toBe(
        'Great, see you at 10:00!\n\nWelcome to Fade & Co Barbershop! What would you like to do?',
      );
      expect(d.bookings[0].status).toBe('confirmed');
    });

    it('Cancel asks for confirmation, then cancels', async () => {
      await bookHaircut();
      const id = d.bookings[0].id;
      await press('My bookings');
      await rem('c', id);
      expect(adapter.last.text).toBe(
        'Cancel Haircut with Aram, Tue 1 Dec, 10:00?',
      );
      expect(d.bookings[0].status).toBe('confirmed');
      await press('Yes, cancel it');
      expect(d.bookings[0]).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'customer',
      });
    });

    it('Reschedule goes to the date list for the same service and barber', async () => {
      await bookHaircut('Aram', '10:00');
      const id = d.bookings[0].id;
      await rem('r', id);
      expect(adapter.last.text).toBe('Which day would you like to move it to?');
      await press('Tue 8 Dec');
      await press('11:00');
      await press('✅ Confirm');
      expect(d.bookings).toHaveLength(1);
      expect(d.bookings[0].startAt).toEqual(new Date('2026-12-08T07:00:00Z'));
    });

    it("someone else's, cancelled or past bookings can't be changed", async () => {
      const bob = chat('2002', 'Bob');
      await bookHaircut('Aram', '10:00', bob);
      const id = d.bookings[0].id;

      await rem('c', id); // Anna presses a forged Cancel for Bob's booking
      expect(adapter.last.text).toContain(
        'That booking can no longer be changed.',
      );
      expect(d.bookings[0].status).toBe('confirmed');

      d.bookings[0].status = 'cancelled';
      await rem('r', id, bob);
      expect(adapter.last.text).toContain(
        'That booking can no longer be changed.',
      );

      d.bookings[0].status = 'confirmed';
      clock.set(new Date('2026-12-01T06:30:00Z')); // the visit has started
      await rem('k', id, bob);
      expect(adapter.last.text).toContain(
        'That booking can no longer be changed.',
      );
    });
  });

  it('forgets a half-finished flow after 30 minutes of silence', async () => {
    await send(anna.command('book'));
    await press('Haircut');
    const aram = adapter.payload('Aram');

    clock.set(new Date(NOW.getTime() + 31 * 60_000));
    await send(anna.button(aram));
    expect(adapter.last.text).toBe(
      'That option is no longer available.\n\nWelcome to Fade & Co Barbershop! What would you like to do?',
    );
  });

  it('free text points to the buttons; unknown commands too', async () => {
    await send(anna.text('can I get a haircut tomorrow?'));
    expect(adapter.last.text).toContain('Please use the buttons below.');
    expect(adapter.labels()).toEqual(['Book an appointment', 'My bookings']);
    await send(anna.command('weather'));
    expect(adapter.last.text).toContain("I don't know that command.");
  });

  it('a day with no times left falls back to the date list', async () => {
    await send(anna.command('book'));
    await press('Beard trim');
    await press('Aram');
    const dec1 = adapter.payload('Tue 1 Dec');
    // Aram takes Tuesday 1 December off meanwhile.
    d.daysOff.push({
      id: 'x',
      date: '2026-12-01',
      staffId: 'aram',
      reason: '',
    });

    await send(anna.button(dec1));
    expect(adapter.last.text).toBe(
      'No free times left on Tue 1 Dec.\n\nWhich day?',
    );
    expect(adapter.labels()).toEqual(['Tue 8 Dec', '« Back', 'Main menu']);
    expect(d.conversations.get('telegram_1001')?.state).toBe('chooseDate');
  });

  it('unexpected errors are logged and answered with a generic reply', async () => {
    const logged = vi
      .spyOn(
        (service as unknown as { logger: { error: () => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);
    d.business = null; // The engine can't load the business.
    await send(anna.command('start'));
    expect(adapter.last).toEqual(SORRY);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Anna');
  });

  describe('concurrency and stale confirms', () => {
    async function toConfirm(barber: string) {
      await send(anna.command('book'));
      await press('Haircut');
      await press(barber);
      await press('Tue 1 Dec');
      await press('10:00');
    }

    for (const barber of ['Aram', 'Any barber']) {
      it(`a double tap on Confirm (${barber}) books once and still confirms`, async () => {
        await toConfirm(barber);
        const confirm = anna.button(adapter.payload('✅ Confirm'));
        adapter.sent.length = 0;

        await Promise.all([send(confirm), send(confirm)]);

        expect(d.bookings.filter((b) => b.status === 'confirmed')).toHaveLength(
          1,
        );
        expect(bookingService.calls).toBe(1);
        const texts = adapter.sent.map((s) => s.message.text);
        expect(texts.filter((t) => t.includes('✅ Booked'))).toHaveLength(1);
      });
    }

    it('a late second tap after the booking is just stale', async () => {
      await toConfirm('Aram');
      const confirm = anna.button(adapter.payload('✅ Confirm'));
      await send(confirm);
      await send(confirm);
      expect(d.bookings).toHaveLength(1);
      expect(adapter.last.text).toContain(
        'That option is no longer available.',
      );
    });

    it('an old Confirm never cancels, and an old "Yes, cancel it" never books', async () => {
      await bookHaircut('Aram', '10:00');
      // A confirm step for a second booking, left open…
      await toConfirm('Davit');
      const oldConfirm = anna.button(adapter.payload('✅ Confirm'));
      // …then cancelling the first booking.
      await press('Main menu');
      await press('My bookings');
      await press('Tue 1 Dec, 10:00 · Haircut');
      await press('Cancel booking');
      const yesCancel = anna.button(adapter.payload('Yes, cancel it'));

      await send(oldConfirm);
      expect(adapter.last.text).toContain(
        'That option is no longer available.',
      );
      expect(d.bookings).toHaveLength(1);
      expect(d.bookings[0].status).toBe('confirmed');

      // And the other way round: in a confirm step, an old cancel.
      await toConfirm('Davit');
      await send(yesCancel);
      expect(adapter.last.text).toContain(
        'That option is no longer available.',
      );
      expect(d.bookings[0].status).toBe('confirmed');
      expect(d.bookings).toHaveLength(1);
    });

    it('an old Confirm for another barber at the same time is stale', async () => {
      await toConfirm('Aram');
      const aramConfirm = anna.button(adapter.payload('✅ Confirm'));
      await press('Main menu');
      await toConfirm('Davit');
      await send(aramConfirm);
      expect(adapter.last.text).toContain(
        'That option is no longer available.',
      );
      expect(d.bookings).toHaveLength(0);
      await press('✅ Confirm');
      expect(d.bookings[0].staffId).toBe('davit');
    });

    it('a Confirm for a different time than the one shown is stale', async () => {
      await toConfirm('Aram');
      await press('« Back');
      await press('10:30');
      await send(
        anna.button(
          `ok:${Math.round(new Date('2026-12-01T06:00:00Z').getTime() / 60_000)}`,
        ),
      );
      expect(adapter.last.text).toContain(
        'That option is no longer available.',
      );
      expect(d.bookings).toHaveLength(0);
    });
  });

  describe('more paths', () => {
    it('a time button from another day is stale', async () => {
      await send(anna.command('book'));
      await press('Haircut');
      await press('Aram');
      await press('Tue 8 Dec');
      const dec8 = adapter.payload('10:00');
      await press('« Back');
      await press('Tue 1 Dec');
      await send(anna.button(dec8));
      expect(adapter.last.text).toBe(
        'That option is no longer available.\n\nTue 1 Dec: which time?',
      );
    });

    it('a service removed mid-flow gives a friendly note, not an error', async () => {
      await send(anna.command('book'));
      await press('Haircut');
      await press('Aram');
      await press('Tue 1 Dec');
      const at = adapter.payload('10:00');
      d.services[0].active = false;
      await send(anna.button(at));
      expect(adapter.last.text).toBe(
        'That option is no longer available.\n\nWhich service would you like?',
      );
      expect(adapter.labels()).toEqual([
        'Beard trim · 30 min · 4,000 AMD',
        'Main menu',
      ]);
    });

    it('back from confirm, confirmCancel and the reschedule date list', async () => {
      await bookHaircut('Aram', '10:00');
      await press('My bookings');
      await press('Tue 1 Dec, 10:00 · Haircut');
      await press('Cancel booking');
      await press('« Back');
      expect(adapter.labels()).toEqual([
        'Reschedule',
        'Cancel booking',
        '« Back',
        'Main menu',
      ]);
      await press('Reschedule');
      await press('« Back');
      expect(adapter.last.text).toBe('Haircut with Aram, Tue 1 Dec, 10:00');
      await press('Reschedule');
      await press('Tue 8 Dec');
      await press('11:00');
      await press('« Back');
      expect(adapter.last.text).toBe('Tue 8 Dec: which time?');
    });

    it('race lost during a reschedule offers fresh times', async () => {
      await bookHaircut('Aram', '10:00');
      await press('My bookings');
      await press('Tue 1 Dec, 10:00 · Haircut');
      await press('Reschedule');
      await press('Tue 8 Dec');
      await press('11:00');
      bookingService.loseNextRace('conflict');
      await press('✅ Confirm');
      expect(adapter.last.text).toContain('Sorry, that time was just taken.');
      expect(d.bookings[0].startAt).toEqual(new Date('2026-12-01T06:00:00Z'));
    });

    it('cancelling a booking the owner already cancelled', async () => {
      await bookHaircut('Aram', '10:00');
      await press('My bookings');
      await press('Tue 1 Dec, 10:00 · Haircut');
      await press('Cancel booking');
      d.bookings[0].status = 'cancelled';
      await press('Yes, cancel it');
      expect(adapter.last.text).toContain(
        'That booking can no longer be cancelled.',
      );
    });

    it('a failed lookup after booking still confirms (plainer text)', async () => {
      await send(anna.command('book'));
      await press('Haircut');
      await press('Aram');
      await press('Tue 1 Dec');
      await press('10:00');
      const real = FakeStaff.prototype.get;
      vi.spyOn(FakeStaff.prototype, 'get').mockImplementation(function (
        this: FakeStaff,
        ...args: Parameters<FakeStaff['get']>
      ) {
        // Fails only once the booking exists, i.e. while describing it.
        if (d.bookings.length > 0) throw new Error('provider hiccup');
        return real.apply(this, args);
      });
      await press('✅ Confirm');
      expect(adapter.last.text).toContain(
        '✅ Booked: your booking, Tue 1 Dec, 10:00',
      );
      expect(d.bookings).toHaveLength(1);
      vi.restoreAllMocks();
    });

    it('a contention error while cancelling asks to try again', async () => {
      await bookHaircut('Aram', '10:00');
      await press('My bookings');
      await press('Tue 1 Dec, 10:00 · Haircut');
      await press('Cancel booking');
      bookingService.loseNextRace('conflict');
      await press('Yes, cancel it');
      expect(adapter.last.text).toBe(
        'Something changed at the same moment. Please try again.\n\nCancel Haircut with Aram, Tue 1 Dec, 10:00?',
      );
      await press('Yes, cancel it');
      expect(d.bookings[0].status).toBe('cancelled');
    });

    it('a booking that has started can no longer be cancelled from chat', async () => {
      await bookHaircut('Aram', '10:00');
      await press('My bookings');
      await press('Tue 1 Dec, 10:00 · Haircut');
      await press('Cancel booking');
      const yes = anna.button(adapter.payload('Yes, cancel it'));
      clock.set(new Date('2026-12-01T06:05:00Z'));
      await send(yes);
      expect(d.bookings[0].status).toBe('confirmed');
    });

    it('keys the customer by the message chat, whatever the profile says', async () => {
      await send({
        ...anna.command('start'),
        profile: {
          channel: 'whatsapp',
          chatId: '999',
          name: 'Anna',
          language: 'en',
        },
      });
      expect([...d.customers.keys()]).toEqual(['telegram_1001']);
    });
  });

  describe('ConversationService', () => {
    it('ignores a message from another channel than the adapter', async () => {
      const whatsapp = new FakeAdapter('whatsapp');
      vi.spyOn(
        (service as unknown as { logger: { error: () => void } }).logger,
        'error',
      ).mockImplementation(() => undefined);
      await service.receive(whatsapp, anna.command('start'));
      expect(whatsapp.sent).toEqual([]);
    });

    it('a failed send is logged, not thrown', async () => {
      const logged = vi
        .spyOn(
          (service as unknown as { logger: { error: () => void } }).logger,
          'error',
        )
        .mockImplementation(() => undefined);
      const broken = new FakeAdapter();
      broken.send = async () => {
        throw new Error('network down for chat 123456789');
      };
      await expect(
        service.receive(broken, anna.command('start')),
      ).resolves.toBeUndefined();
      expect(JSON.stringify(logged.mock.calls)).not.toContain('123456789');
    });

    it('redact masks chat ids and phone numbers', () => {
      expect(redact('conversations/telegram_123456789 failed')).toBe(
        'conversations/telegram_<n> failed',
      );
      expect(redact('+37499000000')).toBe('+<n>');
    });
  });

  it('offers at most 48 times a day, so chat keyboards stay within limits', async () => {
    if (d.business) d.business.slotStepMin = 5;
    await new FakeHours(d).setDay(B, 'aram', 2, [
      { start: '08:00', end: '20:00' },
    ]);
    await send(anna.command('book'));
    await press('Beard trim');
    await press('Aram');
    await press('Tue 1 Dec');
    const times = adapter.labels().filter((l) => /^\d\d:\d\d$/.test(l));
    expect(times).toHaveLength(48);
  });
});
