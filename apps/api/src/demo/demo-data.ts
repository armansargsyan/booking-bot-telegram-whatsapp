/**
 * The demo barbershop, Fade & Co (fictional), as plain data: business,
 * services, barbers, hours, a day off, two fake customers and sample bookings
 * placed relative to `now`, so the demo always looks alive. Deterministic:
 * the same `now` gives the same data.
 */
import type { LocalDate, TimeInterval, Weekday } from '@booking-bot/shared';
import { minutesOfDay } from '@booking-bot/shared';
import { DateTime } from 'luxon';
import { slotLockIds } from '../availability/slot-locks';
import { localInstant } from '../availability/slots';
import type { Booking } from '../bookings/booking.model';
import type {
  Business,
  DayOff,
  Service,
  Staff,
  WorkingWeek,
} from '../business/business.models';
import { dayOffId } from '../business/days-off.repository';
import { emptyWeek } from '../business/working-hours.repository';
import type { Customer } from '../customers/customer.model';

export const DEMO_BUSINESS_ID = 'fade-and-co';

export interface DemoData {
  business: Business;
  services: Service[];
  staff: Staff[];
  hours: Map<string, WorkingWeek>;
  daysOff: DayOff[];
  customers: Customer[];
  bookings: Booking[];
}

const business: Business = {
  id: DEMO_BUSINESS_ID,
  name: 'Fade & Co Barbershop',
  timezone: 'Asia/Yerevan',
  currency: 'AMD',
  slotStepMin: 15,
  minLeadMin: 60,
  horizonDays: 14,
  address: '12 Demo Street, Yerevan (fictional)',
  phone: '+374 00 000000',
};

const services: Service[] = [
  {
    id: 'haircut',
    name: 'Haircut',
    durationMin: 45,
    price: 6000,
    active: true,
    order: 1,
  },
  {
    id: 'beard-trim',
    name: 'Beard trim',
    durationMin: 30,
    price: 4000,
    active: true,
    order: 2,
  },
  {
    id: 'haircut-beard',
    name: 'Haircut + beard',
    durationMin: 75,
    price: 9000,
    active: true,
    order: 3,
  },
  {
    id: 'kids-cut',
    name: 'Kids cut',
    durationMin: 30,
    price: 4500,
    active: true,
    order: 4,
  },
];

const staff: Staff[] = [
  {
    id: 'aram',
    name: 'Aram',
    serviceIds: ['haircut', 'beard-trim', 'haircut-beard'],
    active: true,
    order: 1,
  },
  {
    id: 'davit',
    name: 'Davit',
    serviceIds: ['haircut', 'haircut-beard', 'kids-cut'],
    active: true,
    order: 2,
  },
  {
    id: 'sona',
    name: 'Sona',
    serviceIds: ['haircut', 'beard-trim', 'kids-cut'],
    active: true,
    order: 3,
  },
];

const week = (days: Partial<Record<Weekday, TimeInterval[]>>): WorkingWeek => ({
  ...emptyWeek(),
  ...days,
});
const split = [
  { start: '10:00', end: '14:00' },
  { start: '15:00', end: '20:00' },
];
const late = [{ start: '11:00', end: '20:00' }];
const short = [{ start: '10:00', end: '18:00' }];

/** Sundays are closed for everyone. */
const hours = new Map<string, WorkingWeek>([
  ['aram', week({ 1: split, 2: split, 3: split, 4: split, 5: split })],
  ['davit', week({ 2: late, 3: late, 4: late, 5: late, 6: late })],
  ['sona', week({ 1: short, 3: short, 5: short, 6: short })],
]);

const daysBefore = (date: Date, days: number) =>
  new Date(date.getTime() - days * 86_400_000);
const earlierOf = (a: Date, b: Date) => (a < b ? a : b);

/**
 * Two fake customers. The ids are obviously synthetic and out of the range of
 * real chats (Telegram user ids are well below 9·10¹²; `374 00` is not an
 * Armenian operator code), so no real person can end up as a demo customer.
 */
const customers = (now: Date): Customer[] => [
  {
    id: 'telegram_9000000000001',
    channel: 'telegram',
    chatId: '9000000000001',
    name: 'Anna (demo)',
    phone: null,
    language: 'en',
    createdAt: daysBefore(now, 30),
    lastSeenAt: daysBefore(now, 1),
  },
  {
    id: 'whatsapp_37400000001',
    channel: 'whatsapp',
    chatId: '37400000001',
    name: 'Tigran (demo)',
    phone: '+37400000001',
    language: 'hy',
    createdAt: daysBefore(now, 20),
    lastSeenAt: daysBefore(now, 1),
  },
];

interface Planned {
  id: string;
  staffId: string;
  serviceId: string;
  customerId: string;
  /** Days from today: the nth working day of the barber after (>0) or before (<0) today. */
  workday: number;
  time: string;
  status: Booking['status'];
}

