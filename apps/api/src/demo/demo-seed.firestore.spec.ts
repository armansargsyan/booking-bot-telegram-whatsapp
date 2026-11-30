/**
 * seedDemo against the Firestore emulator. Skipped unless
 * FIRESTORE_EMULATOR_HOST is set; run with `npx nx test-firestore api`.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';
import { AvailabilityService } from '../availability/availability.service';
import { FirestoreBookingsRepository } from '../bookings/bookings.repository';
import { FirestoreBusinessRepository } from '../business/business.repository';
import { FirestoreDaysOffRepository } from '../business/days-off.repository';
import { FirestoreServicesRepository } from '../business/services.repository';
import { FirestoreStaffRepository } from '../business/staff.repository';
import { FirestoreWorkingHoursRepository } from '../business/working-hours.repository';
import { FixedClock } from '../common/clock';
import { paths } from '../firebase/firestore-paths';
import { buildDemoData, DEMO_BUSINESS_ID as B } from './demo-data';
import { seedDemo } from './demo-seed';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-booking-bot-test';
const NOW = new Date('2026-11-30T05:00:00Z');

describe.skipIf(!host)('seedDemo (emulator)', () => {
  let app: App;
  let db: Firestore;

  beforeAll(() => {
    app = initializeApp({ projectId: PROJECT }, 'demo-seed-spec');
    db = getFirestore(app);
  });
  afterAll(async () => {
    await deleteApp(app);
  });
  beforeEach(async () => {
    const wipe = await fetch(
      `http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
      { method: 'DELETE' },
    );
    expect(wipe.ok).toBe(true);
  });

  /** Every document path under the business, sorted. */
  async function snapshot(): Promise<string[]> {
    const out: string[] = [];
    const walk = async (ref: FirebaseFirestore.DocumentReference) => {
      const doc = await ref.get();
      if (doc.exists) out.push(`${ref.path} ${JSON.stringify(doc.data())}`);
      for (const col of await ref.listCollections()) {
        for (const child of await col.listDocuments()) await walk(child);
      }
    };
    await walk(db.doc(paths.business(B)));
    return out.sort();
  }

  it('writes the demo, and a second run resets to exactly the same state', async () => {
    expect(await seedDemo(db, NOW)).toEqual({
      services: 4,
      staff: 3,
      bookings: 6,
      customers: 2,
    });
    const first = await snapshot();

    // Visitors change things in between: a stray booking and a conversation.
    await db
      .collection(paths.bookings(B))
      .doc('visitor')
      .set({ status: 'confirmed' });
    await db
      .collection(paths.conversations(B))
      .doc('telegram_1')
      .set({ state: 'confirm' });

    await seedDemo(db, NOW);
    expect(await snapshot()).toEqual(first);
  });

  it('leaves other businesses alone', async () => {
    await db.doc(paths.business('other-shop')).set({ name: 'Other' });
    await seedDemo(db, NOW);
    expect((await db.doc(paths.business('other-shop')).get()).exists).toBe(
      true,
    );
  });

  it('the seeded data works with the real availability engine', async () => {
    await seedDemo(db, NOW);
    const availability = new AvailabilityService(
      new FirestoreBusinessRepository(db),
      new FirestoreServicesRepository(db),
      new FirestoreStaffRepository(db),
      new FirestoreWorkingHoursRepository(db),
      new FirestoreDaysOffRepository(db),
      new FirestoreBookingsRepository(db),
      new FixedClock(NOW),
    );
    const booked = buildDemoData(NOW).bookings.find(
      (b) => b.id === 'demo-upcoming-1',
    );
    if (!booked) throw new Error('missing demo booking');
    const slots = await availability.getSlots(B, {
      serviceId: 'haircut',
      staffId: 'aram',
      date: booked.date,
    });
    expect(slots.length).toBeGreaterThan(0);
    // The seeded booking's time is taken.
    expect(
      slots.some((s) => s.startAt.getTime() === booked.startAt.getTime()),
    ).toBe(false);
    const locks = await db.collection(paths.slotLocks(B)).get();
    expect(locks.size).toBe(
      buildDemoData(NOW).bookings.reduce((n, b) => n + b.slotLockIds.length, 0),
    );
  });

  it('fails loudly if a booking slipped in during the reset', async () => {
    const realBatch = db.batch.bind(db);
    const spy = vi.spyOn(db, 'batch').mockImplementation(() => {
      const batch = realBatch();
      const commit = batch.commit.bind(batch);
      batch.commit = async () => {
        const result = await commit();
        // A visitor books between the delete and the check.
        await db
          .collection(paths.bookings(B))
          .doc('visitor')
          .set({ status: 'confirmed' });
        return result;
      };
      return batch;
    });
    await expect(seedDemo(db, NOW)).rejects.toThrow(/written during the reset/);
    spy.mockRestore();
  });
});
