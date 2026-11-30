import { describe, expect, it, vi } from 'vitest';
import { runWebhookJob } from './webhook-job';

const deps = (url = '') => ({
  client: {
    setWebhook: vi.fn(async () => undefined),
    deleteWebhook: vi.fn(async () => undefined),
    getWebhookInfo: vi.fn(async () => ({
      url,
      pendingUpdates: 0,
      lastError: null,
    })),
  },
  secret: 's'.repeat(32),
  log: vi.fn(),
  error: vi.fn(),
});

describe('runWebhookJob', () => {
  it('set registers the webhook path on an https origin with the secret', async () => {
    const d = deps();
    expect(await runWebhookJob(['set', 'https://api.example.com'], d)).toBe(0);
    expect(d.client.setWebhook).toHaveBeenCalledWith(
      'https://api.example.com/api/telegram/webhook',
      's'.repeat(32),
    );
  });

  it('set refuses http, paths and junk', async () => {
    for (const origin of [
      'http://api.example.com',
      'https://api.example.com/x',
      'nope',
      undefined,
    ]) {
      const d = deps();
      expect(await runWebhookJob(['set', ...(origin ? [origin] : [])], d)).toBe(
        1,
      );
      expect(d.client.setWebhook).not.toHaveBeenCalled();
    }
  });

  it('info and delete', async () => {
    const d = deps('https://api.example.com/api/telegram/webhook');
    expect(await runWebhookJob(['info'], d)).toBe(0);
    expect(d.log.mock.calls[0][0]).toContain('https://api.example.com');
    expect(await runWebhookJob(['delete'], d)).toBe(0);
    expect(d.client.deleteWebhook).toHaveBeenCalled();
    expect(await runWebhookJob(['wat'], d)).toBe(1);
    expect(await runWebhookJob(['info', 'extra'], d)).toBe(1);
  });
});
