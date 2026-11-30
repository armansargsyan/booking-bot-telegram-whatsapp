import { Module } from '@nestjs/common';
import { ConversationModule } from '../conversation/conversation.module';
import {
  FirestoreProcessedUpdatesRepository,
  ProcessedUpdatesRepository,
} from './processed-updates.repository';
import { TelegramAdapter } from './telegram.adapter';
import { telegramClientProvider } from './telegram.client';
import { TelegramController } from './telegram.controller';
import { TelegramUpdatesService } from './telegram-updates.service';

/** Telegram: the webhook, the adapter and the Bot API client. */
@Module({
  imports: [ConversationModule],
  controllers: [TelegramController],
  providers: [
    TelegramAdapter,
    TelegramUpdatesService,
    telegramClientProvider,
    {
      provide: ProcessedUpdatesRepository,
      useClass: FirestoreProcessedUpdatesRepository,
    },
  ],
  exports: [TelegramAdapter, telegramClientProvider, TelegramUpdatesService],
})
export class TelegramModule {}
