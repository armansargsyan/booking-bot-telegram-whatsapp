import { Injectable } from '@nestjs/common';
import {
  type ConversationDraft,
  type ConversationState,
  minutesOfDay,
} from '@booking-bot/shared';
import { DateTime } from 'luxon';
import {
  type ExtractedIntent,
  sanitizeMessage,
  type TimeWindow,
} from '../ai/intent';
import { IntentService } from '../ai/intent.service';
import { AvailabilityService } from '../availability/availability.service';
import { isWithinHorizon, type Slot } from '../availability/slots';
import type { Business } from '../business/business.models';
import { ServicesRepository } from '../business/services.repository';
import { StaffRepository } from '../business/staff.repository';
import { EntityNotFoundError } from '../common/errors';
import { formatDate } from './format';
import { FreeTextQuota } from './free-text-quota';
import type { Step } from './step';

export const USE_BUTTONS = 'Please use the buttons below.';
export const NOT_UNDERSTOOD =
  "Sorry, I couldn't understand that just now. Please use the buttons below.";
export const DAILY_LIMIT =
  "You've reached today's limit for typed requests — please use the buttons below.";
export const OFF_TOPIC =
  'I can book, reschedule or cancel appointments. Try something like "a haircut tomorrow after 6", or use the buttons below.';

/** How many nearby times are offered when nothing matches the asked time. */
const NEAREST = 4;

export interface FreeTextContext {
  businessId: string;
  business: Business;
  /** The chat's customer id; model calls are limited per customer per day. */
  customerId: string;
  now: Date;
}

/**
 * Turns a free-text message into the next conversation step (docs/PLAN.md →
 * AI free-text booking). The model's intent is only a hint: the service and
 * barber must be active ones the business has (by exact name), the date must
 * be bookable, and times come from real availability. The result is always
 * a menu step (at most `chooseSlot`), so the customer still confirms with
 * the existing confirm button; nothing is written here.
 */
@Injectable()
export class FreeTextPlanner {
  constructor(
    private readonly services: ServicesRepository,
    private readonly staff: StaffRepository,
    private readonly availability: AvailabilityService,
    private readonly intents: IntentService,
    private readonly quota: FreeTextQuota,
  ) {}

  async plan(
    ctx: FreeTextContext,
    text: string,
    current: { state: ConversationState; draft: ConversationDraft },
  ): Promise<Step> {
    if (!this.intents.enabled || !sanitizeMessage(text)) {
      return { ...current, notice: USE_BUTTONS };
    }
    // Claimed before the model is called; past the limit, or when the count
    // can't be checked (fail closed), the message costs no model call.
    switch (await this.quota.claim(ctx)) {
      case 'limit':
        return { ...current, notice: DAILY_LIMIT };
      case 'unavailable':
        return { ...current, notice: NOT_UNDERSTOOD };
      case 'ok':
        break;
    }

    const [services, staff] = await Promise.all([
      this.services.list(ctx.businessId),
      this.staff.list(ctx.businessId),
    ]);
    const result = await this.intents.read(text, {
      business: ctx.business,
      now: ctx.now,
      serviceNames: services.map((s) => s.name),
      staffNames: staff.map((s) => s.name),
    });
    if (result.kind === 'disabled') return { ...current, notice: USE_BUTTONS };
    if (result.kind === 'failed') {
      return {
        ...current,
        notice: result.reason === 'empty' ? USE_BUTTONS : NOT_UNDERSTOOD,
      };
    }

    const { intent } = result;
    // Mid-flow, a reply the model can't use ("ok", "thanks", "yes") keeps
    // the step on screen instead of starting over.
    const midFlow = current.state !== 'idle';
    const nothingToBook =
      !intent.service && !intent.staff && !intent.date && !intent.timeWindow;
    switch (intent.intent) {
      case 'other':
        return midFlow
          ? { ...current, notice: USE_BUTTONS }
          : { state: 'idle', draft: {}, notice: OFF_TOPIC };
      case 'cancel':
        return {
          state: 'listBookings',
          draft: {},
          notice: 'Which booking would you like to cancel?',
        };
      case 'reschedule':
        return {
          state: 'listBookings',
          draft: {},
          notice: 'Which booking would you like to move?',
        };
      case 'book':
        if (midFlow && nothingToBook)
          return { ...current, notice: USE_BUTTONS };
        // Mid-flow, a reply without a service ("friday?", "6pm") answers the
        // current flow: keep its service, barber and reschedule target.
        return this.book(
          ctx,
          intent,
          services,
          staff,
          midFlow && !intent.service && current.draft.serviceId
            ? current.draft
            : {},
        );
    }
  }

