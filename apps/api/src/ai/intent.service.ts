import { Injectable, Logger } from '@nestjs/common';
import type { LocalDate } from '@booking-bot/shared';
import { DateTime } from 'luxon';
import type { Business } from '../business/business.models';
import type { IntentContext } from './intent';
import { IntentExtractor } from './intent-extractor';
import { type IntentResult, readIntent } from './read-intent';

/** What the business offers right now (active services and barbers only). */
export interface IntentRequest {
  business: Pick<Business, 'timezone'>;
  now: Date;
  serviceNames: string[];
  staffNames: string[];
}

/** Today, weekday and time in the business's time zone (never the server's). */
export function intentContext(request: IntentRequest): IntentContext {
  const local = DateTime.fromJSDate(request.now, {
    zone: request.business.timezone,
  }).setLocale('en-GB');
  return {
    today: local.toISODate() as LocalDate,
    weekday: local.toFormat('cccc'),
    time: local.toFormat('HH:mm'),
    timezone: request.business.timezone,
    services: request.serviceNames,
    staff: request.staffNames,
  };
}

/**
 * Reads a free-text chat message into a booking intent (docs/PLAN.md → AI
 * free-text booking). Failures are logged by reason and error class only:
 * never the message, the model's output or the key.
 */
@Injectable()
export class IntentService {
  private readonly logger = new Logger(IntentService.name);

  constructor(private readonly extractor: IntentExtractor) {}

  get enabled(): boolean {
    return this.extractor.enabled;
  }

  async read(text: string, request: IntentRequest): Promise<IntentResult> {
    const result = await readIntent(
      this.extractor,
      text,
      intentContext(request),
    );
    if (result.kind === 'failed' && result.reason !== 'empty') {
      this.logger.warn(
        `free-text intent failed: ${result.reason}${result.error ? ` (${result.error})` : ''}`,
      );
    }
    return result;
  }
}
