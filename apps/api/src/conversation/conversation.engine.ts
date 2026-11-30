import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  Channel,
  ConversationDraft,
  ConversationState,
  LocalDate,
} from '@booking-bot/shared';
import { DateTime } from 'luxon';
import { AvailabilityService } from '../availability/availability.service';
import { BookingService } from '../availability/booking.service';
import { isWithinHorizon, localDateOf, type Slot } from '../availability/slots';
import type { Booking } from '../bookings/booking.model';
import { BookingsRepository } from '../bookings/bookings.repository';
import type { Business } from '../business/business.models';
import { BusinessRepository } from '../business/business.repository';
import { ServicesRepository } from '../business/services.repository';
import { StaffRepository } from '../business/staff.repository';
import { Clock } from '../common/clock';
import {
  ConflictError,
  EntityNotFoundError,
  InvalidDataError,
  SlotUnavailableError,
} from '../common/errors';
import { CustomersRepository } from '../customers/customers.repository';
import type { Conversation } from './conversation.model';
import {
  ConversationBusyError,
  ConversationRepository,
} from './conversation.repository';
import { formatDate, formatDateTime, formatPrice, formatTime } from './format';
import { FreeTextPlanner } from './free-text';
import type { InboundMessage, OutboundMessage, ReplyOption } from './messaging';
import { encode, parse, type Payload, type ReminderAction } from './payloads';
import type { Step } from './step';

/** At most this many bookable dates are offered at once. */
const MAX_DATES = 7;
/** At most this many times per day are offered (chat keyboards are limited). */
const MAX_SLOTS = 48;
/** At most this many upcoming bookings are listed. */
const MAX_LISTED_BOOKINGS = 20;

const BACK: ReplyOption = {
  id: encode({ type: 'nav', to: 'back' }),
  label: '« Back',
};
const HOME: ReplyOption = {
  id: encode({ type: 'nav', to: 'home' }),
  label: 'Main menu',
};

const STALE = 'That option is no longer available.';

interface Context {
  businessId: string;
  channel: Channel;
  business: Business;
  customerId: string;
  now: Date;
  /**
   * Call right before a side effect (booking, cancelling): atomically moves
   * the conversation on, so a second tap on the same button, handled at the
   * same moment, finds it already done (ConversationBusyError) or stale.
   */
  claim: () => Promise<void>;
}

/**
 * The channel-agnostic chat flow (docs/PLAN.md → Conversation state machine):
 * book (service → barber or "any" → date → time → confirm), and my bookings →
 * cancel or reschedule. Each message moves the state machine one step; the
 * reply is then rendered from live data, so buttons always reflect the
 * current availability. Every button payload is re-validated here: a stale or
 * forged one gets a friendly note and the current step again.
 *
 * Messages from one chat are serialised by the conversation's version: each
 * save is a compare-and-set, so of two messages handled at once only one
 * acts; the other is dropped (its reply would be outdated anyway).
 */
@Injectable()
export class ConversationEngine {
  constructor(
    private readonly businesses: BusinessRepository,
    private readonly services: ServicesRepository,
    private readonly staff: StaffRepository,
    private readonly bookings: BookingsRepository,
    private readonly customers: CustomersRepository,
    private readonly conversations: ConversationRepository,
    private readonly availability: AvailabilityService,
    private readonly booking: BookingService,
    private readonly clock: Clock,
    private readonly freeText: FreeTextPlanner,
  ) {}

