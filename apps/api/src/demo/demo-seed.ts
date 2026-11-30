import type { Firestore } from 'firebase-admin/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { businessConverter } from '../business/business.repository';
import { dayOffConverter } from '../business/days-off.repository';
import { serviceConverter } from '../business/services.repository';
import { staffConverter } from '../business/staff.repository';
import { bookingConverter } from '../bookings/bookings.repository';
import { customerConverter } from '../customers/customers.repository';
import { paths } from '../firebase/firestore-paths';
import { buildDemoData, DEMO_BUSINESS_ID } from './demo-data';

export interface SeedResult {
  services: number;
  staff: number;
  bookings: number;
  customers: number;
}

/**
 * Resets the demo business: deletes `businesses/fade-and-co` and everything
 * under it (bookings, locks, customers, conversations…), then writes the demo
 * data. Running it twice gives the same state (relative to `now`). Touches
 * nothing outside that one business document tree.
 */
export async function seedDemo(db: Firestore, now: Date): Promise<SeedResult> {
  const data = buildDemoData(now);
  const id = DEMO_BUSINESS_ID;
  await db.recursiveDelete(db.doc(paths.business(id)));

  const batch = db.batch();
  batch.set(
    db.doc(paths.business(id)).withConverter(businessConverter),
    data.business,
  );
  for (const service of data.services) {
    batch.set(
      db
        .collection(paths.services(id))
        .doc(service.id)
        .withConverter(serviceConverter),
      service,
    );
  }
  for (const member of data.staff) {
    batch.set(
      db
        .collection(paths.staff(id))
        .doc(member.id)
        .withConverter(staffConverter),
      member,
    );
    const week = data.hours.get(member.id);
    for (const [weekday, intervals] of Object.entries(week ?? {})) {
      batch.set(db.collection(paths.workingHours(id, member.id)).doc(weekday), {
        weekday: Number(weekday),
        intervals,
      });
    }
  }
  for (const dayOff of data.daysOff) {
    batch.set(
      db
        .collection(paths.daysOff(id))
        .doc(dayOff.id)
        .withConverter(dayOffConverter),
      dayOff,
    );
  }
  for (const customer of data.customers) {
    batch.set(
      db
        .collection(paths.customers(id))
        .doc(customer.id)
        .withConverter(customerConverter),
      customer,
    );
  }
  for (const booking of data.bookings) {
    batch.set(
      db
        .collection(paths.bookings(id))
        .doc(booking.id)
        .withConverter(bookingConverter),
      booking,
    );
    for (const lockId of booking.slotLockIds) {
      batch.set(db.collection(paths.slotLocks(id)).doc(lockId), {
        bookingId: booking.id,
        staffId: booking.staffId,
        startAt: Timestamp.fromDate(booking.startAt),
      });
    }
  }
  await batch.commit();
  await assertNothingElse(db, data);

  return {
    services: data.services.length,
    staff: data.staff.length,
    bookings: data.bookings.length,
    customers: data.customers.length,
  };
}

/**
 * The reset isn't atomic (delete, then write): a booking made through the bot
 * in between would survive it, overlapping a demo booking. Run the seed while
 * the bot is idle; this check fails loudly if anything slipped in anyway.
 */
async function assertNothingElse(
  db: Firestore,
  data: ReturnType<typeof buildDemoData>,
): Promise<void> {
  const id = DEMO_BUSINESS_ID;
  const [bookings, locks] = await Promise.all([
    db.collection(paths.bookings(id)).listDocuments(),
    db.collection(paths.slotLocks(id)).listDocuments(),
  ]);
  const expectedBookings = new Set(data.bookings.map((b) => b.id));
  const expectedLocks = new Set(data.bookings.flatMap((b) => b.slotLockIds));
  const strays = [
    ...bookings.filter((ref) => !expectedBookings.has(ref.id)),
    ...locks.filter((ref) => !expectedLocks.has(ref.id)),
  ];
  if (strays.length > 0) {
    throw new Error(
      `${strays.length} document(s) were written during the reset (the bot was in use); run the seed again`,
    );
  }
}
