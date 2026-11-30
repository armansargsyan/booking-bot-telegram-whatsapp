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

  private async compute(
    business: Business,
    query: SlotQuery,
  ): Promise<SlotContext> {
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
    const days = await this.staffDays(business, candidates, query);
    const slots = slotsForAny(
      rulesOf(business),
      {
        date: query.date,
        durationMin: service.durationMin,
        now: query.now ?? this.clock.now(),
      },
      days,
    );
    return { business, service, slots };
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

  private async staffDays(
    business: Business,
    candidates: Staff[],
    query: SlotQuery,
  ): Promise<StaffDay[]> {
    if (candidates.length === 0) return [];
    const weekday = weekdayOf(query.date, business.timezone);
    if (!isWeekday(weekday)) return [];
    const daysOff = await this.daysOff.listBetween(
      business.id,
      query.date,
      query.date,
    );
    if (daysOff.some((d) => d.staffId === null)) return [];

    return Promise.all(
      candidates.map(async (member): Promise<StaffDay> => {
        const off = daysOff.some((d) => d.staffId === member.id);
        const [week, bookings] = await Promise.all([
          this.workingHours.getWeek(business.id, member.id),
          this.bookings.listForStaffOnDate(business.id, member.id, query.date),
        ]);
        return {
          staffId: member.id,
          order: member.order,
          intervals: off ? [] : week[weekday],
          busy: bookings.filter(
            (b) => b.status === 'confirmed' && b.id !== query.ignoreBookingId,
          ),
        };
      }),
    );
  }
}
