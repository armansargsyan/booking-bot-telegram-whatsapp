import type {
  Channel,
  ConversationDraft,
  ConversationState,
} from '@booking-bot/shared';

/**
 * `businesses/{businessId}/conversations/{channel_chatId}`: where one chat is
 * in the state machine (docs/PLAN.md → Conversation state machine).
 */
export interface Conversation {
  /** `customerKey(channel, chatId)`, same as the customer's id. */
  id: string;
  channel: Channel;
  chatId: string;
  state: ConversationState;
  draft: ConversationDraft;
  updatedAt: Date;
  /**
   * Bumped on every save; a save expects the version it loaded, so two
   * messages from one chat handled at once can't both act (compare-and-set).
   */
  version: number;
  /**
   * After this the conversation starts over at `idle` (checked on read; a
   * Firestore TTL policy on this field also deletes old documents).
   */
  expiresAt: Date;
}

/** Silence after which a half-finished flow is forgotten. */
export const CONVERSATION_TTL_MIN = 30;
