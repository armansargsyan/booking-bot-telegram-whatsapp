import { Inject, Injectable } from '@nestjs/common';
import { isLocalDate, type LocalDate } from '@booking-bot/shared';
import { type Firestore, Timestamp } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { assertId, paths } from '../firebase/firestore-paths';

/**
 * A day's counter is kept this long (`expiresAt`, a TTL policy): past the
 * day it counts, with room for the TTL deletion lag.
 */
export const AI_USAGE_TTL_DAYS = 3;

/**
 * Model calls per customer per business-local day: the free-text cost brake
 * (docs/PLAN.md → AI free-text booking). Shared by every instance and kept
 * across deploys, unlike an in-memory limit.
 */
export abstract class AiUsageRepository {
  /**
   * Claims one model call for `customerId` on `day` (business-local), as one
   * atomic step: true, and the count goes up, while fewer than `limit` were
   * claimed that day; false at the limit (nothing is written then).
   */
  abstract tryConsume(
    businessId: string,
    customerId: string,
    day: LocalDate,
    limit: number,
    now: Date,
  ): Promise<boolean>;
}

/** `aiUsage/{customerId}_{YYYY-MM-DD}`: `count`, `updatedAt`, `expiresAt`. */
@Injectable()
export class FirestoreAiUsageRepository extends AiUsageRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async tryConsume(
    businessId: string,
    customerId: string,
    day: LocalDate,
    limit: number,
    now: Date,
  ): Promise<boolean> {
    if (!isLocalDate(day)) throw new InvalidDataError('invalid day');
    // Customer ids are `channel_chatId` with chat ids of at most 64
    // characters (customerKey), so the id with its day stays within 128.
    const ref = this.db
      .collection(paths.aiUsage(businessId))
      .doc(assertId(`${assertId(customerId)}_${day}`));
    // The read and the increment in one transaction: concurrent messages
    // (several instances) can't both take the last call.
    return this.db.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      const stored: unknown = snapshot.get('count');
      // A missing document is a fresh day; an unreadable count is treated as
      // used up (fail closed: this guards spending).
      const count = !snapshot.exists
        ? 0
        : typeof stored === 'number' && Number.isInteger(stored) && stored >= 0
          ? stored
          : limit;
      if (count >= limit) return false;
      tx.set(ref, {
        count: count + 1,
        updatedAt: Timestamp.fromDate(now),
        expiresAt: Timestamp.fromMillis(
          now.getTime() + AI_USAGE_TTL_DAYS * 86_400_000,
        ),
      });
      return true;
    });
  }
}
