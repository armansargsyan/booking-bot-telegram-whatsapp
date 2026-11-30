import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppConfigService } from '../config/app-config.service';
import { WEBHOOK_PATH } from '../telegram/webhook-job';
import { telegramSecretMiddleware } from '../telegram/telegram-secret.middleware';

/**
 * HTTP setup shared by main.ts and the HTTP tests. The app must be created
 * with `bodyParser: false`: the webhook's secret check runs before the JSON
 * parser, so an unverified body is never parsed.
 */
export function configureApp(app: NestExpressApplication): void {
  app.setGlobalPrefix('api');
  const config = app.get(AppConfigService);
  app.use(
    WEBHOOK_PATH,
    telegramSecretMiddleware(() => config.telegram?.webhookSecret ?? null),
  );
  app.useBodyParser('json', { limit: '100kb' });
}
