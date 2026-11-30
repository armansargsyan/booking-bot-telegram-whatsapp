import { Injectable, Logger } from '@nestjs/common';
import type {
  MessagingAdapter,
  OutboundMessage,
} from '../conversation/messaging';
import { TelegramClient } from './telegram.client';
import { LIMITS, oversized, render } from './telegram.mapper';

/** Telegram as a MessagingAdapter: replies become messages with inline keyboards. */
@Injectable()
export class TelegramAdapter implements MessagingAdapter {
  readonly channel = 'telegram' as const;
  private readonly logger = new Logger(TelegramAdapter.name);

  constructor(private readonly client: TelegramClient) {}

  async send(chatId: string, message: OutboundMessage): Promise<void> {
    const options = message.options ?? [];
    const dropped = oversized(options);
    if (dropped > 0 || options.length > LIMITS.buttons) {
      // Counts only: payloads and labels can contain ids.
      this.logger.warn(
        `reply trimmed for Telegram: ${dropped} oversized payload(s), ${options.length} option(s)`,
      );
    }
    const { text, reply_markup } = render(message);
    await this.client.sendMessage(chatId, text, reply_markup);
  }
}
