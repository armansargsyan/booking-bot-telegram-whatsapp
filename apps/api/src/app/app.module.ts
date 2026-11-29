import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { BusinessModule } from '../business/business.module';
import { AppConfigModule } from '../config/app-config.module';
import { CustomersModule } from '../customers/customers.module';
import { FirebaseModule } from '../firebase/firebase.module';
import { HealthModule } from '../health/health.module';

@Module({
  imports: [
    AppConfigModule,
    FirebaseModule,
    BusinessModule,
    BookingsModule,
    CustomersModule,
    HealthModule,
  ],
})
export class AppModule {}
