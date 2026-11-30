import { describe, expect, it } from 'vitest';
import type { ReplyOption } from '../conversation/messaging';
import type { ListMessage, ReplyButtonsMessage } from './whatsapp.client';
import {
  ellipsize,
  LIMITS,
  menuKey,
  pageCount,
  parsePagePayload,
  render,
  row,
  usableOptions,
} from './whatsapp.render';

const BACK = { id: 'nav:back', label: '« Back' };
const HOME = { id: 'nav:home', label: 'Main menu' };
const length = (s: string) => Array.from(s).length;

/** The day's free times as the engine offers them (up to 48) plus navigation. */
const times = (n: number): ReplyOption[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `slot:${29_400_000 + i * 15}`,
    label: `${String(10 + Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`,
  }));

const asList = (m: unknown) => (m as ListMessage).interactive;
const rowsOf = (m: unknown) => asList(m).action.sections.flatMap((s) => s.rows);

describe('render', () => {
  it('sends plain text when there are no options', () => {
    expect(render({ text: 'Hello' })).toEqual({
      type: 'text',
      text: { body: 'Hello', preview_url: false },
    });
    expect(render({ text: 'Hello', options: [] }).type).toBe('text');
  });

  it('cuts plain text at 4096 characters with an ellipsis', () => {
    const message = render({ text: 'x'.repeat(5000) });
    const body = message.type === 'text' ? message.text.body : '';
    expect(length(body)).toBe(LIMITS.text);
    expect(body.endsWith('…')).toBe(true);
  });

  it('uses reply buttons for up to three short, distinct labels', () => {
    const message = render({
      text: 'Welcome! What would you like to do?',
      options: [
        { id: 'menu:book', label: 'Book an appointment' },
        { id: 'menu:mine', label: 'My bookings' },
      ],
    }) as ReplyButtonsMessage;
    expect(message).toEqual({
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: 'Welcome! What would you like to do?' },
        action: {
          buttons: [
            {
              type: 'reply',
              reply: { id: 'menu:book', title: 'Book an appointment' },
            },
            { type: 'reply', reply: { id: 'menu:mine', title: 'My bookings' } },
          ],
        },
      },
    });
  });

  it('the reminder and the confirm step are buttons', () => {
    for (const options of [
      [
        { id: 'rem:k:bk1', label: 'Keep' },
        { id: 'rem:c:bk1', label: 'Cancel' },
        { id: 'rem:r:bk1', label: 'Reschedule' },
      ],
      [{ id: 'ok:abcdefghijkl', label: '✅ Confirm' }, BACK, HOME],
    ]) {
      expect(render({ text: 'x', options }).type).toBe('interactive');
      expect(
        (render({ text: 'x', options }) as ReplyButtonsMessage).interactive
          .type,
      ).toBe('button');
    }
  });

  it('uses a list for four or more options, a label over 20, or duplicate labels', () => {
    const four = [
      BACK,
      HOME,
      { id: 'a:1', label: 'A' },
      { id: 'a:2', label: 'B' },
    ];
    const long = [
      { id: 'svc:cut', label: 'Haircut · 45 min · 6,000 AMD' },
      HOME,
    ];
    const twins = [
      { id: 'a:1', label: 'Same' },
      { id: 'a:2', label: 'Same' },
    ];
    for (const options of [four, long, twins]) {
      expect(asList(render({ text: 'Pick', options })).type).toBe('list');
    }
    const list = render({ text: 'Pick', options: four }) as ListMessage;
    expect(list.interactive.action.button).toBe('Choose');
    expect(rowsOf(list).map((r) => r.id)).toEqual([
      'nav:back',
      'nav:home',
      'a:1',
      'a:2',
    ]);
  });

  it('a list of ten fits one page', () => {
    const options = [...times(8), BACK, HOME];
    expect(pageCount(options)).toBe(1);
    expect(rowsOf(render({ text: 'Which time?', options }))).toHaveLength(10);
  });

  it('pages longer lists: 7 per page, "More…", then « Back and Main menu on every page', () => {
    const options = [...times(48), BACK, HOME];
    expect(pageCount(options)).toBe(7);
    const key = menuKey('Tue 1 Dec: which time?', options);

    const first = render({ text: 'Tue 1 Dec: which time?', options });
    const rows = rowsOf(first);
    expect(rows).toHaveLength(10);
    expect(rows.slice(0, 7).map((r) => r.title)).toEqual([
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '11:30',
    ]);
    expect(rows[7]).toEqual({
      id: `wa:pg:${key}:1`,
      title: 'More…',
      description: 'Page 2 of 7',
    });
    expect(rows.slice(8).map((r) => r.id)).toEqual(['nav:back', 'nav:home']);
    expect(asList(first).body.text).toBe(
      'Tue 1 Dec: which time?\n\n(page 1 of 7)',
    );

    const second = rowsOf(
      render({ text: 'Tue 1 Dec: which time?', options }, 1),
    );
    expect(second[0].title).toBe('11:45');
    expect(second[7].id).toBe(`wa:pg:${key}:2`);

    // The last page has the rest and leads back to the start.
    const last = rowsOf(render({ text: 'Tue 1 Dec: which time?', options }, 6));
    expect(last.map((r) => r.id).slice(-3)).toEqual([
      `wa:pg:${key}:0`,
      'nav:back',
      'nav:home',
    ]);
    expect(last).toHaveLength(6 + 3);
    expect(last.at(-3)?.title).toBe('Back to the start');

    // Every option shows up exactly once across the pages.
    const all = Array.from({ length: 7 }, (_, p) =>
      rowsOf(render({ text: 'x', options }, p)).filter(
        (r) => !r.id.startsWith('wa:') && !r.id.startsWith('nav:'),
      ),
    ).flat();
    expect(all.map((r) => r.id)).toEqual(times(48).map((t) => t.id));

    // Out-of-range pages show the last one.
    expect(rowsOf(render({ text: 'x', options }, 99))).toEqual(
      rowsOf(render({ text: 'x', options }, 6)),
    );
  });

  it('pages a list without navigation too', () => {
    const options = times(20);
    expect(pageCount(options)).toBe(3); // 9 + More
    expect(rowsOf(render({ text: 'x', options }))).toHaveLength(10);
  });

  it('keeps every limit: row titles, descriptions, body, ids', () => {
    const options = [
      { id: 'svc:cut', label: 'Haircut · 45 min · 6,000 AMD' },
      {
        id: 'bk:b1',
        label: 'Tue 1 Dec, 10:00 · Haircut and beard trim deluxe',
      },
      {
        id: 'x:1',
        label:
          'A label far longer than twenty-four characters without separators',
      },
      { id: `x:${'y'.repeat(LIMITS.id)}`, label: 'Too long an id' },
      { id: 'svc:cut', label: 'Duplicate id' },
      HOME,
    ];
    const { dropped } = usableOptions(options);
    expect(dropped).toBe(2);
    const message = render({ text: 'é'.repeat(2000), options });
    const rows = rowsOf(message);
    expect(rows.map((r) => r.id)).toEqual([
      'svc:cut',
      'bk:b1',
      'x:1',
      'nav:home',
    ]);
    for (const r of rows) {
      expect(length(r.title)).toBeLessThanOrEqual(LIMITS.rowTitle);
      expect(length(r.description ?? '')).toBeLessThanOrEqual(
        LIMITS.rowDescription,
      );
      expect(length(r.id)).toBeLessThanOrEqual(LIMITS.id);
    }
    expect(length(asList(message).body.text)).toBe(LIMITS.interactiveBody);
    expect(length(asList(message).action.button)).toBeLessThanOrEqual(
      LIMITS.listButton,
    );
    for (const s of asList(message).action.sections) {
      expect(length(s.title)).toBeLessThanOrEqual(LIMITS.sectionTitle);
    }
  });

  it('a button body is cut to 1024', () => {
    const message = render({
      text: 'x'.repeat(3000),
      options: [HOME],
    }) as ReplyButtonsMessage;
    expect(length(message.interactive.body.text)).toBe(LIMITS.interactiveBody);
  });
});

