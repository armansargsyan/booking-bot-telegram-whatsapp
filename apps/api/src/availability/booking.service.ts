import { Inject, Injectable } from '@nestjs/common';
import type { BookingSource } from '@booking-bot/shared';
import {
  type DocumentReference,
  type Firestore,
  type Transaction,
  Timestamp,
} from 'firebase-admin/firestore';
import type { Booking } from '../bookings/booking.model';
import { bookingsCollection } from '../bookings/bookings.repository';
import type { Business } from '../business/business.models';
import { dayOffId } from '../business/days-off.repository';
import { Clock } from '../common/clock';
import {
  ConflictError,
  EntityNotFoundError,
  InvalidDataError,
  SlotUnavailableError,
} from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { assertId, paths } from '../firebase/firestore-paths';
import { AvailabilityService } from './availability.service';
import { localDateOf, type Slot } from './slots';
import { slotLockIds } from './slot-locks';

export interface BookRequest {
  serviceId: string;
  /** A staff id, or `'any'`. */
  staffId: string;
  startAt: Date;
  customerId: string;
  source: BookingSource;
  /** Test seam; defaults to the injected clock. */
  now?: Date;
}

export interface RescheduleRequest {
  startAt: Date;
  /** Another barber, `'any'`, or omit to keep the current one. */
  staffId?: string;
  /** Test seam; defaults to the injected clock. */
  now?: Date;
  /**
   * Set by chat flows: the booking must belong to this customer and must not
   * have started yet. Owners (admin) omit it.
   */
  customerId?: string;
}

/** Who cancels: a customer (by their customer id) or the owner. */
export type CancelActor =
  { by: 'customer'; customerId: string } | { by: 'owner' };

/**
 * "Any barber" picks a barber before the transaction; if a concurrent
 * booking takes that barber's slot, try again with fresh availability (which
 * now counts that booking) so another free barber can get it.
 */
const ANY_ATTEMPTS = 3;

/**
 * The only place bookings are written. Every change runs in a Firestore
 * transaction that re-checks, inside the transaction: the slot locks, the
 * barber's other bookings that day, days off and whether the barber still
 * offers the service. So two customers can never get the same time
 * (docs/PLAN.md → Availability).
 */
@Injectable()
export class BookingService {
  constructor(
    @Inject(FIRESTORE) private readonly db: Firestore,
    private readonly availability: AvailabilityService,
    private readonly clock: Clock,
  ) {}

  async book(businessId: string, request: BookRequest): Promise<Booking> {
    assertId(request.customerId);
    const now = request.now ?? this.clock.now();
    return this.retryAny(request.staffId, () =>
      this.bookOnce(businessId, request, now),
    );
  }

  async reschedule(
    businessId: string,
    bookingId: string,
    request: RescheduleRequest,
  ): Promise<Booking> {
    assertId(bookingId);
    if (request.customerId !== undefined) assertId(request.customerId);
    const now = request.now ?? this.clock.now();
    return this.retryAny(request.staffId, () =>
      this.rescheduleOnce(businessId, bookingId, request, now),
    );
  }

  /**
   * Cancels a confirmed booking and frees its time. A customer must say who
   * they are (ownership and "not started" are checked); the owner needn't.
   */
  cancel(
    businessId: string,
    bookingId: string,
    actor: CancelActor,
    options: { now?: Date } = {},
  ): Promise<Booking> {
    return this.close(businessId, bookingId, 'cancelled', actor.by, {
      ...options,
      customerId: actor.by === 'customer' ? actor.customerId : undefined,
    });
  }

  /**
   * Marks a confirmed booking as done or no-show (admin) and frees its time.
   * Only once the visit has started: a future visit can't have happened.
   */
  complete(
    businessId: string,
    bookingId: string,
    status: 'done' | 'no_show',
    options: { now?: Date } = {},
  ): Promise<Booking> {
    return this.close(businessId, bookingId, status, null, options);
  }

