/**
 * BookingService paths that don't need Firestore: id guarding, the mapping of
 * transaction contention (gRPC ABORTED) to typed errors, and "any" retries.
 * Real transactions are covered by booking.service.firestore.spec.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { FixedClock } from '../common/clock';
import {
  ConflictError,
  InvalidDataError,
  SlotUnavailableError,
} from '../common/errors';
import type { AvailabilityService } from './availability.service';
import { BookingService } from './booking.service';

const NOW = new Date('2026-11-30T05:00:00Z');
const startAt = new Date('2026-12-01T06:00:00Z');
const aborted = Object.assign(new Error('10 ABORTED: too much contention'), {
  code: 10,
});

function setup(runTransaction: () => Promise<unknown>) {
  const doc = vi.fn(() => ({ id: 'new-booking', get: vi.fn() }));
  const collection = vi.fn(() => ({ doc, withConverter: () => ({ doc }) }));
  const db = {
    collection,
    runTransaction: vi.fn(runTransaction),
  } as unknown as Firestore;
  const findSlotAt = vi.fn(async () => ({
    business: {
      id: 'fade-and-co',
      name: 'Fade & Co',
      timezone: 'Asia/Yerevan',
      currency: 'AMD',
      slotStepMin: 15,
      minLeadMin: 60,
      horizonDays: 14,
      address: '',
      phone: '',
    },
    service: {
      id: 'cut',
      name: 'Haircut',
      durationMin: 45,
      price: 6000,
      active: true,
      order: 1,
    },
    slots: [],
    slot: { startAt, endAt: new Date('2026-12-01T06:45:00Z'), staffId: 'aram' },
  }));
  const availability = { findSlotAt } as unknown as AvailabilityService;
  return {
    service: new BookingService(db, availability, new FixedClock(NOW)),
    db,
    findSlotAt,
  };
}

const request = {
  serviceId: 'cut',
  staffId: 'aram',
  startAt,
  customerId: 'telegram_1',
  source: 'telegram' as const,
};

describe('BookingService (no Firestore)', () => {
  it('rejects unsafe ids before reading anything', async () => {
    const { service, db } = setup(async () => undefined);
    await expect(
      service.cancel('fade-and-co', 'a/b', { by: 'owner' }),
    ).rejects.toThrow(InvalidDataError);
    await expect(
      service.reschedule('fade-and-co', '../x', { startAt }),
    ).rejects.toThrow(InvalidDataError);
    await expect(
      service.book('fade-and-co', { ...request, customerId: 'telegram/1' }),
    ).rejects.toThrow(InvalidDataError);
    expect(db.runTransaction).not.toHaveBeenCalled();
  });

  it('maps exhausted contention to typed errors', async () => {
    const { service } = setup(async () => {
      throw aborted;
    });
    await expect(service.book('fade-and-co', request)).rejects.toThrow(
      ConflictError,
    );
    await expect(
      service.cancel('fade-and-co', 'b1', { by: 'owner' }),
    ).rejects.toThrow(ConflictError);
  });

  it('treats an invalidated or expired transaction as contention too', async () => {
    const expired = Object.assign(
      new Error('3 INVALID_ARGUMENT: Transaction is not valid'),
      { code: 3 },
    );
    const { service } = setup(async () => {
      throw expired;
    });
    await expect(service.book('fade-and-co', request)).rejects.toThrow(
      ConflictError,
    );

    const tooBig = Object.assign(
      new Error('3 INVALID_ARGUMENT: transaction too big'),
      { code: 3 },
    );
    const big = setup(async () => {
      throw tooBig;
    });
    await expect(big.service.book('fade-and-co', request)).rejects.toBe(tooBig);

    const badData = Object.assign(
      new Error(
        '3 INVALID_ARGUMENT: Cannot use undefined as a Firestore value',
      ),
      { code: 3 },
    );
    const other = setup(async () => {
      throw badData;
    });
    await expect(other.service.book('fade-and-co', request)).rejects.toBe(
      badData,
    );
  });

  it('passes other errors through unchanged', async () => {
    const boom = new Error('boom');
    const { service } = setup(async () => {
      throw boom;
    });
    await expect(service.book('fade-and-co', request)).rejects.toBe(boom);
  });

  it('"any" retries a lost race with fresh availability, a named barber does not', async () => {
    const lost = setup(async () => {
      throw new SlotUnavailableError('taken');
    });
    await expect(lost.service.book('fade-and-co', request)).rejects.toThrow(
      SlotUnavailableError,
    );
    expect(lost.findSlotAt).toHaveBeenCalledTimes(1);

    await expect(
      lost.service.book('fade-and-co', { ...request, staffId: 'any' }),
    ).rejects.toThrow(SlotUnavailableError);
    // 1 (named) + 3 attempts for "any".
    expect(lost.findSlotAt).toHaveBeenCalledTimes(4);
  });

  it('"any" also retries after contention', async () => {
    const { service, findSlotAt } = setup(async () => {
      throw aborted;
    });
    await expect(
      service.book('fade-and-co', { ...request, staffId: 'any' }),
    ).rejects.toThrow(ConflictError);
    expect(findSlotAt).toHaveBeenCalledTimes(3);
  });

  it('uses the injected clock for "now"', async () => {
    const { service, findSlotAt } = setup(async () => undefined);
    await service.book('fade-and-co', request);
    expect(findSlotAt).toHaveBeenCalledWith(
      'fade-and-co',
      expect.objectContaining({ now: NOW }),
    );
  });
});
