import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import type { FieldTree } from '@angular/forms/signals';

/**
 * A field's validation messages, once the owner has left the field or tried
 * to submit (submit() marks every field touched). Give it an `errorId` and point
 * the control's `aria-describedby` at it.
 */
@Component({
  selector: 'app-field-errors',
  template: `
    @if (messages().length > 0) {
      <ul
        class="text-sm text-destructive"
        [id]="errorId()"
        data-testid="field-error"
      >
        @for (message of messages(); track message) {
          <li>{{ message }}</li>
        }
      </ul>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FieldErrors {
  readonly field = input.required<FieldTree<unknown>>();
  /** The list's id, for the control's `aria-describedby`. */
  readonly errorId = input<string | null>(null);

  protected readonly messages = computed(() => {
    const state = this.field()();
    if (!state.touched() || !state.invalid()) return [];
    const unique = new Set<string>();
    for (const error of state.errors()) {
      unique.add(error.message ?? 'This value is not valid.');
    }
    return [...unique];
  });
}

/** Whether a field should look invalid (same moment its errors show). */
export function showsError(field: FieldTree<unknown>): boolean {
  const state = field();
  return state.touched() && state.invalid();
}
