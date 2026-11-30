/**
 * Repositories against the Firestore emulator. Skipped unless
 * FIRESTORE_EMULATOR_HOST is set; run with `npx nx test-firestore api`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import {
  type Firestore,
  getFirestore,
  Timestamp,
} from 'firebase-admin/firestore';
import { FirestoreBookingsRepository } from '../bookings/bookings.repository';
import { FirestoreBusinessRepository } from '../business/business.repository';
import { FirestoreDaysOffRepository } from '../business/days-off.repository';
import { FirestoreServicesRepository } from '../business/services.repository';
import { FirestoreStaffRepository } from '../business/staff.repository';
import { FirestoreWorkingHoursRepository } from '../business/working-hours.repository';
import { EntityNotFoundError } from '../common/errors';
import {
  ConversationBusyError,
  FirestoreConversationRepository,
} from '../conversation/conversation.repository';
import { FirestoreCustomersRepository } from '../customers/customers.repository';
import { FirestoreProcessedUpdatesRepository } from '../webhooks/processed-updates.repository';
import { FirestoreWhatsAppMenusRepository } from '../whatsapp/whatsapp-menus.repository';
import { paths } from './firestore-paths';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-booking-bot-test';
const B = 'fade-and-co';

describe.skipIf(!host)('Firestore repositories (emulator)', () => {
  let app: App;
  let db: Firestore;

  beforeAll(() => {
    app = initializeApp({ projectId: PROJECT }, 'repositories-spec');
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
    expect(wipe.ok, 'emulator wipe').toBe(true);
  });

  it('business: saves and reads back; unknown is null', async () => {
    const repo = new FirestoreBusinessRepository(db);
    const business = {
      id: B,
      name: 'Fade & Co Barbershop',
      timezone: 'Asia/Yerevan',
      currency: 'AMD',
      slotStepMin: 15,
      minLeadMin: 60,
      horizonDays: 14,
      address: '1 Demo Street, Yerevan',
      phone: '+374 00 000000',
    };
    await repo.save(business);
    expect(await repo.get(B)).toEqual(business);
    expect(await repo.get('nope')).toBeNull();
  });

  it('services: create, list by order (active only by default), update', async () => {
    const repo = new FirestoreServicesRepository(db);
    const beard = await repo.create(B, {
      name: 'Beard trim',
      durationMin: 30,
      price: 4000,
      active: true,
      order: 2,
    });
    const cut = await repo.create(B, {
      name: 'Haircut',
      durationMin: 45,
      price: 6000,
      active: true,
      order: 1,
    });
    await repo.create(B, {
      name: 'Old service',
      durationMin: 30,
      price: 1000,
      active: false,
      order: 0,
    });

    expect((await repo.list(B)).map((s) => s.name)).toEqual([
      'Haircut',
      'Beard trim',
    ]);
    expect(await repo.list(B, { includeInactive: true })).toHaveLength(3);
    expect(await repo.get(B, cut.id)).toEqual(cut);

    await repo.update(B, beard.id, { price: 4500, name: undefined });
    expect(await repo.get(B, beard.id)).toEqual({ ...beard, price: 4500 });
    await expect(repo.update(B, 'missing', { price: 1 })).rejects.toThrow(
      EntityNotFoundError,
    );
  });

  it('staff: lists the active barbers who offer a service', async () => {
    const repo = new FirestoreStaffRepository(db);
    await repo.create(B, {
      name: 'Davit',
      serviceIds: ['cut', 'beard'],
      active: true,
      order: 2,
    });
    await repo.create(B, {
      name: 'Aram',
      serviceIds: ['cut'],
      active: true,
      order: 1,
    });
    await repo.create(B, {
      name: 'Gone',
      serviceIds: ['cut'],
      active: false,
      order: 0,
    });

    expect((await repo.listForService(B, 'cut')).map((s) => s.name)).toEqual([
      'Aram',
      'Davit',
    ]);
    expect((await repo.listForService(B, 'beard')).map((s) => s.name)).toEqual([
      'Davit',
    ]);
    expect(await repo.list(B)).toHaveLength(2);
  });

  it('working hours: unset days are days off; setDay replaces a day', async () => {
    const repo = new FirestoreWorkingHoursRepository(db);
    await repo.setDay(B, 'aram', 1, [
      { start: '10:00', end: '14:00' },
      { start: '15:00', end: '20:00' },
    ]);
    await repo.setDay(B, 'aram', 6, [{ start: '11:00', end: '18:00' }]);
    await repo.setDay(B, 'aram', 6, []);

    const week = await repo.getWeek(B, 'aram');
    expect(week[1]).toEqual([
      { start: '10:00', end: '14:00' },
      { start: '15:00', end: '20:00' },
    ]);
    expect(week[6]).toEqual([]);
    expect(week[7]).toEqual([]);
  });

  it('working hours: ignores malformed stored days', async () => {
    await db
      .collection(paths.workingHours(B, 'aram'))
      .doc('2')
      .set({ intervals: [{ start: '18:00', end: '10:00' }] });
    expect(
      (await new FirestoreWorkingHoursRepository(db).getWeek(B, 'aram'))[2],
    ).toEqual([]);
  });

  it('days off: lists an inclusive date range, sorted; remove deletes', async () => {
    const repo = new FirestoreDaysOffRepository(db);
    await repo.add(B, {
      date: '2026-12-31',
      staffId: null,
      reason: 'New Year',
    });
    const vacation = await repo.add(B, {
      date: '2026-12-05',
      staffId: 'aram',
      reason: '',
    });
    await repo.add(B, { date: '2027-01-10', staffId: null, reason: '' });

    const inRange = await repo.listBetween(B, '2026-12-05', '2026-12-31');
    expect(inRange.map((d) => d.date)).toEqual(['2026-12-05', '2026-12-31']);
    expect(inRange[0]).toEqual(vacation);

    // Adding the same day off again updates it instead of duplicating it.
    await repo.add(B, {
      date: '2026-12-05',
      staffId: 'aram',
      reason: ' Vacation ',
    });
    const again = await repo.listBetween(B, '2026-12-05', '2026-12-05');
    expect(again).toEqual([{ ...vacation, reason: 'Vacation' }]);

    await repo.remove(B, vacation.id);
    expect(await repo.listBetween(B, '2026-12-01', '2026-12-10')).toEqual([]);
  });

  it('bookings: date range and upcoming per customer', async () => {
    const at = (iso: string) => new Date(iso);
    const base = {
      serviceId: 'cut',
      source: 'telegram' as const,
      priceSnapshot: 6000,
      reminderSentAt: null,
      cancelledBy: null,
      createdAt: at('2026-11-30T08:00:00Z'),
      updatedAt: at('2026-11-30T08:00:00Z'),
    };
    const write = (id: string, fields: Record<string, unknown>) =>
      db
        .collection(paths.bookings(B))
        .doc(id)
        .set(
          Object.fromEntries(
            Object.entries({ ...base, ...fields }).map(([k, v]) => [
              k,
              v instanceof Date ? Timestamp.fromDate(v) : v,
            ]),
          ),
        );
    // 2026-12-01 in Yerevan (UTC+4): 10:00 local = 06:00Z.
    await write('b2', {
      staffId: 'aram',
      customerId: 'telegram_1',
      status: 'confirmed',
      date: '2026-12-01',
      startAt: at('2026-12-01T08:00:00Z'),
      endAt: at('2026-12-01T08:45:00Z'),
    });
    await write('b1', {
      staffId: 'aram',
      customerId: 'telegram_2',
      status: 'cancelled',
      date: '2026-12-01',
      startAt: at('2026-12-01T06:00:00Z'),
      endAt: at('2026-12-01T06:45:00Z'),
    });
    await write('b3', {
      staffId: 'davit',
      customerId: 'telegram_1',
      status: 'confirmed',
      date: '2026-12-02',
      startAt: at('2026-12-02T06:00:00Z'),
      endAt: at('2026-12-02T06:30:00Z'),
      reminderSentAt: at('2026-12-02T04:00:00Z'),
    });
    await write('b0', {
      staffId: 'aram',
      customerId: 'telegram_1',
      status: 'done',
      date: '2026-11-29',
      startAt: at('2026-11-29T06:00:00Z'),
      endAt: at('2026-11-29T06:45:00Z'),
    });

    const repo = new FirestoreBookingsRepository(db);
    expect(
      (await repo.listBetween(B, '2026-12-01', '2026-12-02')).map((b) => b.id),
    ).toEqual(['b1', 'b2', 'b3']);
    expect(
      (
        await repo.listUpcomingForCustomer(
          B,
          'telegram_1',
          at('2026-11-30T12:00:00Z'),
        )
      ).map((b) => b.id),
    ).toEqual(['b2', 'b3']);

    const b3 = await repo.get(B, 'b3');
    expect(b3?.startAt).toEqual(at('2026-12-02T06:00:00Z'));
    expect(b3?.reminderSentAt).toEqual(at('2026-12-02T04:00:00Z'));
    expect((await repo.get(B, 'b2'))?.reminderSentAt).toBeNull();
    expect(await repo.get(B, 'missing')).toBeNull();
  });

  it('customers: touch creates on first contact, then refreshes and keeps the phone', async () => {
    const repo = new FirestoreCustomersRepository(db);
    const first = new Date('2026-11-30T08:00:00Z');
    const later = new Date('2026-12-01T09:00:00Z');

    const created = await repo.touch(
      B,
      {
        channel: 'whatsapp',
        chatId: '37499000000',
        name: ' Anna ',
        language: 'hy',
        phone: '+37499000000',
      },
      first,
    );
    expect(created).toMatchObject({
      id: 'whatsapp_37499000000',
      name: 'Anna',
      phone: '+37499000000',
      createdAt: first,
      lastSeenAt: first,
    });

    const updated = await repo.touch(
      B,
      {
        channel: 'whatsapp',
        chatId: '37499000000',
        name: 'Anna P.',
        language: null,
      },
      later,
    );
    expect(updated).toMatchObject({
      name: 'Anna P.',
      phone: '+37499000000',
      language: 'hy',
      createdAt: first,
      lastSeenAt: later,
    });
    expect(await repo.get(B, 'whatsapp', '37499000000')).toEqual(updated);

    // A hidden profile name or junk language/phone never erases what we know.
    const blank = await repo.touch(
      B,
      {
        channel: 'whatsapp',
        chatId: '37499000000',
        name: '  ',
        language: 'English',
        phone: 'n/a',
      },
      later,
    );
    expect(blank).toMatchObject({
      name: 'Anna P.',
      language: 'hy',
      phone: '+37499000000',
    });

    const anonymous = await repo.touch(
      B,
      { channel: 'telegram', chatId: '42', name: '', language: null },
      first,
    );
    expect(anonymous.name).toBe('Customer');
    expect(await repo.get(B, 'telegram', '1')).toBeNull();
  });

  it('conversations: save and load per chat; expired or missing start idle', async () => {
    const repo = new FirestoreConversationRepository(db);
    const now = new Date('2026-11-30T05:00:00Z');
    const fresh = await repo.load(B, 'telegram', '1001', now);
    expect(fresh).toMatchObject({
      id: 'telegram_1001',
      state: 'idle',
      draft: {},
    });

    await repo.save(
      B,
      {
        ...fresh,
        state: 'chooseDate',
        draft: { serviceId: 'cut', staffId: 'any', date: undefined },
      },
      now,
    );
    const later = new Date(now.getTime() + 10 * 60_000);
    expect(await repo.load(B, 'telegram', '1001', later)).toMatchObject({
      state: 'chooseDate',
      draft: { serviceId: 'cut', staffId: 'any' },
      expiresAt: new Date('2026-11-30T05:30:00Z'),
    });

    const expired = new Date(now.getTime() + 31 * 60_000);
    expect((await repo.load(B, 'telegram', '1001', expired)).state).toBe(
      'idle',
    );
    // Another chat is separate.
    expect((await repo.load(B, 'whatsapp', '1001', later)).state).toBe('idle');
  });

  it('conversations: a save from a stale version is refused (compare-and-set)', async () => {
    const repo = new FirestoreConversationRepository(db);
    const now = new Date('2026-11-30T05:00:00Z');
    const loaded = await repo.load(B, 'telegram', '1001', now);
    const first = await repo.save(
      B,
      { ...loaded, state: 'chooseService' },
      now,
    );
    expect(first.version).toBe(loaded.version + 1);

    // A second handler that loaded the same version loses.
    await expect(
      repo.save(B, { ...loaded, state: 'listBookings' }, now),
    ).rejects.toThrow(ConversationBusyError);
    expect((await repo.load(B, 'telegram', '1001', now)).state).toBe(
      'chooseService',
    );

    // An expired conversation keeps the stored version, so the CAS still works.
    const expired = await repo.load(
      B,
      'telegram',
      '1001',
      new Date(now.getTime() + 31 * 60_000),
    );
    expect(expired).toMatchObject({ state: 'idle', version: first.version });
  });

  it('processed updates: the first claim wins, repeats are refused', async () => {
    const repo = new FirestoreProcessedUpdatesRepository(db);
    const now = new Date('2026-11-30T05:00:00Z');
    expect(await repo.claim(B, 'telegram_1', now)).toBe(true);
    expect(await repo.claim(B, 'telegram_1', now)).toBe(false);
    expect(await repo.claim(B, 'telegram_2', now)).toBe(true);
    const results = await Promise.all([
      repo.claim(B, 'telegram_3', now),
      repo.claim(B, 'telegram_3', now),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('processed updates: expire after the default 48h or the given TTL', async () => {
    const repo = new FirestoreProcessedUpdatesRepository(db);
    const now = new Date('2026-11-30T05:00:00Z');
    await repo.claim(B, 'telegram_9', now);
    await repo.claim(B, 'whatsapp_abc', now, 192);
    const expiry = async (id: string) =>
      (
        (await db.collection(paths.processedUpdates(B)).doc(id).get()).get(
          'expiresAt',
        ) as Timestamp
      ).toMillis();
    expect(await expiry('telegram_9')).toBe(now.getTime() + 48 * 3_600_000);
    expect(await expiry('whatsapp_abc')).toBe(now.getTime() + 192 * 3_600_000);
  });

  it('whatsapp menus: saves the latest paginated menu per chat with a TTL', async () => {
    const repo = new FirestoreWhatsAppMenusRepository(db);
    const now = new Date('2026-11-30T05:00:00Z');
    expect(await repo.get(B, '37499000000', now)).toBeNull();
    const menu = {
      key: 'AbCdEfGhIj',
      message: {
        text: 'Tue 1 Dec: which time?',
        options: [
          { id: 'slot:29400000', label: '10:00' },
          { id: 'nav:home', label: 'Main menu' },
        ],
      },
    };
    await repo.save(B, '37499000000', menu, now);
    expect(await repo.get(B, '37499000000', now)).toEqual(menu);
    const stored = await db
      .collection(paths.whatsappMenus(B))
      .doc('37499000000')
      .get();
    expect((stored.get('expiresAt') as Timestamp).toMillis()).toBe(
      now.getTime() + 24 * 3_600_000,
    );

    await repo.save(
      B,
      '37499000000',
      { key: 'ZZZZZZZZZZ', message: { text: 'x' } },
      now,
    );
    expect(await repo.get(B, '37499000000', now)).toEqual({
      key: 'ZZZZZZZZZZ',
      message: { text: 'x', options: [] },
    });
    // A malformed document reads as no menu; unsafe chat ids never become paths.
    await db.collection(paths.whatsappMenus(B)).doc('1').set({ key: 1 });
    expect(await repo.get(B, '1', now)).toBeNull();
    // Expired but not yet deleted by the TTL policy: no menu.
    expect(
      await repo.get(
        B,
        '37499000000',
        new Date(now.getTime() + 24 * 3_600_000),
      ),
    ).toBeNull();
    await expect(repo.get(B, '../x', now)).rejects.toThrow();
  });
});
