import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { BusinessModule } from '../business/business.module';
import { AvailabilityService } from './availability.service';
import { BookingService } from './booking.service';

/** Free slots and the transactional booking writes (book, reschedule, cancel). */
@Module({
  imports: [BusinessModule, BookingsModule],
  providers: [AvailabilityService, BookingService],
  exports: [AvailabilityService, BookingService],
})
export class AvailabilityModule {}
