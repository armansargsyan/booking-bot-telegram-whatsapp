import {
  Body,
  Controller,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import type { Update } from 'grammy/types';
import { Public } from '../auth/decorators';
import { AppConfigService } from '../config/app-config.service';
import { secretMatches } from '../webhooks/secret';
import { TelegramUpdatesService } from './telegram-updates.service';

/**
 * `POST /api/telegram/webhook`: Telegram's updates. Public (no Firebase
 * token), but every request must carry `X-Telegram-Bot-Api-Secret-Token`
 * equal to TELEGRAM_WEBHOOK_SECRET. The check runs first in
 * telegramSecretMiddleware, before the body is parsed; it is repeated here
 * in case the controller is ever mounted without that middleware. Always
 * 200 once verified (after handling, which suits Cloud Run's CPU model), so
 * Telegram doesn't retry updates we chose to ignore.
 */
@Public()
@Controller('telegram')
export class TelegramController {
  constructor(
    private readonly config: AppConfigService,
    private readonly updates: TelegramUpdatesService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() update: unknown,
  ): Promise<{ ok: true }> {
    const telegram = this.config.telegram;
    if (!telegram) throw new NotFoundException();
    if (!secretMatches(secret, telegram.webhookSecret)) {
      throw new UnauthorizedException();
    }
    // Shape checks happen in parseUpdate; anything unusable is ignored.
    if (isUpdate(update)) await this.updates.handle(update);
    return { ok: true };
  }
}

function isUpdate(value: unknown): value is Update {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { update_id?: unknown }).update_id === 'number'
  );
}
