import { describe, expect, it, vi } from 'vitest';
import { TelegramAdapter } from './telegram.adapter';
import type { TelegramClient } from './telegram.client';

describe('TelegramAdapter', () => {
  it('renders and sends; warns (counts only) when buttons had to be dropped', async () => {
    const sendMessage = vi.fn(async () => undefined);
    const adapter = new TelegramAdapter({
      sendMessage,
    } as unknown as TelegramClient);
    const warn = vi
      .spyOn(
        (adapter as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation(() => undefined);

    await adapter.send('42', {
      text: 'Hi',
      options: [{ id: 'ok:abc', label: 'Ok' }],
    });
    expect(sendMessage).toHaveBeenCalledWith('42', 'Hi', {
      inline_keyboard: [[{ text: 'Ok', callback_data: 'ok:abc' }]],
    });
    expect(warn).not.toHaveBeenCalled();

    await adapter.send('42', {
      text: 'Hi',
      options: [{ id: 'svc:' + 'x'.repeat(70), label: 'Long' }],
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('xxxx');
  });
});
