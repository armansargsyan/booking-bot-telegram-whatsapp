import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  type AdminBooking,
  type AdminDayOff,
  type AdminMe,
  type AdminService as AdminServiceDto,
  type AdminStaff,
  type AdminStats,
  type AdminWorkingWeek,
  completeBookingBody,
  type CompleteBookingBody,
  createDayOffBody,
  type CreateDayOffBody,
  createServiceBody,
  type CreateServiceBody,
  createStaffBody,
  type CreateStaffBody,
  dateRangeQuery,
  type DateRangeQuery,
  idParam,
  updateServiceBody,
  type UpdateServiceBody,
  updateStaffBody,
  type UpdateStaffBody,
  type Weekday,
  weekdayParam,
  workingDayBody,
  type WorkingDayBody,
} from '@booking-bot/shared';
import type { OwnerUser } from '../auth/auth-user';
import { CurrentOwner } from '../auth/decorators';
import { OwnerGuard } from '../auth/owner.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminService } from './admin.service';

const id = new ZodValidationPipe(idParam);

/**
 * The admin REST API (`/api/admin/*`). Owners only; every call is scoped to
 * the business in the owner's claims. Thin: validation here, logic in
 * AdminService.
 */
@UseGuards(OwnerGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('me')
  me(@CurrentOwner() user: OwnerUser): AdminMe {
    return { uid: user.uid, email: user.email, businessId: user.businessId };
  }

  // ── Bookings ──────────────────────────────────────────────────────────────

  @Get('bookings')
  listBookings(
    @CurrentOwner() user: OwnerUser,
    @Query(new ZodValidationPipe(dateRangeQuery)) range: DateRangeQuery,
  ): Promise<AdminBooking[]> {
    return this.admin.listBookings(user.businessId, range);
  }

  @Post('bookings/:id/cancel')
  @HttpCode(200)
  cancelBooking(
    @CurrentOwner() user: OwnerUser,
    @Param('id', id) bookingId: string,
  ): Promise<AdminBooking> {
    return this.admin.cancelBooking(user.businessId, bookingId);
  }

  @Post('bookings/:id/complete')
  @HttpCode(200)
  completeBooking(
    @CurrentOwner() user: OwnerUser,
    @Param('id', id) bookingId: string,
    @Body(new ZodValidationPipe(completeBookingBody)) body: CompleteBookingBody,
  ): Promise<AdminBooking> {
    return this.admin.completeBooking(user.businessId, bookingId, body.status);
  }

  // ── Services ──────────────────────────────────────────────────────────────

  @Get('services')
  listServices(@CurrentOwner() user: OwnerUser): Promise<AdminServiceDto[]> {
    return this.admin.listServices(user.businessId);
  }

  @Post('services')
  createService(
    @CurrentOwner() user: OwnerUser,
    @Body(new ZodValidationPipe(createServiceBody)) body: CreateServiceBody,
  ): Promise<AdminServiceDto> {
    return this.admin.createService(user.businessId, body);
  }

  @Patch('services/:id')
  updateService(
    @CurrentOwner() user: OwnerUser,
    @Param('id', id) serviceId: string,
    @Body(new ZodValidationPipe(updateServiceBody)) body: UpdateServiceBody,
  ): Promise<AdminServiceDto> {
    return this.admin.updateService(user.businessId, serviceId, body);
  }

  // ── Staff ─────────────────────────────────────────────────────────────────

  @Get('staff')
  listStaff(@CurrentOwner() user: OwnerUser): Promise<AdminStaff[]> {
    return this.admin.listStaff(user.businessId);
  }

  @Post('staff')
  createStaff(
    @CurrentOwner() user: OwnerUser,
    @Body(new ZodValidationPipe(createStaffBody)) body: CreateStaffBody,
  ): Promise<AdminStaff> {
    return this.admin.createStaff(user.businessId, body);
  }

  @Patch('staff/:id')
  updateStaff(
    @CurrentOwner() user: OwnerUser,
    @Param('id', id) staffId: string,
    @Body(new ZodValidationPipe(updateStaffBody)) body: UpdateStaffBody,
  ): Promise<AdminStaff> {
    return this.admin.updateStaff(user.businessId, staffId, body);
  }

  @Get('staff/:id/hours')
  getWorkingWeek(
    @CurrentOwner() user: OwnerUser,
    @Param('id', id) staffId: string,
  ): Promise<AdminWorkingWeek> {
    return this.admin.getWorkingWeek(user.businessId, staffId);
  }

  @Put('staff/:id/hours/:weekday')
  setWorkingDay(
    @CurrentOwner() user: OwnerUser,
    @Param('id', id) staffId: string,
    @Param('weekday', new ZodValidationPipe(weekdayParam)) weekday: Weekday,
    @Body(new ZodValidationPipe(workingDayBody)) body: WorkingDayBody,
  ): Promise<AdminWorkingWeek> {
    return this.admin.setWorkingDay(user.businessId, staffId, weekday, body);
  }

  // ── Days off ──────────────────────────────────────────────────────────────

  @Get('days-off')
  listDaysOff(
    @CurrentOwner() user: OwnerUser,
    @Query(new ZodValidationPipe(dateRangeQuery)) range: DateRangeQuery,
  ): Promise<AdminDayOff[]> {
    return this.admin.listDaysOff(user.businessId, range);
  }

  @Post('days-off')
  addDayOff(
    @CurrentOwner() user: OwnerUser,
    @Body(new ZodValidationPipe(createDayOffBody)) body: CreateDayOffBody,
  ): Promise<AdminDayOff> {
    return this.admin.addDayOff(user.businessId, body);
  }

  @Delete('days-off/:id')
  @HttpCode(204)
  removeDayOff(
    @CurrentOwner() user: OwnerUser,
    @Param('id', id) dayOffId: string,
  ): Promise<void> {
    return this.admin.removeDayOff(user.businessId, dayOffId);
  }

  // ── Stats ─────────────────────────────────────────────────────────────────

  @Get('stats')
  stats(
    @CurrentOwner() user: OwnerUser,
    @Query(new ZodValidationPipe(dateRangeQuery)) range: DateRangeQuery,
  ): Promise<AdminStats> {
    return this.admin.stats(user.businessId, range);
  }
}
