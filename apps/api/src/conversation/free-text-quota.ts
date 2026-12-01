import { Injectable, Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { AiUsageRepository } from '../ai/ai-usage.repository';
import type { Business } from '../business/business.models';
import { errorName } from '../common/error-name';
import { AppConfigService } from '../config/app-config.service';

/** Whether a typed message may go to the model. */
export type QuotaResult =
  | 'ok'
  /** The customer used today's AI_DAILY_LIMIT model calls. */
  | 'limit'
  /** The count couldn't be checked (Firestore error): treated as no. */
  | 'unavailable';

export interface QuotaRequest {
  businessId: string;
  business: Pick<Business, 'timezone'>;
  customerId: string;
  /** From the injected Clock (never the server's idea of the day). */
  now: Date;
}

/**
 * The free-text cost brake (docs/PLAN.md → AI free-text booking): at most
 * AI_DAILY_LIMIT model calls per customer per business-local day, claimed
 * in Firestore before the model is called. Fails closed: when the count
 * can't be checked the model isn't called. Logs never name the customer.
 */
@Injectable()
export class FreeTextQuota {
  private readonly logger = new Logger(FreeTextQuota.name);

  constructor(
    private readonly usage: AiUsageRepository,
    private readonly config: AppConfigService,
  ) {}

  async claim(request: QuotaRequest): Promise<QuotaResult> {
    const limit = this.config.aiDailyLimit;
    try {
      const day = DateTime.fromJSDate(request.now, {
        zone: request.business.timezone,
      }).toISODate();
      if (!day) throw new RangeError('invalid business time zone');
      const allowed = await this.usage.tryConsume(
        request.businessId,
        request.customerId,
        day,
        limit,
        request.now,
      );
      if (allowed) return 'ok';
      this.logger.log(`free-text daily limit (${limit}) reached: buttons only`);
      return 'limit';
    } catch (error) {
      this.logger.warn(
        `free-text usage check failed (${errorName(error)}): buttons only`,
      );
      return 'unavailable';
    }
  }
}
