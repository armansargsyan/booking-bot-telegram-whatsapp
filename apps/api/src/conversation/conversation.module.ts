import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingsModule } from '../bookings/bookings.module';
import { BusinessModule } from '../business/business.module';
import { CustomersModule } from '../customers/customers.module';
import { ConversationEngine } from './conversation.engine';
import {
  ConversationRepository,
  FirestoreConversationRepository,
} from './conversation.repository';
import { ConversationService } from './conversation.service';
import { FreeTextPlanner } from './free-text';
import { FreeTextRateLimiter } from './free-text-limiter';

/** The channel-agnostic chat flow; adapters (Telegram, WhatsApp) use ConversationService. */
@Module({
  imports: [
    AiModule,
    AvailabilityModule,
    BookingsModule,
    BusinessModule,
    CustomersModule,
  ],
  providers: [
    ConversationEngine,
    ConversationService,
    FreeTextPlanner,
    FreeTextRateLimiter,
    {
      provide: ConversationRepository,
      useClass: FirestoreConversationRepository,
    },
  ],
  exports: [ConversationService],
})
export class ConversationModule {}
