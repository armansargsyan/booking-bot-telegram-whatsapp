import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingsModule } from '../bookings/bookings.module';
import { BusinessModule } from '../business/business.module';
import { CustomersModule } from '../customers/customers.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

/** The owner's REST API for the admin panel. */
@Module({
  imports: [
    AvailabilityModule,
    BookingsModule,
    BusinessModule,
    CustomersModule,
  ],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
