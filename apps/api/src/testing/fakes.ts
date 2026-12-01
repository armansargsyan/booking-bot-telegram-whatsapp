/**
 * In-memory fakes of the repositories and the booking writer, for unit tests
 * of services that sit on top of them. Firestore behaviour itself is tested
 * against the emulator (*.firestore.spec.ts).
 */
import {
  type Channel,
  customerKey,
  type LocalDate,
  type TimeInterval,
  type Weekday,
} from '@booking-bot/shared';
import { AiUsageRepository } from '../ai/ai-usage.repository';
import type { IntentContext } from '../ai/intent';
import {
  DisabledIntentExtractor,
  IntentExtractor,
} from '../ai/intent-extractor';
import { IntentService } from '../ai/intent.service';
import type { AvailabilityService } from '../availability/availability.service';
import type {
  BookRequest,
  CancelActor,
  RescheduleRequest,
} from '../availability/booking.service';
import type { Booking } from '../bookings/booking.model';
import { BookingsRepository } from '../bookings/bookings.repository';
import type {
  Business,
  DayOff,
  NewDayOff,
  NewService,
  NewStaff,
  Service,
  Staff,
  WorkingWeek,
} from '../business/business.models';
import { BusinessRepository } from '../business/business.repository';
import { DaysOffRepository } from '../business/days-off.repository';
import { ServicesRepository } from '../business/services.repository';
import { StaffRepository } from '../business/staff.repository';
import {
  emptyWeek,
  WorkingHoursRepository,
} from '../business/working-hours.repository';
import {
  ConflictError,
  EntityNotFoundError,
  InvalidDataError,
  SlotUnavailableError,
} from '../common/errors';
import type { Conversation } from '../conversation/conversation.model';
import { FreeTextPlanner } from '../conversation/free-text';
import { FreeTextQuota } from '../conversation/free-text-quota';
import { DEFAULT_AI_DAILY_LIMIT } from '../config/env.schema';
import type { AppConfigService } from '../config/app-config.service';
import {
  ConversationBusyError,
  ConversationRepository,
  newConversation,
} from '../conversation/conversation.repository';
import type {
  InboundMessage,
  MessagingAdapter,
  OutboundMessage,
} from '../conversation/messaging';
import type { ChatProfile, Customer } from '../customers/customer.model';
import { CustomersRepository } from '../customers/customers.repository';
import { ProcessedUpdatesRepository } from '../webhooks/processed-updates.repository';
import {
  type ListRow,
  WhatsAppClient,
  type WhatsAppMessage,
} from '../whatsapp/whatsapp.client';
import {
  MENU_TTL_HOURS,
  type StoredMenu,
  WhatsAppMenusRepository,
} from '../whatsapp/whatsapp-menus.repository';

/** Everything the fakes read and write. */
export class Store {
  business: Business | null = null;
  services: Service[] = [];
  staff: Staff[] = [];
  hours = new Map<string, WorkingWeek>();
  daysOff: DayOff[] = [];
  bookings: Booking[] = [];
  customers = new Map<string, Customer>();
  conversations = new Map<string, Conversation>();
  private nextId = 1;

  id(prefix: string): string {
    return `${prefix}${this.nextId++}`;
  }
}

export class FakeBusinesses extends BusinessRepository {
  constructor(private readonly d: Store) {
    super();
  }
  /** Only the store's own business exists (others → null, like Firestore). */
  async get(businessId: string) {
    return this.d.business?.id === businessId ? this.d.business : null;
  }
  async save(business: Business) {
    this.d.business = business;
  }
}

export class FakeServices extends ServicesRepository {
  constructor(private readonly d: Store) {
    super();
  }
  async list(_b: string, { includeInactive = false } = {}) {
    return this.d.services
      .filter((s) => includeInactive || s.active)
      .sort((a, b) => a.order - b.order);
  }
  async get(_b: string, id: string) {
    return this.d.services.find((s) => s.id === id) ?? null;
  }
  async create(_b: string, input: NewService) {
    const service = { ...input, id: this.d.id('svc') };
    this.d.services.push(service);
    return service;
  }
  async update(_b: string, id: string, patch: Partial<NewService>) {
    const service = this.d.services.find((s) => s.id === id);
    if (!service) throw new EntityNotFoundError('service', id);
    Object.assign(service, patch);
  }
}

