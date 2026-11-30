/**
 * The only boundary between the booking bot and a chat channel. Telegram and
 * WhatsApp implement `MessagingAdapter`; the conversation engine never
 * imports a channel SDK (docs/PLAN.md → Principles).
 */
import type { Channel } from '@booking-bot/shared';
import type { ChatProfile } from '../customers/customer.model';

/** What a customer sent, normalised by the adapter. */
export type InboundMessage = {
  channel: Channel;
  chatId: string;
  /** Who is writing, as the channel reports it. */
  profile: ChatProfile;
} & (
  | { kind: 'text'; text: string }
  /** A bot command such as `/start` (without the slash), e.g. `start`. */
  | { kind: 'command'; command: string }
  /** A pressed button or list row; `payload` is what we put in its id. */
  | { kind: 'button'; payload: string }
);

/** One choice offered to the customer. */
export interface ReplyOption {
  /** Payload sent back when pressed (see payloads.ts); short ASCII. */
  id: string;
  /** What the button shows. */
  label: string;
}

/** A channel-neutral reply: text plus optional choices. */
export interface OutboundMessage {
  text: string;
  /**
   * Buttons in display order. Adapters render them as inline keyboards
   * (Telegram) or reply buttons / an interactive list, paginated (WhatsApp).
   */
  options?: ReplyOption[];
}

export interface MessagingAdapter {
  readonly channel: Channel;
  /** Sends one reply to a chat. */
  send(chatId: string, message: OutboundMessage): Promise<void>;
}
