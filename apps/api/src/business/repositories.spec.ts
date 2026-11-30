/**
 * Repository logic that runs before Firestore is touched (validation, id
 * guarding), with a Firestore stub that fails the test if it's reached.
 * The Firestore behaviour itself is covered by *.firestore.spec.ts against
 * the emulator.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import {
  assertValidBusiness,
  FirestoreBusinessRepository,
} from './business.repository';
import { FirestoreDaysOffRepository } from './days-off.repository';
import {
  assertValidService,
  FirestoreServicesRepository,
} from './services.repository';
import { FirestoreStaffRepository } from './staff.repository';
import {
  emptyWeek,
  FirestoreWorkingHoursRepository,
} from './working-hours.repository';

const untouchable = () => {
  const fail = vi.fn(() => {
    throw new Error('Firestore should not be called');
  });
  return {
    db: {
      collection: fail,
      doc: fail,
      runTransaction: fail,
    } as unknown as Firestore,
    fail,
  };
};

describe('assertValidService', () => {
  it('accepts positive integer durations and non-negative integer prices', () => {
    expect(() =>
      assertValidService({ durationMin: 45, price: 5000 }),
    ).not.toThrow();
    expect(() => assertValidService({ price: 0 })).not.toThrow();
    expect(() => assertValidService({})).not.toThrow();
  });

  it('rejects bad durations and prices', () => {
    for (const bad of [0, -15, 12.5, Number.NaN]) {
      expect(() => assertValidService({ durationMin: bad })).toThrow(
        InvalidDataError,
      );
    }
    for (const bad of [-1, 99.9]) {
      expect(() => assertValidService({ price: bad })).toThrow(
        InvalidDataError,
      );
    }
  });
});

describe('validation before writes', () => {
  it('services: rejects an invalid service without touching Firestore', async () => {
    const { db, fail } = untouchable();
    const repo = new FirestoreServicesRepository(db);
    await expect(
      repo.create('fade-and-co', {
        name: 'Haircut',
        durationMin: 0,
        price: 5000,
        active: true,
        order: 1,
      }),
    ).rejects.toThrow(InvalidDataError);
    await expect(
      repo.update('fade-and-co', 's1', { price: -5 }),
    ).rejects.toThrow(InvalidDataError);
    await expect(repo.update('fade-and-co', 's1', {})).rejects.toThrow(
      InvalidDataError,
    );
    expect(fail).not.toHaveBeenCalled();
  });

  it('staff: rejects unsafe service ids', async () => {
    const { db, fail } = untouchable();
    const repo = new FirestoreStaffRepository(db);
    await expect(
      repo.create('fade-and-co', {
        name: 'Aram',
        serviceIds: ['ok', '../evil'],
        active: true,
        order: 1,
      }),
    ).rejects.toThrow(InvalidDataError);
    expect(fail).not.toHaveBeenCalled();
  });

  it('working hours: rejects invalid weekdays and intervals', async () => {
    const { db, fail } = untouchable();
    const repo = new FirestoreWorkingHoursRepository(db);
    await expect(
      repo.setDay('fade-and-co', 'st1', 8 as never, []),
    ).rejects.toThrow(InvalidDataError);
    await expect(
      repo.setDay('fade-and-co', 'st1', 1, [
        { start: '10:00', end: '15:00' },
        { start: '14:00', end: '20:00' },
      ]),
    ).rejects.toThrow(InvalidDataError);
    expect(fail).not.toHaveBeenCalled();
  });

  it('days off: rejects impossible dates', async () => {
    const { db, fail } = untouchable();
    const repo = new FirestoreDaysOffRepository(db);
    await expect(
      repo.add('fade-and-co', {
        date: '2026-02-30',
        staffId: null,
        reason: '',
      }),
    ).rejects.toThrow(InvalidDataError);
    await expect(
      repo.listBetween('fade-and-co', '2026-12-01', 'tomorrow'),
    ).rejects.toThrow(InvalidDataError);
    expect(fail).not.toHaveBeenCalled();
  });
});

describe('assertValidBusiness', () => {
  const business = {
    id: 'fade-and-co',
    name: 'Fade & Co Barbershop',
    timezone: 'Asia/Yerevan',
    currency: 'AMD',
    slotStepMin: 15,
    minLeadMin: 60,
    horizonDays: 14,
    address: '',
    phone: '',
  };

  it('accepts the demo business', () => {
    expect(() => assertValidBusiness(business)).not.toThrow();
    expect(() =>
      assertValidBusiness({ ...business, minLeadMin: 0 }),
    ).not.toThrow();
  });

  it('rejects settings the slot math cannot use', () => {
    for (const bad of [
      { name: '  ' },
      { timezone: 'Mars/Olympus' },
      { timezone: 'UTC+4' },
      { timezone: '+04:00' },
      { timezone: 'asia/yerevan' },
      { currency: 'dram' },
      { slotStepMin: 0 },
      { slotStepMin: 7.5 },
      { slotStepMin: 240 },
      { minLeadMin: -1 },
      { horizonDays: 0 },
      { horizonDays: 1000 },
    ]) {
      expect(
        () => assertValidBusiness({ ...business, ...bad }),
        JSON.stringify(bad),
      ).toThrow(InvalidDataError);
    }
  });

  it('save() validates before writing', async () => {
    const { db, fail } = untouchable();
    await expect(
      new FirestoreBusinessRepository(db).save({ ...business, slotStepMin: 0 }),
    ).rejects.toThrow(InvalidDataError);
    expect(fail).not.toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it('emptyWeek has seven days off', () => {
    expect(emptyWeek()).toEqual({
      1: [],
      2: [],
      3: [],
      4: [],
      5: [],
      6: [],
      7: [],
    });
  });
});