export class FakeStaff extends StaffRepository {
  constructor(private readonly d: Store) {
    super();
  }
  async list(_b: string, { includeInactive = false } = {}) {
    return this.d.staff
      .filter((s) => includeInactive || s.active)
      .sort((a, b) => a.order - b.order);
  }
  async listForService(_b: string, serviceId: string) {
    return this.d.staff
      .filter((s) => s.active && s.serviceIds.includes(serviceId))
      .sort((a, b) => a.order - b.order);
  }
  async get(_b: string, id: string) {
    return this.d.staff.find((s) => s.id === id) ?? null;
  }
  async create(_b: string, input: NewStaff) {
    const member = { ...input, id: this.d.id('st') };
    this.d.staff.push(member);
    return member;
  }
  async update(_b: string, id: string, patch: Partial<NewStaff>) {
    const member = this.d.staff.find((s) => s.id === id);
    if (!member) throw new EntityNotFoundError('staff', id);
    Object.assign(member, patch);
  }
}

export class FakeHours extends WorkingHoursRepository {
  constructor(private readonly d: Store) {
    super();
  }
  async getWeek(_b: string, staffId: string) {
    return this.d.hours.get(staffId) ?? emptyWeek();
  }
  async setDay(
    _b: string,
    staffId: string,
    weekday: Weekday,
    intervals: TimeInterval[],
  ) {
    const week = this.d.hours.get(staffId) ?? emptyWeek();
    week[weekday] = intervals;
    this.d.hours.set(staffId, week);
  }
}

export class FakeDaysOff extends DaysOffRepository {
  constructor(private readonly d: Store) {
    super();
  }
  async listBetween(_b: string, from: LocalDate, to: LocalDate) {
    return this.d.daysOff.filter((x) => x.date >= from && x.date <= to);
  }
  async add(_b: string, input: NewDayOff) {
    const dayOff = { ...input, id: this.d.id('off') };
    this.d.daysOff.push(dayOff);
    return dayOff;
  }
  async remove(_b: string, id: string) {
    this.d.daysOff = this.d.daysOff.filter((x) => x.id !== id);
  }
}

export class FakeBookings extends BookingsRepository {
  constructor(private readonly d: Store) {
    super();
  }
  async get(_b: string, id: string) {
    return this.d.bookings.find((b) => b.id === id) ?? null;
  }
  async listBetween(_b: string, from: LocalDate, to: LocalDate) {
    return this.d.bookings.filter((b) => b.date >= from && b.date <= to);
  }
  async listUpcomingForCustomer(_b: string, customerId: string, now: Date) {
    return this.d.bookings
      .filter(
        (b) =>
          b.customerId === customerId &&
          b.status === 'confirmed' &&
          b.startAt >= now,
      )
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  }
  async listDueReminders(_b: string, after: Date, until: Date) {
    return this.d.bookings
      .filter(
        (b) =>
          b.status === 'confirmed' &&
          b.reminderSentAt === null &&
          b.startAt > after &&
          b.startAt <= until,
      )
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
      .map((b) => structuredClone(b));
  }
}

export class FakeCustomers extends CustomersRepository {
  constructor(private readonly d: Store) {
    super();
  }
  async get(_b: string, channel: Channel, chatId: string) {
    return this.d.customers.get(customerKey(channel, chatId)) ?? null;
  }
  async getMany(_b: string, customerIds: string[]) {
    return new Map(
      customerIds.flatMap((id) => {
        const customer = this.d.customers.get(id);
        return customer ? [[id, customer] as const] : [];
      }),
    );
  }
  async touch(_b: string, profile: ChatProfile, now: Date) {
    const id = customerKey(profile.channel, profile.chatId);
    const existing = this.d.customers.get(id);
    const customer: Customer = {
      id,
      channel: profile.channel,
      chatId: profile.chatId,
      name: profile.name || existing?.name || 'Customer',
      phone: profile.phone ?? existing?.phone ?? null,
      language: profile.language ?? existing?.language ?? null,
      createdAt: existing?.createdAt ?? now,
      lastSeenAt: now,
    };
    this.d.customers.set(id, customer);
    return customer;
  }
}

export class FakeConversations extends ConversationRepository {
  constructor(private readonly d: Store) {
    super();
  }
  async load(_b: string, channel: Channel, chatId: string, now: Date) {
    const stored = this.d.conversations.get(customerKey(channel, chatId));
    return stored && stored.expiresAt > now
      ? structuredClone(stored)
      : newConversation(channel, chatId, now, stored?.version ?? 0);
  }
  /** Compare-and-set on `version`, like the Firestore one. */
  async save(_b: string, conversation: Conversation, now: Date) {
    const stored = this.d.conversations.get(conversation.id);
    if ((stored?.version ?? 0) !== conversation.version) {
      throw new ConversationBusyError();
    }
    const saved = {
      ...structuredClone(conversation),
      updatedAt: now,
      version: conversation.version + 1,
      expiresAt: new Date(now.getTime() + 30 * 60_000),
    };
    this.d.conversations.set(conversation.id, saved);
    return saved;
  }
}

