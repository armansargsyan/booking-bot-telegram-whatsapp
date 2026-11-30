import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingsModule } from '../bookings/bookings.module';
import { BusinessModule } from '../business/business.module';
import { CommonModule } from '../common/common.module';
import { AppConfigModule } from '../config/app-config.module';
import { ConversationModule } from '../conversation/conversation.module';
import { CustomersModule } from '../customers/customers.module';
import { FirebaseModule } from '../firebase/firebase.module';
import { HealthModule } from '../health/health.module';

@Module({
  imports: [
    AppConfigModule,
    CommonModule,
    FirebaseModule,
    BusinessModule,
    BookingsModule,
    AvailabilityModule,
    CustomersModule,
    ConversationModule,
    HealthModule,
  ],
})
export class AppModule {}
