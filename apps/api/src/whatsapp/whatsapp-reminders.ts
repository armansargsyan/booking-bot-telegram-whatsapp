import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { reminderOptions } from '../conversation/reminder-message';
import type { Customer } from '../customers/customer.model';
import type { Reminder, ReminderSender } from '../reminders/reminder-sender';
import {
  OUTSIDE_WINDOW_ERROR,
  type TemplateMessage,
  WhatsAppApiError,
  WhatsAppClient,
} from './whatsapp.client';
import { WhatsAppAdapter } from './whatsapp.adapter';
import { cut } from './whatsapp.mapper';

/**
 * WhatsApp's customer-service window: free-form messages (our interactive
 * reminder) only within 24 hours of the customer's last message. A margin
 * keeps a send that takes a moment from landing just outside it.
 */
export const SESSION_WINDOW_MS = 24 * 3_600_000 - 15 * 60_000;

/** Template variables may not contain newlines, tabs or 4+ spaces in a row. */
const templateText = (text: string) =>
  cut(text.replace(/\s+/g, ' ').trim(), 200) || '-';

/**
 * Reminders on WhatsApp (docs/PLAN.md → Reminders): inside the 24-hour
 * window (customers.lastSeenAt) the normal interactive reminder; outside it
 * the approved template (WHATSAPP_REMINDER_TEMPLATE) with the same Keep /
 * Cancel / Reschedule payloads on its quick-reply buttons; outside it
 * without a template, nothing (skipped by the run). If Meta says the window
 * closed anyway, the template is sent instead.
 */
@Injectable()
export class WhatsAppReminderSender implements ReminderSender {
  private readonly logger = new Logger(WhatsAppReminderSender.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly adapter: WhatsAppAdapter,
    private readonly client: WhatsAppClient,
  ) {}

  canRemind(customer: Customer, now: Date): boolean {
    return inWindow(customer, now) || this.template() !== null;
  }

  async send(customer: Customer, reminder: Reminder, now: Date): Promise<void> {
    if (inWindow(customer, now)) {
      try {
        await this.adapter.send(customer.chatId, reminder.message);
        return;
      } catch (error) {
        const closed =
          error instanceof WhatsAppApiError &&
          error.code === OUTSIDE_WINDOW_ERROR;
        if (!closed || !this.template()) throw error;
        this.logger.warn('the 24-hour window had closed; sending the template');
      }
    }
    const template = this.template();
    if (!template) throw new Error('outside the 24-hour window, no template');
    await this.client.send(
      customer.chatId,
      templateMessage(template, reminder),
    );
  }

  private template() {
    return this.config.whatsapp?.reminderTemplate ?? null;
  }
}

function inWindow(customer: Customer, now: Date): boolean {
  return now.getTime() - customer.lastSeenAt.getTime() < SESSION_WINDOW_MS;
}

/**
 * The reminder template: body `{{1}}` what, `{{2}}` when, `{{3}}` where, and
 * three quick-reply buttons (Keep, Cancel, Reschedule) carrying the same
 * payloads as the interactive reminder.
 */
export function templateMessage(
  template: { name: string; language: string },
  reminder: Reminder,
): TemplateMessage {
  const { what, when, where } = reminder.facts;
  return {
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language },
      components: [
        {
          type: 'body',
          parameters: [what, when, where].map((text) => ({
            type: 'text' as const,
            text: templateText(text),
          })),
        },
        ...reminderOptions(reminder.bookingId).map((option, index) => ({
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: String(index),
          parameters: [{ type: 'payload' as const, payload: option.id }],
        })),
      ],
    },
  };
}
