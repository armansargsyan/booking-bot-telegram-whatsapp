import { HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  AdminStaff,
  AdminWorkingWeek,
  TimeInterval,
} from '@booking-bot/shared';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { STAFF_URL } from '../../core/api/admin-resources';
import { LoadError } from '../../core/ui/load-error';
import { workingWeekUrl } from './staff-api';
import { WorkingDayEditor } from './working-day-editor';
import { sameIntervals, WEEKDAY_NAMES } from './working-hours';

/**
 * One barber's working week (`/staff/:id/hours`): each weekday's intervals,
 * in business-local (Asia/Yerevan) time, saved one weekday at a time.
 */
@Component({
  selector: 'app-working-hours-page',
  imports: [
    LoadError,
    HlmAlertImports,
    HlmBadgeImports,
    HlmButtonImports,
    HlmSkeletonImports,
    RouterLink,
    WorkingDayEditor,
  ],
  templateUrl: './working-hours-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkingHoursPage {
  /** The barber's id (route param, router input binding). */
  readonly id = input.required<string>();

  protected readonly week = httpResource<AdminWorkingWeek>(() =>
    workingWeekUrl(this.id()),
  );
  protected readonly staff = httpResource<AdminStaff[]>(() => STAFF_URL);

  protected readonly barber = computed(() =>
    this.staff.hasValue()
      ? (this.staff.value().find((s) => s.id === this.id()) ?? null)
      : null,
  );
  protected readonly notFound = computed(() => {
    const error = this.week.error();
    return error instanceof HttpErrorResponse && error.status === 404;
  });
  protected readonly loadFailed = computed(
    () => !this.notFound() && !!(this.week.error() || this.staff.error()),
  );
  protected readonly ready = computed(
    () => this.week.hasValue() && this.staff.hasValue(),
  );

  /**
   * Each weekday's saved intervals. Compared by value, so saving one day
   * (which answers with the whole week) doesn't reset the others' edits.
   */
  protected readonly days = WEEKDAY_NAMES.map(({ weekday, name }) => ({
    weekday,
    name,
    intervals: computed<TimeInterval[]>(
      () => (this.week.hasValue() ? this.week.value()[weekday] : []) ?? [],
      { equal: sameIntervals },
    ),
  }));

  protected weekSaved(week: AdminWorkingWeek): void {
    this.week.set(week);
  }

  protected reloadAll(): void {
    this.week.reload();
    this.staff.reload();
  }
}