/**
 * Stand-in for BookingService: validates against the real AvailabilityService
 * (over the fakes) and writes to the store, with the same ownership and
 * "already started" rules. `loseNextRace()` makes the next write fail as if
 * another customer got the slot first (`taken`) or under contention
 * (`conflict`). Unlike the real one it doesn't retry "any" (no real races).
 */
export class FakeBookingService {
  private nextFailure: 'taken' | 'conflict' | null = null;
  /** Bookings made, for counting side effects in tests. */
  calls = 0;

  constructor(
    private readonly d: Store,
    private readonly availability: AvailabilityService,
    /** "Now" when a call doesn't pass one (the real service reads its clock). */
    private readonly now: () => Date = () => new Date(),
  ) {}

  loseNextRace(kind: 'taken' | 'conflict' = 'taken'): void {
    this.nextFailure = kind;
  }

  async book(businessId: string, request: BookRequest): Promise<Booking> {
    this.calls++;
    const { slot, service, business } = await this.availability.findSlotAt(
      businessId,
      { ...request },
    );
    this.maybeLose();
    if (!slot) throw new SlotUnavailableError('not_available');
    const now = request.now ?? new Date();
    const booking: Booking = {
      id: this.d.id('bk'),
      serviceId: service.id,
      staffId: slot.staffId,
      customerId: request.customerId,
      startAt: slot.startAt,
      endAt: slot.endAt,
      date: slot.startAt.toLocaleDateString('en-CA', {
        timeZone: business.timezone,
      }),
      status: 'confirmed',
      source: request.source,
      priceSnapshot: service.price,
      reminderSentAt: null,
      slotLockIds: [],
      cancelledBy: null,
      createdAt: now,
      updatedAt: now,
    };
    this.d.bookings.push(booking);
    return booking;
  }

  async reschedule(
    businessId: string,
    bookingId: string,
    request: RescheduleRequest,
  ): Promise<Booking> {
    this.calls++;
    const booking = this.owned(bookingId, request.customerId, request.now);
    const { slot, business } = await this.availability.findSlotAt(businessId, {
      serviceId: booking.serviceId,
      staffId: request.staffId ?? booking.staffId,
      startAt: request.startAt,
      now: request.now,
      ignoreBookingId: booking.id,
    });
    this.maybeLose();
    if (!slot) throw new SlotUnavailableError('not_available');
    Object.assign(booking, {
      staffId: slot.staffId,
      startAt: slot.startAt,
      endAt: slot.endAt,
      date: slot.startAt.toLocaleDateString('en-CA', {
        timeZone: business.timezone,
      }),
    });
    return booking;
  }

  async cancel(
    _businessId: string,
    bookingId: string,
    actor: CancelActor,
    options: { now?: Date } = {},
  ): Promise<Booking> {
    this.calls++;
    const booking = this.owned(
      bookingId,
      actor.by === 'customer' ? actor.customerId : undefined,
      options.now,
    );
    this.maybeLose();
    booking.status = 'cancelled';
    booking.cancelledBy = actor.by;
    return booking;
  }

  async complete(
    _businessId: string,
    bookingId: string,
    status: 'done' | 'no_show',
    options: { now?: Date } = {},
  ): Promise<Booking> {
    this.calls++;
    const booking = this.owned(bookingId, undefined);
    if (booking.startAt > (options.now ?? this.now())) {
      throw new InvalidDataError('booking has not started yet');
    }
    this.maybeLose();
    booking.status = status;
    booking.cancelledBy = null;
    return booking;
  }

  /** Same rules as BookingService.claimReminder, on the store. */
  async claimReminder(
    _businessId: string,
    bookingId: string,
    window: { after: Date; until: Date; leadMin: number },
    options: { now?: Date } = {},
  ): Promise<Booking | null> {
    this.maybeLose();
    const booking = this.d.bookings.find((b) => b.id === bookingId);
    if (
      !booking ||
      booking.status !== 'confirmed' ||
      booking.reminderSentAt !== null ||
      booking.startAt <= window.after ||
      booking.startAt > window.until ||
      booking.updatedAt.getTime() >
        booking.startAt.getTime() - window.leadMin * 60_000
    ) {
      return null;
    }
    booking.reminderSentAt = options.now ?? new Date();
    return structuredClone(booking);
  }

