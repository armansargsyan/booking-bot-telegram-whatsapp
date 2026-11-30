import { DecimalPipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type {
  AdminBooking,
  AdminService,
  AdminStaff,
  DateRangeQuery,
  LocalDate,
} from '@booking-bot/shared';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import {
  addDays,
  businessDateOf,
  Clock,
  daysFrom,
  formatLongDate,
  formatShortDate,
  parseLocalDate,
  startOfWeek,
} from '../../core/time/business-time';
import { LoadError } from '../../core/ui/load-error';
import {
  actionErrorMessage,
  type BookingAction,
  BookingsApi,
  bookingsRequest,
} from './bookings-api';
import {
  type CalendarBooking,
  channelLabel,
  dayGrid,
  type Directory,
  blockFit,
  HOUR_HEIGHT_PX,
  sourceLabel,
  STATUS_META,
  STATUS_ORDER,
  toCalendarBooking,
  weekDays,
} from './calendar-layout';

export type CalendarView = 'day' | 'week';

interface ActionCopy {
  title: string;
  description: string;
  confirm: string;
  destructive: boolean;
}

const ACTION_COPY: Record<BookingAction, ActionCopy> = {
  cancel: {
    title: 'Cancel this booking?',
    description:
      'The time becomes free for other customers. The customer is not notified automatically.',
    confirm: 'Cancel booking',
    destructive: true,
  },
  done: {
    title: 'Mark this booking as done?',
    description: 'Use this once the customer has had their visit.',
    confirm: 'Mark done',
    destructive: false,
  },
  no_show: {
    title: 'Mark this booking as a no-show?',
    description: "Use this when the customer didn't come.",
    confirm: 'Mark no-show',
    destructive: true,
  },
};

/**
 * The bookings calendar, the admin's main screen. The view and the date live
 * in the URL (`?view=day|week&date=YYYY-MM-DD`), so reload and back work;
 * without a date it shows today in the business timezone.
 */
@Component({
  selector: 'app-bookings-page',
  imports: [
    LoadError,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmDialogImports,
    HlmSkeletonImports,
    DecimalPipe,
    RouterLink,
  ],
  templateUrl: './bookings-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookingsPage {
  private readonly api = inject(BookingsApi);
  private readonly clock = inject(Clock);

  /** Query params (router input binding). */
  readonly view = input<string>();
  readonly date = input<string>();

  /** Ticks every minute, so "today" moves on at Yerevan midnight. */
  private readonly minute = signal(0);

  /**
   * Today in the business timezone. Re-read on every navigation (the query
   * params change) and every minute, so a page left open overnight follows.
   */
  protected readonly today = computed<LocalDate>(() => {
    this.minute();
    this.view();
    this.date();
    return businessDateOf(this.clock.now());
  });
  protected readonly currentView = computed<CalendarView>(() =>
    this.view() === 'week' ? 'week' : 'day',
  );
  protected readonly currentDate = computed<LocalDate>(
    () => parseLocalDate(this.date()) ?? this.today(),
  );

  constructor() {
    const timer = setInterval(() => this.minute.update((n) => n + 1), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));

    // Unknown params fall back to the day view / today; show that in the URL
    // too (replacing the bad entry), so links and reloads agree with the page.
    const router = inject(Router);
    effect(() => {
      const view = this.view();
      const date = this.date();
      const badView = view !== undefined && view !== 'day' && view !== 'week';
      const badDate = date !== undefined && !parseLocalDate(date);
      if (!badView && !badDate) return;
      const queryParams = {
        view: this.currentView(),
        date: this.currentDate(),
      };
      untracked(
        () => void router.navigate([], { queryParams, replaceUrl: true }),
      );
    });
  }

  protected readonly range = computed<DateRangeQuery>(() => {
    const date = this.currentDate();
    if (this.currentView() === 'day') return { from: date, to: date };
    const from = startOfWeek(date);
    return { from, to: addDays(from, 6) };
  });

  protected readonly bookings = httpResource<AdminBooking[]>(() =>
    bookingsRequest(this.range()),
  );
  protected readonly staff = httpResource<AdminStaff[]>(
    () => '/api/admin/staff',
  );
  protected readonly services = httpResource<AdminService[]>(
    () => '/api/admin/services',
  );

  protected readonly loading = computed(
    () =>
      this.bookings.isLoading() ||
      this.staff.isLoading() ||
      this.services.isLoading(),
  );
  protected readonly loadFailed = computed(
    () =>
      !!(this.bookings.error() || this.staff.error() || this.services.error()),
  );
  private readonly ready = computed(
    () =>
      this.bookings.hasValue() &&
      this.staff.hasValue() &&
      this.services.hasValue(),
  );

  private readonly directory = computed<Directory>(() => ({
    staff: this.staff.hasValue() ? this.staff.value() : [],
    services: this.services.hasValue() ? this.services.value() : [],
  }));
  private readonly list = computed(() =>
    this.bookings.hasValue() ? this.bookings.value() : [],
  );

  protected readonly day = computed(() =>
    this.ready()
      ? dayGrid(this.currentDate(), this.list(), this.directory())
      : null,
  );
  protected readonly week = computed(() =>
    this.ready()
      ? weekDays(daysFrom(this.range().from, 7), this.list(), this.directory())
      : null,
  );
  protected readonly empty = computed(
    () => this.ready() && this.list().length === 0,
  );

  protected readonly title = computed(() => {
    const { from, to } = this.range();
    return this.currentView() === 'day'
      ? formatLongDate(from)
      : `${formatShortDate(from)} – ${formatShortDate(to)}`;
  });

  /** Query params of the links: the same view one step back / forward. */
  protected readonly prevParams = computed(() => this.step(-1));
  protected readonly nextParams = computed(() => this.step(1));
  protected readonly todayParams = computed(() => ({
    view: this.currentView(),
    date: this.today(),
  }));
  protected readonly showsToday = computed(() => {
    const { from, to } = this.range();
    const today = this.today();
    return from <= today && today <= to;
  });

  // ── Details and actions ────────────────────────────────────────────────

  private readonly selectedId = signal<string | null>(null);
  protected readonly selected = computed<CalendarBooking | null>(() => {
    const id = this.selectedId();
    const booking = id ? this.list().find((b) => b.id === id) : undefined;
    return booking ? toCalendarBooking(booking, this.directory()) : null;
  });
  /**
   * Done / no-show only once the visit has started (the api refuses them
   * before); re-evaluated every minute.
   */
  protected readonly started = computed(() => {
    this.minute();
    const booking = this.selected()?.booking;
    return (
      !!booking && Date.parse(booking.startAt) <= this.clock.now().getTime()
    );
  });
  protected readonly pending = signal<BookingAction | null>(null);
  protected readonly busy = signal(false);
  protected readonly actionError = signal<string | null>(null);

  protected readonly detailsState = computed(() =>
    this.selected() && !this.pending() ? 'open' : 'closed',
  );
  protected readonly confirmState = computed(() =>
    this.selected() && this.pending() ? 'open' : 'closed',
  );
  protected readonly copy = computed(() => {
    const action = this.pending();
    return action ? ACTION_COPY[action] : null;
  });

  protected readonly statuses = STATUS_ORDER;
  protected readonly STATUS_META = STATUS_META;
  protected readonly HOUR_HEIGHT_PX = HOUR_HEIGHT_PX;
  protected readonly blockFit = blockFit;
  protected readonly channelLabel = channelLabel;
  protected readonly sourceLabel = sourceLabel;
  protected readonly formatShortDate = formatShortDate;

  protected open(booking: AdminBooking): void {
    this.actionError.set(null);
    this.pending.set(null);
    this.selectedId.set(booking.id);
  }

  /** The details dialog closed: by the owner, or to show a confirmation. */
  protected detailsClosed(): void {
    if (this.pending()) return;
    // The owner closed it and has read any error there. (If the booking is
    // gone, the error stays for the page alert.)
    if (!this.busy() && this.selected()) this.actionError.set(null);
    this.selectedId.set(null);
  }

  protected ask(action: BookingAction): void {
    this.actionError.set(null);
    this.pending.set(action);
  }

  /**
   * The confirmation closed (Back, Escape, or after the action): back to the
   * details. A request still in flight finishes; its error then shows there.
   */
  protected confirmClosed(): void {
    this.pending.set(null);
    // Keep the error if the request is still running, or if the booking is
    // gone (the page shows it then).
    if (!this.busy() && this.selected()) this.actionError.set(null);
  }

  /** An action's error that no dialog shows (the booking is gone). */
  protected readonly pageError = computed(() =>
    this.selected() ? null : this.actionError(),
  );

  protected dismissPageError(): void {
    this.actionError.set(null);
  }

  protected async confirm(): Promise<void> {
    const booking = this.selected()?.booking;
    const action = this.pending();
    if (!booking || !action || this.busy()) return;
    if (booking.status !== 'confirmed') return;
    if (action !== 'cancel' && !this.started()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      await this.api.apply(booking.id, action);
      this.busy.set(false);
      this.pending.set(null);
      this.selectedId.set(null);
    } catch (error) {
      this.busy.set(false);
      this.actionError.set(actionErrorMessage(error));
    }
    // Either way the calendar may be stale now.
    this.bookings.reload();
  }

  protected reloadAll(): void {
    this.bookings.reload();
    this.staff.reload();
    this.services.reload();
  }

  protected blockLabel(item: CalendarBooking): string {
    return `${item.start}–${item.end}, ${item.booking.customer.name}, ${item.serviceName} with ${item.staffName}, ${STATUS_META[item.booking.status].label}`;
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  private step(direction: 1 | -1) {
    const view = this.currentView();
    const days = view === 'day' ? 1 : 7;
    return { view, date: addDays(this.currentDate(), direction * days) };
  }
}
