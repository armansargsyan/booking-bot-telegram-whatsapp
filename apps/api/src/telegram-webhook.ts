// Entry of dist/apps/api/telegram-webhook.js: `npx nx telegram-webhook api -- set|info|delete`.
import { envSchema } from './config/env.schema';
import { errorName } from './common/error-name';
import { GrammyTelegramClient } from './telegram/telegram.client';
import { runWebhookJob } from './telegram/webhook-job';

const env = envSchema
  .pick({ TELEGRAM_BOT_TOKEN: true, TELEGRAM_WEBHOOK_SECRET: true })
  .required()
  .safeParse(
    Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== '')),
  );

if (!env.success) {
  console.error(
    'Set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET (e.g. in .env).',
  );
  process.exitCode = 1;
} else {
  // The same client (and webhook options) as the api.
  const client = new GrammyTelegramClient({
    telegram: {
      botToken: env.data.TELEGRAM_BOT_TOKEN,
      webhookSecret: env.data.TELEGRAM_WEBHOOK_SECRET,
    },
  });
  try {
    process.exitCode = await runWebhookJob(process.argv.slice(2), {
      secret: env.data.TELEGRAM_WEBHOOK_SECRET,
      client,
      log: (message) => console.log(message),
      error: (message) => console.error(message),
    });
  } catch (error) {
    // Never print the error object: Bot API errors can include the token.
    console.error(`telegram-webhook failed: ${errorName(error)}`);
    process.exitCode = 1;
  }
}