  async releaseReminder(
    _businessId: string,
    bookingId: string,
    claimedAt: Date,
  ): Promise<void> {
    const booking = this.d.bookings.find((b) => b.id === bookingId);
    if (booking?.reminderSentAt?.getTime() === claimedAt.getTime()) {
      booking.reminderSentAt = null;
    }
  }

  private owned(
    bookingId: string,
    customerId: string | undefined,
    now = new Date(),
  ): Booking {
    const booking = this.d.bookings.find((b) => b.id === bookingId);
    if (
      !booking ||
      (customerId !== undefined && booking.customerId !== customerId)
    ) {
      throw new EntityNotFoundError('booking', bookingId);
    }
    if (booking.status !== 'confirmed') {
      throw new InvalidDataError(`booking is already ${booking.status}`);
    }
    if (customerId !== undefined && booking.startAt <= now) {
      throw new InvalidDataError('booking has already started');
    }
    return booking;
  }

  private maybeLose(): void {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure === 'taken') throw new SlotUnavailableError('taken');
    if (failure === 'conflict') throw new ConflictError();
  }
}

/** A chat as a test sees it: send things, read replies, press buttons by label. */
export class FakeAdapter implements MessagingAdapter {
  readonly sent: { chatId: string; message: OutboundMessage }[] = [];

  constructor(readonly channel: Channel = 'telegram') {}

  async send(chatId: string, message: OutboundMessage): Promise<void> {
    this.sent.push({ chatId, message });
  }

  get last(): OutboundMessage {
    const last = this.sent.at(-1);
    if (!last) throw new Error('nothing sent yet');
    return last.message;
  }

  labels(): string[] {
    return (this.last.options ?? []).map((o) => o.label);
  }

  /** The payload of the button with this label (exact, or first starting with it). */
  payload(label: string): string {
    const options = this.last.options ?? [];
    const option =
      options.find((o) => o.label === label) ??
      options.find((o) => o.label.startsWith(label));
    if (!option) {
      throw new Error(
        `no button "${label}" in: ${options.map((o) => o.label).join(' | ')}`,
      );
    }
    return option.id;
  }
}

/** Inbound messages for one chat. */
export function chat(
  chatId: string,
  name = 'Anna',
  channel: Channel = 'telegram',
) {
  const base = {
    channel,
    chatId,
    profile: { channel, chatId, name, language: 'en' },
  };
  return {
    text: (text: string): InboundMessage => ({ ...base, kind: 'text', text }),
    command: (command: string): InboundMessage => ({
      ...base,
      kind: 'command',
      command,
    }),
    button: (payload: string): InboundMessage => ({
      ...base,
      kind: 'button',
      payload,
    }),
  };
}

/**
 * Routes every method call to the instance for the business named in its
 * first argument (all repositories and BookingService take `businessId`
 * first), or to `fallback` for any other business. With one store per
 * business, a test can prove that code under test only ever touches the
 * business it was asked for.
 */
export function byBusiness<T extends object>(
  instances: Record<string, T>,
  fallback: T,
): T {
  return new Proxy(fallback, {
    get(target, property) {
      const value = Reflect.get(target, property);
      if (typeof value !== 'function') return value;
      return (businessId: unknown, ...rest: unknown[]) => {
        const instance =
          typeof businessId === 'string' && businessId in instances
            ? instances[businessId]
            : target;
        const method = Reflect.get(instance, property) as (
          ...args: unknown[]
        ) => unknown;
        return method.call(instance, businessId, ...rest);
      };
    },
  });
}

/**
 * An IntentExtractor whose answer a test scripts (a value, or a function of
 * the message, e.g. one that never resolves or throws). Records what it was
 * asked, so tests can check the context the model would see.
 */
export class ScriptedIntentExtractor extends IntentExtractor {
  readonly enabled = true;
  readonly calls: { message: string; context: IntentContext }[] = [];

  constructor(
    public answer:
      unknown | ((message: string, signal: AbortSignal) => Promise<unknown>),
  ) {
    super();
  }

  async extract(
    message: string,
    context: IntentContext,
    signal: AbortSignal,
  ): Promise<unknown> {
    this.calls.push({ message, context });
    return typeof this.answer === 'function'
      ? (this.answer as (m: string, s: AbortSignal) => Promise<unknown>)(
          message,
          signal,
        )
      : structuredClone(this.answer);
  }
}

/**
 * The daily model-call counters in memory, by `businessId/customerId_day`.
 * `fail` makes claims throw (Firestore down).
 */
