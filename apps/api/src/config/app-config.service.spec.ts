import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';

const ALL_KEYS = [
  'NODE_ENV',
  'PORT',
  'FIREBASE_PROJECT_ID',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_WEBHOOK_SECRET',
  'SCHEDULER_AUDIENCE',
  'SCHEDULER_SERVICE_ACCOUNT',
  'WHATSAPP_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_REMINDER_TEMPLATE',
  'WHATSAPP_TEMPLATE_LANG',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'AI_DAILY_LIMIT',
];

const env = {
  NODE_ENV: 'production',
  PORT: '8080',
  FIREBASE_PROJECT_ID: 'demo-project',
  TELEGRAM_BOT_TOKEN: '123456:' + 'x'.repeat(35),
  TELEGRAM_WEBHOOK_SECRET: 'w'.repeat(32),
  SCHEDULER_AUDIENCE: 'https://api.example.com/api/internal/reminders/run',
  SCHEDULER_SERVICE_ACCOUNT: 'scheduler@demo-project.iam.gserviceaccount.com',
  WHATSAPP_TOKEN: 'fake-whatsapp-token',
  WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  WHATSAPP_VERIFY_TOKEN: 'v'.repeat(32),
  WHATSAPP_APP_SECRET: '0'.repeat(32),
  OPENAI_API_KEY: 'sk-' + 'f'.repeat(24),
};

// `ConfigModule.forRoot()` validates when its module file is evaluated, so
// stub the env first and import a fresh copy per test.
async function compile() {
  vi.resetModules();
  const { AppConfigModule } = await import('./app-config.module');
  const { AppConfigService } = await import('./app-config.service');
  const moduleRef = await Test.createTestingModule({
    imports: [AppConfigModule],
  }).compile();
  return moduleRef.get(AppConfigService);
}

function stub(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

describe('AppConfigService', () => {
  beforeEach(() => {
    // Nx loads the developer's .env into tasks; start from a clean slate.
    stub(Object.fromEntries(ALL_KEYS.map((key) => [key, ''])));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('exposes typed, validated values', async () => {
    stub(env);

    const config = await compile();

    expect(config.port).toBe(8080);
    expect(config.isProduction).toBe(true);
    expect(config.firebase).toEqual({ projectId: 'demo-project' });
    expect(config.telegram).toEqual({
      botToken: env.TELEGRAM_BOT_TOKEN,
      webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,
    });
    expect(config.whatsapp).toEqual({
      token: env.WHATSAPP_TOKEN,
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
      verifyToken: env.WHATSAPP_VERIFY_TOKEN,
      appSecret: env.WHATSAPP_APP_SECRET,
      reminderTemplate: null,
    });
    expect(config.openai).toEqual({
      apiKey: env.OPENAI_API_KEY,
      model: 'gpt-5.4-mini',
    });
    expect(config.scheduler).toEqual({
      audience: env.SCHEDULER_AUDIENCE,
      serviceAccount: env.SCHEDULER_SERVICE_ACCOUNT,
    });
  });

  it('takes the OpenAI model from OPENAI_MODEL', async () => {
    stub({ ...env, OPENAI_MODEL: 'gpt-5.4-nano' });

    const config = await compile();

    expect(config.openai?.model).toBe('gpt-5.4-nano');
  });

  it('takes the daily free-text limit from AI_DAILY_LIMIT, 15 by default', async () => {
    stub(env);
    expect((await compile()).aiDailyLimit).toBe(15);

    stub({ ...env, AI_DAILY_LIMIT: '40' });
    expect((await compile()).aiDailyLimit).toBe(40);
  });

  it('exposes the WhatsApp reminder template, in English by default', async () => {
    stub({ ...env, WHATSAPP_REMINDER_TEMPLATE: 'visit_reminder' });
    expect((await compile()).whatsapp?.reminderTemplate).toEqual({
      name: 'visit_reminder',
      language: 'en',
    });

    stub({ WHATSAPP_TEMPLATE_LANG: 'hy' });
    expect((await compile()).whatsapp?.reminderTemplate).toEqual({
      name: 'visit_reminder',
      language: 'hy',
    });
  });

  it('returns null for channels that are not configured', async () => {
    stub({ FIREBASE_PROJECT_ID: 'demo-project' });

    const config = await compile();

    expect(config.isProduction).toBe(false);
    expect(config.port).toBe(3000);
    expect(config.telegram).toBeNull();
    expect(config.whatsapp).toBeNull();
    expect(config.openai).toBeNull();
    expect(config.scheduler).toBeNull();
  });

  it('rejects invalid config when the module loads', async () => {
    stub({ ...env, TELEGRAM_BOT_TOKEN: '' });

    await expect(compile()).rejects.toThrow(
      /TELEGRAM_BOT_TOKEN: is required in production/,
    );
  });
});
