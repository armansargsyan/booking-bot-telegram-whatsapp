/**
 * Value types of the booking domain, shared by the api and the admin.
 * Framework-free. The data model itself is in docs/PLAN.md.
 */

/** Chat channels a customer can book from. */
export const CHANNELS = ['telegram', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Where a booking was made: a chat channel, or by the owner in the admin. */
export const BOOKING_SOURCES = [...CHANNELS, 'admin'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const BOOKING_STATUSES = [
  'confirmed',
  'cancelled',
  'no_show',
  'done',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** A time of day in business-local time, `HH:mm` (24h). */
export type TimeOfDay = string;

/** A calendar date in business-local time, `YYYY-MM-DD`. */
export type LocalDate = string;

/** A half-open interval `[start, end)` within one business-local day. */
export interface TimeInterval {
  start: TimeOfDay;
  end: TimeOfDay;
}

/**
 * States of the chat state machine (docs/PLAN.md → Conversation state
 * machine). `idle` is the main menu.
 */
export const CONVERSATION_STATES = [
  'idle',
  'chooseService',
  'chooseStaff',
  'chooseDate',
  'chooseSlot',
  'confirm',
  'listBookings',
  'bookingActions',
  'confirmCancel',
] as const;
export type ConversationState = (typeof CONVERSATION_STATES)[number];

/** What the customer has picked so far in the current flow. */
export interface ConversationDraft {
  serviceId?: string;
  /** A staff id, or `'any'` to let the engine pick the barber. */
  staffId?: string;
  date?: LocalDate;
  /**
   * ISO instant of the chosen slot. A string on purpose: it mirrors the
   * `slot:<iso>` button payload and is re-validated before booking.
   */
  startAt?: string;
  /** Booking being rescheduled or acted on (reschedule / cancel flows). */
  bookingId?: string;
  rescheduleOf?: string;
}

export const isConversationState = (
  value: unknown,
): value is ConversationState =>
  CONVERSATION_STATES.includes(value as ConversationState);

export const isChannel = (value: unknown): value is Channel =>
  CHANNELS.includes(value as Channel);

export const isBookingStatus = (value: unknown): value is BookingStatus =>
  BOOKING_STATUSES.includes(value as BookingStatus);

export const isWeekday = (value: unknown): value is Weekday =>
  WEEKDAYS.includes(value as Weekday);

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isTimeOfDay = (value: unknown): value is TimeOfDay =>
  typeof value === 'string' && TIME_OF_DAY.test(value);

/** Minutes since midnight of a valid `HH:mm`. */
export function minutesOfDay(time: TimeOfDay): number {
  if (!isTimeOfDay(time)) throw new RangeError('expected HH:mm');
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date in `YYYY-MM-DD` form (rejects e.g. 2026-02-30). */
export function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== 'string') return false;
  const match = LOCAL_DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Working intervals for one day: each `start < end`, sorted, and not
 * overlapping (touching is fine: 10:00–14:00 + 14:00–20:00). An empty list is
 * a day off. `24:00` is not supported, so a day ends at 23:59 at the latest.
 */
export function isValidDayIntervals(
  intervals: readonly TimeInterval[],
): boolean {
  let previousEnd = -1;
  for (const { start, end } of intervals) {
    if (!isTimeOfDay(start) || !isTimeOfDay(end)) return false;
    const from = minutesOfDay(start);
    const to = minutesOfDay(end);
    if (from >= to || from < previousEnd) return false;
    previousEnd = to;
  }
  return true;
}

/**
 * Document id of a customer (and their conversation): one per chat, e.g.
 * `telegram_123456`. Telegram chat ids are numbers (negative for groups) and
 * WhatsApp ids are digits-only phone numbers (`wa_id`, no `+`). The alphabet
 * matches the api's `assertId`, so a key is always a valid document id.
 */
export function customerKey(channel: Channel, chatId: string): string {
  if (!isChannel(channel)) throw new RangeError('unknown channel');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(chatId)) {
    throw new RangeError('invalid chat id');
  }
  return `${channel}_${chatId}`;
}
