import { Inject, Injectable } from '@nestjs/common';
import {
  type Channel,
  type ConversationDraft,
  customerKey,
  isConversationState,
} from '@booking-bot/shared';
import type { Firestore } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { modelConverter, toDate } from '../firebase/firestore-converters';
import { paths } from '../firebase/firestore-paths';
import { type Conversation, CONVERSATION_TTL_MIN } from './conversation.model';

const DRAFT_KEYS = [
  'serviceId',
  'staffId',
  'date',
  'startAt',
  'bookingId',
  'rescheduleOf',
] as const satisfies readonly (keyof ConversationDraft)[];

/**
 * Only known draft keys with string values: drops `undefined` (Firestore
 * rejects it in nested maps) and anything unexpected in stored data.
 */
export function cleanDraft(draft: Record<string, unknown>): ConversationDraft {
  const clean: ConversationDraft = {};
  for (const key of DRAFT_KEYS) {
    const value = draft[key];
    if (typeof value === 'string') clean[key] = value;
  }
  return clean;
}

export const conversationConverter = modelConverter<Conversation>((data) => ({
  channel: data['channel'],
  chatId: data['chatId'],
  state: isConversationState(data['state']) ? data['state'] : 'idle',
  draft: cleanDraft(data['draft'] ?? {}),
  updatedAt: toDate(data['updatedAt']),
  version: typeof data['version'] === 'number' ? data['version'] : 0,
  expiresAt: toDate(data['expiresAt']),
}));

/**
 * Another message from the same chat changed the conversation since it was
 * loaded. The caller drops its own result: the other message won.
 */
export class ConversationBusyError extends Error {
  constructor() {
    super('conversation changed concurrently');
    this.name = 'ConversationBusyError';
  }
}

/** A fresh conversation at the main menu. */
export function newConversation(
  channel: Channel,
  chatId: string,
  now: Date,
  /** The stored document's version, if one exists (expired), for the CAS. */
  version = 0,
): Conversation {
  return {
    id: customerKey(channel, chatId),
    channel,
    chatId,
    state: 'idle',
    draft: {},
    updatedAt: now,
    version,
    expiresAt: expiry(now),
  };
}

const expiry = (now: Date) =>
  new Date(now.getTime() + CONVERSATION_TTL_MIN * 60_000);

export abstract class ConversationRepository {
  /** The chat's conversation; a missing or expired one starts at `idle`. */
  abstract load(
    businessId: string,
    channel: Channel,
    chatId: string,
    now: Date,
  ): Promise<Conversation>;
  /**
   * Saves state and draft and pushes the expiry 30 minutes past `now`, only if
   * the stored version is still `conversation.version` (else
   * ConversationBusyError). Returns the saved conversation (version + 1).
   */
  abstract save(
    businessId: string,
    conversation: Conversation,
    now: Date,
  ): Promise<Conversation>;
}

@Injectable()
export class FirestoreConversationRepository extends ConversationRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async load(
    businessId: string,
    channel: Channel,
    chatId: string,
    now: Date,
  ): Promise<Conversation> {
    const stored = (await this.ref(businessId, channel, chatId).get()).data();
    if (stored && stored.expiresAt > now) return stored;
    return newConversation(channel, chatId, now, stored?.version ?? 0);
  }

  async save(
    businessId: string,
    conversation: Conversation,
    now: Date,
  ): Promise<Conversation> {
    const ref = this.ref(businessId, conversation.channel, conversation.chatId);
    const saved: Conversation = {
      ...conversation,
      draft: cleanDraft(conversation.draft as Record<string, unknown>),
      updatedAt: now,
      version: conversation.version + 1,
      expiresAt: expiry(now),
    };
    await this.db.runTransaction(async (tx) => {
      const stored = await tx.get(ref);
      const version = stored.exists ? (stored.data()?.version ?? 0) : 0;
      if (version !== conversation.version) throw new ConversationBusyError();
      tx.set(ref, saved);
    });
    return saved;
  }

  private ref(businessId: string, channel: Channel, chatId: string) {
    let id: string;
    try {
      id = customerKey(channel, chatId);
    } catch {
      throw new InvalidDataError('invalid channel or chat id');
    }
    return this.db
      .collection(paths.conversations(businessId))
      .doc(id)
      .withConverter(conversationConverter);
  }
}
