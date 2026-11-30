import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { form, FormField, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import type { AdminService, AdminStaff } from '@booking-bot/shared';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmLabelImports } from '@spartan-ng/helm/label';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import {
  byOrder,
  SERVICES_URL,
  STAFF_URL,
} from '../../core/api/admin-resources';
import { saveErrorMessage } from '../../core/api/api-errors';
import { FieldErrors, showsError } from '../../core/forms/field-errors';
import { LoadError } from '../../core/ui/load-error';
import { StaffApi } from './staff-api';
import {
  newStaffModel,
  staffBody,
  type StaffFormModel,
  staffModelOf,
  staffSchema,
} from './staff-form';

/**
 * The barbers: list (inactive too, in the bot's order), create, edit,
 * assign services, deactivate / reactivate, and a link to each one's
 * working hours.
 */
@Component({
  selector: 'app-staff-page',
  imports: [
    LoadError,
    FieldErrors,
    FormField,
    HlmAlertImports,
    HlmBadgeImports,
    HlmButtonImports,
    HlmDialogImports,
    HlmInputImports,
    HlmLabelImports,
    HlmSkeletonImports,
    RouterLink,
  ],
  templateUrl: './staff-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StaffPage {
  private readonly api = inject(StaffApi);

  protected readonly staff = httpResource<AdminStaff[]>(() => STAFF_URL);
  protected readonly services = httpResource<AdminService[]>(
    () => SERVICES_URL,
  );

  protected readonly loadFailed = computed(
    () => !!(this.staff.error() || this.services.error()),
  );
  protected readonly ready = computed(
    () => this.staff.hasValue() && this.services.hasValue(),
  );
  protected readonly list = computed(() =>
    this.staff.hasValue() ? byOrder(this.staff.value()) : [],
  );
  protected readonly serviceList = computed(() =>
    this.services.hasValue() ? byOrder(this.services.value()) : [],
  );
  /**
   * Each barber's services (names in the bot's order) and whether any is
   * active, i.e. whether customers can book them at all.
   */
  protected readonly offered = computed(() => {
    const services = this.serviceList();
    return new Map(
      this.list().map((barber) => {
        const ids = new Set(barber.serviceIds);
        const theirs = services.filter((s) => ids.has(s.id));
        return [
          barber.id,
          {
            names: theirs.map((s) => s.name),
            bookable: theirs.some((s) => s.active),
          },
        ];
      }),
    );
  });

  /** A failed (de)activation, shown above the list. */
  protected readonly pageError = signal<string | null>(null);
  /** The barber being (de)activated. */
  protected readonly toggling = signal<string | null>(null);

  // ── The create / edit dialog ───────────────────────────────────────────

  /** `null` while closed; `id: null` creates a new barber. */
  protected readonly editing = signal<{ id: string | null } | null>(null);
  protected readonly model = signal(newStaffModel(0));
  protected readonly staffForm = form(this.model, staffSchema);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);
  protected readonly dialogState = computed(() =>
    this.editing() ? 'open' : 'closed',
  );
  protected readonly showsError = showsError;

  protected create(): void {
    const staff = this.list();
    const nextOrder = staff.length
      ? Math.max(...staff.map((s) => s.order)) + 1
      : 0;
    this.openEditor(null, newStaffModel(nextOrder));
  }

  protected edit(barber: AdminStaff): void {
    this.openEditor(barber.id, staffModelOf(barber));
  }

  /** Closed by the owner (Cancel, Escape) or after a save. */
  protected closeEditor(): void {
    this.editing.set(null);
  }

  protected offers(serviceId: string): boolean {
    return this.model().serviceIds.includes(serviceId);
  }

  protected toggleService(serviceId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const field = this.staffForm.serviceIds();
    field.value.update((ids) =>
      checked
        ? ids.includes(serviceId)
          ? ids
          : [...ids, serviceId]
        : ids.filter((id) => id !== serviceId),
    );
    field.markAsTouched();
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const editing = this.editing();
    if (!editing || this.saving()) return;
    await submit(this.staffForm, async () => {
      this.saving.set(true);
      this.saveError.set(null);
      const body = staffBody(this.model());
      try {
        if (editing.id === null) await this.api.create(body);
        else await this.api.update(editing.id, body);
        // Only if the owner hasn't moved on to another editor meanwhile.
        if (this.editing() === editing) this.editing.set(null);
      } catch (error) {
        const message = saveErrorMessage(error, {
          action: 'save the barber',
          notFound:
            editing.id === null
              ? 'One of the chosen services no longer exists. The lists are being refreshed.'
              : 'This barber, or one of the chosen services, no longer exists. The lists are being refreshed.',
        });
        // Closed (or another editor opened) while saving: the page shows
        // the error instead.
        if (this.editing() === editing) this.saveError.set(message);
        else this.pageError.set(message);
      } finally {
        this.saving.set(false);
      }
      this.reloadAll();
      return undefined;
    });
  }

  protected async setActive(
    barber: AdminStaff,
    active: boolean,
  ): Promise<void> {
    if (this.toggling()) return;
    this.toggling.set(barber.id);
    this.pageError.set(null);
    try {
      await this.api.update(barber.id, { active });
    } catch (error) {
      this.pageError.set(
        saveErrorMessage(error, {
          action: active
            ? `reactivate ${barber.name}`
            : `deactivate ${barber.name}`,
          notFound:
            'This barber no longer exists. The list is being refreshed.',
        }),
      );
    } finally {
      this.toggling.set(null);
    }
    this.staff.reload();
  }

  protected reloadAll(): void {
    this.staff.reload();
    this.services.reload();
  }

  private openEditor(id: string | null, model: StaffFormModel): void {
    this.model.set(model);
    this.staffForm().reset();
    this.saveError.set(null);
    this.editing.set({ id });
  }
}
