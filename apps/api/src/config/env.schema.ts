import { z } from 'zod';

const nonEmpty = z
  .string({ error: 'is required' })
  .trim()
  .min(1, 'is required');

/** A string matching `pattern`; the message says what is expected, never the value. */
const shaped = (pattern: RegExp, what: string) =>
  nonEmpty.regex(pattern, { message: `must be ${what}` });

// Formats, checked loosely enough to accept every real value.
const telegramBotToken = shaped(
  /^\d+:[A-Za-z0-9_-]{30,}$/,
  'a BotFather token (<digits>:<secret>)',
);
// Telegram allows 1–256 chars of A–Z a–z 0–9 _ -; require enough entropy.
const telegramWebhookSecret = shaped(
  /^[A-Za-z0-9_-]{32,256}$/,
  '32–256 characters of A–Z, a–z, 0–9, _ or - (e.g. `openssl rand -hex 32`)',
);
const randomSecret = shaped(
  /^\S{16,}$/,
  'at least 16 characters without spaces (e.g. `openssl rand -hex 32`)',
);
const digits = shaped(/^\d+$/, 'numeric');
const hostPort = shaped(/^[^\s:]+:\d{1,5}$/, 'host:port');

/**
 * A current small, cheap model with structured outputs (strict JSON schema);
 * an intent is a short classification, so mini is plenty (docs/PLAN.md → AI).
 */
export const DEFAULT_OPENAI_MODEL = 'gpt-5.4-mini';

/**
 * Model calls (typed messages) per customer per business-local day
 * (AI_DAILY_LIMIT); past it, free text gets the buttons (docs/PLAN.md → AI).
 */
export const DEFAULT_AI_DAILY_LIMIT = 15;

/** The language the reminder template is created in (WHATSAPP_TEMPLATE_LANG). */
export const DEFAULT_WHATSAPP_TEMPLATE_LANG = 'en';

const WHATSAPP_KEYS = [
  'WHATSAPP_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_APP_SECRET',
] as const;
const EMULATOR_KEYS = [
  'FIREBASE_AUTH_EMULATOR_HOST',
  'FIRESTORE_EMULATOR_HOST',
] as const;
const TELEGRAM_KEYS = [
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_WEBHOOK_SECRET',
] as const;
const SCHEDULER_KEYS = [
  'SCHEDULER_AUDIENCE',
  'SCHEDULER_SERVICE_ACCOUNT',
] as const;

