/**
 * The webhook over HTTP with the real global auth guard (it's @Public), set
 * up by configureApp like main.ts, and the whole WhatsApp layer down to a
 * fake Graph API: verification handshake, signature checks before parsing,
 * dedupe, statuses, rendering, pagination and a booking start to finish.
 */
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Logger } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { configureApp } from '../app/configure-app';
import { AvailabilityService } from '../availability/availability.service';
import type { BookingService } from '../availability/booking.service';
import { FirebaseAuthGuard } from '../auth/firebase-auth.guard';
import { IdentityProvider } from '../auth/identity.provider';
import { Clock, FixedClock } from '../common/clock';
import {
  AppConfigService,
  type WhatsAppConfig,
} from '../config/app-config.service';
import { ConversationEngine } from '../conversation/conversation.engine';
import { ConversationService } from '../conversation/conversation.service';
import {
  FakeBookingService,
  FakeBookings,
  FakeBusinesses,
  FakeConversations,
  FakeCustomers,
  FakeDaysOff,
  FakeHours,
  FakeServices,
  FakeStaff,
  FakeWhatsAppClient,
  fakeFreeTextPlanner,
  MemoryProcessedUpdates,
  MemoryWhatsAppMenus,
  Store,
} from '../testing/fakes';
import {
  FAKE_PHONE_NUMBER_ID,
  FAKE_WA_ID,
  inboundMessage,
  replyMessage,
  textMessage,
  webhookBody,
} from '../testing/whatsapp';
import { ProcessedUpdatesRepository } from '../webhooks/processed-updates.repository';
import { WhatsAppAdapter } from './whatsapp.adapter';
import { WhatsAppClient } from './whatsapp.client';
import { WhatsAppController } from './whatsapp.controller';
import { WhatsAppMenusRepository } from './whatsapp-menus.repository';
import {
  WHATSAPP_DEDUPE_TTL_HOURS,
  WhatsAppUpdatesService,
} from './whatsapp-updates.service';

// Fake-shaped values only: never real credentials.
const APP_SECRET = 'f'.repeat(32);
const VERIFY_TOKEN = 'verify-token-for-tests-only';
const B = 'fade-and-co';
const NOW = new Date('2026-11-30T05:00:00Z'); // Monday 09:00 in Yerevan

