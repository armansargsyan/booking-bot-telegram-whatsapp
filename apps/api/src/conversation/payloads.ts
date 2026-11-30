/**
 * Button payloads: what a button sends back when pressed. Short ASCII
 * (Telegram allows 64 bytes of callback data). Everything in them is
 * re-validated by the engine: a payload is a request, never a fact.
 */
import { isLocalDate, type LocalDate } from '@booking-bot/shared';

export type Payload =
  | { type: 'menu'; to: 'book' | 'mine' }
  | { type: 'nav'; to: 'back' | 'home' }
  | { type: 'service'; serviceId: string }
  | { type: 'staff'; staffId: string }
  | { type: 'date'; date: LocalDate }
  | { type: 'slot'; startAt: Date }
  | { type: 'booking'; bookingId: string }
  | { type: 'action'; action: 'cancel' | 'reschedule' }
  /**
   * Confirms exactly the draft on screen: `draftKey` is a short fingerprint
   * of its service, barber, time and reschedule target (see draftKey()).
   */
  | { type: 'confirmBooking'; draftKey: string }
  /** Confirms cancelling exactly this booking. */
  | { type: 'confirmCancel'; bookingId: string }
  /**
   * A button on a reminder (docs/PLAN.md → Reminders). Unlike the others it
   * works from any state: the reminder arrives whatever the chat was doing.
   */
  | { type: 'reminder'; action: ReminderAction; bookingId: string };

export type ReminderAction = 'keep' | 'cancel' | 'reschedule';

const REMINDER_CODES: Record<ReminderAction, string> = {
  keep: 'k',
  cancel: 'c',
  reschedule: 'r',
};

/** "Any barber" in a payload: `*`, which no document id can be. */
const ANY = '*';
const minutes = (date: Date) => Math.round(date.getTime() / 60_000);
const fromMinutes = (value: string): Date | null =>
  /^\d{1,9}$/.test(value) ? new Date(Number(value) * 60_000) : null;

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const DRAFT_KEY = /^[A-Za-z0-9_-]{12}$/;

export function encode(payload: Payload): string {
  switch (payload.type) {
    case 'menu':
      return `menu:${payload.to}`;
    case 'nav':
      return `nav:${payload.to}`;
    case 'service':
      return `svc:${payload.serviceId}`;
    case 'staff':
      return `staff:${payload.staffId === 'any' ? ANY : payload.staffId}`;
    case 'date':
      return `date:${payload.date}`;
    case 'slot':
      // Epoch minutes: compact and exact for grid starts.
      return `slot:${minutes(payload.startAt)}`;
    case 'booking':
      return `bk:${payload.bookingId}`;
    case 'action':
      return `act:${payload.action}`;
    case 'confirmBooking':
      return `ok:${payload.draftKey}`;
    case 'confirmCancel':
      return `cx:${payload.bookingId}`;
    case 'reminder':
      return `rem:${REMINDER_CODES[payload.action]}:${payload.bookingId}`;
  }
}

/** The payload a button carried, or `null` for anything malformed. */
export function parse(raw: string): Payload | null {
  const colon = raw.indexOf(':');
  if (colon < 0 || raw.length > 64) return null;
  const kind = raw.slice(0, colon);
  const value = raw.slice(colon + 1);

  switch (kind) {
    case 'menu':
      return value === 'book' || value === 'mine'
        ? { type: 'menu', to: value }
        : null;
    case 'nav':
      return value === 'back' || value === 'home'
        ? { type: 'nav', to: value }
        : null;
    case 'svc':
      return ID.test(value) ? { type: 'service', serviceId: value } : null;
    case 'staff':
      if (value === ANY) return { type: 'staff', staffId: 'any' };
      // A literal `any` would mean "any barber" downstream: never an id.
      return ID.test(value) && value !== 'any'
        ? { type: 'staff', staffId: value }
        : null;
    case 'date':
      return isLocalDate(value) ? { type: 'date', date: value } : null;
    case 'slot': {
      const startAt = fromMinutes(value);
      return startAt ? { type: 'slot', startAt } : null;
    }
    case 'ok':
      return DRAFT_KEY.test(value)
        ? { type: 'confirmBooking', draftKey: value }
        : null;
    case 'cx':
      return ID.test(value)
        ? { type: 'confirmCancel', bookingId: value }
        : null;
    case 'bk':
      return ID.test(value) ? { type: 'booking', bookingId: value } : null;
    case 'rem': {
      const [code, bookingId = ''] = value.split(':', 2);
      const action = (Object.keys(REMINDER_CODES) as ReminderAction[]).find(
        (a) => REMINDER_CODES[a] === code,
      );
      return action && ID.test(bookingId) && value === `${code}:${bookingId}`
        ? { type: 'reminder', action, bookingId }
        : null;
    }
    case 'act':
      return value === 'cancel' || value === 'reschedule'
        ? { type: 'action', action: value }
        : null;
    default:
      return null;
  }
}
