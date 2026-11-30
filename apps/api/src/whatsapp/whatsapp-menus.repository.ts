import { Inject, Injectable } from '@nestjs/common';
import { type Firestore, Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import type { OutboundMessage } from '../conversation/messaging';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { assertId, paths } from '../firebase/firestore-paths';

/** A paginated menu is kept this long for its "More…" rows. */
export const MENU_TTL_HOURS = 24;

/** The last reply that needed several list pages, per chat. */
export interface StoredMenu {
  /** menuKey() of the reply: a "More…" row from another menu is stale. */
  key: string;
  message: OutboundMessage;
}

/**
 * Where the WhatsApp adapter keeps the last paginated reply of each chat, so
 * a "More…" row can show the next page without the engine (which never
 * hears about pages). Only replies longer than one list are stored.
 */
export abstract class WhatsAppMenusRepository {
  abstract save(
    businessId: string,
    chatId: string,
    menu: StoredMenu,
    now: Date,
  ): Promise<void>;
  /** The chat's menu, or `null` if there is none or it expired (TTL deletion lags). */
  abstract get(
    businessId: string,
    chatId: string,
    now: Date,
  ): Promise<StoredMenu | null>;
}

const storedSchema = z.object({
  key: z.string(),
  text: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string() })),
  expiresAt: z.instanceof(Timestamp),
});

@Injectable()
export class FirestoreWhatsAppMenusRepository extends WhatsAppMenusRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  private doc(businessId: string, chatId: string) {
    return this.db
      .collection(paths.whatsappMenus(businessId))
      .doc(assertId(chatId));
  }

  async save(
    businessId: string,
    chatId: string,
    menu: StoredMenu,
    now: Date,
  ): Promise<void> {
    await this.doc(businessId, chatId).set({
      key: menu.key,
      text: menu.message.text,
      options: (menu.message.options ?? []).map((o) => ({
        id: o.id,
        label: o.label,
      })),
      expiresAt: Timestamp.fromMillis(
        now.getTime() + MENU_TTL_HOURS * 3_600_000,
      ),
    });
  }

  async get(
    businessId: string,
    chatId: string,
    now: Date,
  ): Promise<StoredMenu | null> {
    const snapshot = await this.doc(businessId, chatId).get();
    const parsed = storedSchema.safeParse(snapshot.data());
    if (!parsed.success) return null;
    const { key, text, options, expiresAt } = parsed.data;
    if (expiresAt.toMillis() <= now.getTime()) return null;
    return { key, message: { text, options } };
  }
}
