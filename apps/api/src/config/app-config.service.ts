import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env.schema';

export interface FirebaseConfig {
  projectId: string;
}

export interface TelegramConfig {
  botToken: string;
  webhookSecret: string;
}

/** Who may call the reminders endpoint (Cloud Scheduler's OIDC token). */
export interface SchedulerConfig {
  /** The `aud` the token must carry: the endpoint URL. */
  audience: string;
  /** The service account the scheduler job signs as. */
  serviceAccount: string;
}

export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  verifyToken: string;
  appSecret: string;
  /**
   * The approved template for reminders outside the 24-hour window, or
   * `null` (WHATSAPP_REMINDER_TEMPLATE unset: those reminders are skipped).
   */
  reminderTemplate: { name: string; language: string } | null;
}

export interface OpenAiConfig {
  apiKey: string;
  /** e.g. `gpt-5.4-mini` (OPENAI_MODEL, with a default). */
  model: string;
}

/**
 * Typed access to the validated environment. Inject this instead of reading
 * `process.env`. Never log or return the token/secret/key values.
 *
 * Optional channels return `null` when not configured; the schema guarantees
 * their variables are set together or not at all.
 */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  get nodeEnv(): Env['NODE_ENV'] {
    return this.get('NODE_ENV');
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  get port(): number {
    return this.get('PORT');
  }

  /** The business document the bots serve, e.g. `fade-and-co`. */
  get businessId(): string {
    return this.get('BUSINESS_ID');
  }

  /** True when FIRESTORE_EMULATOR_HOST is set (local development). */
  get firestoreEmulated(): boolean {
    return this.get('FIRESTORE_EMULATOR_HOST') !== undefined;
  }

  get firebase(): FirebaseConfig {
    return { projectId: this.get('FIREBASE_PROJECT_ID') };
  }

  get telegram(): TelegramConfig | null {
    const botToken = this.get('TELEGRAM_BOT_TOKEN');
    const webhookSecret = this.get('TELEGRAM_WEBHOOK_SECRET');
    return botToken && webhookSecret ? { botToken, webhookSecret } : null;
  }

  /** `null` outside production when unset: the endpoint needs no token then. */
  get scheduler(): SchedulerConfig | null {
    const audience = this.get('SCHEDULER_AUDIENCE');
    const serviceAccount = this.get('SCHEDULER_SERVICE_ACCOUNT');
    return audience && serviceAccount ? { audience, serviceAccount } : null;
  }

  get whatsapp(): WhatsAppConfig | null {
    const token = this.get('WHATSAPP_TOKEN');
    const phoneNumberId = this.get('WHATSAPP_PHONE_NUMBER_ID');
    const verifyToken = this.get('WHATSAPP_VERIFY_TOKEN');
    const appSecret = this.get('WHATSAPP_APP_SECRET');
    const template = this.get('WHATSAPP_REMINDER_TEMPLATE');
    return token && phoneNumberId && verifyToken && appSecret
      ? {
          token,
          phoneNumberId,
          verifyToken,
          appSecret,
          reminderTemplate: template
            ? { name: template, language: this.get('WHATSAPP_TEMPLATE_LANG') }
            : null,
        }
      : null;
  }

  get openai(): OpenAiConfig | null {
    const apiKey = this.get('OPENAI_API_KEY');
    return apiKey ? { apiKey, model: this.get('OPENAI_MODEL') } : null;
  }

  /**
   * Typed messages per customer per business-local day that reach the model
   * (AI_DAILY_LIMIT, default 15); only used when `openai` is configured.
   */
  get aiDailyLimit(): number {
    return this.get('AI_DAILY_LIMIT');
  }

  private get<K extends keyof Env>(key: K): Env[K] {
    const value = this.config.get(key, { infer: true });
    // ConfigService falls back to process.env for optional keys the schema
    // left out, so `KEY=` can come back as '': normalise it to "unset".
    return (value === '' ? undefined : value) as Env[K];
  }
}
