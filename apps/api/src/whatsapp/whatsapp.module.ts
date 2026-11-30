import { Module } from '@nestjs/common';
import { ConversationModule } from '../conversation/conversation.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { WhatsAppAdapter } from './whatsapp.adapter';
import { whatsappClientProvider } from './whatsapp.client';
import { WhatsAppController } from './whatsapp.controller';
import {
  FirestoreWhatsAppMenusRepository,
  WhatsAppMenusRepository,
} from './whatsapp-menus.repository';
import { WhatsAppReminderSender } from './whatsapp-reminders';
import { WhatsAppUpdatesService } from './whatsapp-updates.service';

/** WhatsApp Cloud API: the webhook, the adapter, reminders and the Graph client. */
@Module({
  imports: [ConversationModule, WebhooksModule],
  controllers: [WhatsAppController],
  providers: [
    WhatsAppAdapter,
    WhatsAppUpdatesService,
    WhatsAppReminderSender,
    whatsappClientProvider,
    {
      provide: WhatsAppMenusRepository,
      useClass: FirestoreWhatsAppMenusRepository,
    },
  ],
  exports: [WhatsAppAdapter, WhatsAppReminderSender],
})
export class WhatsAppModule {}
