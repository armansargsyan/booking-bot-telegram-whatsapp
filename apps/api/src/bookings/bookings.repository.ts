import { Inject, Injectable } from '@nestjs/common';
import { isLocalDate, type LocalDate } from '@booking-bot/shared';
import { type Firestore, Timestamp } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import {
  modelConverter,
  toDate,
  toDateOrNull,
} from '../firebase/firestore-converters';
import { assertId, paths } from '../firebase/firestore-paths';
import type { Booking } from './booking.model';

export const bookingConverter = modelConverter<Booking>((data) => ({
  serviceId: data['serviceId'],
  staffId: data['staffId'],
  customerId: data['customerId'],
  startAt: toDate(data['startAt']),
  endAt: toDate(data['endAt']),
  date: data['date'],
  status: data['status'],
  source: data['source'],
  priceSnapshot: data['priceSnapshot'],
  reminderSentAt: toDateOrNull(data['reminderSentAt']),
  slotLockIds: data['slotLockIds'] ?? [],
  cancelledBy: data['cancelledBy'] ?? null,
  createdAt: toDate(data['createdAt']),
  updatedAt: toDate(data['updatedAt']),
}));

/** The bookings collection with its converter, for transactions (#5). */
export const bookingsCollection = (db: Firestore, businessId: string) =>
  db.collection(paths.bookings(businessId)).withConverter(bookingConverter);

/**
 * Read side of bookings. Creating, cancelling and rescheduling happen only in
 * the booking service's Firestore transactions, which re-check availability
 * and maintain the slot locks (docs/PLAN.md → Availability).
 */
export abstract class BookingsRepository {
  abstract get(businessId: string, bookingId: string): Promise<Booking | null>;
  /** All bookings with `from <= date <= to`, by date then start (admin calendar). */
  abstract listBetween(
    businessId: string,
    from: LocalDate,
    to: LocalDate,
  ): Promise<Booking[]>;
  /** A customer's confirmed bookings that start at or after `now`, soonest first. */
  abstract listUpcomingForCustomer(
    businessId: string,
    customerId: string,
    now: Date,
  ): Promise<Booking[]>;
  /**
   * Confirmed bookings without a reminder yet that start in `(after, until]`,
   * soonest first (the reminders run; index: status, reminderSentAt, startAt).
   */
  abstract listDueReminders(
    businessId: string,
    after: Date,
    until: Date,
  ): Promise<Booking[]>;
}

@Injectable()
export class FirestoreBookingsRepository extends BookingsRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async get(businessId: string, bookingId: string): Promise<Booking | null> {
    const snapshot = await bookingsCollection(this.db, businessId)
      .doc(assertId(bookingId))
      .get();
    return snapshot.data() ?? null;
  }

  async listBetween(
    businessId: string,
    from: LocalDate,
    to: LocalDate,
  ): Promise<Booking[]> {
    assertDate(from);
    assertDate(to);
    const result = await bookingsCollection(this.db, businessId)
      .where('date', '>=', from)
      .where('date', '<=', to)
      .orderBy('date')
      .orderBy('startAt')
      .get();
    return result.docs.map((doc) => doc.data());
  }

  async listUpcomingForCustomer(
    businessId: string,
    customerId: string,
    now: Date,
  ): Promise<Booking[]> {
    const result = await bookingsCollection(this.db, businessId)
      .where('customerId', '==', assertId(customerId))
      .where('status', '==', 'confirmed')
      .where('startAt', '>=', Timestamp.fromDate(now))
      .orderBy('startAt')
      .get();
    return result.docs.map((doc) => doc.data());
  }

  async listDueReminders(
    businessId: string,
    after: Date,
    until: Date,
  ): Promise<Booking[]> {
    const result = await bookingsCollection(this.db, businessId)
      .where('status', '==', 'confirmed')
      .where('reminderSentAt', '==', null)
      .where('startAt', '>', Timestamp.fromDate(after))
      .where('startAt', '<=', Timestamp.fromDate(until))
      .orderBy('startAt')
      .get();
    return result.docs.map((doc) => doc.data());
  }
}

function assertDate(date: LocalDate): void {
  if (!isLocalDate(date)) throw new InvalidDataError('date must be YYYY-MM-DD');
}