  /** A booking request: as far into the menu as the valid parts reach. */
  private async book(
    ctx: FreeTextContext,
    intent: ExtractedIntent,
    services: readonly { id: string; name: string }[],
    staff: readonly { id: string; name: string; serviceIds: string[] }[],
    /** The flow being continued (empty for a new request). */
    base: ConversationDraft,
  ): Promise<Step> {
    const tz = ctx.business.timezone;
    const service = base.serviceId
      ? (services.find((s) => s.id === base.serviceId) ?? null)
      : matchByName(services, intent.service);
    if (!service) {
      return {
        state: 'chooseService',
        draft: {},
        // Never echo the model's (customer-derived) text back.
        notice: intent.service
          ? "Sorry, I couldn't match that to one of our services."
          : undefined,
      };
    }

    let staffId: string;
    if (base.rescheduleOf && base.staffId) {
      // A reschedule keeps its barber (the date list is theirs).
      staffId = base.staffId;
    } else if (intent.staff) {
      const member = matchByName(staff, intent.staff);
      if (!member) {
        return {
          state: 'chooseStaff',
          draft: { serviceId: service.id },
          notice: "Sorry, I couldn't find that barber.",
        };
      }
      if (!member.serviceIds.includes(service.id)) {
        return {
          state: 'chooseStaff',
          draft: { serviceId: service.id },
          notice: `${member.name} doesn't do ${service.name}.`,
        };
      }
      staffId = member.id;
    } else if (base.staffId) {
      staffId = base.staffId;
    } else if (!intent.date && !intent.timeWindow) {
      // Just "a haircut": the usual next question.
      return { state: 'chooseStaff', draft: { serviceId: service.id } };
    } else {
      // A day or time but no barber: whoever is free.
      staffId = 'any';
    }

    const draft: ConversationDraft = {
      serviceId: service.id,
      staffId,
      ...(base.rescheduleOf ? { rescheduleOf: base.rescheduleOf } : {}),
    };
    const today = DateTime.fromJSDate(ctx.now, { zone: tz }).toISODate();
    // A time without a day means the day being picked from, else today (as
    // the prompt tells the model).
    const date =
      intent.date ?? (intent.timeWindow ? (base.date ?? today) : null);
    if (!date) return { state: 'chooseDate', draft };
    if (!isWithinHorizon(date, ctx.now, ctx.business)) {
      return {
        state: 'chooseDate',
        draft,
        notice:
          today !== null && date < today
            ? 'That day has already passed.'
            : `I can only book up to ${ctx.business.horizonDays} days ahead.`,
      };
    }

    let slots: Slot[];
    try {
      slots =
        (
          await this.availability.getSlotsByDate(ctx.businessId, {
            serviceId: service.id,
            staffId,
            dates: [date],
            now: ctx.now,
            ignoreBookingId: base.rescheduleOf,
          })
        ).get(date) ?? [];
    } catch (error) {
      // Removed between the list and now.
      if (error instanceof EntityNotFoundError) {
        return { state: 'chooseService', draft: {} };
      }
      throw error;
    }
    const day = formatDate(date, tz);
    if (slots.length === 0) {
      return {
        state: 'chooseDate',
        draft,
        notice: `No free times on ${day}, sorry.`,
      };
    }
    const withDate: ConversationDraft = { ...draft, date };
    const window = intent.timeWindow;
    if (!window) return { state: 'chooseSlot', draft: withDate };

    const minute = (slot: Slot) => localMinute(slot.startAt, tz);
    const matching = slots.filter((slot) => inWindow(minute(slot), window));
    if (matching.length > 0) {
      return {
        state: 'chooseSlot',
        draft: withDate,
        slotStarts: matching.map((slot) => slot.startAt.getTime()),
      };
    }
    const nearest = [...slots]
      .sort(
        (a, b) =>
          windowDistance(minute(a), window) -
            windowDistance(minute(b), window) ||
          a.startAt.getTime() - b.startAt.getTime(),
      )
      .slice(0, NEAREST)
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    return {
      state: 'chooseSlot',
      draft: withDate,
      notice: `Nothing free ${describeWindow(window)} on ${day}. The nearest free times:`,
      slotStarts: nearest.map((slot) => slot.startAt.getTime()),
    };
  }
}

const normalize = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');

/**
 * The one item whose name is exactly `value` (ignoring case and spacing), or
 * null. Fuzzy matching (typos, other languages) is the model's job; here only
 * names the business really has count.
 */
export function matchByName<T extends { name: string }>(
  items: readonly T[],
  value: string | null,
): T | null {
  if (!value) return null;
  const key = normalize(value);
  const found = items.filter((item) => normalize(item.name) === key);
  return found.length === 1 ? found[0] : null;
}

/** Minutes after local midnight. */
function localMinute(instant: Date, timezone: string): number {
  const local = DateTime.fromJSDate(instant, { zone: timezone });
  return local.hour * 60 + local.minute;
}

const bounds = (window: TimeWindow) => ({
  from: window.from === null ? 0 : minutesOfDay(window.from),
  to: window.to === null ? 24 * 60 : minutesOfDay(window.to),
  exact: window.from !== null && window.from === window.to,
});

/** Whether a start (minutes after local midnight) is inside the window. */
export function inWindow(minute: number, window: TimeWindow): boolean {
  const { from, to, exact } = bounds(window);
  return exact ? minute === from : minute >= from && minute < to;
}

/** How far a start is from the window, in minutes (0 inside it). */
export function windowDistance(minute: number, window: TimeWindow): number {
  if (inWindow(minute, window)) return 0;
  const { from, to, exact } = bounds(window);
  if (exact) return Math.abs(minute - from);
  return minute < from ? from - minute : minute - to + 1;
}

/** "from 18:00", "before 12:00", "between 17:00 and 21:00", "at 15:00". */
export function describeWindow(window: TimeWindow): string {
  if (window.from !== null && window.from === window.to) {
    return `at ${window.from}`;
  }
  if (window.from !== null && window.to !== null) {
    return `between ${window.from} and ${window.to}`;
  }
  return window.from !== null ? `from ${window.from}` : `before ${window.to}`;
}
