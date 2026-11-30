import type { Booking } from '../bookings/booking.model';
import type { Business } from '../business/business.models';
import { localDateOf } from '../availability/slots';
import { formatDateTime, formatTime } from './format';
import type { OutboundMessage } from './messaging';
import { encode } from './payloads';

/**
 * The reminder sent before a visit (docs/PLAN.md → Reminders), with Keep /
 * Cancel / Reschedule buttons that enter the state machine from any state.
 * "today" / "tomorrow" are business-local (a 01:00 visit is reminded the
 * evening before). `names` may be missing if a lookup failed.
 */
export function reminderMessage(
  business: Pick<Business, 'name' | 'timezone' | 'address'>,
  booking: Pick<Booking, 'id' | 'startAt'>,
  now: Date,
  names: { service?: string; barber?: string } = {},
): OutboundMessage {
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
  const what = `${names.service ?? 'Your appointment'}${names.barber ? ` with ${names.barber}` : ''}`;
  const where = business.address ? `, ${business.address}` : '';
  const id = booking.id;
  return {
    text: `Reminder: ${what}, ${when}, ${business.name}${where}. See you soon!`,
    options: [
      {
        id: encode({ type: 'reminder', action: 'keep', bookingId: id }),
        label: 'Keep',
      },
      {
        id: encode({ type: 'reminder', action: 'cancel', bookingId: id }),
        label: 'Cancel',
      },
      {
        id: encode({ type: 'reminder', action: 'reschedule', bookingId: id }),
        label: 'Reschedule',
      },
    ],
  };
}

/** Whole days from `a` to `b` (YYYY-MM-DD, same zone). */
function dayDifference(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
}
