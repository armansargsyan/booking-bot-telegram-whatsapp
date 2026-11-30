import { describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { FixedClock } from '../common/clock';
import type { AppConfigService } from '../config/app-config.service';
import {
  reminderMessage,
  reminderFacts,
} from '../conversation/reminder-message';
import type { Customer } from '../customers/customer.model';
import type { Reminder } from '../reminders/reminder-sender';
import { FakeWhatsAppClient, MemoryWhatsAppMenus } from '../testing/fakes';
import { WhatsAppAdapter } from './whatsapp.adapter';
import { WhatsAppApiError, type TemplateMessage } from './whatsapp.client';
import {
  SESSION_WINDOW_MS,
  WhatsAppReminderSender,
} from './whatsapp-reminders';

const NOW = new Date('2026-11-30T05:00:00Z');
const HOUR = 3_600_000;
const business = {
  name: 'Fade & Co Barbershop',
  timezone: 'Asia/Yerevan',
  address: '1 Example St,\n Yerevan',
};
const booking = { id: 'bk1', startAt: new Date('2026-11-30T07:00:00Z') };
const reminder: Reminder = {
  bookingId: 'bk1',
  message: reminderMessage(business, booking, NOW, {
    service: 'Haircut',
    barber: 'Aram',
  }),
  facts: reminderFacts(business, booking, NOW, {
    service: 'Haircut',
    barber: 'Aram',
  }),
};

function setup(template: { name: string; language: string } | null) {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const client = new FakeWhatsAppClient();
  const config = {
    businessId: 'fade-and-co',
    whatsapp: { phoneNumberId: '1', reminderTemplate: template },
  } as unknown as AppConfigService;
  const adapter = new WhatsAppAdapter(
    client,
    new MemoryWhatsAppMenus(),
    config,
    new FixedClock(NOW),
  );
  return {
    client,
    sender: new WhatsAppReminderSender(config, adapter, client),
  };
}

const customer = (lastSeenAgoMs: number): Customer => ({
  id: 'whatsapp_37499000000',
  channel: 'whatsapp',
  chatId: '37499000000',
  name: 'Anna',
  phone: '+37499000000',
  language: null,
  createdAt: NOW,
  lastSeenAt: new Date(NOW.getTime() - lastSeenAgoMs),
});

const TEMPLATE = { name: 'visit_reminder', language: 'en' };

describe('WhatsAppReminderSender', () => {
  it('inside the 24-hour window: the interactive reminder with Keep / Cancel / Reschedule buttons', async () => {
    const { client, sender } = setup(null);
    const recent = customer(3 * HOUR);
    expect(sender.canRemind(recent, NOW)).toBe(true);
    await sender.send(recent, reminder, NOW);
    expect(client.sent).toHaveLength(1);
    expect(client.sent[0].to).toBe('37499000000');
    expect(client.last.type).toBe('interactive');
    expect(client.choices()).toEqual([
      { id: 'rem:k:bk1', title: 'Keep' },
      { id: 'rem:c:bk1', title: 'Cancel' },
      { id: 'rem:r:bk1', title: 'Reschedule' },
    ]);
  });

  it('outside the window with a template: the template, variables cleaned, payloads on quick replies', async () => {
    const { client, sender } = setup(TEMPLATE);
    const old = customer(30 * HOUR);
    expect(sender.canRemind(old, NOW)).toBe(true);
    await sender.send(old, reminder, NOW);
    expect(client.last).toEqual({
      type: 'template',
      template: {
        name: 'visit_reminder',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Haircut with Aram' },
              { type: 'text', text: 'today at 11:00' },
              // The newline in the address is gone (templates refuse them).
              {
                type: 'text',
                text: 'Fade & Co Barbershop, 1 Example St, Yerevan',
              },
            ],
          },
          ...['rem:k:bk1', 'rem:c:bk1', 'rem:r:bk1'].map((payload, index) => ({
            type: 'button' as const,
            sub_type: 'quick_reply' as const,
            index: String(index),
            parameters: [{ type: 'payload' as const, payload }],
          })),
        ],
      },
    } satisfies TemplateMessage);
  });

  it('outside the window without a template: cannot remind (the run skips it)', async () => {
    const { client, sender } = setup(null);
    const old = customer(30 * HOUR);
    expect(sender.canRemind(old, NOW)).toBe(false);
    await expect(sender.send(old, reminder, NOW)).rejects.toThrow();
    expect(client.sent).toHaveLength(0);
  });

  it('the window edge has a safety margin', () => {
    const { sender } = setup(null);
    expect(sender.canRemind(customer(SESSION_WINDOW_MS - 1), NOW)).toBe(true);
    expect(sender.canRemind(customer(SESSION_WINDOW_MS), NOW)).toBe(false);
    expect(sender.canRemind(customer(24 * HOUR - 60_000), NOW)).toBe(false);
  });

  it('if Meta says the window closed, falls back to the template', async () => {
    const { client, sender } = setup(TEMPLATE);
    const send = vi
      .spyOn(client, 'send')
      .mockRejectedValueOnce(new WhatsAppApiError(400, 131047));
    await sender.send(customer(HOUR), reminder, NOW);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1].type).toBe('template');
  });

  it('other send errors are passed on (the run releases the claim)', async () => {
    const { client, sender } = setup(TEMPLATE);
    client.fail = new WhatsAppApiError(500, 1);
    await expect(
      sender.send(customer(HOUR), reminder, NOW),
    ).rejects.toBeInstanceOf(WhatsAppApiError);
    // Without a template, a closed window is just a failure.
    const noTemplate = setup(null);
    noTemplate.client.fail = new WhatsAppApiError(400, 131047);
    await expect(
      noTemplate.sender.send(customer(HOUR), reminder, NOW),
    ).rejects.toBeInstanceOf(WhatsAppApiError);
  });
});
