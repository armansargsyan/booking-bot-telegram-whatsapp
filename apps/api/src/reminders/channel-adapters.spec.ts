import { describe, expect, it } from 'vitest';
import type { AppConfigService } from '../config/app-config.service';
import type { Customer } from '../customers/customer.model';
import { FakeAdapter } from '../testing/fakes';
import type { TelegramAdapter } from '../telegram/telegram.adapter';
import type { WhatsAppReminderSender } from '../whatsapp/whatsapp-reminders';
import { ConfiguredChannelAdapters } from './channel-adapters';

const whatsappSender = {
  canRemind: () => true,
  send: async () => undefined,
} as unknown as WhatsAppReminderSender;

const adapters = (telegram: boolean, whatsapp: boolean) =>
  new ConfiguredChannelAdapters(
    {
      telegram: telegram ? {} : null,
      whatsapp: whatsapp ? {} : null,
    } as unknown as AppConfigService,
    new FakeAdapter('telegram') as unknown as TelegramAdapter,
    whatsappSender,
  );

describe('ConfiguredChannelAdapters', () => {
  it('gives each configured channel its reminder sender, null otherwise', () => {
    expect(adapters(true, true).for('whatsapp')).toBe(whatsappSender);
    expect(adapters(true, false).for('whatsapp')).toBeNull();
    expect(adapters(false, true).for('telegram')).toBeNull();
    expect(adapters(true, false).for('telegram')).not.toBeNull();
  });

  it('Telegram reminders are ordinary replies to the chat', async () => {
    const telegram = new FakeAdapter('telegram');
    const sender = new ConfiguredChannelAdapters(
      { telegram: {}, whatsapp: null } as unknown as AppConfigService,
      telegram as unknown as TelegramAdapter,
      whatsappSender,
    ).for('telegram');
    const customer = { chatId: '1001' } as Customer;
    expect(sender?.canRemind(customer, new Date())).toBe(true);
    await sender?.send(
      customer,
      {
        bookingId: 'b',
        message: { text: 'Reminder' },
        facts: { what: '', when: '', where: '' },
      },
      new Date(),
    );
    expect(telegram.sent).toEqual([
      { chatId: '1001', message: { text: 'Reminder' } },
    ]);
  });
});