describe('row', () => {
  it('splits a long label at " · " into title and description', () => {
    expect(
      row({ id: 'svc:cut', label: 'Haircut · 45 min · 6,000 AMD' }),
    ).toEqual({
      id: 'svc:cut',
      title: 'Haircut',
      description: '45 min · 6,000 AMD',
    });
    expect(row({ id: 'bk:1', label: 'Tue 1 Dec, 10:00 · Haircut' })).toEqual({
      id: 'bk:1',
      title: 'Tue 1 Dec, 10:00',
      description: 'Haircut',
    });
  });

  it('cuts a long label without a separator and keeps it whole in the description', () => {
    const label = 'Classic hot towel shave and trim';
    expect(row({ id: 'svc:x', label })).toEqual({
      id: 'svc:x',
      title: 'Classic hot towel shave…',
      description: label,
    });
  });

  it('keeps short labels as they are, never an empty title', () => {
    expect(row({ id: 'x:1', label: 'Aram' })).toEqual({
      id: 'x:1',
      title: 'Aram',
    });
    expect(row({ id: 'x:1', label: '  ' }).title).toBe('x:1');
  });
});

describe('helpers', () => {
  it('ellipsize never splits an emoji', () => {
    expect(ellipsize('ab😀cd', 4)).toBe('ab😀…');
    expect(ellipsize('short', 10)).toBe('short');
  });

  it('parsePagePayload reads only well-formed page rows', () => {
    expect(parsePagePayload('wa:pg:AbCdEfGh_-:3')).toEqual({
      key: 'AbCdEfGh_-',
      page: 3,
    });
    for (const bad of [
      'wa:pg:short:1',
      'wa:pg:AbCdEfGh_-:',
      'wa:pg:AbCdEfGh_-:123',
      'nav:back',
      'wa:pg:AbCdEfGh_-:1:x',
    ]) {
      expect(parsePagePayload(bad)).toBeNull();
    }
  });

  it('menuKey changes when the options do', () => {
    const a = menuKey('x', times(3));
    expect(a).toMatch(/^[A-Za-z0-9_-]{10}$/);
    expect(menuKey('x', times(3))).toBe(a);
    expect(menuKey('x', times(4))).not.toBe(a);
    expect(menuKey('y', times(3))).not.toBe(a);
  });
});
