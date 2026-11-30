import { DecimalPipe } from '@angular/common';
import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { form, FormField, submit } from '@angular/forms/signals';
import type { AdminService } from '@booking-bot/shared';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmLabelImports } from '@spartan-ng/helm/label';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { byOrder, SERVICES_URL } from '../../core/api/admin-resources';
import { saveErrorMessage } from '../../core/api/api-errors';
import { FieldErrors, showsError } from '../../core/forms/field-errors';
import { LoadError } from '../../core/ui/load-error';
import {
  newServiceModel,
  serviceBody,
  serviceModelOf,
  type ServiceFormModel,
  serviceSchema,
} from './service-form';
import { ServicesApi } from './services-api';

const NOT_FOUND = 'This service no longer exists. The list is being refreshed.';

/**
 * The services the bot offers: list (inactive too, in the bot's order),
 * create, edit, and deactivate / reactivate.
 */
@Component({
  selector: 'app-services-page',
  imports: [
    LoadError,
    DecimalPipe,
    FieldErrors,
    FormField,
    HlmAlertImports,
    HlmBadgeImports,
    HlmButtonImports,
    HlmDialogImports,
    HlmInputImports,
    HlmLabelImports,
    HlmSkeletonImports,
  ],
  templateUrl: './services-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServicesPage {
  private readonly api = inject(ServicesApi);

  protected readonly services = httpResource<AdminService[]>(
    () => SERVICES_URL,
  );
  protected readonly list = computed(() =>
    this.services.hasValue() ? byOrder(this.services.value()) : [],
  );

  /** A failed (de)activation, shown above the list. */
  protected readonly pageError = signal<string | null>(null);
  /** The service being (de)activated. */
  protected readonly toggling = signal<string | null>(null);

  // ── The create / edit dialog ───────────────────────────────────────────

  /** `null` while closed; `id: null` creates a new service. */
  protected readonly editing = signal<{ id: string | null } | null>(null);
  protected readonly model = signal(newServiceModel(0));
  protected readonly serviceForm = form(this.model, serviceSchema);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);
  protected readonly dialogState = computed(() =>
    this.editing() ? 'open' : 'closed',
  );

  protected readonly showsError = showsError;

  protected create(): void {
    const services = this.list();
    const nextOrder = services.length
      ? Math.max(...services.map((s) => s.order)) + 1
      : 0;
    this.openEditor(null, newServiceModel(nextOrder));
  }

  protected edit(service: AdminService): void {
    this.openEditor(service.id, serviceModelOf(service));
  }

  /** Closed by the owner (Cancel, Escape) or after a save. */
  protected closeEditor(): void {
    this.editing.set(null);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const editing = this.editing();
    if (!editing || this.saving()) return;
    await submit(this.serviceForm, async () => {
      this.saving.set(true);
      this.saveError.set(null);
      const body = serviceBody(this.model());
      try {
        if (editing.id === null) await this.api.create(body);
        else await this.api.update(editing.id, body);
        // Only if the owner hasn't moved on to another editor meanwhile.
        if (this.editing() === editing) this.editing.set(null);
      } catch (error) {
        const message = saveErrorMessage(error, {
          action: 'save the service',
          notFound: NOT_FOUND,
        });
        // Closed (or another editor opened) while saving: the page shows
        // the error instead.
        if (this.editing() === editing) this.saveError.set(message);
        else this.pageError.set(message);
      } finally {
        this.saving.set(false);
      }
      this.services.reload();
      return undefined;
    });
  }

  protected async setActive(
    service: AdminService,
    active: boolean,
  ): Promise<void> {
    if (this.toggling()) return;
    this.toggling.set(service.id);
    this.pageError.set(null);
    try {
      await this.api.update(service.id, { active });
    } catch (error) {
      this.pageError.set(
        saveErrorMessage(error, {
          action: active
            ? `reactivate ${service.name}`
            : `deactivate ${service.name}`,
          notFound: NOT_FOUND,
        }),
      );
    } finally {
      this.toggling.set(null);
    }
    this.services.reload();
  }

  private openEditor(id: string | null, model: ServiceFormModel): void {
    this.model.set(model);
    this.serviceForm().reset();
    this.saveError.set(null);
    this.editing.set({ id });
  }
}
