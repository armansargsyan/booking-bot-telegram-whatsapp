import { Injectable, Logger } from '@nestjs/common';
import type { Update } from 'grammy/types';
import { Clock } from '../common/clock';
import { AppConfigService } from '../config/app-config.service';
import { ConversationService } from '../conversation/conversation.service';
import { ProcessedUpdatesRepository } from '../webhooks/processed-updates.repository';
import { TelegramAdapter } from './telegram.adapter';
import { TelegramClient } from './telegram.client';
import { parseUpdate } from './telegram.mapper';

/**
 * Handles one Telegram update, from the webhook or from local polling:
 * dedupe by update id, parse, run the conversation, answer the button.
 */
@Injectable()
export class TelegramUpdatesService {
  private readonly logger = new Logger(TelegramUpdatesService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly processed: ProcessedUpdatesRepository,
    private readonly conversation: ConversationService,
    private readonly adapter: TelegramAdapter,
    private readonly client: TelegramClient,
    private readonly clock: Clock,
  ) {}

  async handle(update: Update): Promise<void> {
    const inbound = parseUpdate(update);
    if (!inbound) return; // Not for us (groups, edits, stickers…).

    // Claimed before handling: a booking must never happen twice, so a
    // delivery that dies mid-way is dropped rather than replayed (at most once).
    const fresh = await this.processed.claim(
      this.config.businessId,
      `telegram_${update.update_id}`,
      this.clock.now(),
    );
    if (!fresh) return; // A retried delivery we already handled.

    if (inbound.callbackQueryId) {
      // Stop the button's spinner first; failing here mustn't block the reply.
      await this.client
        .answerCallbackQuery(inbound.callbackQueryId)
        .catch((error: unknown) =>
          this.logger.warn(
            `answerCallbackQuery failed: ${error instanceof Error ? error.name : 'error'}`,
          ),
        );
    }
    await this.conversation.receive(this.adapter, inbound.message);
  }
}
