import {
  Controller,
  HttpCode,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { ReminderRunResponse } from '@booking-bot/shared';
import { Public } from '../auth/decorators';
import { RemindersService } from './reminders.service';
import { SchedulerGuard } from './scheduler.guard';

/**
 * `POST /api/internal/reminders/run`: called by Cloud Scheduler every 15
 * minutes. Public (no Firebase token) but only with the scheduler's OIDC
 * token (SchedulerGuard, and the same check before the body parser). 503
 * when any reminder failed, so the scheduler retries; the claims make a
 * retry send only what is still unsent.
 */
@Public()
@UseGuards(SchedulerGuard)
@Controller('internal/reminders')
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Post('run')
  @HttpCode(200)
  async run(): Promise<ReminderRunResponse> {
    const result = await this.reminders.run();
    if (result.failed > 0) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        message: 'Some reminders failed; retry',
        ...result,
      });
    }
    return result;
  }
}