  /**
   * Handles one inbound message and returns the replies to send (none when
   * another message from the same chat won a race).
   */
  async handle(
    businessId: string,
    message: InboundMessage,
  ): Promise<OutboundMessage[]> {
    const now = this.clock.now();
    const business = await this.businesses.get(businessId);
    if (!business) throw new EntityNotFoundError('business', businessId);
    // Customer and conversation are keyed by the same channel and chat id.
    const customer = await this.customers.touch(
      businessId,
      { ...message.profile, channel: message.channel, chatId: message.chatId },
      now,
    );
    let acted = false;
    let conversation: Conversation = await this.conversations.load(
      businessId,
      message.channel,
      message.chatId,
      now,
    );

    const ctx: Context = {
      businessId,
      channel: message.channel,
      business,
      customerId: customer.id,
      now,
      claim: async () => {
        conversation = await this.conversations.save(
          businessId,
          { ...conversation, state: 'idle', draft: {} },
          now,
        );
        acted = true;
      },
    };

    let reply: OutboundMessage | undefined;
    try {
      const step = await this.transition(ctx, conversation, message);
      const rendered = await this.render(ctx, step);
      reply = rendered.reply;
      await this.conversations.save(
        businessId,
        { ...conversation, state: rendered.state, draft: rendered.draft },
        now,
      );
      return [reply];
    } catch (error) {
      if (!(error instanceof ConversationBusyError)) throw error;
      // Another message from this chat won. If we already booked or
      // cancelled, the customer must still hear about it; otherwise our
      // reply is outdated and dropped.
      return acted && reply ? [reply] : [];
    }
  }

  // ── Transitions ───────────────────────────────────────────────────────────

  private async transition(
    ctx: Context,
    current: { state: ConversationState; draft: ConversationDraft },
    message: InboundMessage,
  ): Promise<Step> {
    switch (message.kind) {
      case 'command':
        return this.command(message.command);
      case 'text':
        // Understood by the AI layer when configured, else the buttons.
        return this.freeText.plan(ctx, message.text, current);
      case 'button': {
        const payload = parse(message.payload);
        if (!payload) return { ...current, notice: STALE };
        return (
          (await this.button(ctx, current, payload)) ?? {
            ...current,
            notice: STALE,
          }
        );
      }
    }
  }

  private command(command: string): Step {
    switch (command.toLowerCase()) {
      case 'start':
        return { state: 'idle', draft: {} };
      case 'help':
        return {
          state: 'idle',
          draft: {},
          notice:
            'I can book, reschedule and cancel appointments. Tap a button, or use /book, /mybookings or /cancel.',
        };
      case 'book':
        return { state: 'chooseService', draft: {} };
      case 'mybookings':
        return { state: 'listBookings', draft: {} };
      case 'cancel':
        return {
          state: 'listBookings',
          draft: {},
          notice: 'Which booking would you like to cancel?',
        };
      default:
        return {
          state: 'idle',
          draft: {},
          notice: "I don't know that command.",
        };
    }
  }

