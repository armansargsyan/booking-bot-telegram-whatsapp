import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalDate, TimeInterval, Weekday } from '@booking-bot/shared';
import type { Booking } from '../bookings/booking.model';
import { BookingsRepository } from '../bookings/bookings.repository';
import type {
  Business,
  DayOff,
  NewDayOff,
  NewService,
  NewStaff,
  Service,
  Staff,
  WorkingWeek,
} from '../business/business.models';
import { BusinessRepository } from '../business/business.repository';
import { DaysOffRepository } from '../business/days-off.repository';
import { ServicesRepository } from '../business/services.repository';
import { StaffRepository } from '../business/staff.repository';
import {
  emptyWeek,
  WorkingHoursRepository,
} from '../business/working-hours.repository';
import { FixedClock } from '../common/clock';
import { EntityNotFoundError, InvalidDataError } from '../common/errors';
import { AvailabilityService, type SlotQuery } from './availability.service';

// ── In-memory fakes of the repositories ─────────────────────────────────────

class Data {
  business: Business | null = null;
  services: Service[] = [];
  staff: Staff[] = [];
  hours = new Map<string, WorkingWeek>();
  daysOff: DayOff[] = [];
  bookings: Booking[] = [];
}

class FakeBusinesses extends BusinessRepository {
  constructor(private readonly d: Data) {
    super();
  }
  async get() {
    return this.d.business;
  }
  async save() {
    /* unused */
  }
}
class FakeServices extends ServicesRepository {
  constructor(private readonly d: Data) {
    super();
  }
  async list() {
    return this.d.services;
  }
  async get(_b: string, id: string) {
    return this.d.services.find((s) => s.id === id) ?? null;
  }
  async create(_b: string, input: NewService) {
    return { ...input, id: 'x' };
  }
  async update() {
    /* unused */
  }
}
class FakeStaff extends StaffRepository {
  constructor(private readonly d: Data) {
    super();
  }
  async list() {
    return this.d.staff;
  }
  async listForService(_b: string, serviceId: string) {
    return this.d.staff.filter(
      (s) => s.active && s.serviceIds.includes(serviceId),
    );
  }
  async get(_b: string, id: string) {
    return this.d.staff.find((s) => s.id === id) ?? null;
  }
  async create(_b: string, input: NewStaff) {
    return { ...input, id: 'x' };
  }
  async update() {
    /* unused */
  }
}
class FakeHours extends WorkingHoursRepository {
  constructor(private readonly d: Data) {
    super();
  }
  async getWeek(_b: string, staffId: string) {
    return this.d.hours.get(staffId) ?? emptyWeek();
  }
  async setDay(
    _b: string,
    staffId: string,
    weekday: Weekday,
    intervals: TimeInterval[],
  ) {
    const week = this.d.hours.get(staffId) ?? emptyWeek();
    week[weekday] = intervals;
    this.d.hours.set(staffId, week);
  }
}
class FakeDaysOff extends DaysOffRepository {
  constructor(private readonly d: Data) {
    super();
  }
  async listBetween(_b: string, from: LocalDate, to: LocalDate) {
    return this.d.daysOff.filter((x) => x.date >= from && x.date <= to);
  }
  async add(_b: string, input: NewDayOff) {
    return { ...input, id: 'x' };
  }
  async remove() {
    /* unused */
  }
}
class FakeBookings extends BookingsRepository {
  constructor(private readonly d: Data) {
    super();
  }
  async get() {
    return null;
  }
  async listForStaffOnDate(_b: string, staffId: string, date: LocalDate) {
    return this.d.bookings.filter(
      (b) => b.staffId === staffId && b.date === date,
    );
  }
  async listBetween() {
    return [];
  }
  async listUpcomingForCustomer() {
    return [];
  }
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const NOW = new Date('2026-11-30T05:00:00Z'); // Monday 09:00 Yerevan
const TUE = '2026-12-01';
const tue = (time: string) => new Date(`${TUE}T${time}:00+04:00`);

const booking = (overrides: Partial<Booking>): Booking => ({
  id: 'b1',
  serviceId: 'cut',
  staffId: 'aram',
  customerId: 'telegram_1',
  startAt: tue('10:00'),
  endAt: tue('10:45'),
  date: TUE,
  status: 'confirmed',
  source: 'telegram',
  priceSnapshot: 6000,
  reminderSentAt: null,
  slotLockIds: [],
  cancelledBy: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

describe('AvailabilityService', () => {
  let d: Data;
  let service: AvailabilityService;
  const query: SlotQuery = {
    serviceId: 'cut',
    staffId: 'any',
    date: TUE,
    now: NOW,
  };

  beforeEach(async () => {
    d = new Data();
    d.business = {
      id: 'fade-and-co',
      name: 'Fade & Co',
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
        id: 'old',
        name: 'Old',
        durationMin: 30,
        price: 1,
        active: false,
        order: 2,
      },
    ];
    d.staff = [
      { id: 'aram', name: 'Aram', serviceIds: ['cut'], active: true, order: 1 },
      {
        id: 'davit',
        name: 'Davit',
        serviceIds: ['cut'],
        active: true,
        order: 2,
      },
      {
        id: 'gone',
        name: 'Gone',
        serviceIds: ['cut'],
        active: false,
        order: 3,
      },
    ];
    service = new AvailabilityService(
      new FakeBusinesses(d),
      new FakeServices(d),
      new FakeStaff(d),
      new FakeHours(d),
      new FakeDaysOff(d),
      new FakeBookings(d),
      new FixedClock(NOW),
    );
    const hours = new FakeHours(d);
    await hours.setDay('fade-and-co', 'aram', 2, [
      { start: '10:00', end: '11:30' },
    ]);
    await hours.setDay('fade-and-co', 'davit', 2, [
      { start: '11:00', end: '12:00' },
    ]);
    await hours.setDay('fade-and-co', 'gone', 2, [
      { start: '08:00', end: '20:00' },
    ]);
  });

  const starts = async (q = query) =>
    (await service.getSlots('fade-and-co', q)).map((s) => [
      s.startAt.toISOString().slice(11, 16),
      s.staffId,
    ]);

  it('combines active barbers who offer the service (UTC times)', async () => {
    // 10:00–11:30 local = 06:00–07:30Z for Aram (a 45-min cut can start until
    // 10:45); 11:00–12:00 = 07:00–08:00Z for Davit. The inactive barber is out.
    expect(await starts()).toEqual([
      ['06:00', 'aram'],
      ['06:15', 'aram'],
      ['06:30', 'aram'],
      ['06:45', 'aram'],
      ['07:00', 'davit'],
      ['07:15', 'davit'],
    ]);
  });

  it('one barber: only their slots; one who does not offer the service: none', async () => {
    expect(await starts({ ...query, staffId: 'davit' })).toEqual([
      ['07:00', 'davit'],
      ['07:15', 'davit'],
    ]);
    d.staff[1].serviceIds = [];
    expect(await starts({ ...query, staffId: 'davit' })).toEqual([]);
  });

  it('confirmed bookings block time; cancelled ones and the ignored one do not', async () => {
    d.bookings = [
      booking({ id: 'b1', startAt: tue('10:00'), endAt: tue('10:45') }),
      booking({
        id: 'b2',
        startAt: tue('10:45'),
        endAt: tue('11:30'),
        status: 'cancelled',
      }),
    ];
    const aram = { ...query, staffId: 'aram' };
    expect((await starts(aram)).map(([t]) => t)).toEqual(['06:45']);
    expect(
      (await starts({ ...aram, ignoreBookingId: 'b1' })).map(([t]) => t),
    ).toEqual(['06:00', '06:15', '06:30', '06:45']);
  });

  it('days off: a barber’s own, or the whole business', async () => {
    d.daysOff = [{ id: 'x', date: TUE, staffId: 'aram', reason: '' }];
    expect((await starts()).every(([, staff]) => staff === 'davit')).toBe(true);
    d.daysOff.push({ id: 'y', date: TUE, staffId: null, reason: 'Holiday' });
    expect(await starts()).toEqual([]);
  });

  it('findSlotAt returns the exact slot, or null', async () => {
    const found = await service.findSlotAt('fade-and-co', {
      serviceId: 'cut',
      staffId: 'any',
      startAt: tue('11:15'),
      now: NOW,
    });
    expect(found.slot).toEqual({
      startAt: tue('11:15'),
      endAt: tue('12:00'),
      staffId: 'davit',
    });
    expect(found.service.id).toBe('cut');
    const missing = await service.findSlotAt('fade-and-co', {
      serviceId: 'cut',
      staffId: 'any',
      startAt: tue('11:20'),
      now: NOW,
    });
    expect(missing.slot).toBeNull();
  });

  it('uses the injected clock when no "now" is passed', async () => {
    const withoutNow: SlotQuery = { ...query };
    delete withoutNow.now;
    expect(await starts(withoutNow)).toEqual(await starts());
  });

  it('findSlotAt rejects an invalid instant', async () => {
    await expect(
      service.findSlotAt('fade-and-co', {
        serviceId: 'cut',
        staffId: 'any',
        startAt: new Date('nope'),
        now: NOW,
      }),
    ).rejects.toThrow(InvalidDataError);
  });

  it('rejects unknown or inactive services, unknown staff, bad dates', async () => {
    await expect(
      service.getSlots('fade-and-co', { ...query, serviceId: 'old' }),
    ).rejects.toThrow(EntityNotFoundError);
    await expect(
      service.getSlots('fade-and-co', { ...query, staffId: 'nobody' }),
    ).rejects.toThrow(EntityNotFoundError);
    await expect(
      service.getSlots('fade-and-co', { ...query, date: 'tomorrow' }),
    ).rejects.toThrow(InvalidDataError);
    d.business = null;
    await expect(service.getSlots('fade-and-co', query)).rejects.toThrow(
      EntityNotFoundError,
    );
  });
});
