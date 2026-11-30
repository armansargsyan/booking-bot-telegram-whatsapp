import { Inject, Injectable } from '@nestjs/common';
import { type Firestore, Timestamp } from 'firebase-admin/firestore';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { paths } from '../firebase/firestore-paths';

/** Webhook updates already handled are remembered this long (Telegram retries for ~24h). */
export const PROCESSED_TTL_HOURS = 48;

/**
 * Webhook dedupe: platforms retry deliveries, and a retried update must not
 * book twice. `claim` records an update id once; later claims see it taken.
 */
export abstract class ProcessedUpdatesRepository {
  /** True the first time `key` is claimed, false for a repeat. */
  abstract claim(businessId: string, key: string, now: Date): Promise<boolean>;
}

@Injectable()
export class FirestoreProcessedUpdatesRepository extends ProcessedUpdatesRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async claim(businessId: string, key: string, now: Date): Promise<boolean> {
    try {
      // create() fails if the document exists: atomic "first one wins".
      await this.db
        .collection(paths.processedUpdates(businessId))
        .doc(key)
        .create({
          expiresAt: Timestamp.fromMillis(
            now.getTime() + PROCESSED_TTL_HOURS * 3_600_000,
          ),
        });
      return true;
    } catch (error) {
      if ((error as { code?: unknown }).code === 6) return false; // ALREADY_EXISTS
      throw error;
    }
  }
}
