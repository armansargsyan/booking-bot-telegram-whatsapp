/** Human-readable dates, times and prices in the business time zone. */
import type { LocalDate } from '@booking-bot/shared';
import { DateTime } from 'luxon';

/** `Tue 1 Dec` */
export function formatDate(date: LocalDate, timezone: string): string {
  return DateTime.fromISO(date, { zone: timezone })
    .setLocale('en-GB')
    .toFormat('ccc d LLL');
}

/** `10:00` (24h, local) */
export function formatTime(instant: Date, timezone: string): string {
  return DateTime.fromJSDate(instant, { zone: timezone }).toFormat('HH:mm');
}

/** `Tue 1 Dec, 10:00` */
export function formatDateTime(instant: Date, timezone: string): string {
  const local = DateTime.fromJSDate(instant, { zone: timezone }).setLocale(
    'en-GB',
  );
  return local.toFormat('ccc d LLL, HH:mm');
}

/** `6,000 AMD` */
export function formatPrice(amount: number, currency: string): string {
  return `${amount.toLocaleString('en-US')} ${currency}`;
}
