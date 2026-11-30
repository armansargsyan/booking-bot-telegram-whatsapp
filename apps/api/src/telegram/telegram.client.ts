import type { Provider } from '@nestjs/common';
import { Api, type ApiClientOptions } from 'grammy';
import type { InlineKeyboardButton, Update } from 'grammy/types';
import { AppConfigService } from '../config/app-config.service';

export interface WebhookInfo {
  url: string;
  pendingUpdates: number;
  lastError: string | null;
}

/** What the bot accepts from Telegram (also what the webhook is set up with). */
export const ALLOWED_UPDATES = ['message', 'callback_query'] as const;

/** The Bot API calls the bot uses, behind an interface (tests use a fake). */
export abstract class TelegramClient {
  abstract sendMessage(
    chatId: string,
    text: string,
    replyMarkup?: { inline_keyboard: InlineKeyboardButton[][] },
  ): Promise<void>;
  abstract answerCallbackQuery(id: string): Promise<void>;
  /** Long polling, for local development without a public URL. */
  abstract getUpdates(
    offset: number,
    timeoutSec: number,
    signal?: AbortSignal,
  ): Promise<Update[]>;
  abstract setWebhook(url: string, secret: string): Promise<void>;
  abstract deleteWebhook(): Promise<void>;
  abstract getWebhookInfo(): Promise<WebhookInfo>;
}

/**
 * grammY's Bot API client. The token comes from config and is never logged
 * (grammY keeps it out of its error messages; we never print raw errors).
 */
export class GrammyTelegramClient extends TelegramClient {
  private api: Api | null = null;

  /** `fetchImpl`: tests only; production uses the default. */
  constructor(
    private readonly config: Pick<AppConfigService, 'telegram'>,
    private readonly fetchImpl?: typeof fetch,
  ) {
    super();
  }

  private get client(): Api {
    if (!this.api) {
      const telegram = this.config.telegram;
      if (!telegram) throw new Error('Telegram is not configured');
      // grammY types `fetch` and AbortSignal with node-fetch's polyfill types;
      // Node's built-ins are compatible at runtime.
      this.api = new Api(
        telegram.botToken,
        this.fetchImpl
          ? {
              fetch: this.fetchImpl as unknown as NonNullable<
                ApiClientOptions['fetch']
              >,
            }
          : undefined,
      );
    }
    return this.api;
  }

  async sendMessage(
    chatId: string,
    text: string,
    replyMarkup?: { inline_keyboard: InlineKeyboardButton[][] },
  ): Promise<void> {
    // Plain text: no parse_mode, so customer names can't inject markup.
    await this.client.sendMessage(chatId, text, {
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      link_preview_options: { is_disabled: true },
    });
  }

  async answerCallbackQuery(id: string): Promise<void> {
    await this.client.answerCallbackQuery(id);
  }

  getUpdates(
    offset: number,
    timeoutSec: number,
    signal?: AbortSignal,
  ): Promise<Update[]> {
    return this.client.getUpdates(
      { offset, timeout: timeoutSec, allowed_updates: [...ALLOWED_UPDATES] },
      signal as Parameters<Api['getUpdates']>[1],
    );
  }

  async setWebhook(url: string, secret: string): Promise<void> {
    await this.client.setWebhook(url, {
      secret_token: secret,
      allowed_updates: [...ALLOWED_UPDATES],
    });
  }

  async deleteWebhook(): Promise<void> {
    await this.client.deleteWebhook();
  }

  async getWebhookInfo(): Promise<WebhookInfo> {
    const info = await this.client.getWebhookInfo();
    return {
      url: info.url ?? '',
      pendingUpdates: info.pending_update_count,
      lastError: info.last_error_message ?? null,
    };
  }
}

/** Nest provider: the client is built from config (a factory, no decorators needed). */
export const telegramClientProvider: Provider = {
  provide: TelegramClient,
  inject: [AppConfigService],
  useFactory: (config: AppConfigService) => new GrammyTelegramClient(config),
};
