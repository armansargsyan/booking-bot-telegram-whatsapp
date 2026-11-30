/**
 * The webhook over HTTP with the real global auth guard (it's @Public) and
 * the whole Telegram layer down to a fake Bot API: secret checks, dedupe,
 * button answers, and a conversation start to finish.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { InlineKeyboardButton, Update } from 'grammy/types';
import { AvailabilityService } from '../availability/availability.service';
import type { BookingService } from '../availability/booking.service';
import { FirebaseAuthGuard } from '../auth/firebase-auth.guard';
import { IdentityProvider } from '../auth/identity.provider';
import { Clock, FixedClock } from '../common/clock';
import { configureApp } from '../app/configure-app';
import { AppConfigService } from '../config/app-config.service';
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
  fakeFreeTextPlanner,
  Store,
} from '../testing/fakes';
import { ProcessedUpdatesRepository } from '../webhooks/processed-updates.repository';
import { TelegramAdapter } from './telegram.adapter';
import { TelegramClient, type WebhookInfo } from './telegram.client';
import { TelegramController } from './telegram.controller';
import { TelegramUpdatesService } from './telegram-updates.service';

const SECRET = 'w'.repeat(40);
const B = 'fade-and-co';
const NOW = new Date('2026-11-30T05:00:00Z');

class FakeBotApi extends TelegramClient {
  sent: {
    chatId: string;
    text: string;
    keyboard?: InlineKeyboardButton[][];
  }[] = [];
  answered: string[] = [];
  failAnswers = false;
  async sendMessage(
    chatId: string,
    text: string,
    markup?: { inline_keyboard: InlineKeyboardButton[][] },
  ) {
    this.sent.push({ chatId, text, keyboard: markup?.inline_keyboard });
  }
  async answerCallbackQuery(id: string) {
    if (this.failAnswers) throw new Error('Bad Request: query is too old');
    this.answered.push(id);
  }
  async getUpdates(): Promise<Update[]> {
    return [];
  }
  async setWebhook() {
    // not used here
  }
  async deleteWebhook() {
    // not used here
  }
  async getWebhookInfo(): Promise<WebhookInfo> {
    return { url: '', pendingUpdates: 0, lastError: null };
  }
  /** The callback data of the button with this label in the last message. */
  payload(label: string): string {
    const rows = this.sent.at(-1)?.keyboard ?? [];
    const button = rows
      .flat()
      .find((b) => b.text === label || b.text.startsWith(label));
    if (!button || !('callback_data' in button))
      throw new Error(`no button ${label}`);
    return button.callback_data as string;
  }
}

class MemoryProcessed extends ProcessedUpdatesRepository {
  seen = new Set<string>();
  fail = false;
  async claim(_b: string, key: string) {
    if (this.fail) throw new Error('14 UNAVAILABLE: firestore');
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }
}

