import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AdminModule } from '../admin/admin.module';
import { AuthModule } from '../auth/auth.module';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingsModule } from '../bookings/bookings.module';
import { BusinessModule } from '../business/business.module';
import { CommonModule } from '../common/common.module';
import { DomainExceptionFilter } from '../common/domain-exception.filter';
import { AppConfigModule } from '../config/app-config.module';
import { ConversationModule } from '../conversation/conversation.module';
import { CustomersModule } from '../customers/customers.module';
import { FirebaseModule } from '../firebase/firebase.module';
import { HealthModule } from '../health/health.module';
import { RemindersModule } from '../reminders/reminders.module';
import { TelegramModule } from '../telegram/telegram.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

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
    AuthModule,
    AdminModule,
    TelegramModule,
    WhatsAppModule,
    RemindersModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: DomainExceptionFilter }],
})
export class AppModule {}
