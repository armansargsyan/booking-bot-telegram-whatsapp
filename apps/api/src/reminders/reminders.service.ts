import { Injectable, Logger } from '@nestjs/common';
import type { ReminderRunResponse } from '@booking-bot/shared';
import { BookingService } from '../availability/booking.service';
import type { Booking } from '../bookings/booking.model';
import { BookingsRepository } from '../bookings/bookings.repository';
import { BusinessRepository } from '../business/business.repository';
import { ServicesRepository } from '../business/services.repository';
import { StaffRepository } from '../business/staff.repository';
import { Clock } from '../common/clock';
import { errorName } from '../common/error-name';
import { EntityNotFoundError } from '../common/errors';
import { AppConfigService } from '../config/app-config.service';
import {
  reminderFacts,
  reminderMessage,
} from '../conversation/reminder-message';
import { CustomersRepository } from '../customers/customers.repository';
import { ChannelAdapters } from './channel-adapters';

/** Reminders go out this long before a visit… */
export const REMINDER_LEAD_MIN = 120;
/** …by a run every this many minutes (the Cloud Scheduler job's interval). */
export const REMINDER_RUN_EVERY_MIN = 15;
/**
 * …and each run also looks this far back, so a scheduler retry (whose own
 * `now` is a few minutes later) or a skipped run still catches what the
 * failed run missed. Claims keep the wider window idempotent.
 */
export const REMINDER_CATCH_UP_MIN = 30;

/**
 * One reminders run (docs/PLAN.md → Reminders): confirmed bookings starting
 * in `(now + 2h − 15m, now + 2h]` (plus a 30-minute catch-up for retries and
 * missed runs) without a reminder are claimed one by one
 * (BookingService.claimReminder, a transaction) and only then sent through
 * the customer's channel; a failed send releases the claim. Overlapping runs
 * and retries never send twice. Logs carry counts and error names only.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly businesses: BusinessRepository,
    private readonly bookings: BookingsRepository,
    private readonly customers: CustomersRepository,
    private readonly services: ServicesRepository,
    private readonly staff: StaffRepository,
    private readonly booking: BookingService,
    private readonly adapters: ChannelAdapters,
    private readonly clock: Clock,
  ) {}

  async run(): Promise<ReminderRunResponse> {
    const businessId = this.config.businessId;
    const now = this.clock.now();
    const until = new Date(now.getTime() + REMINDER_LEAD_MIN * 60_000);
    const after = new Date(
      until.getTime() -
        (REMINDER_RUN_EVERY_MIN + REMINDER_CATCH_UP_MIN) * 60_000,
    );
    const business = await this.businesses.get(businessId);
    if (!business) throw new EntityNotFoundError('business', businessId);

    const due = await this.bookings.listDueReminders(businessId, after, until);
    const customers = await this.customers.getMany(businessId, [
      ...new Set(due.map((b) => b.customerId)),
    ]);
    const result: ReminderRunResponse = {
      due: due.length,
      sent: 0,
      skipped: 0,
      failed: 0,
    };

    // One at a time: a handful per run, and gentle on channel rate limits.
    for (const candidate of due) {
      const customer = customers.get(candidate.customerId);
      const sender = customer ? this.adapters.for(customer.channel) : null;
      // Booked or moved here after its reminder time (`updatedAt`: set by
      // booking and rescheduling, not by claims): the customer just got a
      // confirmation, so the catch-up window must not remind them now.
      // claimReminder re-checks this inside its transaction.
      const remindAt = candidate.startAt.getTime() - REMINDER_LEAD_MIN * 60_000;
      if (!customer || !sender || candidate.updatedAt.getTime() > remindAt) {
        result.skipped++;
        continue;
      }
      if (!sender.canRemind(customer, now)) {
        // WhatsApp outside its 24-hour window without a template: not claimed.
        this.logger.warn(
          `reminder skipped: ${customer.channel} can't reach the customer now`,
        );
        result.skipped++;
        continue;
      }

      let claimed: Booking | null;
      try {
        claimed = await this.booking.claimReminder(
          businessId,
          candidate.id,
          { after, until, leadMin: REMINDER_LEAD_MIN },
          { now },
        );
      } catch (error) {
        this.logger.error(`claiming a reminder failed (${errorName(error)})`);
        result.failed++;
        continue;
      }
      if (!claimed) {
        result.skipped++; // Another run got it, or it changed meanwhile.
        continue;
      }

      try {
        const names = await this.names(businessId, claimed);
        await sender.send(
          customer,
          {
            bookingId: claimed.id,
            message: reminderMessage(business, claimed, now, names),
            facts: reminderFacts(business, claimed, now, names),
          },
          now,
        );
        result.sent++;
      } catch (error) {
        result.failed++;
        this.logger.error(
          `sending a reminder failed (${customer.channel}, ${errorName(error)})`,
        );
        await this.release(businessId, claimed.id, now);
      }
    }

    if (result.due > 0) {
      this.logger.log(
        `reminders: ${result.sent} sent, ${result.skipped} skipped, ${result.failed} failed`,
      );
    }
    return result;
  }

  /** Service and barber names; a failed lookup only makes the text vaguer. */
  private async names(
    businessId: string,
    booking: Booking,
  ): Promise<{ service?: string; barber?: string }> {
    try {
      const [service, barber] = await Promise.all([
        this.services.get(businessId, booking.serviceId),
        this.staff.get(businessId, booking.staffId),
      ]);
      return { service: service?.name, barber: barber?.name };
    } catch {
      return {};
    }
  }

  private async release(
    businessId: string,
    bookingId: string,
    claimedAt: Date,
  ): Promise<void> {
    try {
      await this.booking.releaseReminder(businessId, bookingId, claimedAt);
    } catch (error) {
      // The claim stays: this reminder is skipped rather than risk a repeat.
      this.logger.error(`releasing a reminder failed (${errorName(error)})`);
    }
  }
}
