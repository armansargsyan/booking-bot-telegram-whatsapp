import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../common/clock';
import { errorName } from '../common/error-name';
import { AppConfigService } from '../config/app-config.service';
import type {
  MessagingAdapter,
  OutboundMessage,
} from '../conversation/messaging';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppMenusRepository } from './whatsapp-menus.repository';
import {
  menuKey,
  pageCount,
  parsePagePayload,
  render,
  usableOptions,
} from './whatsapp.render';

/**
 * WhatsApp as a MessagingAdapter: replies become reply buttons, a list, or a
 * list in pages (whatsapp.render.ts). A paginated reply is stored per chat
 * so its "More…" row can show the next page later (showPage).
 */
@Injectable()
export class WhatsAppAdapter implements MessagingAdapter {
  readonly channel = 'whatsapp' as const;
  private readonly logger = new Logger(WhatsAppAdapter.name);

  constructor(
    private readonly client: WhatsAppClient,
    private readonly menus: WhatsAppMenusRepository,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  async send(chatId: string, message: OutboundMessage): Promise<void> {
    const options = message.options ?? [];
    const { dropped } = usableOptions(options);
    if (dropped > 0) {
      // Counts only: payloads and labels can contain ids.
      this.logger.warn(
        `reply trimmed for WhatsApp: ${dropped} unusable option(s) of ${options.length}`,
      );
    }
    if (pageCount(options) > 1) {
      // A failed save only costs the "More…" row (it then reads as stale).
      await this.menus
        .save(
          this.config.businessId,
          chatId,
          { key: menuKey(message.text, options), message },
          this.clock.now(),
        )
        .catch((error: unknown) =>
          this.logger.error(`saving a list menu failed (${errorName(error)})`),
        );
    }
    await this.client.send(chatId, render(message));
  }

  /**
   * Answers a "More…" row: sends that page of the chat's stored menu and
   * returns true, or returns false when the payload isn't a page request or
   * its menu was replaced (the caller passes it on to the engine, which
   * answers a stale button with the current step).
   */
  async showPage(chatId: string, payload: string): Promise<boolean> {
    const request = parsePagePayload(payload);
    if (!request) return false;
    const menu = await this.menus.get(
      this.config.businessId,
      chatId,
      this.clock.now(),
    );
    if (
      !menu ||
      menu.key !== request.key ||
      request.page >= pageCount(menu.message.options ?? [])
    ) {
      return false;
    }
    await this.client.send(chatId, render(menu.message, request.page));
    return true;
  }
}
