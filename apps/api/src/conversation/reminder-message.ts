import type { Booking } from '../bookings/booking.model';
import type { Business } from '../business/business.models';
import { localDateOf } from '../availability/slots';
import { formatDateTime, formatTime } from './format';
import type { OutboundMessage, ReplyOption } from './messaging';
import { encode } from './payloads';

/** The parts of a reminder, also usable as template variables (WhatsApp). */
export interface ReminderFacts {
  /** `Haircut with Aram` (or `Your appointment` if a lookup failed). */
  what: string;
  /** `today at 18:00`, `tomorrow at 09:00`, or `Tue 1 Dec, 10:00`. */
  when: string;
  /** `Fade & Co Barbershop, <address>`. */
  where: string;
}

/**
 * What, when and where for a reminder. "today" / "tomorrow" are
 * business-local (a 01:00 visit is reminded the evening before). `names`
 * may be missing if a lookup failed.
 */
export function reminderFacts(
  business: Pick<Business, 'name' | 'timezone' | 'address'>,
  booking: Pick<Booking, 'startAt'>,
  now: Date,
  names: { service?: string; barber?: string } = {},
): ReminderFacts {
  const tz = business.timezone;
  const days = dayDifference(
    localDateOf(now, tz),
    localDateOf(booking.startAt, tz),
  );
  const when =
    days === 0
      ? `today at ${formatTime(booking.startAt, tz)}`
      : days === 1
        ? `tomorrow at ${formatTime(booking.startAt, tz)}`
        : formatDateTime(booking.startAt, tz);
  return {
    what: `${names.service ?? 'Your appointment'}${names.barber ? ` with ${names.barber}` : ''}`,
    when,
    where: `${business.name}${business.address ? `, ${business.address}` : ''}`,
  };
}

/** The Keep / Cancel / Reschedule buttons of a reminder, in that order. */
export function reminderOptions(bookingId: string): ReplyOption[] {
  return [
    {
      id: encode({ type: 'reminder', action: 'keep', bookingId }),
      label: 'Keep',
    },
    {
      id: encode({ type: 'reminder', action: 'cancel', bookingId }),
      label: 'Cancel',
    },
    {
      id: encode({ type: 'reminder', action: 'reschedule', bookingId }),
      label: 'Reschedule',
    },
  ];
}

/**
 * The reminder sent before a visit (docs/PLAN.md → Reminders), with Keep /
 * Cancel / Reschedule buttons that enter the state machine from any state.
 */
export function reminderMessage(
  business: Pick<Business, 'name' | 'timezone' | 'address'>,
  booking: Pick<Booking, 'id' | 'startAt'>,
  now: Date,
  names: { service?: string; barber?: string } = {},
): OutboundMessage {
  const { what, when, where } = reminderFacts(business, booking, now, names);
  return {
    text: `Reminder: ${what}, ${when}, ${where}. See you soon!`,
    options: reminderOptions(booking.id),
  };
}

/** Whole days from `a` to `b` (YYYY-MM-DD, same zone). */
function dayDifference(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
}
