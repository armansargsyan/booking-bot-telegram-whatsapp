import { Inject, Injectable } from '@nestjs/common';
import {
  isValidDayIntervals,
  isWeekday,
  type TimeInterval,
  WEEKDAYS,
  type Weekday,
} from '@booking-bot/shared';
import type { Firestore } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { paths } from '../firebase/firestore-paths';
import type { WorkingWeek } from './business.models';

/** A week with every day off. */
export const emptyWeek = (): WorkingWeek =>
  Object.fromEntries(
    WEEKDAYS.map((day) => [day, []]),
  ) as unknown as WorkingWeek;

export abstract class WorkingHoursRepository {
  /** All seven days; days without a document are days off (`[]`). */
  abstract getWeek(businessId: string, staffId: string): Promise<WorkingWeek>;
  /** Replaces one weekday. `[]` makes it a day off. */
  abstract setDay(
    businessId: string,
    staffId: string,
    weekday: Weekday,
    intervals: TimeInterval[],
  ): Promise<void>;
}

@Injectable()
export class FirestoreWorkingHoursRepository extends WorkingHoursRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async getWeek(businessId: string, staffId: string): Promise<WorkingWeek> {
    const week = emptyWeek();
    const days = await this.db
      .collection(paths.workingHours(businessId, staffId))
      .get();
    for (const doc of days.docs) {
      const weekday = Number(doc.id);
      const intervals = doc.get('intervals');
      // Skip anything malformed rather than trusting it in slot math.
      if (
        isWeekday(weekday) &&
        Array.isArray(intervals) &&
        isValidDayIntervals(intervals)
      ) {
        week[weekday] = intervals.map(({ start, end }) => ({ start, end }));
      }
    }
    return week;
  }

  async setDay(
    businessId: string,
    staffId: string,
    weekday: Weekday,
    intervals: TimeInterval[],
  ): Promise<void> {
    if (!isWeekday(weekday)) throw new InvalidDataError('invalid weekday');
    if (!isValidDayIntervals(intervals)) {
      throw new InvalidDataError(
        'intervals must be HH:mm, start before end, sorted and not overlapping',
      );
    }
    await this.db
      .collection(paths.workingHours(businessId, staffId))
      .doc(String(weekday))
      .set({
        weekday,
        intervals: intervals.map(({ start, end }) => ({ start, end })),
      });
  }
}
