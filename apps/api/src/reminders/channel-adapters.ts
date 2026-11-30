import { Injectable } from '@nestjs/common';
import type { Channel } from '@booking-bot/shared';
import { AppConfigService } from '../config/app-config.service';
import { TelegramAdapter } from '../telegram/telegram.adapter';
import { WhatsAppReminderSender } from '../whatsapp/whatsapp-reminders';
import { adapterReminderSender, type ReminderSender } from './reminder-sender';

/** How to remind a customer on their channel, if that channel is configured. */
export abstract class ChannelAdapters {
  abstract for(channel: Channel): ReminderSender | null;
}

@Injectable()
export class ConfiguredChannelAdapters extends ChannelAdapters {
  private readonly telegram: ReminderSender;

  constructor(
    private readonly config: AppConfigService,
    telegram: TelegramAdapter,
    private readonly whatsapp: WhatsAppReminderSender,
  ) {
    super();
    this.telegram = adapterReminderSender(telegram);
  }

  for(channel: Channel): ReminderSender | null {
    switch (channel) {
      case 'telegram':
        return this.config.telegram ? this.telegram : null;
      case 'whatsapp':
        return this.config.whatsapp ? this.whatsapp : null;
    }
  }
}