/** The sample bookings: every status, on each barber's working days. */
const planned: Planned[] = [
  {
    id: 'demo-past-done',
    staffId: 'aram',
    serviceId: 'haircut',
    customerId: 'telegram_9000000000001',
    workday: -1,
    time: '11:00',
    status: 'done',
  },
  {
    id: 'demo-past-no-show',
    staffId: 'davit',
    serviceId: 'haircut-beard',
    customerId: 'whatsapp_37400000001',
    workday: -1,
    time: '12:00',
    status: 'no_show',
  },
  {
    id: 'demo-upcoming-1',
    staffId: 'aram',
    serviceId: 'haircut',
    customerId: 'telegram_9000000000001',
    workday: 1,
    time: '11:00',
    status: 'confirmed',
  },
  {
    id: 'demo-upcoming-2',
    staffId: 'davit',
    serviceId: 'haircut-beard',
    customerId: 'whatsapp_37400000001',
    workday: 1,
    time: '12:00',
    status: 'confirmed',
  },
  {
    id: 'demo-upcoming-3',
    staffId: 'sona',
    serviceId: 'kids-cut',
    customerId: 'whatsapp_37400000001',
    workday: 2,
    time: '16:00',
    status: 'confirmed',
  },
  {
    id: 'demo-cancelled',
    staffId: 'aram',
    serviceId: 'beard-trim',
    customerId: 'telegram_9000000000001',
    workday: 2,
    time: '15:00',
    status: 'cancelled',
  },
];

/** The nth working day of a barber before or after `today` (skips their day off). */
function workingDay(
  today: DateTime,
  staffId: string,
  n: number,
  daysOff: DayOff[],
): LocalDate {
  const schedule = hours.get(staffId) ?? emptyWeek();
  const direction = Math.sign(n);
  let found = 0;
  for (let offset = direction; ; offset += direction) {
    const day = today.plus({ days: offset });
    const date = day.toISODate() as LocalDate;
    const off = daysOff.some((d) => d.date === date && d.staffId === staffId);
    if (!off && schedule[day.weekday as Weekday].length > 0) {
      found++;
      if (found === Math.abs(n)) return date;
    }
  }
}

export function buildDemoData(now: Date): DemoData {
  const tz = business.timezone;
  const today = DateTime.fromJSDate(now, { zone: tz }).startOf('day');

  // Davit's day off: his third working day from today, so it shows up in the
  // next week of the calendar and the bot skips it.
  const davitOff = workingDay(today, 'davit', 3, []);
  const daysOff: DayOff[] = [
    {
      id: dayOffId(davitOff, 'davit'),
      date: davitOff,
      staffId: 'davit',
      reason: 'Personal day',
    },
  ];

  const bookings = planned.map((p): Booking => {
    const date = workingDay(today, p.staffId, p.workday, daysOff);
    const service = services.find((s) => s.id === p.serviceId);
    if (!service) throw new Error(`unknown demo service ${p.serviceId}`);
    const startAt = localInstant(date, minutesOfDay(p.time), tz);
    const endAt = new Date(startAt.getTime() + service.durationMin * 60_000);
    const confirmed = p.status === 'confirmed';
    const bookedAt = earlierOf(daysBefore(startAt, 3), now);
    return {
      id: p.id,
      serviceId: service.id,
      staffId: p.staffId,
      customerId: p.customerId,
      startAt,
      endAt,
      date,
      status: p.status,
      source: p.customerId.startsWith('telegram_') ? 'telegram' : 'whatsapp',
      priceSnapshot: service.price,
      reminderSentAt: null,
      slotLockIds: confirmed
        ? slotLockIds(p.staffId, startAt, endAt, business.slotStepMin)
        : [],
      cancelledBy: p.status === 'cancelled' ? 'customer' : null,
      // Booked a few days ahead (never after now); last changed when it was
      // done (at the visit) or cancelled (a day before, or now at the latest).
      createdAt: bookedAt,
      updatedAt:
        p.status === 'confirmed'
          ? bookedAt
          : p.status === 'cancelled'
            ? earlierOf(daysBefore(startAt, 1), now)
            : endAt,
    };
  });

  return {
    business: { ...business },
    services: services.map((s) => ({ ...s })),
    staff: staff.map((s) => ({ ...s, serviceIds: [...s.serviceIds] })),
    hours: new Map([...hours].map(([id, w]) => [id, structuredClone(w)])),
    daysOff,
    // Last seen when they last booked or changed something (at most now).
    customers: customers(now).map((customer) => ({
      ...customer,
      lastSeenAt: bookings
        .filter((b) => b.customerId === customer.id)
        .flatMap((b) => [b.createdAt, b.updatedAt])
        .filter((at) => at <= now)
        .reduce(
          (latest, at) => (at > latest ? at : latest),
          customer.lastSeenAt,
        ),
    })),
    bookings,
  };
}
