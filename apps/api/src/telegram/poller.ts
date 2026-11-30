import { setTimeout as sleep } from 'node:timers/promises';
import type { Update } from 'grammy/types';
import { errorName } from '../common/error-name';
import type { TelegramClient } from './telegram.client';

export interface PollerDeps {
  client: Pick<TelegramClient, 'getUpdates' | 'getWebhookInfo'>;
  handle: (update: Update) => Promise<void>;
  /** Only allowed outside production, and on the emulator unless --confirm. */
  isProduction: boolean;
  telegramConfigured: boolean;
  emulated: boolean;
  confirm: boolean;
  /** Aborted on Ctrl-C: cancels the long poll in flight. */
  signal: AbortSignal;
  log: (message: string) => void;
  error: (message: string) => void;
}

/** Long-poll timeout: Telegram holds the request open this long. */
export const POLL_TIMEOUT_SEC = 25;

/**
 * Local development without a public URL: fetch updates by long polling and
 * run each through the same handler as the webhook. Refuses in production,
 * while a webhook is set (deleting it would take the bot offline wherever it
 * is deployed), and on the real Firestore unless `--confirm`. Each update is
 * handled before the offset moves past it; one that fails is logged and
 * skipped (at most once, like the webhook). Returns the exit code.
 */
export async function runPoller(deps: PollerDeps): Promise<number> {
  if (deps.isProduction || !deps.telegramConfigured) {
    deps.error('Polling is for development, with TELEGRAM_BOT_TOKEN set.');
    return 1;
  }
  if (!deps.emulated && !deps.confirm) {
    deps.error(
      'FIRESTORE_EMULATOR_HOST is not set, so bookings would go to the real database. Use `npm run bot:dev`, or pass -- --confirm.',
    );
    return 1;
  }
  const webhook = await deps.client.getWebhookInfo();
  if (webhook.url) {
    deps.error(
      `A webhook is set (${webhook.url}). Polling would need it deleted: npx nx telegram-webhook api -- delete`,
    );
    return 1;
  }

  deps.log('Polling Telegram. Message the bot; Ctrl-C to stop.');
  let offset = 0;
  while (!deps.signal.aborted) {
    let batch: Update[];
    try {
      batch = await deps.client.getUpdates(
        offset,
        POLL_TIMEOUT_SEC,
        deps.signal,
      );
    } catch (error) {
      if (deps.signal.aborted) break;
      deps.error(`poll failed (${errorName(error)}), retrying`);
      await delay(3000, deps.signal);
      continue;
    }
    for (const update of batch) {
      try {
        await deps.handle(update);
      } catch (error) {
        deps.error(
          `update ${update.update_id} failed (${errorName(error)}), skipped`,
        );
      }
      offset = update.update_id + 1;
    }
  }
  // Tell Telegram we're done with what we handled, so a restart doesn't replay it.
  if (offset > 0) {
    await deps.client.getUpdates(offset, 0).catch(() => undefined);
  }
  deps.log('Stopped.');
  return 0;
}

/** Waits `ms`, or less if aborted (no listener left behind either way). */
const delay = (ms: number, signal: AbortSignal) =>
  sleep(ms, undefined, { signal }).catch(() => undefined);
