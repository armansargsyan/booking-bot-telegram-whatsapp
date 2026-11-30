import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppConfigService } from '../config/app-config.service';
import { SchedulerAuth } from '../reminders/scheduler-auth';
import {
  REMINDERS_PATH,
  schedulerAuthMiddleware,
} from '../reminders/scheduler.guard';
import { WEBHOOK_PATH } from '../telegram/webhook-job';
import { telegramSecretMiddleware } from '../telegram/telegram-secret.middleware';
import {
  WHATSAPP_WEBHOOK_PATH,
  whatsappWebhookMiddleware,
} from '../whatsapp/whatsapp-webhook.middleware';

/**
 * HTTP setup shared by main.ts and the HTTP tests. The app must be created
 * with `bodyParser: false`: the Telegram webhook's secret check, the WhatsApp
 * webhook's signature check (on the raw bytes, which it then parses itself)
 * and the reminders endpoint's scheduler-token check run before the JSON
 * parser, so an unverified body is never parsed.
 */
export function configureApp(app: NestExpressApplication): void {
  app.setGlobalPrefix('api');
  // Every response is per-caller or per-request (admin data, webhook
  // answers): never stored by Firebase Hosting's CDN (which fronts /api/**)
  // or a browser. Set first, so early 401s carry it too.
  app.disable('x-powered-by');
  app.use(noStore);
  const config = app.get(AppConfigService);
  app.use(
    WEBHOOK_PATH,
    telegramSecretMiddleware(() => config.telegram?.webhookSecret ?? null),
  );
  app.use(
    WHATSAPP_WEBHOOK_PATH,
    whatsappWebhookMiddleware(() => config.whatsapp?.appSecret ?? null),
  );
  // Resolved on first use, so apps without RemindersModule (tests) still boot;
  // if it's missing there, the request fails closed (500).
  app.use(
    REMINDERS_PATH,
    schedulerAuthMiddleware(() => app.get(SchedulerAuth)),
  );
  app.useBodyParser('json', { limit: '100kb' });
}

function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
