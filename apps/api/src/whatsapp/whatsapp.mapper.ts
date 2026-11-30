/**
 * Pure translation of WhatsApp Cloud API webhooks into channel-neutral
 * messages (conversation/messaging.ts). No network: easy to test.
 */
import { z } from 'zod';
import type { InboundMessage } from '../conversation/messaging';
import type { ChatProfile } from '../customers/customer.model';

/**
 * One customer message from a webhook. `message` is `null` for media the bot
 * can't read (a photo, a voice note…): the customer gets a short note.
 */
export interface WhatsAppEvent {
  /** Cloud API message id (`wamid.…`): the dedupe key. */
  messageId: string;
  chatId: string;
  message: InboundMessage | null;
}

/** At most this many messages are handled from one delivery. */
export const MAX_EVENTS = 50;
/** Inbound text is cut to this many characters (like Telegram). */
export const MAX_TEXT = 1000;

/** Message types that get "I can only read text" (others are ignored silently). */
const MEDIA = new Set([
  'image',
  'audio',
  'video',
  'document',
  'sticker',
  'location',
  'contacts',
]);

// Only the fields the bot reads, with their types checked. A malformed part
// is ignored (still a 200), so Meta doesn't retry it for days.
const envelopeSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      changes: z.array(z.object({ field: z.string(), value: z.unknown() })),
    }),
  ),
});
const valueSchema = z.object({
  metadata: z.object({ phone_number_id: z.string() }),
  contacts: z
    .array(
      z.object({
        wa_id: z.string(),
        profile: z.object({ name: z.string().optional() }).optional(),
      }),
    )
    .optional(),
  messages: z.array(z.unknown()).optional(),
});
const messageSchema = z.object({
  id: z.string().min(1).max(256),
  // wa_id: the customer's number, digits only; also our chat id.
  from: z.string().regex(/^\d{6,15}$/),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  interactive: z
    .object({
      type: z.string(),
      button_reply: z.object({ id: z.string() }).optional(),
      list_reply: z.object({ id: z.string() }).optional(),
    })
    .optional(),
  // A quick-reply button on a template message (the reminder template).
  button: z.object({ payload: z.string() }).optional(),
});

/**
 * The customer messages in a webhook body, for our phone number only.
 * Statuses (sent / delivered / read), other fields, other numbers,
 * reactions and unknown types yield nothing.
 */
export function parseWebhook(
  raw: unknown,
  phoneNumberId: string,
): WhatsAppEvent[] {
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) return [];
  const events: WhatsAppEvent[] = [];
  for (const entry of envelope.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const value = valueSchema.safeParse(change.value);
      if (!value.success) continue;
      if (value.data.metadata.phone_number_id !== phoneNumberId) continue;
      for (const rawMessage of value.data.messages ?? []) {
        const message = messageSchema.safeParse(rawMessage);
        if (!message.success) continue;
        const name =
          value.data.contacts?.find((c) => c.wa_id === message.data.from)
            ?.profile?.name ?? '';
        const event = toEvent(message.data, name);
        if (event) events.push(event);
        if (events.length >= MAX_EVENTS) return events;
      }
    }
  }
  return events;
}

function toEvent(
  message: z.infer<typeof messageSchema>,
  name: string,
): WhatsAppEvent | null {
  const chatId = message.from;
  const base = {
    channel: 'whatsapp' as const,
    chatId,
    profile: profile(chatId, name),
  };
  const event = (inbound: InboundMessage | null): WhatsAppEvent => ({
    messageId: message.id,
    chatId,
    message: inbound,
  });

  switch (message.type) {
    case 'text': {
      const text = message.text?.body.trim();
      if (!text) return null;
      // `/book` typed by hand works like on Telegram.
      const command = /^\/([A-Za-z0-9_]{1,32})(?:\s|$)/.exec(text);
      return event(
        command
          ? { ...base, kind: 'command', command: command[1].toLowerCase() }
          : { ...base, kind: 'text', text: cut(text, MAX_TEXT) },
      );
    }
    case 'interactive': {
      const reply =
        message.interactive?.type === 'button_reply'
          ? message.interactive.button_reply
          : message.interactive?.type === 'list_reply'
            ? message.interactive.list_reply
            : undefined;
      return reply
        ? event({ ...base, kind: 'button', payload: reply.id })
        : null;
    }
    case 'button':
      return message.button
        ? event({ ...base, kind: 'button', payload: message.button.payload })
        : null;
    default:
      return MEDIA.has(message.type) ? event(null) : null;
  }
}

function profile(chatId: string, name: string): ChatProfile {
  return {
    channel: 'whatsapp',
    chatId,
    name,
    // WhatsApp doesn't say which language the customer uses.
    language: null,
    phone: `+${chatId}`,
  };
}

/** Cuts to `max` code points (never splits an emoji's surrogate pair). */
export function cut(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join('');
}
