/**
 * A whole bot over the fakes: the real engine, AvailabilityService and
 * free-text planner, a FakeBookingService and a FakeAdapter. For specs that
 * drive conversations (free text, evals).
 */
import type { IntentExtractor } from '../ai/intent-extractor';
import { AvailabilityService } from '../availability/availability.service';
import type { BookingService } from '../availability/booking.service';
import type { FixedClock } from '../common/clock';
import type { AppConfigService } from '../config/app-config.service';
import { ConversationEngine } from '../conversation/conversation.engine';
import { ConversationService } from '../conversation/conversation.service';
import type { InboundMessage } from '../conversation/messaging';
import { buildDemoData } from '../demo/demo-data';
import {
  FakeAdapter,
  FakeBookings,
  FakeBookingService,
  FakeBusinesses,
  FakeConversations,
  FakeCustomers,
  FakeDaysOff,
  FakeHours,
  FakeServices,
  FakeStaff,
  fakeFreeTextPlanner,
  fakeFreeTextQuota,
  MemoryAiUsage,
  Store,
} from './fakes';

export interface ChatHarness {
  adapter: FakeAdapter;
  bookingService: FakeBookingService;
  /** The daily model-call counters (the free-text cost brake). */
  usage: MemoryAiUsage;
  send: (message: InboundMessage) => Promise<void>;
  /** The chat's saved conversation state (`idle` when none). */
  state: (chatId: string) => string;
}

export function chatHarness(
  d: Store,
  clock: FixedClock,
  extractor?: IntentExtractor,
): ChatHarness {
  if (!d.business) throw new Error('the store needs a business');
  const businessId = d.business.id;
  const availability = new AvailabilityService(
    new FakeBusinesses(d),
    new FakeServices(d),
    new FakeStaff(d),
    new FakeHours(d),
    new FakeDaysOff(d),
    new FakeBookings(d),
    clock,
  );
  const bookingService = new FakeBookingService(d, availability, () =>
    clock.now(),
  );
  const usage = new MemoryAiUsage();
  const engine = new ConversationEngine(
    new FakeBusinesses(d),
    new FakeServices(d),
    new FakeStaff(d),
    new FakeBookings(d),
    new FakeCustomers(d),
    new FakeConversations(d),
    availability,
    bookingService as unknown as BookingService,
    clock,
    fakeFreeTextPlanner(d, availability, extractor, fakeFreeTextQuota(usage)),
  );
  const service = new ConversationService(engine, {
    businessId,
  } as AppConfigService);
  const adapter = new FakeAdapter();
  return {
    adapter,
    bookingService,
    usage,
    send: (message) => service.receive(adapter, message),
    state: (chatId) =>
      [...d.conversations.values()].find((c) => c.chatId === chatId)?.state ??
      'idle',
  };
}

/** A store holding the demo barbershop as built for `now`. */
export function demoStore(now: Date): Store {
  const demo = buildDemoData(now);
  const d = new Store();
  d.business = demo.business;
  d.services = demo.services;
  d.staff = demo.staff;
  d.hours = demo.hours;
  d.daysOff = demo.daysOff;
  d.bookings = demo.bookings;
  d.customers = new Map(demo.customers.map((c) => [c.id, c]));
  return d;
}