export class MemoryAiUsage extends AiUsageRepository {
  readonly counts = new Map<string, number>();
  /** tryConsume calls, allowed or not. */
  calls = 0;
  fail = false;

  async tryConsume(
    businessId: string,
    customerId: string,
    day: LocalDate,
    limit: number,
  ): Promise<boolean> {
    this.calls++;
    if (this.fail) throw new Error('14 UNAVAILABLE: firestore');
    const key = `${businessId}/${customerId}_${day}`;
    const count = this.counts.get(key) ?? 0;
    if (count >= limit) return false;
    this.counts.set(key, count + 1);
    return true;
  }
}

/** The free-text cost brake over a MemoryAiUsage. */
export function fakeFreeTextQuota(
  usage: AiUsageRepository = new MemoryAiUsage(),
  dailyLimit = DEFAULT_AI_DAILY_LIMIT,
): FreeTextQuota {
  return new FreeTextQuota(usage, {
    aiDailyLimit: dailyLimit,
  } as AppConfigService);
}

/** The free-text planner over the fakes; without an extractor, free text is off. */
export function fakeFreeTextPlanner(
  d: Store,
  availability: AvailabilityService,
  extractor: IntentExtractor = new DisabledIntentExtractor(),
  quota: FreeTextQuota = fakeFreeTextQuota(),
): FreeTextPlanner {
  return new FreeTextPlanner(
    new FakeServices(d),
    new FakeStaff(d),
    availability,
    new IntentService(extractor),
    quota,
  );
}

/** Webhook dedupe in memory; `fail` makes claims throw (Firestore down). */
export class MemoryProcessedUpdates extends ProcessedUpdatesRepository {
  readonly seen = new Map<string, number | undefined>();
  fail = false;

  async claim(
    _businessId: string,
    key: string,
    _now: Date,
    ttlHours?: number,
  ): Promise<boolean> {
    if (this.fail) throw new Error('14 UNAVAILABLE: firestore');
    if (this.seen.has(key)) return false;
    this.seen.set(key, ttlHours);
    return true;
  }
}

/** WhatsApp's paginated menus in memory. */
export class MemoryWhatsAppMenus extends WhatsAppMenusRepository {
  readonly menus = new Map<string, { menu: StoredMenu; savedAt: Date }>();
  fail = false;

  async save(businessId: string, chatId: string, menu: StoredMenu, now: Date) {
    if (this.fail) throw new Error('14 UNAVAILABLE: firestore');
    this.menus.set(`${businessId}/${chatId}`, {
      menu: structuredClone(menu),
      savedAt: now,
    });
  }

  async get(businessId: string, chatId: string, now: Date) {
    const stored = this.menus.get(`${businessId}/${chatId}`);
    const fresh =
      stored &&
      now.getTime() < stored.savedAt.getTime() + MENU_TTL_HOURS * 3_600_000;
    return fresh ? structuredClone(stored.menu) : null;
  }
}

/** The Graph API, recorded: no network. `fail` makes the next sends throw. */
export class FakeWhatsAppClient extends WhatsAppClient {
  readonly sent: { to: string; message: WhatsAppMessage }[] = [];
  fail: Error | null = null;

  async send(to: string, message: WhatsAppMessage): Promise<void> {
    if (this.fail) throw this.fail;
    this.sent.push({ to, message: structuredClone(message) });
  }

  get last(): WhatsAppMessage {
    const last = this.sent.at(-1);
    if (!last) throw new Error('nothing sent yet');
    return last.message;
  }

  /** The last message's text (body of a text or interactive message). */
  text(): string {
    const last = this.last;
    if (last.type === 'text') return last.text.body;
    if (last.type === 'interactive') return last.interactive.body.text;
    return '';
  }

  /** Button titles or list row titles of the last message. */
  choices(): { id: string; title: string }[] {
    const last = this.last;
    if (last.type !== 'interactive') return [];
    return last.interactive.type === 'button'
      ? last.interactive.action.buttons.map((b) => b.reply)
      : last.interactive.action.sections.flatMap((s) =>
          s.rows.map((r: ListRow) => ({ id: r.id, title: r.title })),
        );
  }

  /** The id of the button or row with this title (exact, or first starting with it). */
  payload(title: string): string {
    const choices = this.choices();
    const choice =
      choices.find((c) => c.title === title) ??
      choices.find((c) => c.title.startsWith(title));
    if (!choice) {
      throw new Error(
        `no choice "${title}" in [${choices.map((c) => c.title).join(', ')}]`,
      );
    }
    return choice.id;
  }
}
