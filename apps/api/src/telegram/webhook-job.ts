import type { TelegramClient } from './telegram.client';

export const WEBHOOK_PATH = '/api/telegram/webhook';
export const USAGE =
  'Usage: npx nx telegram-webhook api -- set https://<api-host> | info | delete';

export interface WebhookJobDeps {
  client: Pick<
    TelegramClient,
    'setWebhook' | 'deleteWebhook' | 'getWebhookInfo'
  >;
  secret: string;
  log: (message: string) => void;
  error: (message: string) => void;
}

/**
 * Points the bot at the api (`set`), shows where it points (`info`), or
 * removes the webhook (`delete`, e.g. to poll locally). `set` takes the
 * api's public https origin and registers `<origin>/api/telegram/webhook`
 * with the secret token Telegram sends back on every update.
 */
export async function runWebhookJob(
  args: string[],
  deps: WebhookJobDeps,
): Promise<number> {
  const [command, origin, ...extra] = args;
  if (extra.length > 0) {
    deps.error(USAGE);
    return 1;
  }
  switch (command) {
    case 'set': {
      let url: URL;
      try {
        url = new URL(origin ?? '');
      } catch {
        deps.error(USAGE);
        return 1;
      }
      if (
        url.protocol !== 'https:' ||
        url.pathname !== '/' ||
        url.search ||
        url.hash
      ) {
        deps.error(
          'The origin must be https://<host> (no path): Telegram only calls https.',
        );
        return 1;
      }
      const target = `${url.origin}${WEBHOOK_PATH}`;
      await deps.client.setWebhook(target, deps.secret);
      deps.log(`Webhook set to ${target}`);
      return 0;
    }
    case 'info': {
      if (origin !== undefined) break;
      const info = await deps.client.getWebhookInfo();
      deps.log(
        info.url
          ? `Webhook: ${info.url} (${info.pendingUpdates} pending${info.lastError ? `, last error: ${info.lastError}` : ''})`
          : 'No webhook set (the bot can be polled locally).',
      );
      return 0;
    }
    case 'delete':
      if (origin !== undefined) break;
      await deps.client.deleteWebhook();
      deps.log('Webhook deleted.');
      return 0;
  }
  deps.error(USAGE);
  return 1;
}