  /** The next step for a pressed button, or `null` if it doesn't apply now. */
  private async button(
    ctx: Context,
    { state, draft }: { state: ConversationState; draft: ConversationDraft },
    payload: Payload,
  ): Promise<Step | null> {
    switch (payload.type) {
      case 'menu':
        return payload.to === 'book'
          ? { state: 'chooseService', draft: {} }
          : { state: 'listBookings', draft: {} };
      case 'nav':
        return payload.to === 'home'
          ? { state: 'idle', draft: {} }
          : back(state, draft);

      case 'service': {
        if (state !== 'chooseService') return null;
        const service = await this.services.get(
          ctx.businessId,
          payload.serviceId,
        );
        if (!service?.active) return null;
        return { state: 'chooseStaff', draft: { serviceId: service.id } };
      }

      case 'staff': {
        if (state !== 'chooseStaff' || !draft.serviceId) return null;
        if (payload.staffId !== 'any') {
          const member = await this.staff.get(ctx.businessId, payload.staffId);
          if (!member?.active || !member.serviceIds.includes(draft.serviceId)) {
            return null;
          }
        }
        return {
          state: 'chooseDate',
          draft: { serviceId: draft.serviceId, staffId: payload.staffId },
        };
      }

      case 'date': {
        if (state !== 'chooseDate' || !draft.serviceId || !draft.staffId) {
          return null;
        }
        if (!isWithinHorizon(payload.date, ctx.now, ctx.business)) return null;
        return {
          state: 'chooseSlot',
          draft: { ...draft, date: payload.date, startAt: undefined },
        };
      }

      case 'slot':
        return this.pickSlot(ctx, state, draft, payload.startAt);

      case 'confirmBooking':
        // Only the confirm button for exactly this draft counts (same service,
        // barber, time, and new booking vs reschedule).
        if (state !== 'confirm' || payload.draftKey !== draftKey(draft)) {
          return null;
        }
        return this.confirmBooking(ctx, draft);

      case 'confirmCancel':
        if (
          state !== 'confirmCancel' ||
          draft.bookingId !== payload.bookingId
        ) {
          return null;
        }
        return this.confirmCancel(ctx, payload.bookingId);

      case 'booking': {
        if (state !== 'listBookings') return null;
        const booking = await this.ownUpcoming(ctx, payload.bookingId);
        return booking
          ? { state: 'bookingActions', draft: { bookingId: booking.id } }
          : null;
      }

      case 'reminder':
        return this.reminder(ctx, payload.action, payload.bookingId);

      case 'action': {
        if (state !== 'bookingActions' || !draft.bookingId) return null;
        const booking = await this.ownUpcoming(ctx, draft.bookingId);
        if (!booking) {
          return {
            state: 'listBookings',
            draft: {},
            notice: 'That booking can no longer be changed.',
          };
        }
        return payload.action === 'cancel'
          ? { state: 'confirmCancel', draft: { bookingId: booking.id } }
          : {
              state: 'chooseDate',
              draft: {
                serviceId: booking.serviceId,
                staffId: booking.staffId,
                rescheduleOf: booking.id,
              },
            };
      }
    }
  }

  /**
   * A reminder's Keep / Cancel / Reschedule, from whatever state the chat is
   * in. Cancel still asks for confirmation; nothing is written here.
   */
  private async reminder(
    ctx: Context,
    action: ReminderAction,
    bookingId: string,
  ): Promise<Step> {
    const booking = await this.ownUpcoming(ctx, bookingId);
    if (!booking) {
      return {
        state: 'idle',
        draft: {},
        notice: 'That booking can no longer be changed.',
      };
    }
    switch (action) {
      case 'keep':
        return {
          state: 'idle',
          draft: {},
          notice: `Great, see you at ${formatTime(booking.startAt, ctx.business.timezone)}!`,
        };
      case 'cancel':
        return { state: 'confirmCancel', draft: { bookingId: booking.id } };
      case 'reschedule':
        return {
          state: 'chooseDate',
          draft: {
            serviceId: booking.serviceId,
            staffId: booking.staffId,
            rescheduleOf: booking.id,
          },
        };
    }
  }

  private async pickSlot(
    ctx: Context,
    state: ConversationState,
    draft: ConversationDraft,
    startAt: Date,
  ): Promise<Step | null> {
    if (state !== 'chooseSlot' || !draft.serviceId || !draft.staffId) {
      return null;
    }
    // A time button from another day's list doesn't belong to this step.
    if (localDateOf(startAt, ctx.business.timezone) !== draft.date) return null;
    let slot: Slot | null;
    try {
      slot = (
        await this.availability.findSlotAt(ctx.businessId, {
          serviceId: draft.serviceId,
          staffId: draft.staffId,
          startAt,
          now: ctx.now,
          ignoreBookingId: draft.rescheduleOf,
        })
      ).slot;
    } catch (error) {
      // The service or barber was removed meanwhile.
      if (error instanceof EntityNotFoundError) {
        return { state: 'chooseService', draft: {}, notice: STALE };
      }
      throw error;
    }
    const own = await this.ownSlot(ctx, draft);
    if (!slot || (own && isSameSlot(slot, own))) {
      return {
        state: 'chooseSlot',
        draft,
        notice: 'Sorry, that time is no longer free.',
      };
    }
    return {
      state: 'confirm',
      draft: { ...draft, startAt: startAt.toISOString() },
    };
  }