const sign = (raw: string, secret = APP_SECRET) =>
  `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

describe('WhatsApp webhook', () => {
  let app: NestExpressApplication;
  let url: string;
  let graph: FakeWhatsAppClient;
  let processed: MemoryProcessedUpdates;
  let menus: MemoryWhatsAppMenus;
  const d = new Store();
  let configured = true;

  beforeAll(async () => {
    const clock = new FixedClock(NOW);
    const availability = new AvailabilityService(
      new FakeBusinesses(d),
      new FakeServices(d),
      new FakeStaff(d),
      new FakeHours(d),
      new FakeDaysOff(d),
      new FakeBookings(d),
      clock,
    );
    const config = {
      businessId: B,
      telegram: null,
      get whatsapp(): WhatsAppConfig | null {
        return configured
          ? {
              token: 'fake-token',
              phoneNumberId: FAKE_PHONE_NUMBER_ID,
              verifyToken: VERIFY_TOKEN,
              appSecret: APP_SECRET,
              reminderTemplate: null,
            }
          : null;
      },
    } as unknown as AppConfigService;
    const engine = new ConversationEngine(
      new FakeBusinesses(d),
      new FakeServices(d),
      new FakeStaff(d),
      new FakeBookings(d),
      new FakeCustomers(d),
      new FakeConversations(d),
      availability,
      new FakeBookingService(d, availability) as unknown as BookingService,
      clock,
      fakeFreeTextPlanner(d, availability),
    );
    graph = new FakeWhatsAppClient();
    processed = new MemoryProcessedUpdates();
    menus = new MemoryWhatsAppMenus();
    const moduleRef = await Test.createTestingModule({
      controllers: [WhatsAppController],
      providers: [
        WhatsAppAdapter,
        WhatsAppUpdatesService,
        { provide: AppConfigService, useValue: config },
        {
          provide: ConversationService,
          useValue: new ConversationService(engine, config),
        },
        { provide: WhatsAppClient, useValue: graph },
        { provide: ProcessedUpdatesRepository, useValue: processed },
        { provide: WhatsAppMenusRepository, useValue: menus },
        { provide: Clock, useValue: clock },
        // The real global guard: the webhook must pass it without a Firebase token.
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
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = `${await app.getUrl()}/api/whatsapp/webhook`;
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

  beforeEach(async () => {
    Object.assign(d, new Store());
    d.business = {
      id: B,
      name: 'Fade & Co Barbershop',
      timezone: 'Asia/Yerevan',
      currency: 'AMD',
      slotStepMin: 15,
      minLeadMin: 60,
      horizonDays: 14,
      address: '',
      phone: '',
    };
    d.services = [
      {
        id: 'haircut',
        name: 'Haircut',
        durationMin: 45,
        price: 6000,
        active: true,
        order: 1,
      },
    ];
    d.staff = [
      {
        id: 'aram',
        name: 'Aram',
        serviceIds: ['haircut'],
        active: true,
        order: 1,
      },
    ];
    // Tuesdays 10:00–20:00: 38 starts for a 45-minute haircut → several pages.
    await new FakeHours(d).setDay(B, 'aram', 2, [
      { start: '10:00', end: '20:00' },
    ]);
    graph.sent.length = 0;
    graph.fail = null;
    processed.seen.clear();
    processed.fail = false;
    menus.menus.clear();
    menus.fail = false;
    configured = true;
  });

  /** POSTs `body` (an object, or raw text) signed with `signature` (default: correct). */
  const post = (
    body: unknown,
    signature: string | null | ((raw: string) => string) = sign,
  ) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const header = typeof signature === 'function' ? signature(raw) : signature;
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(header !== null ? { 'X-Hub-Signature-256': header } : {}),
      },
      body: raw,
    });
  };
  const send = (...messages: unknown[]) => post(webhookBody(messages));
  const press = (title: string, kind: 'button' | 'list' = 'list') =>
    send(replyMessage(graph.payload(title), kind));

  describe('GET verification', () => {
    const verify = (query: Record<string, string>) =>
      fetch(`${url}?${new URLSearchParams(query)}`);

    it('answers hub.challenge as plain text for the right token', async () => {
      const res = await verify({
        'hub.mode': 'subscribe',
        'hub.verify_token': VERIFY_TOKEN,
        'hub.challenge': '1158201444',
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
      expect(await res.text()).toBe('1158201444');
    });

    it('is 403 for a wrong or missing token, another mode or a bad challenge', async () => {
      const refused: Record<string, string>[] = [
        {
          'hub.mode': 'subscribe',
          'hub.verify_token': 'wrong',
          'hub.challenge': '1',
        },
        {
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN.slice(1),
          'hub.challenge': '1',
        },
        { 'hub.mode': 'subscribe', 'hub.challenge': '1' },
        {
          'hub.mode': 'unsubscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '1',
        },
        {
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '<script>',
        },
        { 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN },
        {},
      ];
      for (const query of refused) {
        const res = await verify(query);
        expect(res.status).toBe(403);
        expect(await res.text()).not.toContain('<script>');
      }
    });

    it('is 404 when WhatsApp isn’t configured', async () => {
      configured = false;
      const res = await verify({
        'hub.mode': 'subscribe',
        'hub.verify_token': VERIFY_TOKEN,
        'hub.challenge': '1',
      });
      expect(res.status).toBe(404);
    });
  });

  describe('POST signature', () => {
    it('rejects missing, invalid, wrong-length and wrong-secret signatures before doing anything', async () => {
      const body = webhookBody([textMessage('hi')]);
      for (const signature of [
        null,
        '',
        'sha256=',
        'sha256=deadbeef',
        (raw: string) => sign(raw).slice(0, -2),
        (raw: string) => `${sign(raw)}00`,
        (raw: string) => sign(raw).replace('sha256=', 'sha1='),
        (raw: string) => sign(raw, '0'.repeat(32)),
      ]) {
        expect((await post(body, signature)).status).toBe(401);
      }
      expect(graph.sent).toHaveLength(0);
      expect(processed.seen.size).toBe(0);
    });

    it('rejects a tampered body (signed, then changed)', async () => {
      const raw = JSON.stringify(webhookBody([textMessage('hi')]));
      const signature = sign(raw);
      const res = await post(raw.replace('hi', 'yo'), signature);
      expect(res.status).toBe(401);
      expect(graph.sent).toHaveLength(0);
    });

    it('checks the signature before parsing: malformed JSON is 401 unsigned, 400 signed', async () => {
      expect((await post('{not json', 'sha256=' + '0'.repeat(64))).status).toBe(
        401,
      );
      expect((await post('{not json', null)).status).toBe(401);
      expect((await post('{not json')).status).toBe(400);
    });

    it('verifies the exact bytes received (whitespace and key order kept)', async () => {
      const raw = `{ "entry": [], "object":   "whatsapp_business_account" }`;
      expect((await post(raw)).status).toBe(200);
    });

    it('refuses bodies over the size limit', async () => {
      const raw = JSON.stringify({ pad: 'x'.repeat(600 * 1024) });
      expect((await post(raw)).status).toBe(413);
    });

    it('is 404 when WhatsApp isn’t configured', async () => {
      configured = false;
      expect((await send(textMessage('hi'))).status).toBe(404);
    });
  });

  it('answers a greeting with the main menu as reply buttons', async () => {
    const res = await send(textMessage('Hi'));
    expect(res.status).toBe(200);
    expect(graph.sent).toHaveLength(1);
    expect(graph.sent[0].to).toBe(FAKE_WA_ID);
    expect(graph.last.type).toBe('interactive');
    expect(graph.text()).toContain('Welcome to Fade & Co Barbershop!');
    expect(graph.choices().map((c) => c.title)).toEqual([
      'Book an appointment',
      'My bookings',
    ]);
    // The customer was recorded with their WhatsApp name and number.
    expect(d.customers.get(`whatsapp_${FAKE_WA_ID}`)).toMatchObject({
      channel: 'whatsapp',
      name: 'Anna',
      phone: `+${FAKE_WA_ID}`,
    });
  });

  it('books a haircut through buttons and list rows, paging through the times', async () => {
    await send(textMessage('/book'));
    expect(graph.last.type).toBe('interactive');
    // Services are a list (label over 20 characters), split into title + description.
    await press('Haircut');
    await press('Aram');
    await press('Tue 1 Dec');
    expect(graph.text()).toBe('Tue 1 Dec: which time?\n\n(page 1 of 6)');
    expect(graph.choices().map((c) => c.title)).toEqual([
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '11:30',
      'More…',
      '« Back',
      'Main menu',
    ]);
    // "More…" is answered by the adapter from the stored menu: no engine turn.
    await press('More…');
    expect(graph.text()).toBe('Tue 1 Dec: which time?\n\n(page 2 of 6)');
    expect(graph.choices()[0].title).toBe('11:45');
    await press('12:30');
    expect(graph.text()).toBe(
      'Book Haircut with Aram, Tue 1 Dec, 12:30 (45 min, 6,000 AMD)?',
    );
    await press('✅ Confirm', 'button');
    expect(graph.text()).toContain(
      '✅ Booked: Haircut with Aram, Tue 1 Dec, 12:30',
    );
    expect(d.bookings).toHaveLength(1);
    expect(d.bookings[0]).toMatchObject({
      customerId: `whatsapp_${FAKE_WA_ID}`,
      source: 'whatsapp',
    });
  });

  it('« Back and Main menu work from a later page', async () => {
    await send(textMessage('/book'));
    await press('Haircut');
    await press('Aram');
    await press('Tue 1 Dec');
    await press('More…');
    await press('« Back');
    expect(graph.text()).toBe('Which day?');
  });

  it('times from an old page are re-checked by the engine; a forged page row is a stale button', async () => {
    await send(textMessage('/book'));
    await press('Haircut');
    await press('Aram');
    await press('Tue 1 Dec');
    const oldMore = graph.payload('More…');
    await send(textMessage('/start')); // The conversation moved on.
    await send(replyMessage(oldMore));
    // The stored menu still matches, so the page is shown; but a time from it is stale now.
    await press('11:45');
    expect(graph.text()).toContain('That option is no longer available.');

    // A forged page key never reaches a stored menu: the engine answers it.
    await send(replyMessage('wa:pg:AAAAAAAAAA:1'));
    expect(graph.text()).toContain('That option is no longer available.');
  });

  it('a failed menu save still sends the first page; its "More…" then reads as stale', async () => {
    await send(textMessage('/book'));
    await press('Haircut');
    await press('Aram');
    menus.fail = true;
    await press('Tue 1 Dec');
    expect(graph.text()).toBe('Tue 1 Dec: which time?\n\n(page 1 of 6)');
    await press('More…');
    expect(graph.text()).toContain('That option is no longer available.');
  });

  it('a retried delivery (same message id) is handled once, with a long TTL', async () => {
    const message = textMessage('Hi');
    await send(message);
    expect((await send(message)).status).toBe(200);
    expect(graph.sent).toHaveLength(1);
    expect([...processed.seen.values()]).toEqual([WHATSAPP_DEDUPE_TTL_HOURS]);
    // The key is a hash: wamids contain `/` and `+`, which can't be document ids.
    expect([...processed.seen.keys()][0]).toMatch(/^whatsapp_[0-9a-f]{40}$/);
  });

  it('answers 200 to status updates and ignored events, without claiming anything', async () => {
    const statuses = [
      {
        id: 'wamid.OUT1',
        status: 'read',
        timestamp: '1764478800',
        recipient_id: FAKE_WA_ID,
      },
    ];
    for (const body of [
      webhookBody([], { statuses }),
      webhookBody([textMessage('hi')], { phoneNumberId: '999' }),
      webhookBody([
        inboundMessage({ type: 'reaction', reaction: { emoji: '👍' } }),
      ]),
      { object: 'whatsapp_business_account', entry: [] },
      { hello: 'world' },
      [],
      'null',
    ]) {
      expect((await post(body)).status).toBe(200);
    }
    expect(graph.sent).toHaveLength(0);
    expect(processed.seen.size).toBe(0);
  });

  it('answers media with a short note and a Main menu button', async () => {
    await send(inboundMessage({ type: 'image', image: { id: 'm1' } }));
    expect(graph.text()).toBe(
      'Sorry, I can only read text messages and buttons.',
    );
    expect(graph.choices()).toEqual([{ id: 'nav:home', title: 'Main menu' }]);
  });

  it('handles every message of a batch, in order', async () => {
    await send(textMessage('/start'), textMessage('/help'));
    expect(graph.sent).toHaveLength(2);
    expect(graph.text()).toContain('I can book, reschedule and cancel');
  });

  it('a failed claim is a 500, so Meta retries the delivery later', async () => {
    processed.fail = true;
    expect((await send(textMessage('Hi'))).status).toBe(500);
    expect(graph.sent).toHaveLength(0);
  });

  it('a failed Graph send still answers 200 (no replay of the message)', async () => {
    graph.fail = new Error('Graph down');
    expect((await send(textMessage('Hi'))).status).toBe(200);
  });

  it('the reminder buttons work from a template quick reply', async () => {
    await send(
      inboundMessage({
        type: 'button',
        button: { payload: 'rem:k:missing', text: 'Keep' },
      }),
    );
    expect(graph.sent).toHaveLength(1);
    expect(graph.text()).not.toBe('');
  });
});