describe('Telegram webhook', () => {
  let app: NestExpressApplication;
  let url: string;
  let bot: FakeBotApi;
  let processed: MemoryProcessed;
  const d = new Store();
  let telegramConfigured = true;
  let breakEngine = false;
  let nextId = 100;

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
      get telegram() {
        return telegramConfigured
          ? { botToken: '1:x', webhookSecret: SECRET }
          : null;
      },
    } as unknown as AppConfigService;
    const realEngine = new ConversationEngine(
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
    // Lets a test make the engine throw, to see what the customer gets.
    const engine = {
      handle: (...args: Parameters<ConversationEngine['handle']>) =>
        breakEngine
          ? Promise.reject(new Error('boom at /secret/stack'))
          : realEngine.handle(...args),
    } as ConversationEngine;
    bot = new FakeBotApi();
    processed = new MemoryProcessed();
    const moduleRef = await Test.createTestingModule({
      controllers: [TelegramController],
      providers: [
        TelegramAdapter,
        TelegramUpdatesService,
        { provide: AppConfigService, useValue: config },
        {
          provide: ConversationService,
          useValue: new ConversationService(engine, config),
        },
        { provide: TelegramClient, useValue: bot },
        { provide: ProcessedUpdatesRepository, useValue: processed },
        { provide: Clock, useValue: clock },
        // The real global guard: the webhook must pass it without a Firebase token.
        { provide: APP_GUARD, useClass: FirebaseAuthGuard },
        {
          provide: IdentityProvider,
          useValue: { verifyIdToken: () => Promise.reject(new Error('no')) },
        },
      ],
    }).compile();
    // Set up exactly like main.ts: the secret check runs before the body parser.
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
      bodyParser: false,
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = `${await app.getUrl()}/api/telegram/webhook`;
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
    await new FakeHours(d).setDay(B, 'aram', 2, [
      { start: '10:00', end: '12:00' },
    ]);
    bot.sent = [];
    bot.answered = [];
    bot.failAnswers = false;
    processed.seen.clear();
    processed.fail = false;
    telegramConfigured = true;
    breakEngine = false;
  });

  const from = { id: 42, is_bot: false, first_name: 'Anna' };
  const chat = { id: 42, type: 'private', first_name: 'Anna' };
  const textUpdate = (text: string) => ({
    update_id: nextId++,
    message: { message_id: 1, date: 0, chat, from, text },
  });
  const pressUpdate = (data: string) => ({
    update_id: nextId++,
    callback_query: {
      id: `cb${nextId}`,
      from,
      chat_instance: 'x',
      data,
      message: { message_id: 1, date: 0, chat },
    },
  });

  const post = (body: unknown, secret: string | null = SECRET, raw = false) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret !== null
          ? { 'X-Telegram-Bot-Api-Secret-Token': secret }
          : {}),
      },
      body: raw ? (body as string) : JSON.stringify(body),
    });

  it('an app without RemindersModule fails the reminders path closed, as JSON', async () => {
    const response = await fetch(
      url.replace('/api/telegram/webhook', '/api/internal/reminders/run'),
      { method: 'POST' },
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      statusCode: 500,
      message: 'Internal server error',
    });
  });

  it('rejects requests without the right secret before doing anything', async () => {
    for (const secret of [null, '', 'wrong', SECRET.slice(1), SECRET + 'x']) {
      expect((await post(textUpdate('/start'), secret)).status).toBe(401);
    }
    expect(bot.sent).toHaveLength(0);
    expect(processed.seen.size).toBe(0);
  });

  it('never parses an unverified body (the secret is checked first)', async () => {
    // Not JSON at all: with the wrong secret it's a 401, not a parse error.
    expect((await post('{not json', 'wrong', true)).status).toBe(401);
    // With the right secret the parser runs and rejects it.
    expect((await post('{not json', SECRET, true)).status).toBe(400);
  });

  it('is a 404 when Telegram isn’t configured', async () => {
    telegramConfigured = false;
    expect((await post(textUpdate('/start'))).status).toBe(404);
  });

  it('answers /start with the main menu as an inline keyboard', async () => {
    const res = await post(textUpdate('/start'));
    expect(res.status).toBe(200);
    expect(bot.sent).toHaveLength(1);
    expect(bot.sent[0]).toMatchObject({
      chatId: '42',
      text: 'Welcome to Fade & Co Barbershop! What would you like to do?',
    });
    expect(bot.sent[0].keyboard?.flat().map((b) => b.text)).toEqual([
      'Book an appointment',
      'My bookings',
    ]);
  });

  it('books a haircut through buttons, answering every button press', async () => {
    await post(textUpdate('/book'));
    for (const label of [
      'Haircut',
      'Aram',
      'Tue 1 Dec',
      '10:00',
      '✅ Confirm',
    ]) {
      await post(pressUpdate(bot.payload(label)));
    }
    expect(bot.sent.at(-1)?.text).toContain(
      '✅ Booked: Haircut with Aram, Tue 1 Dec, 10:00',
    );
    expect(bot.answered).toHaveLength(5);
    expect(d.bookings).toHaveLength(1);
    expect(d.bookings[0]).toMatchObject({
      customerId: 'telegram_42',
      source: 'telegram',
    });
  });

  it('a retried delivery (same update_id) is handled once', async () => {
    const update = textUpdate('/start');
    await post(update);
    expect((await post(update)).status).toBe(200);
    expect(bot.sent).toHaveLength(1);
  });

  it('ignores what it doesn’t serve, with a 200 so Telegram doesn’t retry', async () => {
    const group = {
      update_id: nextId++,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: -1, type: 'group', title: 'G' },
        from,
        text: '/start',
      },
    };
    const malformed = {
      update_id: nextId++,
      message: { message_id: 1, date: 0, chat, from, text: 123 },
    };
    const noFrom = {
      update_id: nextId++,
      callback_query: {
        id: 'x',
        data: 'ok',
        message: { message_id: 1, date: 0, chat },
      },
    };
    for (const body of [
      malformed,
      noFrom,
      group,
      { update_id: nextId++ },
      { hello: 'world' },
      [],
    ]) {
      expect((await post(body)).status).toBe(200);
    }
    expect(bot.sent).toHaveLength(0);
    // Nothing ignored was claimed.
    expect(processed.seen.size).toBe(0);
  });

  it('a failed callback answer doesn’t block the reply', async () => {
    await post(textUpdate('/start'));
    bot.failAnswers = true;
    await post(pressUpdate(bot.payload('Book an appointment')));
    expect(bot.sent.at(-1)?.text).toBe('Which service would you like?');
  });

  it('an engine error still answers 200 with the generic reply, no stack trace', async () => {
    breakEngine = true;
    const res = await post(textUpdate('/start'));
    expect(res.status).toBe(200);
    expect(bot.sent.at(-1)?.text).toBe(
      'Sorry, something went wrong on our side. Please try again.',
    );
    expect(JSON.stringify(bot.sent)).not.toContain('secret/stack');
  });

  it('a failed claim is a 500, so Telegram retries the update later', async () => {
    processed.fail = true;
    const res = await post(textUpdate('/start'));
    expect(res.status).toBe(500);
    expect(bot.sent).toHaveLength(0);
  });

  it('commands work from the middle of a flow', async () => {
    await post(textUpdate('/book'));
    await post(pressUpdate(bot.payload('Haircut')));
    await post(textUpdate('/help'));
    expect(bot.sent.at(-1)?.text).toContain(
      'I can book, reschedule and cancel appointments.',
    );
    await post(textUpdate('/book'));
    await post(pressUpdate(bot.payload('Haircut')));
    await post(textUpdate('/mybookings'));
    expect(bot.sent.at(-1)?.text).toContain('You have no upcoming bookings.');
    await post(textUpdate('/cancel'));
    expect(bot.sent.at(-1)?.text).toContain('You have no upcoming bookings.');
  });
});
