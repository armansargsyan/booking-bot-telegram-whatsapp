import { Inject, Injectable } from '@nestjs/common';
import type { Firestore } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { modelConverter } from '../firebase/firestore-converters';
import { paths } from '../firebase/firestore-paths';
import type { Business } from './business.models';

export const businessConverter = modelConverter<Business>((data) => ({
  name: data['name'],
  timezone: data['timezone'],
  currency: data['currency'],
  slotStepMin: data['slotStepMin'],
  minLeadMin: data['minLeadMin'],
  horizonDays: data['horizonDays'],
  address: data['address'],
  phone: data['phone'],
}));

/**
 * A canonical IANA zone name the runtime knows, e.g. `Asia/Yerevan` or `UTC`.
 * Rejects fixed offsets (`+04:00`) and non-canonical spellings
 * (`asia/yerevan`), so calendar math always uses real tz rules.
 */
export function isTimeZone(zone: string): boolean {
  try {
    const resolved = new Intl.DateTimeFormat('en', {
      timeZone: zone,
    }).resolvedOptions().timeZone;
    return resolved === zone && (zone === 'UTC' || /^[A-Za-z]+\//.test(zone));
  } catch {
    return false;
  }
}

/** The settings the slot math depends on must be sane (docs/PLAN.md). */
export function assertValidBusiness(business: Business): void {
  if (!business.name.trim()) throw new InvalidDataError('name is required');
  if (!isTimeZone(business.timezone)) {
    throw new InvalidDataError('timezone must be an IANA time zone');
  }
  if (!/^[A-Z]{3}$/.test(business.currency)) {
    throw new InvalidDataError('currency must be an ISO 4217 code');
  }
  const { slotStepMin, minLeadMin, horizonDays } = business;
  if (!Number.isInteger(slotStepMin) || slotStepMin < 5 || slotStepMin > 120) {
    throw new InvalidDataError('slotStepMin must be an integer from 5 to 120');
  }
  if (!Number.isInteger(minLeadMin) || minLeadMin < 0) {
    throw new InvalidDataError('minLeadMin must be a non-negative integer');
  }
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 365) {
    throw new InvalidDataError('horizonDays must be an integer from 1 to 365');
  }
}

export abstract class BusinessRepository {
  abstract get(businessId: string): Promise<Business | null>;
  /** Validates, then creates or replaces the business document (seed, admin settings). */
  abstract save(business: Business): Promise<void>;
}

@Injectable()
export class FirestoreBusinessRepository extends BusinessRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async get(businessId: string): Promise<Business | null> {
    const snapshot = await this.ref(businessId).get();
    return snapshot.data() ?? null;
  }

  async save(business: Business): Promise<void> {
    assertValidBusiness(business);
    await this.ref(business.id).set(business);
  }

  private ref(businessId: string) {
    return this.db
      .doc(paths.business(businessId))
      .withConverter(businessConverter);
  }
}
