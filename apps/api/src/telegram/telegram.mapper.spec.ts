import { describe, expect, it } from 'vitest';
import type { Update } from 'grammy/types';
import {
  keyboard,
  LIMITS,
  parseUpdate,
  render,
  truncate,
} from './telegram.mapper';

const user = {
  id: 42,
  is_bot: false,
  first_name: 'Anna',
  last_name: 'P.',
  language_code: 'en',
};
const privateChat = { id: 42, type: 'private' as const, first_name: 'Anna' };

const text = (t: string, chat: object = privateChat): Update =>
  ({
    update_id: 1,
    message: { message_id: 1, date: 0, chat, from: user, text: t },
  }) as Update;
const press = (data: string, chat: object = privateChat): Update =>
  ({
    update_id: 2,
    callback_query: {
      id: 'cbq-1',
      from: user,
      chat_instance: 'x',
      data,
      message: { message_id: 5, date: 0, chat },
    },
  }) as unknown as Update;

describe('parseUpdate', () => {
  it('text in a private chat', () => {
    expect(parseUpdate(text('  hello  '))).toEqual({
      message: {
        channel: 'telegram',
        chatId: '42',
        profile: {
          channel: 'telegram',
          chatId: '42',
          name: 'Anna P.',
          language: 'en',
        },
        kind: 'text',
        text: 'hello',
      },
    });
  });

  it('commands, with or without the bot name and arguments', () => {
    for (const t of [
      '/book',
      '/BOOK',
      '/book@FadeAndCoBot',
      '/book tomorrow',
    ]) {
      expect(parseUpdate(text(t))?.message).toMatchObject({
        kind: 'command',
        command: 'book',
      });
    }
    expect(parseUpdate(text('/'))?.message).toMatchObject({ kind: 'text' });
  });

  it('a pressed button carries its payload and the callback id', () => {
    expect(parseUpdate(press('svc:haircut'))).toMatchObject({
      message: { kind: 'button', payload: 'svc:haircut', chatId: '42' },
      callbackQueryId: 'cbq-1',
    });
  });

  it('ignores groups, channels, empty texts and other updates', () => {
    const group = { id: -100, type: 'group', title: 'Group' };
    expect(parseUpdate(text('hi', group))).toBeNull();
    expect(parseUpdate(press('ok', group))).toBeNull();
    expect(parseUpdate(text('   '))).toBeNull();
    expect(parseUpdate({ update_id: 3 } as Update)).toBeNull();
    expect(
      parseUpdate({
        update_id: 4,
        message: {
          message_id: 1,
          date: 0,
          chat: privateChat,
          from: user,
          sticker: {},
        },
      } as unknown as Update),
    ).toBeNull();
  });

  it('ignores malformed updates instead of throwing', () => {
    for (const raw of [
      null,
      'x',
      42,
      { update_id: 'x' },
      { update_id: 1, message: { chat: privateChat, from: user, text: 5 } },
      { update_id: 1, callback_query: { id: 'c', data: 'ok' } },
    ]) {
      expect(parseUpdate(raw)).toBeNull();
    }
  });

  it('caps very long texts', () => {
    expect(
      (parseUpdate(text('x'.repeat(5000)))?.message as { text: string }).text,
    ).toHaveLength(1000);
  });
});

describe('keyboard', () => {
  const o = (label: string) => ({ id: `id:${label}`, label });
  const nav = (label: string, to: string) => ({ id: `nav:${to}`, label });
  const labels = (rows: { text: string }[][]) =>
    rows.map((r) => r.map((b) => b.text));

  it('times four to a row, navigation last', () => {
    const times = ['10:00', '10:15', '10:30', '10:45', '11:00', '11:15'].map(o);
    expect(
      labels(
        keyboard([...times, nav('« Back', 'back'), nav('Main menu', 'home')]),
      ),
    ).toEqual([
      ['10:00', '10:15', '10:30', '10:45'],
      ['11:00', '11:15'],
      ['« Back', 'Main menu'],
    ]);
  });

  it('dates two to a row, long labels one per row', () => {
    expect(
      labels(keyboard(['Tue 1 Dec', 'Wed 2 Dec', 'Thu 3 Dec'].map(o))),
    ).toEqual([['Tue 1 Dec', 'Wed 2 Dec'], ['Thu 3 Dec']]);
    expect(
      labels(
        keyboard([
          o('Haircut · 45 min · 6,000 AMD'),
          o('Beard trim · 30 min · 4,000 AMD'),
          o('Main menu'),
        ]),
      ),
    ).toEqual([
      ['Haircut · 45 min · 6,000 AMD'],
      ['Beard trim · 30 min · 4,000 AMD'],
      ['Main menu'],
    ]);
  });

  it('navigation is recognised by payload, not by label', () => {
    expect(labels(keyboard([nav('Zurück', 'back'), o('Aram')]))).toEqual([
      ['Aram'],
      ['Zurück'],
    ]);
  });

  it('stays within Telegram limits: button count and 64-byte payloads', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      id: `slot:${i}`,
      label: '10:00',
    }));
    const rows = keyboard([...many, nav('« Back', 'back')]);
    expect(rows.flat()).toHaveLength(LIMITS.buttons);
    expect(rows.at(-1)?.map((b) => b.text)).toEqual(['« Back']);
    expect(
      keyboard([{ id: 'x'.repeat(65), label: 'Too long' }, o('Ok')]).flat(),
    ).toHaveLength(1);
  });

  it('buttons send their payload as callback data', () => {
    expect(keyboard([o('Aram')])[0][0]).toEqual({
      text: 'Aram',
      callback_data: 'id:Aram',
    });
  });
});

describe('render', () => {
  it('plain text, keyboard only when there are options, capped at 4096', () => {
    expect(render({ text: 'Hi' })).toEqual({ text: 'Hi' });
    expect(render({ text: 'x'.repeat(5000) }).text).toHaveLength(4096);
    expect(
      render({
        text: 'Pick',
        options: [{ id: 'ok:abc', label: '✅ Confirm' }],
      }),
    ).toEqual({
      text: 'Pick',
      reply_markup: {
        inline_keyboard: [[{ text: '✅ Confirm', callback_data: 'ok:abc' }]],
      },
    });
  });
});

describe('truncate', () => {
  it('never splits an emoji', () => {
    const text = 'a'.repeat(4095) + '💈';
    expect(truncate(text, 4096)).toBe('a'.repeat(4095));
    expect(truncate('abc', 10)).toBe('abc');
  });
});
