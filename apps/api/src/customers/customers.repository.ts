import { Inject, Injectable } from '@nestjs/common';
import { type Channel, customerKey } from '@booking-bot/shared';
import type { Firestore } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { modelConverter, toDate } from '../firebase/firestore-converters';
import { assertId, paths } from '../firebase/firestore-paths';
import type { ChatProfile, Customer } from './customer.model';

export const customerConverter = modelConverter<Customer>((data) => ({
  channel: data['channel'],
  chatId: data['chatId'],
  name: data['name'],
  phone: data['phone'] ?? null,
  language: data['language'] ?? null,
  createdAt: toDate(data['createdAt']),
  lastSeenAt: toDate(data['lastSeenAt']),
}));

/**
 * Names come from chat profiles: collapse whitespace, trim, cap at 100
 * characters (code points, so an emoji is never split). Empty → `''`.
 */
export function cleanName(name: string): string {
  return Array.from(name.replace(/\s+/g, ' ').trim()).slice(0, 100).join('');
}

/** A BCP 47-ish language code (`en`, `ru`, `pt-BR`), else `null`. */
export function cleanLanguage(
  language: string | null | undefined,
): string | null {
  return language && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language)
    ? language
    : null;
}

/** An E.164-ish phone number (`+37499000000` or digits), else `null`. */
export function cleanPhone(phone: string | null | undefined): string | null {
  return phone && /^\+?\d{6,15}$/.test(phone) ? phone : null;
}

/** `customerKey`, with its RangeError turned into InvalidDataError (400, not 500). */
function customerDocId(channel: Channel, chatId: string): string {
  try {
    return customerKey(channel, chatId);
  } catch {
    throw new InvalidDataError('invalid channel or chat id');
  }
}

export abstract class CustomersRepository {
  abstract get(
    businessId: string,
    channel: Channel,
    chatId: string,
  ): Promise<Customer | null>;
  /** Several customers by id in one read; unknown ids are left out. */
  abstract getMany(
    businessId: string,
    customerIds: string[],
  ): Promise<Map<string, Customer>>;
  /**
   * Records that this chat wrote to the bot: creates the customer on first
   * contact, otherwise refreshes name, language, phone and `lastSeenAt`. A
   * blank or malformed value in the profile keeps the stored one.
   */
  abstract touch(
    businessId: string,
    profile: ChatProfile,
    now: Date,
  ): Promise<Customer>;
}

@Injectable()
export class FirestoreCustomersRepository extends CustomersRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async get(
    businessId: string,
    channel: Channel,
    chatId: string,
  ): Promise<Customer | null> {
    const snapshot = await this.ref(businessId, channel, chatId).get();
    return snapshot.data() ?? null;
  }

  async getMany(
    businessId: string,
    customerIds: string[],
  ): Promise<Map<string, Customer>> {
    const ids = [...new Set(customerIds)];
    if (ids.length === 0) return new Map();
    const collection = this.db
      .collection(paths.customers(businessId))
      .withConverter(customerConverter);
    const snapshots = await this.db.getAll(
      ...ids.map((id) => collection.doc(assertId(id))),
    );
    return new Map(
      snapshots.flatMap((s) => {
        // getAll keeps the refs' converter at runtime but not in its types.
        const customer = s.data() as Customer | undefined;
        return customer ? [[s.id, customer] as const] : [];
      }),
    );
  }

  async touch(
    businessId: string,
    profile: ChatProfile,
    now: Date,
  ): Promise<Customer> {
    const ref = this.ref(businessId, profile.channel, profile.chatId);
    return this.db.runTransaction(async (tx) => {
      const existing = (await tx.get(ref)).data();
      const customer: Customer = {
        id: ref.id,
        channel: profile.channel,
        chatId: profile.chatId,
        // A blank or invalid value in this message never erases what we know.
        name: cleanName(profile.name) || existing?.name || 'Customer',
        phone: cleanPhone(profile.phone) ?? existing?.phone ?? null,
        language: cleanLanguage(profile.language) ?? existing?.language ?? null,
        createdAt: existing?.createdAt ?? now,
        lastSeenAt: now,
      };
      tx.set(ref, customer);
      return customer;
    });
  }

  private ref(businessId: string, channel: Channel, chatId: string) {
    return this.db
      .collection(paths.customers(businessId))
      .doc(customerDocId(channel, chatId))
      .withConverter(customerConverter);
  }
}
