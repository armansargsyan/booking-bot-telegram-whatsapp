import { describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { AppConfigService } from '../config/app-config.service';
import {
  GrammyTelegramClient,
  TelegramClient,
  telegramClientProvider,
} from './telegram.client';

function client() {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const method = String(url).split('/').at(-1) ?? '';
    calls.push({ method, body: JSON.parse(String(init?.body ?? '{}')) });
    const result =
      method === 'getUpdates'
        ? []
        : method === 'getWebhookInfo'
          ? { url: '', pending_update_count: 0 }
          : true;
    return new Response(JSON.stringify({ ok: true, result }), {
      headers: { 'Content-Type': 'application/json' },
    });
  });
  const c = new GrammyTelegramClient(
    {
      telegram: {
        botToken: '123:fake-token-for-tests',
        webhookSecret: 'x'.repeat(32),
      },
    },
    fetchImpl as unknown as typeof fetch,
  );
  return { c, calls };
}

describe('GrammyTelegramClient', () => {
  it('sends plain text with the keyboard and no link previews', async () => {
    const { c, calls } = client();
    await c.sendMessage('42', 'Hi <b>there</b>', {
      inline_keyboard: [[{ text: 'Ok', callback_data: 'ok:abc' }]],
    });
    expect(calls[0].method).toBe('sendMessage');
    expect(calls[0].body).toMatchObject({
      chat_id: '42',
      text: 'Hi <b>there</b>',
      reply_markup: {
        inline_keyboard: [[{ text: 'Ok', callback_data: 'ok:abc' }]],
      },
      link_preview_options: { is_disabled: true },
    });
    expect(calls[0].body).not.toHaveProperty('parse_mode');
  });

  it('polls and sets the webhook with the allowed update types and the secret', async () => {
    const { c, calls } = client();
    await c.getUpdates(7, 25);
    await c.setWebhook(
      'https://api.example.com/api/telegram/webhook',
      'x'.repeat(32),
    );
    expect(calls[0].body).toMatchObject({
      offset: 7,
      timeout: 25,
      allowed_updates: ['message', 'callback_query'],
    });
    expect(calls[1].body).toMatchObject({
      url: 'https://api.example.com/api/telegram/webhook',
      secret_token: 'x'.repeat(32),
      allowed_updates: ['message', 'callback_query'],
    });
  });

  it('refuses to work without a token', async () => {
    const c = new GrammyTelegramClient({ telegram: null });
    await expect(c.sendMessage('1', 'x')).rejects.toThrow(
      'Telegram is not configured',
    );
  });
});

describe('telegramClientProvider', () => {
  it('resolves in Nest from AppConfigService', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        telegramClientProvider,
        { provide: AppConfigService, useValue: { telegram: null } },
      ],
    }).compile();
    expect(moduleRef.get(TelegramClient)).toBeInstanceOf(GrammyTelegramClient);
  });
});
