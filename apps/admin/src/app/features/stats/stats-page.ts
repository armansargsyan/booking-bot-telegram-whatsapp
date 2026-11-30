import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { AdminStaff, AdminStats, LocalDate } from '@booking-bot/shared';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { STAFF_URL } from '../../core/api/admin-resources';
import {
  businessDateOf,
  Clock,
  formatShortDate,
} from '../../core/time/business-time';
import { ColumnChartView } from './column-chart';
import {
  barberRows,
  dayChart,
  dayVisits,
  formatDayMonth,
  formatPercent,
  hourChart,
  hourSpan,
  lastDays,
  parseRangeDays,
  plural,
  RANGE_DAYS,
  type RangeDays,
  SERIES_META,
  statsRequest,
} from './stats-charts';

/**
 * Owner stats for the last 7 or 30 days, ending today in Yerevan: rates,
 * bookings per day, busiest hours and visits per barber. Computed by the api
 * (`GET /api/admin/stats`); the range lives in the URL (`?range=7|30`).
 */
@Component({
  selector: 'app-stats-page',
  imports: [
    HlmAlertImports,
    HlmButtonImports,
    HlmCardImports,
    HlmSkeletonImports,
    ColumnChartView,
    RouterLink,
  ],
  templateUrl: './stats-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatsPage {
  private readonly clock = inject(Clock);

  /** Query param (router input binding). */
  readonly range = input<string>();

  /** Ticks every minute, so "today" moves on at Yerevan midnight. */
  private readonly minute = signal(0);

  /** Today in the business timezone, re-read on navigation and every minute. */
  protected readonly today = computed<LocalDate>(() => {
    this.minute();
    this.range();
    return businessDateOf(this.clock.now());
  });
  protected readonly days = computed<RangeDays>(
    () => parseRangeDays(this.range()) ?? 7,
  );
  protected readonly period = computed(() =>
    lastDays(this.today(), this.days()),
  );

  constructor() {
    const timer = setInterval(() => this.minute.update((n) => n + 1), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));

    // An unknown range falls back to 7 days; show that in the URL too.
    const router = inject(Router);
    effect(() => {
      const range = this.range();
      if (range === undefined || parseRangeDays(range)) return;
      const queryParams = { range: this.days() };
      untracked(
        () => void router.navigate([], { queryParams, replaceUrl: true }),
      );
    });
  }

  protected readonly stats = httpResource<AdminStats>(() =>
    statsRequest(this.period()),
  );
  /** Only for the barbers' names. */
  protected readonly staff = httpResource<AdminStaff[]>(() => STAFF_URL);

  /**
   * The last stats loaded, kept while another range loads (shown faded, so
   * the page doesn't jump); dropped when a load fails.
   */
  protected readonly shown = linkedSignal<
    { value: AdminStats | undefined; failed: boolean },
    AdminStats | null
  >({
    source: () => ({
      value: this.stats.hasValue() ? this.stats.value() : undefined,
      failed: !!this.stats.error(),
    }),
    computation: ({ value, failed }, previous) =>
      value ?? (failed ? null : (previous?.value ?? null)),
  });
  /** Names wait for the staff list, unless it failed (then generic names). */
  private readonly namesSettled = computed(
    () => this.staff.hasValue() || !!this.staff.error(),
  );
  protected readonly data = computed(() =>
    this.namesSettled() ? this.shown() : null,
  );
  protected readonly refreshing = computed(
    () => !!this.data() && this.stats.isLoading(),
  );

  protected readonly empty = computed(() => this.data()?.totals.bookings === 0);
  protected readonly visits = computed(() => {
    const totals = this.data()?.totals;
    return totals ? totals.confirmed + totals.done : 0;
  });

  protected readonly perDay = computed(() =>
    dayChart(this.data()?.perDay ?? []),
  );
  protected readonly hours = computed(() =>
    hourChart(this.data()?.busiestHours ?? []),
  );
  protected readonly barbers = computed(() =>
    barberRows(
      this.data()?.perStaff ?? [],
      this.staff.hasValue() ? this.staff.value() : [],
    ),
  );

  /**
   * The length of the range on screen: the stats shown (the previous range
   * while another loads), so the title and the dates always agree.
   */
  protected readonly shownDays = computed(
    () => this.data()?.perDay.length ?? this.days(),
  );

  /** "24 Nov – 30 Nov" of the range on screen. */
  protected readonly rangeTitle = computed(() => {
    const { from, to } = this.data() ?? this.period();
    return `${formatDayMonth(from)} – ${formatDayMonth(to)}`;
  });

  protected readonly perDayLabel = computed(() => {
    const data = this.data();
    if (!data) return '';
    const peak = this.perDay().columns.find((c) => c.peak);
    const busiest = peak ? `; busiest ${peak.heading} with ${peak.total}` : '';
    return `Bookings per day, ${formatDayMonth(data.from)} to ${formatDayMonth(data.to)}: ${plural(data.totals.bookings, 'booking')} in total${busiest}. The table below lists every day.`;
  });
  protected readonly hoursLabel = computed(() => {
    const busiest = this.data()?.busiestHours[0];
    return busiest
      ? `Visits by start hour, Yerevan time. Busiest ${hourSpan(busiest.hour)} with ${plural(busiest.count, 'visit')}. The table below lists every hour.`
      : '';
  });

  protected readonly rangeOptions = RANGE_DAYS;
  protected readonly series = SERIES_META;
  protected readonly legend = ['visits', 'noShow', 'cancelled'] as const;
  protected readonly formatPercent = formatPercent;
  protected readonly plural = plural;
  protected readonly hourSpan = hourSpan;
  protected readonly dayVisits = dayVisits;
  protected readonly formatShortDate = formatShortDate;

  protected reload(): void {
    this.stats.reload();
    if (this.staff.error()) this.staff.reload();
  }
}
