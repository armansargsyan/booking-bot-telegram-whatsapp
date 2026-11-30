import { Injectable } from '@nestjs/common';
import type {
  AdminBooking,
  AdminDayOff,
  AdminService as AdminServiceDto,
  AdminStaff,
  AdminStats,
  AdminWorkingWeek,
  CreateDayOffBody,
  CreateServiceBody,
  CreateStaffBody,
  DateRangeQuery,
  UpdateServiceBody,
  UpdateStaffBody,
  Weekday,
  WorkingDayBody,
} from '@booking-bot/shared';
import { BookingService } from '../availability/booking.service';
import type { Booking } from '../bookings/booking.model';
import { BookingsRepository } from '../bookings/bookings.repository';
import type { Business } from '../business/business.models';
import { BusinessRepository } from '../business/business.repository';
import { DaysOffRepository } from '../business/days-off.repository';
import { ServicesRepository } from '../business/services.repository';
import { StaffRepository } from '../business/staff.repository';
import { WorkingHoursRepository } from '../business/working-hours.repository';
import { EntityNotFoundError } from '../common/errors';
import { CustomersRepository } from '../customers/customers.repository';
import { computeStats } from './stats';

/**
 * The owner's admin operations. Every method takes the owner's `businessId`
 * (from their verified claims, never from the request) and touches only that
 * business. Booking changes go through BookingService (transactions, locks).
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly businesses: BusinessRepository,
    private readonly services: ServicesRepository,
    private readonly staff: StaffRepository,
    private readonly workingHours: WorkingHoursRepository,
    private readonly daysOff: DaysOffRepository,
    private readonly bookingsRepo: BookingsRepository,
    private readonly customers: CustomersRepository,
    private readonly bookingService: BookingService,
  ) {}

  // ── Bookings ──────────────────────────────────────────────────────────────

  async listBookings(
    businessId: string,
    range: DateRangeQuery,
  ): Promise<AdminBooking[]> {
    await this.business(businessId);
    const bookings = await this.bookingsRepo.listBetween(
      businessId,
      range.from,
      range.to,
    );
    return this.toAdminBookings(businessId, bookings);
  }

  async cancelBooking(
    businessId: string,
    bookingId: string,
  ): Promise<AdminBooking> {
    await this.business(businessId);
    const booking = await this.bookingService.cancel(businessId, bookingId, {
      by: 'owner',
    });
    return (await this.toAdminBookings(businessId, [booking]))[0];
  }

  async completeBooking(
    businessId: string,
    bookingId: string,
    status: 'done' | 'no_show',
  ): Promise<AdminBooking> {
    await this.business(businessId);
    const booking = await this.bookingService.complete(
      businessId,
      bookingId,
      status,
    );
    return (await this.toAdminBookings(businessId, [booking]))[0];
  }

  // ── Services ──────────────────────────────────────────────────────────────

  async listServices(businessId: string): Promise<AdminServiceDto[]> {
    await this.business(businessId);
    return this.services.list(businessId, { includeInactive: true });
  }

  async createService(
    businessId: string,
    body: CreateServiceBody,
  ): Promise<AdminServiceDto> {
    await this.business(businessId);
    return this.services.create(businessId, body);
  }

  async updateService(
    businessId: string,
    serviceId: string,
    body: UpdateServiceBody,
  ): Promise<AdminServiceDto> {
    await this.business(businessId);
    await this.services.update(businessId, serviceId, body);
    return this.required(
      await this.services.get(businessId, serviceId),
      'service',
      serviceId,
    );
  }

  // ── Staff ─────────────────────────────────────────────────────────────────

  async listStaff(businessId: string): Promise<AdminStaff[]> {
    await this.business(businessId);
    return this.staff.list(businessId, { includeInactive: true });
  }

  async createStaff(
    businessId: string,
    body: CreateStaffBody,
  ): Promise<AdminStaff> {
    await this.business(businessId);
    await this.assertServicesExist(businessId, body.serviceIds);
    return this.staff.create(businessId, body);
  }

  async updateStaff(
    businessId: string,
    staffId: string,
    body: UpdateStaffBody,
  ): Promise<AdminStaff> {
    await this.business(businessId);
    if (body.serviceIds)
      await this.assertServicesExist(businessId, body.serviceIds);
    await this.staff.update(businessId, staffId, body);
    return this.required(
      await this.staff.get(businessId, staffId),
      'staff',
      staffId,
    );
  }

  // ── Working hours and days off ────────────────────────────────────────────

  async getWorkingWeek(
    businessId: string,
    staffId: string,
  ): Promise<AdminWorkingWeek> {
    await this.business(businessId);
    this.required(await this.staff.get(businessId, staffId), 'staff', staffId);
    return this.workingHours.getWeek(businessId, staffId);
  }

  async setWorkingDay(
    businessId: string,
    staffId: string,
    weekday: Weekday,
    body: WorkingDayBody,
  ): Promise<AdminWorkingWeek> {
    await this.business(businessId);
    this.required(await this.staff.get(businessId, staffId), 'staff', staffId);
    await this.workingHours.setDay(
      businessId,
      staffId,
      weekday,
      body.intervals,
    );
    return this.workingHours.getWeek(businessId, staffId);
  }

  async listDaysOff(
    businessId: string,
    range: DateRangeQuery,
  ): Promise<AdminDayOff[]> {
    await this.business(businessId);
    return this.daysOff.listBetween(businessId, range.from, range.to);
  }

  async addDayOff(
    businessId: string,
    body: CreateDayOffBody,
  ): Promise<AdminDayOff> {
    await this.business(businessId);
    if (body.staffId !== null) {
      this.required(
        await this.staff.get(businessId, body.staffId),
        'staff',
        body.staffId,
      );
    }
    return this.daysOff.add(businessId, body);
  }

  async removeDayOff(businessId: string, dayOffId: string): Promise<void> {
    await this.business(businessId);
    await this.daysOff.remove(businessId, dayOffId);
  }

  // ── Stats ─────────────────────────────────────────────────────────────────

  async stats(businessId: string, range: DateRangeQuery): Promise<AdminStats> {
    const business = await this.business(businessId);
    const bookings = await this.bookingsRepo.listBetween(
      businessId,
      range.from,
      range.to,
    );
    return computeStats(bookings, range.from, range.to, business.timezone);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  /** The owner's business; a claim for a business that doesn't exist is a 404. */
  private async business(businessId: string): Promise<Business> {
    return this.required(
      await this.businesses.get(businessId),
      'business',
      businessId,
    );
  }

  private required<T>(value: T | null, entity: string, id: string): T {
    if (value === null) throw new EntityNotFoundError(entity, id);
    return value;
  }

  private async assertServicesExist(businessId: string, serviceIds: string[]) {
    const known = new Set(
      (await this.services.list(businessId, { includeInactive: true })).map(
        (s) => s.id,
      ),
    );
    for (const id of serviceIds) {
      if (!known.has(id)) throw new EntityNotFoundError('service', id);
    }
  }

  private async toAdminBookings(
    businessId: string,
    bookings: Booking[],
  ): Promise<AdminBooking[]> {
    // One batched read for all the customers in the list.
    const customers = await this.customers.getMany(
      businessId,
      bookings.map((b) => b.customerId),
    );
    return bookings.map((b) => {
      const customer = customers.get(b.customerId) ?? null;
      return {
        id: b.id,
        serviceId: b.serviceId,
        staffId: b.staffId,
        customer: {
          id: b.customerId,
          name: customer?.name ?? 'Customer',
          channel: customer?.channel ?? null,
        },
        startAt: b.startAt.toISOString(),
        endAt: b.endAt.toISOString(),
        date: b.date,
        status: b.status,
        source: b.source,
        price: b.priceSnapshot,
        cancelledBy: b.cancelledBy,
      };
    });
  }
}
