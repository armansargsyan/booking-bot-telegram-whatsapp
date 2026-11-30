import { Injectable } from '@nestjs/common';
import type { Channel } from '@booking-bot/shared';
import { AppConfigService } from '../config/app-config.service';
import type { MessagingAdapter } from '../conversation/messaging';
import { TelegramAdapter } from '../telegram/telegram.adapter';

/** The adapter to reach a customer on their channel, if that channel is configured. */
export abstract class ChannelAdapters {
  abstract for(channel: Channel): MessagingAdapter | null;
}

@Injectable()
export class ConfiguredChannelAdapters extends ChannelAdapters {
  constructor(
    private readonly config: AppConfigService,
    private readonly telegram: TelegramAdapter,
  ) {
    super();
  }

  for(channel: Channel): MessagingAdapter | null {
    switch (channel) {
      case 'telegram':
        return this.config.telegram ? this.telegram : null;
      case 'whatsapp':
        return null; // The WhatsApp adapter arrives with #18.
    }
  }
}
