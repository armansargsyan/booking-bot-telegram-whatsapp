import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingsModule } from '../bookings/bookings.module';
import { BusinessModule } from '../business/business.module';
import { CustomersModule } from '../customers/customers.module';
import { TelegramModule } from '../telegram/telegram.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { ChannelAdapters, ConfiguredChannelAdapters } from './channel-adapters';
import { RemindersController } from './reminders.controller';
import { RemindersService } from './reminders.service';
import { oidcVerifierProvider, SchedulerAuth } from './scheduler-auth';
import { SchedulerGuard } from './scheduler.guard';

/** Reminders 2 hours before a visit, run by Cloud Scheduler. */
@Module({
  imports: [
    AvailabilityModule,
    BookingsModule,
    BusinessModule,
    CustomersModule,
    TelegramModule,
    WhatsAppModule,
  ],
  controllers: [RemindersController],
  providers: [
    RemindersService,
    SchedulerAuth,
    SchedulerGuard,
    oidcVerifierProvider,
    { provide: ChannelAdapters, useClass: ConfiguredChannelAdapters },
  ],
  exports: [SchedulerAuth],
})
export class RemindersModule {}