  /**
   * Claims a booking's reminder before it is sent (docs/PLAN.md → Reminders):
   * in a transaction, sets `reminderSentAt = now` if the booking is still
   * confirmed, unreminded, starting in `(after, until]` and last booked or
   * moved (`updatedAt`) at least `leadMin` before its start (else the
   * customer just got a confirmation). Returns the
   * claimed booking, or `null` if it no longer qualifies (another run got
   * it, it was cancelled or moved). So overlapping runs and retries never
   * send twice. Contention → ConflictError (nothing claimed).
   */
  async claimReminder(
    businessId: string,
    bookingId: string,
    window: { after: Date; until: Date; leadMin: number },
    options: { now?: Date } = {},
  ): Promise<Booking | null> {
    assertId(bookingId);
    const now = options.now ?? this.clock.now();
    const ref = bookingsCollection(this.db, businessId).doc(bookingId);
    return this.transaction(
      async (tx) => {
        const booking = (await tx.get(ref)).data();
        if (
          !booking ||
          booking.status !== 'confirmed' ||
          booking.reminderSentAt !== null ||
          booking.startAt <= window.after ||
          booking.startAt > window.until ||
          booking.updatedAt.getTime() >
            booking.startAt.getTime() - window.leadMin * 60_000
        ) {
          return null;
        }
        tx.update(ref, { reminderSentAt: Timestamp.fromDate(now) });
        return { ...booking, reminderSentAt: now };
      },
      () => new ConflictError(),
    );
  }

  /**
   * Undoes `claimReminder` after a failed send, so a later run can retry.
   * Only clears the claim made at `claimedAt`: if the booking was moved
   * (which resets the reminder) or claimed again since, it is left alone.
   */
  async releaseReminder(
    businessId: string,
    bookingId: string,
    claimedAt: Date,
  ): Promise<void> {
    assertId(bookingId);
    const ref = bookingsCollection(this.db, businessId).doc(bookingId);
    await this.transaction(
      async (tx) => {
        const booking = (await tx.get(ref)).data();
        if (booking?.reminderSentAt?.getTime() === claimedAt.getTime()) {
          tx.update(ref, { reminderSentAt: null });
        }
      },
      () => new ConflictError(),
    );
  }