  private async confirmBooking(
    ctx: Context,
    draft: ConversationDraft,
  ): Promise<Step | null> {
    if (!draft.serviceId || !draft.staffId || !draft.startAt) return null;
    const startAt = new Date(draft.startAt);
    await ctx.claim();
    try {
      const result = draft.rescheduleOf
        ? await this.booking.reschedule(ctx.businessId, draft.rescheduleOf, {
            startAt,
            staffId: draft.staffId,
            customerId: ctx.customerId,
            now: ctx.now,
          })
        : await this.booking.book(ctx.businessId, {
            serviceId: draft.serviceId,
            staffId: draft.staffId,
            startAt,
            customerId: ctx.customerId,
            source: ctx.channel,
            now: ctx.now,
          });
      const what = await this.describe(ctx, result);
      return {
        state: 'idle',
        draft: {},
        notice: draft.rescheduleOf ? `✅ Moved: ${what}` : `✅ Booked: ${what}`,
      };
    } catch (error) {
      if (
        error instanceof SlotUnavailableError ||
        error instanceof ConflictError
      ) {
        return {
          state: 'chooseSlot',
          draft: { ...draft, startAt: undefined },
          notice:
            'Sorry, that time was just taken. Here are the free times now:',
        };
      }
      if (
        error instanceof EntityNotFoundError ||
        error instanceof InvalidDataError
      ) {
        return draft.rescheduleOf
          ? {
              state: 'listBookings',
              draft: {},
              notice: 'Sorry, that booking can no longer be changed.',
            }
          : {
              state: 'chooseService',
              draft: {},
              notice: 'Sorry, that service or barber is no longer available.',
            };
      }
      throw error;
    }
  }

