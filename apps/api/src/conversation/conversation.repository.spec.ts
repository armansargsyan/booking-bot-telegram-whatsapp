import { describe, expect, it } from 'vitest';
import { cleanDraft, newConversation } from './conversation.repository';

describe('conversation helpers', () => {
  it('cleanDraft keeps known string fields only', () => {
    expect(
      cleanDraft({
        serviceId: 'cut',
        staffId: 'any',
        date: '2026-12-01',
        startAt: undefined,
        bookingId: 42,
        evil: 'x',
      }),
    ).toEqual({ serviceId: 'cut', staffId: 'any', date: '2026-12-01' });
  });

  it('a new conversation starts idle and expires in 30 minutes', () => {
    const now = new Date('2026-11-30T05:00:00Z');
    expect(newConversation('telegram', '1001', now)).toEqual({
      id: 'telegram_1001',
      channel: 'telegram',
      chatId: '1001',
      state: 'idle',
      draft: {},
      updatedAt: now,
      version: 0,
      expiresAt: new Date('2026-11-30T05:30:00Z'),
    });
  });
});
