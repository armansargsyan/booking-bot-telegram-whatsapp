/**
 * The daily model-call counter against the Firestore emulator. Skipped
 * unless FIRESTORE_EMULATOR_HOST is set; run with `npx nx test-firestore api`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import {
  type Firestore,
  getFirestore,
  Timestamp,
} from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import { paths } from '../firebase/firestore-paths';
import {
  AI_USAGE_TTL_DAYS,
  FirestoreAiUsageRepository,
} from './ai-usage.repository';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-booking-bot-test';
const B = 'fade-and-co';
const ANNA = 'telegram_9000000000001';
const NOW = new Date('2026-11-30T05:00:00Z'); // Mon 09:00 in Yerevan
const RACE_TIMEOUT_MS = 30_000;

describe.skipIf(!host)('FirestoreAiUsageRepository (emulator)', () => {
  let app: App;
  let db: Firestore;
  let usage: FirestoreAiUsageRepository;

  beforeAll(() => {
    app = initializeApp({ projectId: PROJECT }, 'ai-usage-spec');
    db = getFirestore(app);
    usage = new FirestoreAiUsageRepository(db);
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  beforeEach(async () => {
    const wipe = await fetch(
      `http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
      { method: 'DELETE' },
    );
    expect(wipe.ok, 'emulator wipe').toBe(true);
  });

  const doc = (id: string) => db.collection(paths.aiUsage(B)).doc(id).get();

  it('counts up to the limit, then refuses without writing', async () => {
    const results = [];
    for (let i = 0; i < 3; i++) {
      results.push(await usage.tryConsume(B, ANNA, '2026-11-30', 3, NOW));
    }
    expect(results).toEqual([true, true, true]);
    const full = await doc(`${ANNA}_2026-11-30`);
    expect(full.get('count')).toBe(3);
    expect((full.get('updatedAt') as Timestamp).toDate()).toEqual(NOW);

    expect(await usage.tryConsume(B, ANNA, '2026-11-30', 3, NOW)).toBe(false);
    const after = await doc(`${ANNA}_2026-11-30`);
    expect(after.get('count')).toBe(3);
    expect(after.updateTime?.isEqual(full.updateTime as Timestamp)).toBe(true);
  });

  it('stores the TTL field a few days after the last call', async () => {
    await usage.tryConsume(B, ANNA, '2026-11-30', 15, NOW);
    const later = new Date(NOW.getTime() + 3_600_000);
    await usage.tryConsume(B, ANNA, '2026-11-30', 15, later);

    const stored = await doc(`${ANNA}_2026-11-30`);
    expect(stored.get('expiresAt')).toBeInstanceOf(Timestamp);
    expect((stored.get('expiresAt') as Timestamp).toMillis()).toBe(
      later.getTime() + AI_USAGE_TTL_DAYS * 86_400_000,
    );
    expect(Object.keys(stored.data() ?? {}).sort()).toEqual([
      'count',
      'expiresAt',
      'updatedAt',
    ]);
  });

  it('keeps separate counts per day and per customer', async () => {
    expect(await usage.tryConsume(B, ANNA, '2026-11-30', 1, NOW)).toBe(true);
    expect(await usage.tryConsume(B, ANNA, '2026-11-30', 1, NOW)).toBe(false);
    expect(await usage.tryConsume(B, ANNA, '2026-12-01', 1, NOW)).toBe(true);
    expect(
      await usage.tryConsume(B, 'whatsapp_37499000000', '2026-11-30', 1, NOW),
    ).toBe(true);
  });

  it.each([['lots'], [-100], [1.5]])(
    'treats an unreadable count (%s) as used up',
    async (count) => {
      await db
        .collection(paths.aiUsage(B))
        .doc(`${ANNA}_2026-11-30`)
        .set({ count });
      expect(await usage.tryConsume(B, ANNA, '2026-11-30', 15, NOW)).toBe(
        false,
      );
    },
  );

  it('rejects ids and days that would leave the collection', async () => {
    await expect(
      usage.tryConsume(B, '../x', '2026-11-30', 15, NOW),
    ).rejects.toThrow(InvalidDataError);
    await expect(
      usage.tryConsume(B, ANNA, '2026-11-30/x', 15, NOW),
    ).rejects.toThrow(InvalidDataError);
  });

  it(
    '20 concurrent claims with a limit of 15: never more than 15 succeed',
    async () => {
      const attempts = await Promise.allSettled(
        Array.from({ length: 20 }, () =>
          usage.tryConsume(B, ANNA, '2026-11-30', 15, NOW),
        ),
      );
      const won = attempts.filter(
        (a) => a.status === 'fulfilled' && a.value,
      ).length;
      const failed = attempts.filter((a) => a.status === 'rejected');
      // Contention that outlasts the SDK's retries is ABORTED (gRPC 10); the
      // quota treats it as "unavailable" (fail closed).
      for (const loss of failed) {
        expect((loss as PromiseRejectedResult).reason).toMatchObject({
          code: 10,
        });
      }
      // All 15 slots are taken unless contention aborted some claims.
      if (failed.length === 0) expect(won).toBe(15);
      else expect(won).toBeLessThanOrEqual(15);
      expect((await doc(`${ANNA}_2026-11-30`)).get('count')).toBe(won);
    },
    RACE_TIMEOUT_MS,
  );
});