  private async confirmCancel(
    ctx: Context,
    bookingId: string,
  ): Promise<Step | null> {
    await ctx.claim();
    try {
      const cancelled = await this.booking.cancel(
        ctx.businessId,
        bookingId,
        { by: 'customer', customerId: ctx.customerId },
        { now: ctx.now },
      );
      return {
        state: 'idle',
        draft: {},
        notice: `Cancelled: ${await this.describe(ctx, cancelled)}`,
      };
    } catch (error) {
      if (error instanceof ConflictError) {
        return {
          state: 'confirmCancel',
          draft: { bookingId },
          notice: 'Something changed at the same moment. Please try again.',
        };
      }
      if (
        error instanceof EntityNotFoundError ||
        error instanceof InvalidDataError
      ) {
        return {
          state: 'listBookings',
          draft: {},
          notice: 'That booking can no longer be cancelled.',
        };
      }
      throw error;
    }
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  /**
   * The reply for a step, from live data. When a step has nothing to offer
   * (no free times left, say) it falls back to the previous one with a note.
   */
  private async render(
    ctx: Context,
    step: Step,
  ): Promise<{
    state: ConversationState;
    draft: ConversationDraft;
    reply: OutboundMessage;
  }> {
    const notices: string[] = step.notice ? [step.notice] : [];
    let current: Step = step;
    // Fallbacks only go towards `idle`, and `idle` always renders: this ends.
    for (;;) {
      const rendered = await this.renderStep(ctx, current);
      if ('fallback' in rendered) {
        if (rendered.fallback.notice) notices.push(rendered.fallback.notice);
        current = rendered.fallback;
        continue;
      }
      return {
        state: current.state,
        draft: current.draft,
        reply: {
          text: [...notices, rendered.text].join('\n\n'),
          options: rendered.options,
        },
      };
    }
  }

  private async renderStep(
    ctx: Context,
    { state, draft, slotStarts }: Step,
  ): Promise<OutboundMessage | { fallback: Step }> {
    const { business, businessId } = ctx;
    const tz = business.timezone;
    switch (state) {
      case 'idle':
        return {
          text: `Welcome to ${business.name}! What would you like to do?`,
          options: [
            {
              id: encode({ type: 'menu', to: 'book' }),
              label: 'Book an appointment',
            },
            { id: encode({ type: 'menu', to: 'mine' }), label: 'My bookings' },
          ],
        };

      case 'chooseService': {
        const services = await this.services.list(businessId);
        if (services.length === 0) {
          return fallback(
            'idle',
            {},
            'There are no services to book right now.',
          );
        }
        return {
          text: 'Which service would you like?',
          options: [
            ...services.map((s) => ({
              id: encode({ type: 'service', serviceId: s.id }),
              label: `${s.name} · ${s.durationMin} min · ${formatPrice(s.price, business.currency)}`,
            })),
            HOME,
          ],
        };
      }

      case 'chooseStaff': {
        const service = draft.serviceId
          ? await this.services.get(businessId, draft.serviceId)
          : null;
        if (!service?.active) return fallback('chooseService', {}, STALE);
        const barbers = await this.staff.listForService(businessId, service.id);
        if (barbers.length === 0) {
          return fallback(
            'chooseService',
            {},
            `Nobody offers ${service.name} right now.`,
          );
        }
        return {
          text: `${service.name}: with which barber?`,
          options: [
            {
              id: encode({ type: 'staff', staffId: 'any' }),
              label: 'Any barber',
            },
            ...barbers.map((b) => ({
              id: encode({ type: 'staff', staffId: b.id }),
              label: b.name,
            })),
            BACK,
            HOME,
          ],
        };
      }

      case 'chooseDate': {
        const dates = await this.freeDates(ctx, draft);
        if (dates === null) return fallback('chooseService', {}, STALE);
        if (dates.length === 0) {
          return {
            text: draft.rescheduleOf
              ? `No other free times with your barber in the next ${business.horizonDays} days, sorry. Your booking stays as it is.`
              : `No free times in the next ${business.horizonDays} days, sorry. Try another barber or service.`,
            options: [BACK, HOME],
          };
        }
        return {
          text: draft.rescheduleOf
            ? 'Which day would you like to move it to?'
            : 'Which day?',
          options: [
            ...dates.map((date) => ({
              id: encode({ type: 'date', date }),
              label: formatDate(date, tz),
            })),
            BACK,
            HOME,
          ],
        };
      }

      case 'chooseSlot': {
        if (!draft.serviceId || !draft.staffId || !draft.date) {
          return fallback('chooseService', {}, STALE);
        }
        const slots = (await this.slotsByDate(ctx, draft, [draft.date])).get(
          draft.date,
        );
        if (!slots || slots.length === 0) {
          return fallback(
            'chooseDate',
            { ...draft, date: undefined, startAt: undefined },
            `No free times left on ${formatDate(draft.date, tz)}.`,
          );
        }
        // Free text asked for certain times: offer those still free (all of
        // the day's if they went meanwhile).
        const wanted = slotStarts
          ? slots.filter((slot) => slotStarts.includes(slot.startAt.getTime()))
          : [];
        const offered = wanted.length > 0 ? wanted : slots;
        const gone = slotStarts !== undefined && wanted.length === 0;
        return {
          text: gone
            ? `${formatDate(draft.date, tz)}: those times were just taken. Here are the free times now:`
            : `${formatDate(draft.date, tz)}: which time?`,
          options: [
            ...offered.slice(0, MAX_SLOTS).map((slot) => ({
              id: encode({ type: 'slot', startAt: slot.startAt }),
              label: formatTime(slot.startAt, tz),
            })),
            BACK,
            HOME,
          ],
        };
      }

      case 'confirm': {
        const summary = await this.summary(ctx, draft);
        if (!summary || !draft.startAt) {
          return fallback('chooseService', {}, STALE);
        }
        return {
          text: draft.rescheduleOf
            ? `Move your booking to ${summary}?`
            : `Book ${summary}?`,
          options: [
            {
              id: encode({ type: 'confirmBooking', draftKey: draftKey(draft) }),
              label: '✅ Confirm',
            },
            BACK,
            HOME,
          ],
        };
      }

      case 'listBookings': {
        const [upcoming, services] = await Promise.all([
          this.bookings.listUpcomingForCustomer(
            businessId,
            ctx.customerId,
            ctx.now,
          ),
          this.services.list(businessId, { includeInactive: true }),
        ]);
        if (upcoming.length === 0) {
          return fallback('idle', {}, 'You have no upcoming bookings.');
        }
        const names = new Map(services.map((s) => [s.id, s.name]));
        return {
          text: 'Your upcoming bookings:',
          options: [
            ...upcoming.slice(0, MAX_LISTED_BOOKINGS).map((b) => ({
              id: encode({ type: 'booking', bookingId: b.id }),
              label: `${formatDateTime(b.startAt, tz)} · ${names.get(b.serviceId) ?? 'Booking'}`,
            })),
            HOME,
          ],
        };
      }

      case 'bookingActions':
      case 'confirmCancel': {
        const booking = draft.bookingId
          ? await this.ownUpcoming(ctx, draft.bookingId)
          : null;
        if (!booking) {
          return fallback(
            'listBookings',
            {},
            'That booking can no longer be changed.',
          );
        }
        const what = await this.describe(ctx, booking);
        return state === 'bookingActions'
          ? {
              text: what,
              options: [
                {
                  id: encode({ type: 'action', action: 'reschedule' }),
                  label: 'Reschedule',
                },
                {
                  id: encode({ type: 'action', action: 'cancel' }),
                  label: 'Cancel booking',
                },
                BACK,
                HOME,
              ],
            }
          : {
              text: `Cancel ${what}?`,
              options: [
                {
                  id: encode({ type: 'confirmCancel', bookingId: booking.id }),
                  label: 'Yes, cancel it',
                },
                BACK,
                HOME,
              ],
            };
      }
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  /**
   * Up to MAX_DATES dates in the horizon with at least one free slot (one
   * batched availability load); null if the draft is broken.
   */
  private async freeDates(
    ctx: Context,
    draft: ConversationDraft,
  ): Promise<LocalDate[] | null> {
    if (!draft.serviceId || !draft.staffId) return null;
    const today = DateTime.fromJSDate(ctx.now, {
      zone: ctx.business.timezone,
    }).startOf('day');
    const horizon = Array.from(
      { length: ctx.business.horizonDays },
      (_, i) => today.plus({ days: i }).toISODate() as LocalDate,
    );
    const slots = await this.slotsByDate(ctx, draft, horizon);
    return horizon
      .filter((date) => (slots.get(date)?.length ?? 0) > 0)
      .slice(0, MAX_DATES);
  }

  /**
   * Free slots per date for the draft's service and barber. When
   * rescheduling, the booking's own current slot is left out (moving it there
   * would change nothing).
   */
  private async slotsByDate(
    ctx: Context,
    draft: ConversationDraft,
    dates: LocalDate[],
  ): Promise<Map<LocalDate, Slot[]>> {
    if (!draft.serviceId || !draft.staffId) return new Map();
    let byDate: Map<LocalDate, Slot[]>;
    try {
      byDate = await this.availability.getSlotsByDate(ctx.businessId, {
        serviceId: draft.serviceId,
        staffId: draft.staffId,
        dates,
        now: ctx.now,
        ignoreBookingId: draft.rescheduleOf,
      });
    } catch (error) {
      // A service or barber removed meanwhile: nothing to offer.
      if (error instanceof EntityNotFoundError) return new Map();
      throw error;
    }
    const own = await this.ownSlot(ctx, draft);
    if (!own) return byDate;
    return new Map(
      [...byDate].map(([date, slots]) => [
        date,
        slots.filter((slot) => !isSameSlot(slot, own)),
      ]),
    );
  }

  /** When rescheduling: the booking's current barber and start. */
  private async ownSlot(
    ctx: Context,
    draft: ConversationDraft,
  ): Promise<{ staffId: string; startAt: Date } | null> {
    if (!draft.rescheduleOf) return null;
    const booking = await this.bookings.get(ctx.businessId, draft.rescheduleOf);
    return booking
      ? { staffId: booking.staffId, startAt: booking.startAt }
      : null;
  }

  /** "Haircut with Aram, Tue 1 Dec, 10:00 (45 min, 6,000 AMD)" for the confirm step. */
  private async summary(
    ctx: Context,
    draft: ConversationDraft,
  ): Promise<string | null> {
    if (!draft.serviceId || !draft.staffId || !draft.startAt) return null;
    const service = await this.services.get(ctx.businessId, draft.serviceId);
    if (!service) return null;
    const barber =
      draft.staffId === 'any'
        ? 'the first available barber'
        : (await this.staff.get(ctx.businessId, draft.staffId))?.name;
    if (!barber) return null;
    const startAt = new Date(draft.startAt);
    return `${service.name} with ${barber}, ${formatDateTime(startAt, ctx.business.timezone)} (${service.durationMin} min, ${formatPrice(service.price, ctx.business.currency)})`;
  }

  /**
   * "Haircut with Aram, Tue 1 Dec, 10:00" for an existing booking. Used right
   * after a booking or cancellation went through, so a failed lookup must not
   * turn that success into an error: it falls back to the time alone.
   */
  private async describe(ctx: Context, booking: Booking): Promise<string> {
    const when = formatDateTime(booking.startAt, ctx.business.timezone);
    try {
      const [service, barber] = await Promise.all([
        this.services.get(ctx.businessId, booking.serviceId),
        this.staff.get(ctx.businessId, booking.staffId),
      ]);
      return `${service?.name ?? 'Booking'} with ${barber?.name ?? 'your barber'}, ${when}`;
    } catch {
      return `your booking, ${when}`;
    }
  }

  /** The booking, if it is this customer's, confirmed and still ahead. */
  private async ownUpcoming(
    ctx: Context,
    bookingId: string,
  ): Promise<Booking | null> {
    const upcoming = await this.bookings.listUpcomingForCustomer(
      ctx.businessId,
      ctx.customerId,
      ctx.now,
    );
    return upcoming.find((b) => b.id === bookingId) ?? null;
  }
}

/**
 * A short fingerprint of what a confirm button confirms, so an old Confirm
 * for another draft (same time, different service or barber) is stale.
 */
export function draftKey(draft: ConversationDraft): string {
  return createHash('sha256')
    .update(
      [draft.serviceId, draft.staffId, draft.startAt, draft.rescheduleOf ?? '']
        .map(String)
        .join('|'),
    )
    .digest('base64url')
    .slice(0, 12);
}

const isSameSlot = (
  slot: { staffId: string; startAt: Date },
  other: { staffId: string; startAt: Date },
) =>
  slot.staffId === other.staffId &&
  slot.startAt.getTime() === other.startAt.getTime();

function fallback(
  state: ConversationState,
  draft: ConversationDraft,
  notice: string,
): { fallback: Step } {
  return { fallback: { state, draft, notice } };
}

/** "« Back": one step up, keeping what was picked before that step. */
function back(state: ConversationState, draft: ConversationDraft): Step {
  switch (state) {
    case 'chooseService':
    case 'listBookings':
    case 'idle':
      return { state: 'idle', draft: {} };
    case 'chooseStaff':
      return { state: 'chooseService', draft: {} };
    case 'chooseDate':
      return draft.rescheduleOf
        ? { state: 'bookingActions', draft: { bookingId: draft.rescheduleOf } }
        : { state: 'chooseStaff', draft: { serviceId: draft.serviceId } };
    case 'chooseSlot':
      return {
        state: 'chooseDate',
        draft: { ...draft, date: undefined, startAt: undefined },
      };
    case 'confirm':
      return { state: 'chooseSlot', draft: { ...draft, startAt: undefined } };
    case 'bookingActions':
      return { state: 'listBookings', draft: {} };
    case 'confirmCancel':
      return { state: 'bookingActions', draft: { bookingId: draft.bookingId } };
  }
}
