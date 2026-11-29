import type { Channel } from '@booking-bot/shared';

/** `businesses/{businessId}/customers/{channel_chatId}` */
export interface Customer {
  /** `customerKey(channel, chatId)`, e.g. `telegram_123456`. */
  id: string;
  channel: Channel;
  chatId: string;
  name: string;
  phone: string | null;
  /** Language code the chat app reports, e.g. `en`, `ru`, `hy`. */
  language: string | null;
  createdAt: Date;
  lastSeenAt: Date;
}

/** What a channel adapter knows about the person writing. */
export interface ChatProfile {
  channel: Channel;
  chatId: string;
  name: string;
  language: string | null;
  /** WhatsApp gives the phone number; Telegram usually doesn't. */
  phone?: string | null;
}
