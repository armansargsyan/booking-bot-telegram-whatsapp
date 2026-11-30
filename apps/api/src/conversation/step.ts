import type { ConversationDraft, ConversationState } from '@booking-bot/shared';

/** Where the conversation goes next, plus a note to show above the step. */
export interface Step {
  state: ConversationState;
  draft: ConversationDraft;
  notice?: string;
  /**
   * `chooseSlot` only, for this reply: offer just these starts (epoch ms)
   * instead of the whole day, e.g. the times matching "after 6". Not saved;
   * the customer can still pick any free time of the day.
   */
  slotStarts?: number[];
}
