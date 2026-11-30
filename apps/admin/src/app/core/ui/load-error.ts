import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';

/**
 * A page's "couldn't load" state: what failed, and a retry. One shape on
 * every page (put `data-testid` on the host).
 */
@Component({
  selector: 'app-load-error',
  imports: [HlmAlertImports, HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div hlmAlert variant="destructive">
      @switch (level()) {
        @case (3) {
          <h3 hlmAlertTitle>{{ heading() }}</h3>
        }
        @default {
          <h2 hlmAlertTitle>{{ heading() }}</h2>
        }
      }
      <!-- The button on its own line (flex), under the text. -->
      <p hlmAlertDescription>
        The server didn't answer as expected.
        <button
          hlmBtn
          variant="outline"
          size="sm"
          type="button"
          class="mt-2 flex w-fit"
          (click)="retry.emit()"
        >
          Try again
        </button>
      </p>
    </div>
  `,
})
export class LoadError {
  /** E.g. "Couldn't load the services" (not `title`: that would become a tooltip). */
  readonly heading = input.required<string>();
  /** The heading level that fits the page's outline. */
  readonly level = input<2 | 3>(2);
  readonly retry = output<void>();
}
