/**
 * Pure translation between Telegram and the channel-neutral messages
 * (conversation/messaging.ts). No network, no SDK calls: easy to test.
 */
import type { InlineKeyboardButton } from 'grammy/types';
import { z } from 'zod';
import type {
  InboundMessage,
  OutboundMessage,
  ReplyOption,
} from '../conversation/messaging';

/** An inbound message plus what Telegram needs to finish handling it. */
export interface TelegramInbound {
  message: InboundMessage;
  /** Set for a pressed button: answer it so the spinner stops. */
  callbackQueryId?: string;
}

// Only the fields the bot reads, with their types checked: a malformed body
// is ignored (200) instead of throwing (a 500 Telegram would retry for a day).
const user = z.object({
  first_name: z.string(),
  last_name: z.string().optional(),
  language_code: z.string().optional(),
});
const chat = z.object({ id: z.number().int(), type: z.string() });
const updateSchema = z.object({
  update_id: z.number().int(),
  message: z
    .object({ chat, from: user.optional(), text: z.string().optional() })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: user,
      data: z.string().optional(),
      message: z.object({ chat }).optional(),
    })
    .optional(),
});

/**
 * The inbound message for an update, or `null` for anything the bot ignores
 * (malformed bodies, groups and channels, edits, stickers, service
 * messages…). Only private chats are served: there the chat id is the
 * customer.
 */
export function parseUpdate(raw: unknown): TelegramInbound | null {
  const parsed = updateSchema.safeParse(raw);
  if (!parsed.success) return null;
  const update = parsed.data;

  if (update.callback_query) {
    const query = update.callback_query;
    const queryChat = query.message?.chat;
    if (
      !queryChat ||
      queryChat.type !== 'private' ||
      query.data === undefined
    ) {
      return null;
    }
    return {
      message: {
        ...base(String(queryChat.id), query.from),
        kind: 'button',
        payload: query.data,
      },
      callbackQueryId: query.id,
    };
  }

  const message = update.message;
  if (!message || message.chat.type !== 'private' || !message.from) return null;
  const text = message.text?.trim();
  if (!text) return null;
  const from = base(String(message.chat.id), message.from);
  // `/book` or `/book@FadeAndCoBot extra words` → command "book".
  const command = /^\/([A-Za-z0-9_]{1,32})(?:@\w+)?(?:\s|$)/.exec(text);
  return command
    ? {
        message: {
          ...from,
          kind: 'command',
          command: command[1].toLowerCase(),
        },
      }
    : { message: { ...from, kind: 'text', text: truncate(text, 1000) } };
}

function base(chatId: string, person: z.infer<typeof user>) {
  return {
    channel: 'telegram' as const,
    chatId,
    profile: {
      channel: 'telegram' as const,
      chatId,
      name: [person.first_name, person.last_name].filter(Boolean).join(' '),
      language: person.language_code ?? null,
    },
  };
}

/** Telegram's limits for one message. */
export const LIMITS = {
  text: 4096,
  callbackDataBytes: 64,
  /** Telegram allows about 100 buttons per keyboard; stay under it. */
  buttons: 90,
} as const;

/** Options whose payload is over Telegram's 64 bytes (left out of keyboards). */
export const oversized = (options: readonly ReplyOption[]) =>
  options.filter((o) => Buffer.byteLength(o.id) > LIMITS.callbackDataBytes)
    .length;

/** Navigation ("« Back", "Main menu") goes on the last row, recognised by payload. */
const isNavigation = (option: ReplyOption) => option.id.startsWith('nav:');

/**
 * Inline keyboard rows for the options: short labels side by side (times
 * four to a row, dates two), longer ones one per row, and navigation
 * together at the bottom. Buttons whose payload is over Telegram's 64 bytes
 * are left out, and the list is capped so the keyboard is always accepted.
 */
export function keyboard(
  options: readonly ReplyOption[],
): InlineKeyboardButton[][] {
  const fits = options.filter(
    (o) => Buffer.byteLength(o.id) <= LIMITS.callbackDataBytes,
  );
  const nav = fits.filter(isNavigation);
  const rest = fits
    .filter((o) => !isNavigation(o))
    .slice(0, LIMITS.buttons - nav.length);
  const rows: InlineKeyboardButton[][] = [];
  let row: InlineKeyboardButton[] = [];
  let perRow = 0;
  for (const option of rest) {
    const width =
      option.label.length <= 5 ? 4 : option.label.length <= 12 ? 2 : 1;
    if (row.length > 0 && (width !== perRow || row.length >= width)) {
      rows.push(row);
      row = [];
    }
    perRow = width;
    row.push(button(option));
  }
  if (row.length > 0) rows.push(row);
  if (nav.length > 0) rows.push(nav.map(button));
  return rows;
}

const button = (option: ReplyOption): InlineKeyboardButton => ({
  text: option.label,
  callback_data: option.id,
});

/** Cuts to `max` UTF-16 units without splitting an emoji (a surrogate pair). */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  const cut = code >= 0xd800 && code <= 0xdbff ? max - 1 : max;
  return text.slice(0, cut);
}

/** The sendMessage fields for a reply (plain text: no parse mode, no HTML). */
export function render(message: OutboundMessage): {
  text: string;
  reply_markup?: { inline_keyboard: InlineKeyboardButton[][] };
} {
  const text = truncate(message.text, LIMITS.text);
  const rows = message.options ? keyboard(message.options) : [];
  return rows.length > 0
    ? { text, reply_markup: { inline_keyboard: rows } }
    : { text };
}
