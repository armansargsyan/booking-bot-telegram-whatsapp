import type {
  BookingSource,
  BookingStatus,
  LocalDate,
} from '@booking-bot/shared';

/** `businesses/{businessId}/bookings/{bookingId}` */
export interface Booking {
  id: string;
  serviceId: string;
  staffId: string;
  /** `customers/{customerId}` id, e.g. `telegram_123456`. */
  customerId: string;
  /** Instants (stored as UTC Timestamps); `[startAt, endAt)`. */
  startAt: Date;
  endAt: Date;
  /** Business-local date of `startAt`, for per-day queries. */
  date: LocalDate;
  status: BookingStatus;
  source: BookingSource;
  /** The service price when booked, in the business currency. */
  priceSnapshot: number;
  reminderSentAt: Date | null;
  cancelledBy: 'customer' | 'owner' | null;
  createdAt: Date;
  updatedAt: Date;
}
