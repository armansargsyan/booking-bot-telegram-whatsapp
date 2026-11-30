import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { form, FormField, submit } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import type {
  AdminDayOff,
  AdminStaff,
  DateRangeQuery,
  LocalDate,
} from '@booking-bot/shared';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmLabelImports } from '@spartan-ng/helm/label';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { ADMIN_LIMITS } from '../../core/api/admin-limits';
import { byOrder, STAFF_URL } from '../../core/api/admin-resources';
import { saveErrorMessage } from '../../core/api/api-errors';
import { FieldErrors, showsError } from '../../core/forms/field-errors';
import {
  addDays,
  businessDateOf,
  Clock,
  formatLongDate,
  formatShortDate,
  parseLocalDate,
} from '../../core/time/business-time';
import { LoadError } from '../../core/ui/load-error';
import { dayOffBody, dayOffSchema, newDayOffModel } from './day-off-form';
import { DaysOffApi, daysOffRequest } from './days-off-api';

/** Days shown at once: the most one request may ask for. */
const WINDOW_DAYS = ADMIN_LIMITS.rangeDays;

/**
 * Days off, business-wide or for one barber, by Asia/Yerevan date: the
 * upcoming ones (`?from=YYYY-MM-DD` pages through later windows, so a view
 * can be bookmarked), add, and remove.
 */
@Component({
  selector: 'app-days-off-page',
  imports: [
    LoadError,
    FieldErrors,
    FormField,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmInputImports,
    HlmLabelImports,
    HlmNativeSelectImports,
    HlmSkeletonImports,
    RouterLink,
  ],
  templateUrl: './days-off-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DaysOffPage {
  private readonly api = inject(DaysOffApi);
  private readonly clock = inject(Clock);
  private readonly router = inject(Router);

  /** The window's first day (query param, router input binding). */
  readonly from = input<string>();

  /** Ticks every minute, so "today" moves on at Yerevan midnight. */
  private readonly minute = signal(0);
  protected readonly today = computed<LocalDate>(() => {
    this.minute();
    this.from();
    return businessDateOf(this.clock.now());
  });

  constructor() {
    const timer = setInterval(() => this.minute.update((n) => n + 1), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected readonly range = computed<DateRangeQuery>(() => {
    // Upcoming only: a missing, invalid or past `from` means today.
    const today = this.today();
    const asked = parseLocalDate(this.from());
    const from = asked && asked > today ? asked : today;
    return { from, to: addDays(from, WINDOW_DAYS - 1) };
  });
  protected readonly showsUpcoming = computed(
    () => this.range().from === this.today(),
  );
  /** Query params of the previous / next window (never before today). */
  protected readonly earlierParams = computed(() => {
    const from = addDays(this.range().from, -WINDOW_DAYS);
    const today = this.today();
    return { from: from < today ? today : from };
  });
  protected readonly laterParams = computed(() => ({
    from: addDays(this.range().to, 1),
  }));
  protected readonly title = computed(() => {
    const { from, to } = this.range();
    return `${formatShortDate(from)} – ${formatShortDate(to)}`;
  });

  protected readonly daysOff = httpResource<AdminDayOff[]>(() =>
    daysOffRequest(this.range()),
  );
  protected readonly staff = httpResource<AdminStaff[]>(() => STAFF_URL);

  protected readonly loadFailed = computed(
    () => !!(this.daysOff.error() || this.staff.error()),
  );
  protected readonly ready = computed(
    () => this.daysOff.hasValue() && this.staff.hasValue(),
  );
  protected readonly barbers = computed(() =>
    this.staff.hasValue() ? byOrder(this.staff.value()) : [],
  );
  private readonly barberNames = computed(
    () => new Map(this.barbers().map((b) => [b.id, b.name])),
  );
  protected readonly list = computed(() =>
    this.daysOff.hasValue()
      ? [...this.daysOff.value()].sort(
          (a, b) =>
            a.date.localeCompare(b.date) ||
            this.whoOf(a).localeCompare(this.whoOf(b)),
        )
      : [],
  );

  /** "Whole shop" or the barber's name. */
  protected whoOf(dayOff: AdminDayOff): string {
    if (dayOff.staffId === null) return 'Whole shop';
    return this.barberNames().get(dayOff.staffId) ?? 'Unknown barber';
  }

  protected readonly formatLongDate = formatLongDate;
  protected readonly showsError = showsError;

  // ── Add ────────────────────────────────────────────────────────────────

  protected readonly model = signal(newDayOffModel(''));
  protected readonly dayOffForm = form(this.model, dayOffSchema(this.today));
  protected readonly adding = signal(false);
  protected readonly addError = signal<string | null>(null);
  /** Confirms the last add (announced politely). */
  protected readonly added = signal<string | null>(null);

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    if (this.adding()) return;
    this.added.set(null);
    await submit(this.dayOffForm, async () => {
      this.adding.set(true);
      this.addError.set(null);
      const body = dayOffBody(this.model());
      try {
        const dayOff = await this.api.add(body);
        this.model.set(newDayOffModel(''));
        this.dayOffForm().reset();
        this.added.set(
          `Added ${formatLongDate(dayOff.date)} (${this.whoOf(dayOff)}).`,
        );
        const { from, to } = this.range();
        if (dayOff.date < from || dayOff.date > to) {
          // Show the window with the new day off in it.
          await this.router.navigate([], {
            queryParams: { from: dayOff.date },
          });
        }
      } catch (error) {
        this.addError.set(
          saveErrorMessage(error, {
            action: 'add the day off',
            notFound:
              'This barber no longer exists. The list is being refreshed.',
          }),
        );
        this.staff.reload();
      } finally {
        this.adding.set(false);
      }
      this.daysOff.reload();
      return undefined;
    });
  }

  // ── Remove ─────────────────────────────────────────────────────────────

  protected readonly removing = signal<AdminDayOff | null>(null);
  protected readonly removeBusy = signal(false);
  protected readonly removeError = signal<string | null>(null);
  protected readonly confirmState = computed(() =>
    this.removing() ? 'open' : 'closed',
  );

  protected askRemove(dayOff: AdminDayOff): void {
    this.removeError.set(null);
    this.removing.set(dayOff);
  }

  /** A failed removal whose dialog was closed meanwhile. */
  protected readonly pageError = signal<string | null>(null);

  /** Closed by the owner (Back, Escape) or after the removal. */
  protected confirmClosed(): void {
    this.removing.set(null);
    this.removeError.set(null);
  }

  protected async remove(): Promise<void> {
    const dayOff = this.removing();
    if (!dayOff || this.removeBusy()) return;
    this.removeBusy.set(true);
    this.removeError.set(null);
    this.pageError.set(null);
    try {
      await this.api.remove(dayOff.id);
      if (this.removing() === dayOff) this.removing.set(null);
    } catch (error) {
      const message = saveErrorMessage(error, {
        action: 'remove the day off',
        notFound: 'This day off was already removed.',
      });
      if (this.removing() === dayOff) this.removeError.set(message);
      else this.pageError.set(message);
    } finally {
      this.removeBusy.set(false);
    }
    this.daysOff.reload();
  }

  protected reloadAll(): void {
    this.daysOff.reload();
    this.staff.reload();
  }
}
