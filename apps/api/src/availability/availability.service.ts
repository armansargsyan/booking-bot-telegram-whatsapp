import { Injectable } from '@nestjs/common';
import { isLocalDate, isWeekday, type LocalDate } from '@booking-bot/shared';
import { BookingsRepository } from '../bookings/bookings.repository';
import type { Business, Service, Staff } from '../business/business.models';
import { BusinessRepository } from '../business/business.repository';
import { DaysOffRepository } from '../business/days-off.repository';
import { ServicesRepository } from '../business/services.repository';
import { StaffRepository } from '../business/staff.repository';
import { WorkingHoursRepository } from '../business/working-hours.repository';
import { Clock } from '../common/clock';
import { EntityNotFoundError, InvalidDataError } from '../common/errors';
import {
  type Slot,
  type SlotRules,
  slotsForAny,
  type StaffDay,
  localDateOf,
  weekdayOf,
} from './slots';

export interface SlotQuery {
  serviceId: string;
  /** A staff id, or `'any'`. */
  staffId: string;
  date: LocalDate;
  /** Test seam; defaults to the injected clock. */
  now?: Date;
  /** Treat this booking's time as free (rescheduling it). */
  ignoreBookingId?: string;
}

export interface SlotContext {
  business: Business;
  service: Service;
  slots: Slot[];
}

export const rulesOf = (business: Business): SlotRules => ({
  timezone: business.timezone,
  slotStepMin: business.slotStepMin,
  minLeadMin: business.minLeadMin,
  horizonDays: business.horizonDays,
});

/** Loads what slot generation needs from the repositories and runs it. */
@Injectable()
export class AvailabilityService {
  constructor(
    private readonly businesses: BusinessRepository,
    private readonly services: ServicesRepository,
    private readonly staff: StaffRepository,
    private readonly workingHours: WorkingHoursRepository,
    private readonly daysOff: DaysOffRepository,
    private readonly bookings: BookingsRepository,
    private readonly clock: Clock,
  ) {}

  /** Free slots for a service on a business-local date, soonest first. */
  async getSlots(businessId: string, query: SlotQuery): Promise<Slot[]> {
    return (await this.getSlotContext(businessId, query)).slots;
  }

  /**
   * The free slot that starts exactly at `startAt` (on the business-local date
   * of that instant), with the business and service, or `slot: null`.
   */
  async findSlotAt(
    businessId: string,
    query: Omit<SlotQuery, 'date'> & { startAt: Date },
  ): Promise<SlotContext & { slot: Slot | null }> {
    if (
      !(query.startAt instanceof Date) ||
      Number.isNaN(query.startAt.getTime())
    ) {
      throw new InvalidDataError('startAt must be a valid instant');
    }
    const business = await this.loadBusiness(businessId);
    const date = localDateOf(query.startAt, business.timezone);
    const context = await this.compute(business, { ...query, date });
    const slot =
      context.slots.find(
        (s) => s.startAt.getTime() === query.startAt.getTime(),
      ) ?? null;
    return { ...context, slot };
  }

  /** Slots plus the business and service they were computed from. */
  async getSlotContext(
    businessId: string,
    query: SlotQuery,
  ): Promise<SlotContext> {
    if (!isLocalDate(query.date)) {
      throw new InvalidDataError('date must be YYYY-MM-DD');
    }
    return this.compute(await this.loadBusiness(businessId), query);
  }

  private async loadBusiness(businessId: string): Promise<Business> {
    const business = await this.businesses.get(businessId);
    if (!business) throw new EntityNotFoundError('business', businessId);
    return business;
  }

  /**
   * Free slots for several business-local dates at once (the date list in the
   * chat), loading everything once: the business, service, barbers and their
   * weeks, plus days off and bookings for the whole range in one query each.
   */
  async getSlotsByDate(
    businessId: string,
    query: Omit<SlotQuery, 'date'> & { dates: LocalDate[] },
  ): Promise<Map<LocalDate, Slot[]>> {
    if (query.dates.length === 0 || !query.dates.every(isLocalDate)) {
      throw new InvalidDataError('dates must be YYYY-MM-DD');
    }
    const business = await this.loadBusiness(businessId);
    return (await this.computeDates(business, query, query.dates)).slots;
  }

  private async compute(
    business: Business,
    query: SlotQuery,
  ): Promise<SlotContext> {
    const { service, slots } = await this.computeDates(business, query, [
      query.date,
    ]);
    return { business, service, slots: slots.get(query.date) ?? [] };
  }

  private async computeDates(
    business: Business,
    query: Omit<SlotQuery, 'date'>,
    dates: LocalDate[],
  ): Promise<{ service: Service; slots: Map<LocalDate, Slot[]> }> {
    const businessId = business.id;
    const service = await this.services.get(businessId, query.serviceId);
    if (!service?.active) {
      throw new EntityNotFoundError('service', query.serviceId);
    }
    const candidates = await this.candidates(
      businessId,
      service,
      query.staffId,
    );
    const slots = new Map<LocalDate, Slot[]>(dates.map((d) => [d, []]));
    if (candidates.length === 0) return { service, slots };

    const sorted = [...dates].sort();
    const [from, to] = [sorted[0], sorted[sorted.length - 1]];
    const [weeks, daysOff, bookings] = await Promise.all([
      Promise.all(
        candidates.map((m) => this.workingHours.getWeek(businessId, m.id)),
      ),
      this.daysOff.listBetween(businessId, from, to),
      this.bookings.listBetween(businessId, from, to),
    ]);
    const now = query.now ?? this.clock.now();

    for (const date of dates) {
      const weekday = weekdayOf(date, business.timezone);
      const closed = daysOff.some((d) => d.date === date && d.staffId === null);
      if (closed || !isWeekday(weekday)) continue;
      const days: StaffDay[] = candidates.map((member, i) => ({
        staffId: member.id,
        order: member.order,
        intervals: daysOff.some(
          (d) => d.date === date && d.staffId === member.id,
        )
          ? []
          : weeks[i][weekday],
        busy: bookings.filter(
          (b) =>
            b.staffId === member.id &&
            b.date === date &&
            b.status === 'confirmed' &&
            b.id !== query.ignoreBookingId,
        ),
      }));
      slots.set(
        date,
        slotsForAny(
          rulesOf(business),
          { date, durationMin: service.durationMin, now },
          days,
        ),
      );
    }
    return { service, slots };
  }

  /** Active staff who offer the service: all of them, or the one asked for. */
  private async candidates(
    businessId: string,
    service: Service,
    staffId: string,
  ): Promise<Staff[]> {
    if (staffId === 'any') {
      return this.staff.listForService(businessId, service.id);
    }
    const member = await this.staff.get(businessId, staffId);
    if (!member) throw new EntityNotFoundError('staff', staffId);
    return member.active && member.serviceIds.includes(service.id)
      ? [member]
      : [];
  }
}
