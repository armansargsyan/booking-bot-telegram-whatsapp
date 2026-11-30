import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { ConversationEngine } from './conversation.engine';
import type {
  InboundMessage,
  MessagingAdapter,
  OutboundMessage,
} from './messaging';
import { encode } from './payloads';

/** What a customer sees when something unexpected breaks. */
export const SORRY: OutboundMessage = {
  text: 'Sorry, something went wrong on our side. Please try again.',
  options: [{ id: encode({ type: 'nav', to: 'home' }), label: 'Main menu' }],
};

/**
 * Error text for logs: provider messages and stacks can contain document
 * paths such as `conversations/telegram_<chatId>`, so long digit runs (chat
 * ids, phone numbers) are masked.
 */
export function redact(text: string): string {
  return text.replace(/\d{5,}/g, '<n>');
}

const describeError = (error: unknown) =>
  error instanceof Error
    ? redact(error.stack ?? `${error.name}: ${error.message}`)
    : 'non-error thrown';

/**
 * Entry point for channel adapters: runs one inbound message through the
 * engine and sends the replies back through the same adapter. Unexpected
 * errors are logged (no message text or names, ids masked) and answered with
 * SORRY; a failed send is logged too, since retrying the webhook would
 * replay the message.
 */
@Injectable()
export class ConversationService {
  private readonly logger = new Logger(ConversationService.name);

  constructor(
    private readonly engine: ConversationEngine,
    private readonly config: AppConfigService,
  ) {}

  async receive(
    adapter: MessagingAdapter,
    message: InboundMessage,
  ): Promise<void> {
    if (adapter.channel !== message.channel) {
      this.logger.error(
        `adapter ${adapter.channel} got a ${message.channel} message; ignored`,
      );
      return;
    }
    let replies: OutboundMessage[];
    try {
      replies = await this.engine.handle(this.config.businessId, message);
    } catch (error) {
      this.logger.error(
        `conversation failed (${message.channel}, ${message.kind})`,
        describeError(error),
      );
      replies = [SORRY];
    }
    for (const reply of replies) {
      try {
        await adapter.send(message.chatId, reply);
      } catch (error) {
        this.logger.error(
          `sending a reply failed (${message.channel})`,
          describeError(error),
        );
        return;
      }
    }
  }
}
