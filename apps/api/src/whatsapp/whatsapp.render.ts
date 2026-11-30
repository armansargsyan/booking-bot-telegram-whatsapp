/**
 * Channel-neutral replies → WhatsApp messages (pure). Options become reply
 * buttons (up to 3 short ones), else an interactive list (up to 10 rows);
 * longer lists are split into pages with a "More…" row, keeping the
 * navigation rows (« Back, Main menu) on every page.
 */
import { createHash } from 'node:crypto';
import type { OutboundMessage, ReplyOption } from '../conversation/messaging';
import type { ListRow, WhatsAppMessage } from './whatsapp.client';
import { cut } from './whatsapp.mapper';

/** Cloud API limits for one message (characters, as Meta counts them). */
export const LIMITS = {
  text: 4096,
  interactiveBody: 1024,
  buttons: 3,
  buttonTitle: 20,
  rows: 10,
  rowTitle: 24,
  rowDescription: 72,
  /** Row ids allow 200, reply button ids 256: one bound for both. */
  id: 200,
  listButton: 20,
  sectionTitle: 24,
} as const;

const LIST_BUTTON = 'Choose';
const SECTION_TITLE = 'Options';
const PAGE_PREFIX = 'wa:pg:';

const length = (text: string) => Array.from(text).length;

/** Cuts to `max` characters, ending in `…` when something was cut. */
export function ellipsize(text: string, max: number): string {
  return length(text) <= max ? text : `${cut(text, max - 1)}…`;
}

/** Navigation ("« Back", "Main menu"), recognised by payload: kept on every page. */
const isNavigation = (option: ReplyOption) => option.id.startsWith('nav:');

/**
 * The options WhatsApp can carry: ids within the limit, each id once.
 * `dropped` counts what was left out (for a log line).
 */
export function usableOptions(options: readonly ReplyOption[]): {
  options: ReplyOption[];
  dropped: number;
} {
  const seen = new Set<string>();
  const kept = options.filter((o) => {
    if (o.id.length === 0 || length(o.id) > LIMITS.id || seen.has(o.id)) {
      return false;
    }
    seen.add(o.id);
    return true;
  });
  return { options: kept, dropped: options.length - kept.length };
}

/** A short fingerprint of a menu: stale "More…" rows are recognised by it. */
export function menuKey(text: string, options: readonly ReplyOption[]): string {
  return createHash('sha256')
    .update(JSON.stringify([text, options.map((o) => [o.id, o.label])]))
    .digest('base64url')
    .slice(0, 10);
}

/** The page a "More…" row asks for, or `null` if the payload isn't one. */
export function parsePagePayload(
  payload: string,
): { key: string; page: number } | null {
  const match = /^wa:pg:([A-Za-z0-9_-]{10}):(\d{1,2})$/.exec(payload);
  return match ? { key: match[1], page: Number(match[2]) } : null;
}

/** How many messages (pages) a reply's options need. */
export function pageCount(options: readonly ReplyOption[]): number {
  return paginate(usableOptions(options).options).pages.length;
}

/** Splits options into list pages; one page when they fit. */
function paginate(options: ReplyOption[]): {
  pages: ReplyOption[][];
  nav: ReplyOption[];
} {
  if (options.length <= LIMITS.rows) return { pages: [options], nav: [] };
  let nav = options.filter(isNavigation);
  let content = options.filter((o) => !isNavigation(o));
  if (nav.length > 3) {
    // Not a menu the engine makes; page everything rather than lose rows.
    content = options;
    nav = [];
  }
  const perPage = LIMITS.rows - nav.length - 1; // 1: the "More…" row
  const pages: ReplyOption[][] = [];
  for (let i = 0; i < content.length; i += perPage) {
    pages.push(content.slice(i, i + perPage));
  }
  return { pages, nav };
}

/**
 * The WhatsApp message for page `page` of a reply (0 = the first; out of
 * range = the last). Without options: a text message (≤4096). Up to three
 * options with short, distinct labels: reply buttons. Otherwise a list.
 */
export function render(message: OutboundMessage, page = 0): WhatsAppMessage {
  const { options } = usableOptions(message.options ?? []);
  if (options.length === 0) {
    return {
      type: 'text',
      text: { body: ellipsize(message.text, LIMITS.text), preview_url: false },
    };
  }

  const labels = options.map((o) => o.label);
  if (
    options.length <= LIMITS.buttons &&
    labels.every((l) => length(l) > 0 && length(l) <= LIMITS.buttonTitle) &&
    new Set(labels).size === labels.length
  ) {
    return {
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body(message.text) },
        action: {
          buttons: options.map((o) => ({
            type: 'reply',
            reply: { id: o.id, title: o.label },
          })),
        },
      },
    };
  }

  const { pages, nav } = paginate(options);
  const index = Math.min(Math.max(page, 0), pages.length - 1);
  const rows = pages[index].map(row);
  let text = message.text;
  if (pages.length > 1) {
    const key = menuKey(message.text, message.options ?? []);
    const last = index === pages.length - 1;
    rows.push(
      last
        ? {
            id: `${PAGE_PREFIX}${key}:0`,
            title: 'Back to the start',
            description: `Page 1 of ${pages.length}`,
          }
        : {
            id: `${PAGE_PREFIX}${key}:${index + 1}`,
            title: 'More…',
            description: `Page ${index + 2} of ${pages.length}`,
          },
    );
    text = `${body(message.text, 20)}\n\n(page ${index + 1} of ${pages.length})`;
  }
  rows.push(...nav.map(row));
  return {
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: body(text) },
      action: {
        button: LIST_BUTTON,
        sections: [{ title: SECTION_TITLE, rows }],
      },
    },
  };
}

/** Interactive body text, leaving room for `reserve` more characters. */
const body = (text: string, reserve = 0) =>
  ellipsize(text || ' ', LIMITS.interactiveBody - reserve);

/**
 * A list row: the label as title when it fits (24), else split at the first
 * " · " (`Haircut · 30 min · 6,000 AMD` → title `Haircut`, description
 * `30 min · 6,000 AMD`), else cut with the whole label as description.
 */
export function row(option: ReplyOption): ListRow {
  const label = option.label.trim() || option.id;
  if (length(label) <= LIMITS.rowTitle) return { id: option.id, title: label };
  const split = label.indexOf(' · ');
  const head = split > 0 ? label.slice(0, split) : '';
  return head && length(head) <= LIMITS.rowTitle
    ? {
        id: option.id,
        title: head,
        description: ellipsize(label.slice(split + 3), LIMITS.rowDescription),
      }
    : {
        id: option.id,
        title: ellipsize(label, LIMITS.rowTitle),
        description: ellipsize(label, LIMITS.rowDescription),
      };
}
