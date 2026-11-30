import { Inject, Injectable } from '@nestjs/common';
import { isLocalDate, type LocalDate } from '@booking-bot/shared';
import type { Firestore } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { modelConverter } from '../firebase/firestore-converters';
import { assertId, paths } from '../firebase/firestore-paths';
import type { DayOff, NewDayOff } from './business.models';

export const dayOffConverter = modelConverter<DayOff>((data) => ({
  date: data['date'],
  staffId: data['staffId'] ?? null,
  reason: data['reason'] ?? '',
}));

/**
 * Document id of a day off: `business` vs `staff_<id>` are distinct prefixes,
 * so no staff id can collide with the business-wide closure. Deterministic, so
 * a transaction can read "is this day off?" by id.
 */
export function dayOffId(date: LocalDate, staffId: string | null): string {
  return staffId === null ? `${date}_business` : `${date}_staff_${staffId}`;
}

export abstract class DaysOffRepository {
  /** Days off (business-wide and per staff) with `from <= date <= to`, sorted by date. */
  abstract listBetween(
    businessId: string,
    from: LocalDate,
    to: LocalDate,
  ): Promise<DayOff[]>;
  /** Idempotent per (date, staffId); the reason is trimmed and capped at 200 chars. */
  abstract add(businessId: string, input: NewDayOff): Promise<DayOff>;
  abstract remove(businessId: string, dayOffId: string): Promise<void>;
}

@Injectable()
export class FirestoreDaysOffRepository extends DaysOffRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async listBetween(
    businessId: string,
    from: LocalDate,
    to: LocalDate,
  ): Promise<DayOff[]> {
    if (!isLocalDate(from) || !isLocalDate(to)) {
      throw new InvalidDataError('dates must be YYYY-MM-DD');
    }
    // YYYY-MM-DD strings sort like the dates they name.
    const days = await this.collection(businessId)
      .where('date', '>=', from)
      .where('date', '<=', to)
      .orderBy('date')
      .get();
    return days.docs.map((doc) => doc.data());
  }

  async add(businessId: string, input: NewDayOff): Promise<DayOff> {
    if (!isLocalDate(input.date)) {
      throw new InvalidDataError('date must be YYYY-MM-DD');
    }
    if (input.staffId !== null) assertId(input.staffId);
    // One document per (date, staff or whole business): adding the same day
    // off again just updates its reason instead of creating a duplicate.
    const id = dayOffId(input.date, input.staffId);
    const dayOff: DayOff = {
      ...input,
      id,
      reason: input.reason.trim().slice(0, 200),
    };
    await this.collection(businessId).doc(id).set(dayOff);
    return dayOff;
  }

  async remove(businessId: string, dayOffId: string): Promise<void> {
    await this.collection(businessId).doc(assertId(dayOffId)).delete();
  }

  private collection(businessId: string) {
    return this.db
      .collection(paths.daysOff(businessId))
      .withConverter(dayOffConverter);
  }
}
