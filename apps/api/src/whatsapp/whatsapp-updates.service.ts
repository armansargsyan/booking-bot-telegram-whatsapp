import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../common/clock';
import { errorName } from '../common/error-name';
import { AppConfigService } from '../config/app-config.service';
import { ConversationService } from '../conversation/conversation.service';
import type { OutboundMessage } from '../conversation/messaging';
import { encode } from '../conversation/payloads';
import { ProcessedUpdatesRepository } from '../webhooks/processed-updates.repository';
import { WhatsAppAdapter } from './whatsapp.adapter';
import { parseWebhook, type WhatsAppEvent } from './whatsapp.mapper';

/** Meta retries a failed delivery for up to 7 days: remember ids a bit longer. */
export const WHATSAPP_DEDUPE_TTL_HOURS = 8 * 24;

/** The answer to a photo, voice note, location…: the bot reads text and buttons. */
export const UNSUPPORTED: OutboundMessage = {
  text: 'Sorry, I can only read text messages and buttons.',
  options: [{ id: encode({ type: 'nav', to: 'home' }), label: 'Main menu' }],
};

/** Dedupe key for a message id (`wamid.…` is base64: may contain `/`). */
export const dedupeKey = (messageId: string) =>
  `whatsapp_${createHash('sha256').update(messageId).digest('hex').slice(0, 40)}`;

/**
 * Handles one verified WhatsApp webhook body: each customer message is
 * claimed by id (dedupe), then answered: "More…" rows by the adapter, media
 * with a short note, everything else by the conversation. Statuses and
 * other events carry no messages and do nothing.
 */
@Injectable()
export class WhatsAppUpdatesService {
  private readonly logger = new Logger(WhatsAppUpdatesService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly processed: ProcessedUpdatesRepository,
    private readonly conversation: ConversationService,
    private readonly adapter: WhatsAppAdapter,
    private readonly clock: Clock,
  ) {}

  async handle(body: unknown): Promise<void> {
    const whatsapp = this.config.whatsapp;
    if (!whatsapp) return;
    // One at a time, in order: a customer's quick messages stay in sequence.
    for (const event of parseWebhook(body, whatsapp.phoneNumberId)) {
      await this.handleEvent(event);
    }
  }

  private async handleEvent(event: WhatsAppEvent): Promise<void> {
    // Claimed before handling: a booking must never happen twice, so a
    // delivery that dies mid-way is dropped rather than replayed (at most once).
    const fresh = await this.processed.claim(
      this.config.businessId,
      dedupeKey(event.messageId),
      this.clock.now(),
      WHATSAPP_DEDUPE_TTL_HOURS,
    );
    if (!fresh) return; // A retried delivery we already handled.

    const message = event.message;
    if (!message) {
      await this.sendQuietly(event.chatId, UNSUPPORTED);
      return;
    }
    if (message.kind === 'button') {
      try {
        if (await this.adapter.showPage(event.chatId, message.payload)) return;
      } catch (error) {
        this.logger.error(`showing a list page failed (${errorName(error)})`);
        return;
      }
    }
    await this.conversation.receive(this.adapter, message);
  }

  private async sendQuietly(
    chatId: string,
    reply: OutboundMessage,
  ): Promise<void> {
    try {
      await this.adapter.send(chatId, reply);
    } catch (error) {
      this.logger.error(
        `sending a reply failed (whatsapp, ${errorName(error)})`,
      );
    }
  }
}
