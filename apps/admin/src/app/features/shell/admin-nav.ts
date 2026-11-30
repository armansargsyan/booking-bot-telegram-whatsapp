import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCalendarDays,
  lucideCalendarOff,
  lucideChartColumn,
  lucideLogOut,
  lucideScissors,
  lucideUsers,
} from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { ThemeToggle } from '../../core/theme/theme-toggle';

/** The admin sections, in sidebar order. */
export const ADMIN_LINKS = [
  {
    id: 'bookings',
    path: '/bookings',
    label: 'Bookings',
    icon: 'lucideCalendarDays',
  },
  {
    id: 'services',
    path: '/services',
    label: 'Services',
    icon: 'lucideScissors',
  },
  { id: 'staff', path: '/staff', label: 'Staff', icon: 'lucideUsers' },
  {
    id: 'days-off',
    path: '/days-off',
    label: 'Days off',
    icon: 'lucideCalendarOff',
  },
  { id: 'stats', path: '/stats', label: 'Stats', icon: 'lucideChartColumn' },
] as const;

/**
 * The sections, theme toggle, account and sign-out: the desktop sidebar's
 * body, and the same in the mobile sheet.
 */
@Component({
  selector: 'app-admin-nav',
  imports: [
    HlmButtonImports,
    NgIcon,
    RouterLink,
    RouterLinkActive,
    ThemeToggle,
  ],
  providers: [
    provideIcons({
      lucideCalendarDays,
      lucideCalendarOff,
      lucideChartColumn,
      lucideLogOut,
      lucideScissors,
      lucideUsers,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <nav aria-label="Admin sections" class="flex-1 overflow-y-auto p-3">
      <ul class="flex flex-col gap-1">
        @for (link of links; track link.id) {
          <li>
            <a
              class="flex h-10 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              routerLinkActive="bg-sidebar-accent font-medium text-sidebar-accent-foreground!"
              ariaCurrentWhenActive="page"
              [routerLink]="link.path"
              [attr.data-testid]="'nav-' + link.id"
            >
              <ng-icon [name]="link.icon" aria-hidden="true" />
              {{ link.label }}
            </a>
          </li>
        }
      </ul>
    </nav>
    <div class="flex flex-col gap-2 border-t border-sidebar-border p-3">
      <app-theme-toggle />
      <p
        class="truncate px-3 text-sm text-muted-foreground"
        data-testid="account"
        [attr.title]="account()"
      >
        {{ account() }}
      </p>
      <button
        hlmBtn
        variant="outline"
        size="sm"
        type="button"
        class="w-full justify-start gap-2"
        data-testid="sign-out"
        [disabled]="signingOut()"
        (click)="signOut.emit()"
      >
        <ng-icon name="lucideLogOut" aria-hidden="true" />
        {{ signingOut() ? 'Signing out…' : 'Sign out' }}
      </button>
    </div>
  `,
})
export class AdminNav {
  readonly account = input.required<string>();
  readonly signingOut = input(false);
  readonly signOut = output<void>();

  protected readonly links = ADMIN_LINKS;
}
