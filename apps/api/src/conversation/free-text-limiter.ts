import { Injectable } from '@nestjs/common';

/** Model calls allowed per chat per window. */
export const FREE_TEXT_LIMIT = 20;
export const FREE_TEXT_WINDOW_MS = 60 * 60_000;
/** Chats remembered at once (least recently active dropped first). */
const MAX_CHATS = 10_000;

/**
 * Caps paid model calls per chat (FREE_TEXT_LIMIT an hour), so nobody can
 * script messages at the bot to run up the OpenAI bill; past it, free text
 * gets the buttons. In memory, per instance: with several Cloud Run
 * instances the cap is per instance, which is enough as a brake (the OpenAI
 * project's spend limit is the hard cap).
 */
@Injectable()
export class FreeTextRateLimiter {
  private readonly hits = new Map<string, number[]>();

  /** Counts a call for `chatKey` at `now`; false when over the limit. */
  tryAcquire(chatKey: string, now: Date): boolean {
    const at = now.getTime();
    const recent = (this.hits.get(chatKey) ?? []).filter(
      (t) => t > at - FREE_TEXT_WINDOW_MS,
    );
    const allowed = recent.length < FREE_TEXT_LIMIT;
    if (allowed) recent.push(at);
    // Re-insert so the map's order is least recently active first.
    this.hits.delete(chatKey);
    this.hits.set(chatKey, recent);
    if (this.hits.size > MAX_CHATS) {
      const oldest = this.hits.keys().next().value;
      if (oldest !== undefined) this.hits.delete(oldest);
    }
    return allowed;
  }
}
