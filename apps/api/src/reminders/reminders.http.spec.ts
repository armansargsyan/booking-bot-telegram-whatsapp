/**
 * `POST /api/internal/reminders/run` over HTTP, set up like main.ts (the
 * token check before the body parser, the global Firebase guard), with a
 * fake OIDC verifier and a fake reminders run (no network beyond localhost).
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { type INestApplication, Logger } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { ReminderRunResponse } from '@booking-bot/shared';
import { configureApp } from '../app/configure-app';
import { FirebaseAuthGuard } from '../auth/firebase-auth.guard';
import { IdentityProvider } from '../auth/identity.provider';
import {
  AppConfigService,
  type SchedulerConfig,
} from '../config/app-config.service';
import { RemindersController } from './reminders.controller';
import { RemindersService } from './reminders.service';
import { type OidcClaims, OidcVerifier, SchedulerAuth } from './scheduler-auth';
import { SchedulerGuard } from './scheduler.guard';

const AUDIENCE = 'https://api.example.com/api/internal/reminders/run';
const ACCOUNT = 'scheduler@demo-project.iam.gserviceaccount.com';
const GOOD: OidcClaims = {
  iss: 'https://accounts.google.com',
  email: ACCOUNT,
  email_verified: true,
};

/** Tokens the fake verifier accepts for AUDIENCE, and their claims. */
const TOKENS: Record<string, OidcClaims> = {
  good: GOOD,
  'short-issuer': { ...GOOD, iss: 'accounts.google.com' },
  'other-account': {
    ...GOOD,
    email: 'someone@demo-project.iam.gserviceaccount.com',
  },
  unverified: { ...GOOD, email_verified: false },
  'other-issuer': { ...GOOD, iss: 'https://evil.example.com' },
  'no-email': { iss: GOOD.iss },
};

class FakeVerifier extends OidcVerifier {
  audiences: string[] = [];
  async verify(token: string, audience: string): Promise<OidcClaims> {
    this.audiences.push(audience);
    // A token minted for another audience fails verification itself.
    const claims = TOKENS[token];
    if (!claims || audience !== AUDIENCE) {
      throw new Error(`Wrong recipient, payload audience != ${audience}`);
    }
    return claims;
  }
}

describe('reminders endpoint', () => {
  let app: INestApplication;
  let url: string;
  let scheduler: SchedulerConfig | null;
  let production: boolean;
  const verifier = new FakeVerifier();
  const result: ReminderRunResponse = {
    due: 1,
    sent: 1,
    skipped: 0,
    failed: 0,
  };
  const run = vi.fn<() => Promise<ReminderRunResponse>>();

  beforeAll(async () => {
    const config = {
      get scheduler() {
        return scheduler;
      },
      get isProduction() {
        return production;
      },
      telegram: null,
    } as unknown as AppConfigService;
    const moduleRef = await Test.createTestingModule({
      controllers: [RemindersController],
      providers: [
        SchedulerAuth,
        SchedulerGuard,
        { provide: OidcVerifier, useValue: verifier },
        { provide: RemindersService, useValue: { run } },
        { provide: AppConfigService, useValue: config },
        { provide: APP_GUARD, useClass: FirebaseAuthGuard },
        {
          provide: IdentityProvider,
          useValue: { verifyIdToken: () => Promise.reject(new Error('no')) },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
      bodyParser: false,
    });
    configureApp(app as NestExpressApplication);
    await app.listen(0, '127.0.0.1');
    url = `${await app.getUrl()}/api/internal/reminders/run`;
    Logger.overrideLogger(false);
  });

  afterAll(async () => {
    await app.close();
    Logger.overrideLogger([
      'log',
      'error',
      'warn',
      'debug',
      'verbose',
      'fatal',
    ]);
  });

  beforeEach(() => {
    scheduler = { audience: AUDIENCE, serviceAccount: ACCOUNT };
    production = true;
    verifier.audiences = [];
    run.mockReset();
    run.mockResolvedValue(result);
  });

  const post = (token?: string, init: RequestInit = {}) =>
    fetch(url, {
      method: 'POST',
      ...init,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init.headers as Record<string, string>),
      },
    });

  it('runs with a valid Cloud Scheduler token', async () => {
    const response = await post('good');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    expect(run).toHaveBeenCalledOnce();
    // Checked for the configured audience (by the middleware and the guard).
    expect(verifier.audiences).toEqual([AUDIENCE, AUDIENCE]);
  });

  it('accepts the issuer without https://, as Google issues both', async () => {
    expect((await post('short-issuer')).status).toBe(200);
  });

  it.each([
    ['no token', undefined],
    ['an unknown token', 'forged'],
    ['another service account', 'other-account'],
    ['an unverified email', 'unverified'],
    ['another issuer', 'other-issuer'],
    ['no email', 'no-email'],
  ])('refuses %s with 401 and runs nothing', async (_name, token) => {
    const response = await post(token);
    expect(response.status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a token for another audience', async () => {
    scheduler = {
      audience: 'https://other.example.com/run',
      serviceAccount: ACCOUNT,
    };
    expect((await post('good')).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it('a Firebase ID token is not enough (and is not what is checked)', async () => {
    const response = await post('firebase-id-token');
    expect(response.status).toBe(401);
  });

  it('rejects before parsing the body', async () => {
    const response = await post(undefined, {
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    // A parsed body would have been a 400.
    expect(response.status).toBe(401);
  });

  it('is open outside production only when no scheduler is configured (local runs)', async () => {
    scheduler = null;
    production = false;
    expect((await post()).status).toBe(200);

    production = true;
    expect((await post()).status).toBe(401);
    expect((await post('good')).status).toBe(401);
    expect(run).toHaveBeenCalledOnce();
  });

  it('with a scheduler configured, a token is needed in development too', async () => {
    production = false;
    expect((await post()).status).toBe(401);
  });

  it('answers 503 with the counts when a reminder failed, so the scheduler retries', async () => {
    run.mockResolvedValue({ due: 2, sent: 1, skipped: 0, failed: 1 });
    const response = await post('good');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ due: 2, sent: 1, failed: 1 });
  });

  it('does not leak internal errors', async () => {
    run.mockRejectedValue(new Error('Firestore exploded at /secret/path'));
    const response = await post('good');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('secret');
  });
});
