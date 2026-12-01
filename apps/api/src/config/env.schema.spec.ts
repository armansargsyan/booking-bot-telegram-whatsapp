import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.schema';

// Obviously fake values that only match the expected shapes.
const telegram = {
  TELEGRAM_BOT_TOKEN: '123456:' + 'x'.repeat(35),
  TELEGRAM_WEBHOOK_SECRET: 'w'.repeat(32),
};
const whatsapp = {
  WHATSAPP_TOKEN: 'fake-whatsapp-token',
  WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  WHATSAPP_VERIFY_TOKEN: 'v'.repeat(32),
  WHATSAPP_APP_SECRET: '0'.repeat(32),
};
const scheduler = {
  SCHEDULER_AUDIENCE: 'https://api.example.com/api/internal/reminders/run',
  SCHEDULER_SERVICE_ACCOUNT: 'scheduler@demo-project.iam.gserviceaccount.com',
};
const minimal = { FIREBASE_PROJECT_ID: 'demo-project' };

function errorOf(raw: Record<string, unknown>): string {
  try {
    validateEnv(raw);
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error('expected validateEnv to throw');
}

describe('validateEnv', () => {
  it('accepts the minimal development environment and applies defaults', () => {
    expect(validateEnv(minimal)).toEqual({
      ...minimal,
      NODE_ENV: 'development',
      PORT: 3000,
      BUSINESS_ID: 'fade-and-co',
      OPENAI_MODEL: 'gpt-5.4-mini',
      WHATSAPP_TEMPLATE_LANG: 'en',
      AI_DAILY_LIMIT: 15,
    });
  });

  it('accepts a full environment', () => {
    const full = {
      ...minimal,
      ...telegram,
      ...whatsapp,
      ...scheduler,
      NODE_ENV: 'production',
      PORT: '8080',
      OPENAI_API_KEY: 'sk-' + 'f'.repeat(24),
      OPENAI_MODEL: 'gpt-5.4-nano',
      AI_DAILY_LIMIT: '40',
      GOOGLE_APPLICATION_CREDENTIALS: '/tmp/fake.json',
      BUSINESS_ID: 'fade-and-co',
    };
    expect(validateEnv(full)).toEqual({
      ...full,
      PORT: 8080,
      AI_DAILY_LIMIT: 40,
      WHATSAPP_TEMPLATE_LANG: 'en',
    });
  });

  it('ignores variables it does not know (e.g. the admin web config)', () => {
    expect(
      validateEnv({ ...minimal, FIREBASE_WEB_API_KEY: 'whatever' }),
    ).not.toHaveProperty('FIREBASE_WEB_API_KEY');
  });

  it('treats empty values as missing', () => {
    const env = validateEnv({
      ...minimal,
      PORT: '',
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_WEBHOOK_SECRET: '',
    });
    expect(env.PORT).toBe(3000);
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(errorOf({ FIREBASE_PROJECT_ID: '' })).toContain(
      'FIREBASE_PROJECT_ID: is required',
    );
  });

  it('accepts the emulator hosts outside production', () => {
    expect(
      validateEnv({
        ...minimal,
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      }),
    ).toMatchObject({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' });
  });

  it('refuses the emulator hosts in production (forged tokens would pass)', () => {
    const message = errorOf({
      ...minimal,
      ...telegram,
      ...scheduler,
      NODE_ENV: 'production',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    });
    expect(message).toContain(
      'FIREBASE_AUTH_EMULATOR_HOST: must not be set in production',
    );
    expect(message).toContain(
      'FIRESTORE_EMULATOR_HOST: must not be set in production',
    );
  });

  it('requires the Telegram variables in production', () => {
    const message = errorOf({ ...minimal, NODE_ENV: 'production' });
    expect(message).toContain('TELEGRAM_BOT_TOKEN: is required in production');
    expect(message).toContain(
      'TELEGRAM_WEBHOOK_SECRET: is required in production',
    );
  });

  it('reports the Telegram and WhatsApp group rules alongside other errors', () => {
    const message = errorOf({
      NODE_ENV: 'production',
      WHATSAPP_TOKEN: whatsapp.WHATSAPP_TOKEN,
    });
    expect(message).toContain('FIREBASE_PROJECT_ID: is required');
    expect(message).toContain('TELEGRAM_BOT_TOKEN: is required in production');
    expect(message).toContain(
      'TELEGRAM_WEBHOOK_SECRET: is required in production',
    );
    expect(message).toContain(
      'WHATSAPP_APP_SECRET: is required when WHATSAPP_TOKEN is set',
    );
  });

  it('requires the scheduler variables in production, and both or neither', () => {
    const production = errorOf({
      ...minimal,
      ...telegram,
      NODE_ENV: 'production',
    });
    expect(production).toContain(
      'SCHEDULER_AUDIENCE: is required in production',
    );
    expect(production).toContain(
      'SCHEDULER_SERVICE_ACCOUNT: is required in production',
    );
    expect(
      errorOf({ ...minimal, SCHEDULER_AUDIENCE: scheduler.SCHEDULER_AUDIENCE }),
    ).toContain(
      'SCHEDULER_SERVICE_ACCOUNT: is required when SCHEDULER_AUDIENCE is set',
    );
    expect(validateEnv({ ...minimal, ...scheduler })).toMatchObject(scheduler);
  });

  it('rejects a scheduler audience that is not a URL and a non-service-account email', () => {
    const message = errorOf({
      ...minimal,
      SCHEDULER_AUDIENCE: 'not a url',
      SCHEDULER_SERVICE_ACCOUNT: 'someone@gmail.com',
    });
    expect(message).toContain(
      'SCHEDULER_AUDIENCE: must be the reminders endpoint URL',
    );
    expect(message).toContain(
      'SCHEDULER_SERVICE_ACCOUNT: must be a service-account email',
    );
    expect(message).not.toContain('someone@gmail.com');
  });

  it('requires https for the scheduler audience and accepts Google default service accounts', () => {
    expect(
      errorOf({
        ...minimal,
        ...scheduler,
        SCHEDULER_AUDIENCE: 'http://api.example.com/run',
      }),
    ).toContain('SCHEDULER_AUDIENCE: must be the reminders endpoint URL');
    for (const account of [
      '123456789-compute@developer.gserviceaccount.com',
      'demo-project@appspot.gserviceaccount.com',
    ]) {
      expect(
        validateEnv({
          ...minimal,
          ...scheduler,
          SCHEDULER_SERVICE_ACCOUNT: account,
        }).SCHEDULER_SERVICE_ACCOUNT,
      ).toBe(account);
    }
  });

  it('requires both Telegram variables once one is set', () => {
    expect(
      errorOf({
        ...minimal,
        TELEGRAM_BOT_TOKEN: telegram.TELEGRAM_BOT_TOKEN,
      }),
    ).toContain(
      'TELEGRAM_WEBHOOK_SECRET: is required when TELEGRAM_BOT_TOKEN is set',
    );
  });

  it('requires all four WhatsApp variables once one is set', () => {
    const message = errorOf({
      ...minimal,
      WHATSAPP_TOKEN: whatsapp.WHATSAPP_TOKEN,
    });
    for (const key of [
      'WHATSAPP_PHONE_NUMBER_ID',
      'WHATSAPP_VERIFY_TOKEN',
      'WHATSAPP_APP_SECRET',
    ]) {
      expect(message).toContain(`${key}: is required when WHATSAPP_TOKEN`);
    }
  });

  it('accepts a reminder template only with WhatsApp configured', () => {
    expect(
      validateEnv({
        ...minimal,
        ...whatsapp,
        WHATSAPP_REMINDER_TEMPLATE: 'visit_reminder',
        WHATSAPP_TEMPLATE_LANG: 'en_US',
      }),
    ).toMatchObject({
      WHATSAPP_REMINDER_TEMPLATE: 'visit_reminder',
      WHATSAPP_TEMPLATE_LANG: 'en_US',
    });
    expect(validateEnv(minimal).WHATSAPP_TEMPLATE_LANG).toBe('en');
    expect(
      errorOf({ ...minimal, WHATSAPP_REMINDER_TEMPLATE: 'visit_reminder' }),
    ).toContain(
      'WHATSAPP_REMINDER_TEMPLATE: needs the WhatsApp variables set too',
    );
  });

  it('rejects malformed values without echoing them', () => {
    const bad = {
      TELEGRAM_BOT_TOKEN: 'not-a-token-value',
      TELEGRAM_WEBHOOK_SECRET: 'short!',
      WHATSAPP_TOKEN: whatsapp.WHATSAPP_TOKEN,
      WHATSAPP_PHONE_NUMBER_ID: 'abc',
      WHATSAPP_VERIFY_TOKEN: 'tiny',
      WHATSAPP_APP_SECRET: 'zz-not-hex-zz',
      WHATSAPP_REMINDER_TEMPLATE: 'Visit Reminder!',
      WHATSAPP_TEMPLATE_LANG: 'english',
      OPENAI_API_KEY: 'pk-not-openai-key-value',
      OPENAI_MODEL: 'gpt 5 with spaces',
      FIRESTORE_EMULATOR_HOST: 'localhost',
    };
    const message = errorOf({ ...minimal, ...bad });

    for (const [key, value] of Object.entries(bad)) {
      if (key === 'WHATSAPP_TOKEN') continue;
      expect(message).toContain(`${key}: must be`);
      expect(message).not.toContain(value);
    }
  });

  it('accepts AI_DAILY_LIMIT from 1 to 1000 and rejects anything else', () => {
    expect(
      validateEnv({ ...minimal, AI_DAILY_LIMIT: '1' }).AI_DAILY_LIMIT,
    ).toBe(1);
    expect(
      validateEnv({ ...minimal, AI_DAILY_LIMIT: '1000' }).AI_DAILY_LIMIT,
    ).toBe(1000);
    expect(validateEnv({ ...minimal, AI_DAILY_LIMIT: '' }).AI_DAILY_LIMIT).toBe(
      15,
    );
    for (const bad of ['0', '1001', '1.5', '-3', 'abc', '1e2', '0x10']) {
      expect(errorOf({ ...minimal, AI_DAILY_LIMIT: bad }), bad).toContain(
        'AI_DAILY_LIMIT: must be a whole number from 1 to 1000',
      );
    }
  });

  it('rejects a business id that is not a document id', () => {
    expect(errorOf({ ...minimal, BUSINESS_ID: 'a/b' })).toContain(
      'BUSINESS_ID: must be a document id',
    );
  });

  it('rejects an invalid project id, PORT and NODE_ENV', () => {
    const message = errorOf({
      FIREBASE_PROJECT_ID: 'Not A Project',
      PORT: '70000',
      NODE_ENV: 'staging',
    });
    expect(message).toContain('FIREBASE_PROJECT_ID');
    expect(message).toContain('PORT');
    expect(message).toContain('NODE_ENV');
  });
});
