import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMoon, lucideSun } from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { ThemeService } from './theme.service';

/** "Dark theme" on/off: a toggle button (aria-pressed) with an icon. */
@Component({
  selector: 'app-theme-toggle',
  imports: [HlmButtonImports, NgIcon],
  providers: [provideIcons({ lucideMoon, lucideSun })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      hlmBtn
      variant="ghost"
      size="sm"
      type="button"
      class="w-full justify-start gap-2"
      data-testid="theme-toggle"
      [attr.aria-pressed]="dark()"
      (click)="theme.toggle()"
    >
      <ng-icon
        [name]="dark() ? 'lucideMoon' : 'lucideSun'"
        aria-hidden="true"
      />
      Dark theme
    </button>
  `,
})
export class ThemeToggle {
  protected readonly theme = inject(ThemeService);
  protected readonly dark = computed(() => this.theme.theme() === 'dark');
}
