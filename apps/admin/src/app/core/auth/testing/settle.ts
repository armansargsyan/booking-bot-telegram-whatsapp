import { TestBed } from '@angular/core/testing';

/**
 * Lets the async hops of a guarded navigation finish (fake auth promises,
 * `httpResource` requests, effects), flushing change detection between them.
 * One shared helper, so a new hop means one change here, not in every spec.
 */
export async function settle(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  }
}
