/**
 * The admin REST API's input limits, mirrored from the zod schemas in
 * `libs/shared/src/lib/admin.ts` so the forms can check them before sending.
 * The admin imports only types from `@booking-bot/shared` (a value import
 * pulls zod into the bundle); `admin-limits.spec.ts` checks these numbers
 * against the real schemas, so the two can't drift apart silently.
 */
export const ADMIN_LIMITS = {
  /** Service and barber names, after trimming. */
  nameMax: 60,
  durationMin: 5,
  durationMax: 480,
  priceMax: 10_000_000,
  orderMax: 1000,
  staffServicesMax: 50,
  /** Working intervals per weekday. */
  intervalsMax: 6,
  dayOffReasonMax: 200,
  /** The longest date range one list request may ask for. */
  rangeDays: 62,
} as const;

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

/** `HH:mm`, 24h: the api's time-of-day format. */
export function isTimeOfDay(value: string): boolean {
  return TIME_OF_DAY.test(value);
}

/** Minutes since midnight of a valid `HH:mm`. */
export function minutesOfDay(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
