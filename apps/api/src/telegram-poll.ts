// Entry of dist/apps/api/telegram-poll.js: `npx nx telegram-poll api` (or
// `npm run bot:dev`). See telegram/poller.ts for the rules.
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';
import { AppConfigService } from './config/app-config.service';
import { errorName } from './common/error-name';
import { runPoller } from './telegram/poller';
import { TelegramClient } from './telegram/telegram.client';
import { TelegramUpdatesService } from './telegram/telegram-updates.service';

const aborter = new AbortController();
process.once('SIGINT', () => aborter.abort());
process.once('SIGTERM', () => aborter.abort());

// No enableShutdownHooks(): Ctrl-C aborts the poll, then the app closes once.
let app:
  Awaited<ReturnType<typeof NestFactory.createApplicationContext>> | undefined;
try {
  app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  const config = app.get(AppConfigService);
  const updates = app.get(TelegramUpdatesService);
  process.exitCode = await runPoller({
    client: app.get(TelegramClient),
    handle: (update) => updates.handle(update),
    isProduction: config.isProduction,
    telegramConfigured: config.telegram !== null,
    emulated: config.firestoreEmulated,
    confirm: process.argv.slice(2).includes('--confirm'),
    signal: aborter.signal,
    log: (message) => console.log(message),
    error: (message) => console.error(message),
  });
} catch (error) {
  // Never print the error itself: a network error can include the Bot API
  // URL, which contains the token.
  console.error(`telegram-poll failed: ${errorName(error)}`);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => undefined);
}
