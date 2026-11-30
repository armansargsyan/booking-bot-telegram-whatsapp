import { describe, expect, it, vi } from 'vitest';
import type { Update } from 'grammy/types';
import { type PollerDeps, runPoller } from './poller';

function deps(overrides: Partial<PollerDeps> = {}, batches: Update[][] = []) {
  const aborter = new AbortController();
  const queue = [...batches];
  const getUpdates = vi.fn(async (_offset: number, timeout: number) => {
    if (timeout === 0) return [];
    const next = queue.shift();
    if (!next) {
      aborter.abort(); // No more updates: simulate Ctrl-C.
      return [];
    }
    return next;
  });
  const d: PollerDeps & { getUpdates: typeof getUpdates } = {
    client: {
      getUpdates,
      getWebhookInfo: vi.fn(async () => ({
        url: '',
        pendingUpdates: 0,
        lastError: null,
      })),
    },
    getUpdates,
    handle: vi.fn(async () => undefined),
    isProduction: false,
    telegramConfigured: true,
    emulated: true,
    confirm: false,
    signal: aborter.signal,
    log: vi.fn(),
    error: vi.fn(),
    ...overrides,
  };
  return d;
}
const update = (id: number) => ({ update_id: id }) as Update;

describe('runPoller', () => {
  it('refuses production, a missing token, a set webhook, and the real database without --confirm', async () => {
    expect(await runPoller(deps({ isProduction: true }))).toBe(1);
    expect(await runPoller(deps({ telegramConfigured: false }))).toBe(1);
    expect(await runPoller(deps({ emulated: false }))).toBe(1);
    const hooked = deps({
      client: {
        getUpdates: vi.fn(),
        getWebhookInfo: vi.fn(async () => ({
          url: 'https://x/api/telegram/webhook',
          pendingUpdates: 0,
          lastError: null,
        })),
      },
    });
    expect(await runPoller(hooked)).toBe(1);
    expect(hooked.client.getUpdates).not.toHaveBeenCalled();
    expect(await runPoller(deps({ emulated: false, confirm: true }))).toBe(0);
  });

  it('handles each update, moves the offset past it, and confirms it on exit', async () => {
    const d = deps({}, [[update(5), update(6)], [update(7)]]);
    expect(await runPoller(d)).toBe(0);
    expect(d.handle).toHaveBeenCalledTimes(3);
    const offsets = d.getUpdates.mock.calls.map(([offset]) => offset);
    expect(offsets).toEqual([0, 7, 8, 8]); // the last call (timeout 0) confirms 7
    expect(d.getUpdates.mock.calls.at(-1)?.[1]).toBe(0);
  });

  it('a failing update is logged by error name only and skipped', async () => {
    const d = deps(
      {
        handle: vi.fn(async () => {
          throw new Error('https://api.telegram.org/bot123:SECRET/x');
        }),
      },
      [[update(1)]],
    );
    expect(await runPoller(d)).toBe(0);
    expect(JSON.stringify(vi.mocked(d.error).mock.calls)).not.toContain(
      'SECRET',
    );
    expect(d.getUpdates.mock.calls.at(-1)?.[0]).toBe(2);
  });

  it('a failing poll is retried, logged without details', async () => {
    const aborter = new AbortController();
    let calls = 0;
    const d = deps({
      signal: aborter.signal,
      client: {
        getWebhookInfo: vi.fn(async () => ({
          url: '',
          pendingUpdates: 0,
          lastError: null,
        })),
        getUpdates: vi.fn(async () => {
          calls++;
          if (calls === 1) {
            setTimeout(() => aborter.abort(), 10);
            throw new Error(
              'request to https://api.telegram.org/bot123:SECRET failed',
            );
          }
          return [];
        }),
      },
    });
    expect(await runPoller(d)).toBe(0);
    expect(vi.mocked(d.error).mock.calls[0][0]).toBe(
      'poll failed (Error), retrying',
    );
  });
});
