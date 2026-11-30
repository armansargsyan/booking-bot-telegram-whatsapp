import type { ReminderFacts } from '../conversation/reminder-message';
import type {
  MessagingAdapter,
  OutboundMessage,
} from '../conversation/messaging';
import type { Customer } from '../customers/customer.model';

/** One reminder, ready to send. */
export interface Reminder {
  bookingId: string;
  /** The interactive reminder (text + Keep / Cancel / Reschedule). */
  message: OutboundMessage;
  /** Its parts, for channels that need a pre-approved template instead. */
  facts: ReminderFacts;
}

/**
 * How reminders reach a customer on one channel. Most channels just send the
 * message; WhatsApp needs a template outside its 24-hour window.
 */
export interface ReminderSender {
  /**
   * Whether this customer can get a reminder now. `false` (e.g. WhatsApp
   * outside the window without a template) means skipped: not claimed.
   */
  canRemind(customer: Customer, now: Date): boolean;
  send(customer: Customer, reminder: Reminder, now: Date): Promise<void>;
}

/** A channel without delivery rules: the reminder is an ordinary reply. */
export function adapterReminderSender(
  adapter: MessagingAdapter,
): ReminderSender {
  return {
    canRemind: () => true,
    send: (customer, reminder) =>
      adapter.send(customer.chatId, reminder.message),
  };
}
