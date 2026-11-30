import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Public } from '../auth/decorators';
import { AppConfigService } from '../config/app-config.service';
import { secretMatches } from '../webhooks/secret';
import { SIGNATURE_HEADER, signatureMatches } from './signature';
import type { RawBodyRequest } from './whatsapp-webhook.middleware';
import { WhatsAppUpdatesService } from './whatsapp-updates.service';

/** Meta's challenge is a number; accept a short token-like string, nothing else. */
const CHALLENGE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * `/api/whatsapp/webhook`, public (no Firebase token) but verified:
 * - GET: Meta's subscription handshake. Answers `hub.challenge` as plain
 *   text only for `hub.mode=subscribe` with `hub.verify_token` equal to
 *   WHATSAPP_VERIFY_TOKEN (constant-time); else 403.
 * - POST: events, signed with `X-Hub-Signature-256`. The signature is checked
 *   on the raw bytes in whatsappWebhookMiddleware, before parsing, and again
 *   here in case the controller is ever mounted without it (no raw body →
 *   401). Always 200 once verified, after handling (Cloud Run only gives CPU
 *   while a request is open), so Meta doesn't retry what we ignore.
 * Both are 404 while WhatsApp isn't configured.
 */
@Public()
@Controller('whatsapp')
export class WhatsAppController {
  constructor(
    private readonly config: AppConfigService,
    private readonly updates: WhatsAppUpdatesService,
  ) {}

  @Get('webhook')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  verify(@Req() req: RawBodyRequest): string {
    const whatsapp = this.config.whatsapp;
    if (!whatsapp) throw new NotFoundException();
    // Read the raw query: `hub.mode` must not be turned into nested objects.
    const query = new URL(req.originalUrl, 'http://localhost').searchParams;
    const challenge = query.get('hub.challenge') ?? '';
    if (
      query.get('hub.mode') !== 'subscribe' ||
      !secretMatches(query.get('hub.verify_token'), whatsapp.verifyToken) ||
      !CHALLENGE.test(challenge)
    ) {
      throw new ForbiddenException();
    }
    return challenge;
  }

  @Post('webhook')
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest): Promise<{ ok: true }> {
    const whatsapp = this.config.whatsapp;
    if (!whatsapp) throw new NotFoundException();
    if (
      !req.rawBody ||
      !signatureMatches(
        req.rawBody,
        req.headers[SIGNATURE_HEADER],
        whatsapp.appSecret,
      )
    ) {
      throw new UnauthorizedException();
    }
    await this.updates.handle(req.body);
    return { ok: true };
  }
}
