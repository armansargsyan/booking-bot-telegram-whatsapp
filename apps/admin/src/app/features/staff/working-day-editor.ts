import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import {
  apply,
  applyEach,
  disabled,
  form,
  FormField,
  maxLength,
  schema,
  submit,
  validate,
} from '@angular/forms/signals';
import type {
  AdminWorkingWeek,
  TimeInterval,
  Weekday,
} from '@booking-bot/shared';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { ADMIN_LIMITS } from '../../core/api/admin-limits';
import { saveErrorMessage } from '../../core/api/api-errors';
import { FieldErrors, showsError } from '../../core/forms/field-errors';
import { StaffApi } from './staff-api';
import {
  intervalError,
  nextInterval,
  sameIntervals,
  sortIntervals,
} from './working-hours';

interface DayModel {
  intervals: TimeInterval[];
}

/** One weekday's intervals, checked as the api checks them. */
const daySchema = schema<DayModel>((path) => {
  maxLength(path.intervals, ADMIN_LIMITS.intervalsMax, {
    message: `At most ${ADMIN_LIMITS.intervalsMax} intervals a day.`,
  });
  applyEach(path.intervals, (interval) => {
    validate(interval, ({ valueOf, index }) => {
      const message = intervalError(valueOf(path.intervals), index());
      return message ? { kind: 'interval', message } : undefined;
    });
  });
});

/**
 * One weekday of a barber's working hours: its intervals (none = not
 * working), edited here and saved on their own with
 * `PUT /api/admin/staff/:id/hours/:weekday`.
 */
@Component({
  selector: 'app-working-day-editor',
  imports: [FieldErrors, FormField, HlmButtonImports, HlmInputImports],
  template: `
    <form
      novalidate
      class="flex flex-col gap-3 p-3 sm:flex-row sm:items-start"
      data-testid="working-day"
      [attr.aria-labelledby]="headingId()"
      (submit)="save($event)"
    >
      <h2 class="w-28 shrink-0 pt-2 font-medium" [id]="headingId()">
        {{ name() }}
      </h2>

      <div class="flex min-w-0 flex-1 flex-col gap-2">
        @for (interval of dayForm.intervals; track interval; let i = $index) {
          <div class="flex flex-col gap-1" data-testid="interval">
            <div class="flex flex-wrap items-center gap-2">
              <input
                hlmInput
                type="time"
                class="w-32"
                data-testid="interval-start"
                [attr.aria-label]="name() + ' interval ' + (i + 1) + ' start'"
                [aria-describedby]="errorId(i)"
                [formField]="interval.start"
                [forceInvalid]="showsError(interval)"
              />
              <span aria-hidden="true">–</span>
              <input
                hlmInput
                type="time"
                class="w-32"
                data-testid="interval-end"
                [attr.aria-label]="name() + ' interval ' + (i + 1) + ' end'"
                [aria-describedby]="errorId(i)"
                [formField]="interval.end"
                [forceInvalid]="showsError(interval)"
              />
              <button
                hlmBtn
                variant="ghost"
                size="sm"
                type="button"
                data-testid="remove-interval"
                [attr.aria-label]="'Remove ' + name() + ' interval ' + (i + 1)"
                [disabled]="saving()"
                (click)="remove(i)"
              >
                Remove
              </button>
            </div>
            <app-field-errors [errorId]="errorId(i)" [field]="interval" />
          </div>
        } @empty {
          <p class="pt-2 text-sm text-muted-foreground" data-testid="day-off">
            Not working
          </p>
        }
        <app-field-errors [field]="dayForm.intervals" />

        @if (error(); as message) {
          <p
            class="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            role="alert"
            data-testid="save-error"
          >
            {{ message }}
          </p>
        }
      </div>

      <div class="flex shrink-0 flex-wrap items-center gap-2">
        <button
          hlmBtn
          variant="outline"
          size="sm"
          type="button"
          data-testid="add-interval"
          [disabled]="!next() || saving()"
          (click)="add()"
        >
          Add hours
        </button>
        <button
          hlmBtn
          size="sm"
          type="submit"
          data-testid="save-day"
          [disabled]="saving() || !changed()"
        >
          {{ saving() ? 'Saving…' : 'Save' }}
        </button>
        <span
          class="text-xs text-muted-foreground"
          aria-live="polite"
          data-testid="saved"
          >{{ saved() ? 'Saved' : '' }}</span
        >
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkingDayEditor {
  private readonly api = inject(StaffApi);

  readonly staffId = input.required<string>();
  readonly weekday = input.required<Weekday>();
  readonly name = input.required<string>();
  /** The saved intervals; a new value (after a save) resets the editor. */
  readonly intervals = input.required<TimeInterval[]>();
  /** The whole week, as the api answered a save. */
  readonly savedWeek = output<AdminWorkingWeek>();

  protected readonly model = linkedSignal<DayModel>(() => ({
    intervals: this.intervals().map(({ start, end }) => ({ start, end })),
  }));
  protected readonly saving = signal(false);
  protected readonly dayForm = form(this.model, (path) => {
    apply(path, daySchema);
    // Edits typed during the save would be overwritten by its answer.
    disabled(path, { when: () => this.saving() });
  });
  protected readonly error = signal<string | null>(null);
  private readonly justSaved = signal(false);
  /**
   * Edited away from the saved intervals. By value, not the form's dirty
   * flag: the parent hands in the saved week right after a save, and
   * replacing the model that way leaves the form dirty in a real browser.
   */
  protected readonly changed = computed(
    () => !sameIntervals(this.model().intervals, this.intervals()),
  );
  /** "Saved" until the next edit. */
  protected readonly saved = computed(
    () => this.justSaved() && !this.changed(),
  );
  /** Room for one more interval (at most 6, and not after 23:59). */
  protected readonly next = computed(() =>
    this.model().intervals.length < ADMIN_LIMITS.intervalsMax
      ? nextInterval(this.model().intervals)
      : null,
  );

  protected readonly showsError = showsError;
  protected readonly headingId = computed(() => `weekday-${this.weekday()}`);

  protected errorId(index: number): string {
    return `weekday-${this.weekday()}-interval-${index}-errors`;
  }

  protected add(): void {
    const next = this.next();
    if (!next) return;
    this.model.update(({ intervals }) => ({ intervals: [...intervals, next] }));
    this.dayForm().markAsDirty();
  }

  protected remove(index: number): void {
    this.model.update(({ intervals }) => ({
      intervals: intervals.filter((_, i) => i !== index),
    }));
    this.dayForm().markAsDirty();
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving()) return;
    await submit(this.dayForm, async () => {
      this.saving.set(true);
      this.error.set(null);
      this.justSaved.set(false);
      const intervals = sortIntervals(this.model().intervals);
      try {
        const week = await this.api.setWorkingDay(
          this.staffId(),
          this.weekday(),
          intervals,
        );
        // Re-enable first: a reset while the fields are disabled (saving)
        // doesn't clear their dirty state, so "Saved" would never show.
        this.saving.set(false);
        this.model.set({ intervals });
        this.dayForm().reset();
        this.justSaved.set(true);
        this.savedWeek.emit(week);
      } catch (error) {
        this.error.set(
          saveErrorMessage(error, {
            action: `save ${this.name()}`,
            notFound: 'This barber no longer exists.',
          }),
        );
      } finally {
        this.saving.set(false);
      }
      return undefined;
    });
  }
}
