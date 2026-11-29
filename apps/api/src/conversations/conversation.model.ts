import type {
  Channel,
  ConversationDraft,
  ConversationState,
} from '@booking-bot/shared';

/**
 * `businesses/{businessId}/conversations/{channel_chatId}`: where one chat is
 * in the state machine. The repository and engine come with #6.
 */
export interface Conversation {
  /** `customerKey(channel, chatId)`, same as the customer's id. */
  id: string;
  channel: Channel;
  chatId: string;
  state: ConversationState;
  draft: ConversationDraft;
  updatedAt: Date;
  /** Firestore TTL: the conversation resets to `idle` after this. */
  expiresAt: Date;
}