/**
 * Every environment variable the api reads. Validated once at startup, so a
 * bad deploy fails immediately instead of on the first request that needs it.
 * Unknown variables (e.g. the admin app's FIREBASE_WEB_* config) are ignored.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  // The business the bots serve (one per deployment for now).
  BUSINESS_ID: shaped(/^[A-Za-z0-9_-]{1,128}$/, 'a document id').default(
    'fade-and-co',
  ),

  // Firebase Admin. Credentials come from Application Default Credentials
  // (Cloud Run's service account, or GOOGLE_APPLICATION_CREDENTIALS locally);
  // the SDK reads *_EMULATOR_HOST itself when the emulators are running.
  FIREBASE_PROJECT_ID: shaped(
    /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/,
    'a Firebase project id',
  ),
  GOOGLE_APPLICATION_CREDENTIALS: nonEmpty.optional(),
  FIREBASE_AUTH_EMULATOR_HOST: hostPort.optional(),
  FIRESTORE_EMULATOR_HOST: hostPort.optional(),

  // Telegram: required in production, optional otherwise (until the bot
  // exists, #1). Set both or neither; see groupProblems().
  TELEGRAM_BOT_TOKEN: telegramBotToken.optional(),
  TELEGRAM_WEBHOOK_SECRET: telegramWebhookSecret.optional(),

  // Cloud Scheduler → POST /api/internal/reminders/run with an OIDC token:
  // its audience (the endpoint URL) and the scheduler's service account.
  // Required in production; outside it, unset means "no token needed"
  // (local runs). Set both or neither; see groupProblems().
  SCHEDULER_AUDIENCE: z
    .url({
      protocol: /^https$/,
      error: 'must be the reminders endpoint URL (https://…)',
    })
    .optional(),
  SCHEDULER_SERVICE_ACCOUNT: shaped(
    /^[a-z0-9-]+@[a-z0-9.-]+\.gserviceaccount\.com$/,
    'a service-account email (…gserviceaccount.com)',
  ).optional(),

  // WhatsApp Cloud API (M3): optional; all four or none (groupProblems()).
  WHATSAPP_TOKEN: nonEmpty.optional(),
  WHATSAPP_PHONE_NUMBER_ID: digits.optional(),
  WHATSAPP_VERIFY_TOKEN: randomSecret.optional(),
  WHATSAPP_APP_SECRET: shaped(
    /^[a-f0-9]{32}$/i,
    'a 32-character hex app secret',
  ).optional(),
  // The approved message template for reminders outside WhatsApp's 24-hour
  // customer-service window (docs/PLAN.md → Reminders), and its language.
  // Optional: without it those reminders are skipped. Needs WhatsApp set.
  WHATSAPP_REMINDER_TEMPLATE: shaped(
    /^[a-z0-9_]{1,512}$/,
    'a template name (lowercase letters, digits and _)',
  ).optional(),
  WHATSAPP_TEMPLATE_LANG: shaped(
    /^[a-z]{2,3}(_[A-Z]{2})?$/,
    'a template language code such as en or en_US',
  ).default(DEFAULT_WHATSAPP_TEMPLATE_LANG),

  // Free-text booking (M3): optional; without it the bot uses buttons only.
  OPENAI_API_KEY: shaped(/^sk-\S{20,}$/, 'an OpenAI API key (sk-…)').optional(),
  // The model that reads free text into a booking intent (structured outputs).
  OPENAI_MODEL: shaped(
    /^[A-Za-z0-9._:-]{1,100}$/,
    'an OpenAI model id',
  ).default(DEFAULT_OPENAI_MODEL),
  // Typed messages per customer per day that reach the model (cost brake).
  AI_DAILY_LIMIT: shaped(/^\d{1,4}$/, 'a whole number from 1 to 1000')
    .transform(Number)
    .pipe(
      z
        .number()
        .min(1, 'must be a whole number from 1 to 1000')
        .max(1000, 'must be a whole number from 1 to 1000'),
    )
    .default(DEFAULT_AI_DAILY_LIMIT),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Variables that must be set together. Checked on the raw input, outside the
 * zod schema, so they are reported even when another field is invalid (zod
 * skips object-level refinements once a field fails).
 */
function groupProblems(input: Record<string, unknown>): string[] {
  const production = input['NODE_ENV'] === 'production';
  const group = (keys: readonly string[], required: boolean) => {
    const missing = keys.filter((key) => input[key] === undefined);
    if (missing.length === 0 || (!required && missing.length === keys.length)) {
      return [];
    }
    const present = keys.filter((key) => !missing.includes(key)).join(', ');
    return missing.map((key) =>
      required
        ? `${key}: is required in production`
        : `${key}: is required when ${present} is set`,
    );
  };
  // With an emulator host set, the Admin SDK accepts unsigned ID tokens and
  // talks to a local database: never in production.
  const emulators = production
    ? EMULATOR_KEYS.filter((key) => input[key] !== undefined).map(
        (key) => `${key}: must not be set in production`,
      )
    : [];
  // The reminder template is only used through WhatsApp.
  const template =
    input['WHATSAPP_REMINDER_TEMPLATE'] !== undefined &&
    WHATSAPP_KEYS.some((key) => input[key] === undefined)
      ? ['WHATSAPP_REMINDER_TEMPLATE: needs the WhatsApp variables set too']
      : [];
  return [
    ...group(TELEGRAM_KEYS, production),
    ...group(SCHEDULER_KEYS, production),
    ...group(WHATSAPP_KEYS, false),
    ...template,
    ...emulators,
  ];
}

/**
 * `validate` hook for `ConfigModule.forRoot`. The error names the variables
 * and what is wrong with them, never their values.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  // Treat `KEY=` (empty, as in .env.example) the same as an unset variable.
  const input = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== ''),
  );
  const result = envSchema.safeParse(input);
  const problems = [
    ...(result.success
      ? []
      : result.error.issues.map(
          (issue) => `${issue.path.join('.')}: ${issue.message}`,
        )),
    ...groupProblems(input),
  ];
  if (problems.length > 0 || !result.success) {
    throw new Error(
      `Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    );
  }
  return result.data;
}
