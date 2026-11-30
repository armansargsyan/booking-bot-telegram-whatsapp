import { describe, expect, it } from 'vitest';
import {
  FAKE_PHONE_NUMBER_ID,
  FAKE_WA_ID,
  inboundMessage,
  webhookBody,
} from '../testing/whatsapp';
import { MAX_EVENTS, MAX_TEXT, parseWebhook } from './whatsapp.mapper';

const PHONE_ID = FAKE_PHONE_NUMBER_ID;
const WA_ID = FAKE_WA_ID;
const webhook = webhookBody;
const msg = inboundMessage;

const profile = {
  channel: 'whatsapp',
  chatId: WA_ID,
  name: 'Anna',
  language: null,
  phone: `+${WA_ID}`,
};

describe('parseWebhook', () => {
  it('maps a text message, with the profile name and phone', () => {
    const m = msg({
      type: 'text',
      text: { body: '  can I get a haircut tomorrow after 6?  ' },
    });
    expect(parseWebhook(webhook([m]), PHONE_ID)).toEqual([
      {
        messageId: m.id,
        chatId: WA_ID,
        message: {
          channel: 'whatsapp',
          chatId: WA_ID,
          profile,
          kind: 'text',
          text: 'can I get a haircut tomorrow after 6?',
        },
      },
    ]);
  });

  it('maps /commands typed by hand', () => {
    const [event] = parseWebhook(
      webhook([msg({ type: 'text', text: { body: '/Book now' } })]),
      PHONE_ID,
    );
    expect(event.message).toMatchObject({ kind: 'command', command: 'book' });
  });

  it('cuts long text without splitting an emoji', () => {
    const long = `${'a'.repeat(MAX_TEXT - 1)}😀😀`;
    const [event] = parseWebhook(
      webhook([msg({ type: 'text', text: { body: long } })]),
      PHONE_ID,
    );
    const text = (event.message as { text: string }).text;
    expect(Array.from(text)).toHaveLength(MAX_TEXT);
    expect(text.endsWith('😀')).toBe(true);
  });

  it('maps reply buttons, list rows and template quick replies to their payload', () => {
    const events = parseWebhook(
      webhook([
        msg({
          type: 'interactive',
          interactive: {
            type: 'button_reply',
            button_reply: { id: 'menu:book', title: 'Book an appointment' },
          },
        }),
        msg({
          type: 'interactive',
          interactive: {
            type: 'list_reply',
            list_reply: {
              id: 'svc:cut',
              title: 'Haircut',
              description: '45 min',
            },
          },
        }),
        msg({ type: 'button', button: { payload: 'rem:k:bk1', text: 'Keep' } }),
      ]),
      PHONE_ID,
    );
    expect(events.map((e) => e.message)).toEqual([
      expect.objectContaining({ kind: 'button', payload: 'menu:book' }),
      expect.objectContaining({ kind: 'button', payload: 'svc:cut' }),
      expect.objectContaining({ kind: 'button', payload: 'rem:k:bk1' }),
    ]);
  });

  it('turns media into a null message (answered with a note)', () => {
    const events = parseWebhook(
      webhook([
        msg({ type: 'image', image: { id: 'm1', mime_type: 'image/jpeg' } }),
        msg({ type: 'audio', audio: { id: 'm2' } }),
        msg({
          type: 'location',
          location: { latitude: 40.1, longitude: 44.5 },
        }),
      ]),
      PHONE_ID,
    );
    expect(events).toHaveLength(3);
    expect(events.every((e) => e.message === null && e.chatId === WA_ID)).toBe(
      true,
    );
  });

  it('ignores reactions, system and unknown messages, blank text and other interactive types', () => {
    expect(
      parseWebhook(
        webhook([
          msg({ type: 'reaction', reaction: { message_id: 'x', emoji: '👍' } }),
          msg({ type: 'system', system: { body: 'changed number' } }),
          msg({ type: 'unsupported', errors: [{ code: 131051 }] }),
          msg({ type: 'text', text: { body: '   ' } }),
          msg({ type: 'interactive', interactive: { type: 'nfm_reply' } }),
          msg({ type: 'button' }),
        ]),
        PHONE_ID,
      ),
    ).toEqual([]);
  });

  it('yields nothing for status updates', () => {
    const statuses = [
      {
        id: 'wamid.X',
        status: 'delivered',
        timestamp: '1',
        recipient_id: WA_ID,
      },
    ];
    expect(parseWebhook(webhook([], { statuses }), PHONE_ID)).toEqual([]);
  });

  it('ignores another phone number, other fields and malformed bodies', () => {
    const m = msg({ type: 'text', text: { body: 'hi' } });
    expect(
      parseWebhook(webhook([m], { phoneNumberId: '999' }), PHONE_ID),
    ).toEqual([]);
    const otherField = webhook([m]);
    otherField.entry[0].changes[0].field = 'account_update';
    expect(parseWebhook(otherField, PHONE_ID)).toEqual([]);
    for (const bad of [
      null,
      [],
      'x',
      {},
      { object: 'page', entry: [] },
      { object: 'whatsapp_business_account', entry: 'x' },
    ]) {
      expect(parseWebhook(bad, PHONE_ID)).toEqual([]);
    }
  });

  it('skips a malformed message but keeps the rest of the batch', () => {
    const good = msg({ type: 'text', text: { body: 'hi' } });
    const events = parseWebhook(
      webhook([
        msg({ type: 'text', text: { body: 42 } }),
        { ...msg({ type: 'text', text: { body: 'x' } }), from: '+374 99' }, // not a wa_id
        { ...msg({ type: 'text', text: { body: 'x' } }), id: '' },
        good,
      ]),
      PHONE_ID,
    );
    expect(events.map((e) => e.messageId)).toEqual([good.id]);
  });

  it('uses an empty name when the contact is missing', () => {
    const body = webhook([msg({ type: 'text', text: { body: 'hi' } })]);
    delete (body.entry[0].changes[0].value as { contacts?: unknown }).contacts;
    expect(parseWebhook(body, PHONE_ID)[0].message?.profile.name).toBe('');
  });

  it('handles at most MAX_EVENTS messages from one delivery', () => {
    const many = Array.from({ length: MAX_EVENTS + 5 }, () =>
      msg({ type: 'text', text: { body: 'hi' } }),
    );
    expect(parseWebhook(webhook(many), PHONE_ID)).toHaveLength(MAX_EVENTS);
  });
});