  private async bookOnce(
    businessId: string,
    request: BookRequest,
    now: Date,
  ): Promise<Booking> {
    const { business, service, slot } = await this.findSlot(
      businessId,
      request.serviceId,
      request.staffId,
      request.startAt,
      now,
    );
    const ref = bookingsCollection(this.db, businessId).doc();
    const lockIds = slotLockIds(
      slot.staffId,
      slot.startAt,
      slot.endAt,
      business.slotStepMin,
    );
    const booking: Booking = {
      id: ref.id,
      serviceId: service.id,
      staffId: slot.staffId,
      customerId: request.customerId,
      startAt: slot.startAt,
      endAt: slot.endAt,
      date: localDateOf(slot.startAt, business.timezone),
      status: 'confirmed',
      source: request.source,
      priceSnapshot: service.price,
      reminderSentAt: null,
      slotLockIds: lockIds,
      cancelledBy: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.transaction(
      async (tx) => {
        await this.assertBookable(tx, business, booking, lockIds);
        tx.create(ref, booking);
        this.writeLocks(tx, businessId, booking, lockIds, []);
      },
      () => new ConflictError(),
    );
    return booking;
  }

  private async rescheduleOnce(
    businessId: string,
    bookingId: string,
    request: RescheduleRequest,
    now: Date,
  ): Promise<Booking> {
    const ref = bookingsCollection(this.db, businessId).doc(bookingId);
    const current = this.assertChangeable(
      (await ref.get()).data(),
      bookingId,
      request.customerId,
      now,
    );
    const staffId = request.staffId ?? current.staffId;
    if (
      staffId === current.staffId &&
      request.startAt.getTime() === current.startAt.getTime()
    ) {
      return current; // Nothing to move; keep the reminder state as is.
    }

    const { business, slot } = await this.findSlot(
      businessId,
      current.serviceId,
      staffId,
      request.startAt,
      now,
      bookingId,
    );
    const lockIds = slotLockIds(
      slot.staffId,
      slot.startAt,
      slot.endAt,
      business.slotStepMin,
    );

    return this.transaction(
      async (tx) => {
        const fresh = this.assertChangeable(
          (await tx.get(ref)).data(),
          bookingId,
          request.customerId,
          now,
        );
        // Someone (e.g. the owner) moved it after we read it: start over.
        if (
          fresh.staffId !== current.staffId ||
          fresh.startAt.getTime() !== current.startAt.getTime() ||
          fresh.serviceId !== current.serviceId
        ) {
          throw new ConflictError('the booking changed meanwhile');
        }
        const timeChanged = slot.startAt.getTime() !== fresh.startAt.getTime();
        const moved: Booking = {
          ...fresh,
          staffId: slot.staffId,
          startAt: slot.startAt,
          endAt: slot.endAt,
          date: localDateOf(slot.startAt, business.timezone),
          // A new time gets a new reminder; only a barber change keeps it.
          reminderSentAt: timeChanged ? null : fresh.reminderSentAt,
          slotLockIds: lockIds,
          updatedAt: now,
        };
        await this.assertBookable(tx, business, moved, lockIds);
        tx.set(ref, moved);
        this.writeLocks(tx, businessId, moved, lockIds, fresh.slotLockIds);
        return moved;
      },
      () => new ConflictError(),
    );
  }

  private async close(
    businessId: string,
    bookingId: string,
    status: 'cancelled' | 'done' | 'no_show',
    cancelledBy: 'customer' | 'owner' | null,
    options: { customerId?: string; now?: Date },
  ): Promise<Booking> {
    assertId(bookingId);
    if (options.customerId !== undefined) assertId(options.customerId);
    const now = options.now ?? this.clock.now();
    const ref = bookingsCollection(this.db, businessId).doc(bookingId);
    return this.transaction(
      async (tx) => {
        const booking = this.assertChangeable(
          (await tx.get(ref)).data(),
          bookingId,
          options.customerId,
          now,
        );
        if (status !== 'cancelled' && booking.startAt > now) {
          throw new InvalidDataError('booking has not started yet');
        }
        const closed: Booking = {
          ...booking,
          status,
          cancelledBy,
          slotLockIds: [],
          updatedAt: now,
        };
        tx.set(ref, closed);
        for (const id of booking.slotLockIds) {
          tx.delete(this.lockRef(businessId, id));
        }
        return closed;
      },
      () => new ConflictError(),
    );
  }

  /**
   * The booking exists, belongs to `customerId` (when given), is confirmed,
   * and — for customers — hasn't started yet: a stale "Cancel" button after
   * the visit must not turn a no-show into a cancellation.
   */
  private assertChangeable(
    booking: Booking | undefined,
    bookingId: string,
    customerId: string | undefined,
    now: Date,
  ): Booking {
    if (
      !booking ||
      (customerId !== undefined && booking.customerId !== customerId)
    ) {
      throw new EntityNotFoundError('booking', bookingId);
    }
    if (booking.status !== 'confirmed') {
      throw new InvalidDataError(`booking is already ${booking.status}`);
    }
    if (customerId !== undefined && booking.startAt <= now) {
      throw new InvalidDataError('booking has already started');
    }
    return booking;
  }

  /** The slot at `startAt` in the current availability, or SlotUnavailableError. */
  private async findSlot(
    businessId: string,
    serviceId: string,
    staffId: string,
    startAt: Date,
    now: Date,
    ignoreBookingId?: string,
  ): Promise<{
    business: Business;
    service: { id: string; price: number };
    slot: Slot;
  }> {
    const found = await this.availability.findSlotAt(businessId, {
      serviceId,
      staffId,
      startAt,
      now,
      ignoreBookingId,
    });
    if (!found.slot) throw new SlotUnavailableError('not_available');
    return { ...found, slot: found.slot };
  }

  /** For `'any'`, retries a lost race with fresh availability. */
  private async retryAny<T>(
    staffId: string | undefined,
    attempt: () => Promise<T>,
  ): Promise<T> {
    for (let n = 1; ; n++) {
      try {
        return await attempt();
      } catch (error) {
        // Lost to a concurrent booking, or contention: fresh availability may
        // offer another barber.
        const lostRace =
          (error instanceof SlotUnavailableError && error.reason === 'taken') ||
          error instanceof ConflictError;
        if (staffId !== 'any' || !lostRace || n >= ANY_ATTEMPTS) throw error;
      }
    }
  }

  /**
   * `runTransaction`, with contention that outlasts its retries turned into
   * `ConflictError` ("try again"), not a provider error. It isn't `taken`: the
   * conflict may have been on another document (an owner editing the barber),
   * so the slot may still be free. Real lock/overlap hits stay `taken`.
   */
  private async transaction<T>(
    body: (tx: Transaction) => Promise<T>,
    onContention: () => Error,
  ): Promise<T> {
    try {
      return await this.db.runTransaction(body);
    } catch (error) {
      if (isContention(error)) throw onContention();
      throw error;
    }
  }

  /**
   * Inside the transaction (all reads before any write, as Firestore
   * requires): the slot locks the booking needs, the days off that would
   * close that day, the barber, and the barber's bookings that day. A lock
   * held by another booking or an overlapping confirmed booking → `taken`;
   * a day off or a barber who no longer offers the service → `not_available`.
   * (Working hours are not re-read: an hours change racing a booking can
   * still let that one booking through; the owner sees it in the calendar.)
   */
  private async assertBookable(
    tx: Transaction,
    business: Business,
    booking: Booking,
    lockIds: string[],
  ): Promise<void> {
    const businessId = business.id;
    const daysOff = this.db.collection(paths.daysOff(businessId));
    const [staff, closed, staffOff, ...locks] = await tx.getAll(
      this.db.collection(paths.staff(businessId)).doc(booking.staffId),
      daysOff.doc(dayOffId(booking.date, null)),
      daysOff.doc(dayOffId(booking.date, booking.staffId)),
      ...lockIds.map((id) => this.lockRef(businessId, id)),
    );
    const sameDay = await tx.get(
      bookingsCollection(this.db, businessId)
        .where('staffId', '==', booking.staffId)
        .where('date', '==', booking.date),
    );

    const serviceIds: unknown = staff.get('serviceIds');
    if (
      !staff.exists ||
      staff.get('active') !== true ||
      !Array.isArray(serviceIds) ||
      !serviceIds.includes(booking.serviceId) ||
      closed.exists ||
      staffOff.exists
    ) {
      throw new SlotUnavailableError('not_available');
    }
    if (
      locks.some((lock) => lock.exists && lock.get('bookingId') !== booking.id)
    ) {
      throw new SlotUnavailableError('taken');
    }
    const clash = sameDay.docs
      .map((doc) => doc.data())
      .some(
        (other) =>
          other.id !== booking.id &&
          other.status === 'confirmed' &&
          other.startAt < booking.endAt &&
          booking.startAt < other.endAt,
      );
    if (clash) throw new SlotUnavailableError('taken');
  }

  private writeLocks(
    tx: Transaction,
    businessId: string,
    booking: Booking,
    lockIds: string[],
    previous: string[],
  ): void {
    for (const id of previous) {
      if (!lockIds.includes(id)) tx.delete(this.lockRef(businessId, id));
    }
    for (const id of lockIds) {
      tx.set(this.lockRef(businessId, id), {
        bookingId: booking.id,
        staffId: booking.staffId,
        startAt: Timestamp.fromDate(booking.startAt),
      });
    }
  }

  private lockRef(businessId: string, id: string): DocumentReference {
    return this.db.collection(paths.slotLocks(businessId)).doc(id);
  }
}

/** The INVALID_ARGUMENT messages for a transaction that was invalidated or expired. */
const INVALIDATED_TRANSACTION =
  /transaction (is not valid|is invalid|is no longer valid|has expired|expired)/i;

/**
 * A transaction that failed because of contention, so nothing was written:
 * gRPC ABORTED (10) once the SDK's own retries run out, or INVALID_ARGUMENT
 * (3) saying the transaction was invalidated or expired, which Firestore (and
 * its emulator under lock contention) returns for a waiting transaction. Any
 * other INVALID_ARGUMENT is a real bug and passes through.
 */
function isContention(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    code === 10 ||
    (code === 3 &&
      typeof message === 'string' &&
      INVALIDATED_TRANSACTION.test(message))
  );
}
