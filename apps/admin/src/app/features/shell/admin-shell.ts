import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { AdminSession } from '../../core/auth/admin-session';
import { AuthService } from '../../core/auth/auth.service';

/** The signed-in owner's frame around every admin page. */
@Component({
  selector: 'app-admin-shell',
  imports: [HlmButtonImports, RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './admin-shell.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminShell {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly account = computed(() => {
    const user = this.auth.user();
    return user?.email ?? user?.displayName ?? '';
  });
  protected readonly signingOut = signal(false);

  /** The admin sections, in the header (a second row on phones). */
  protected readonly links = [
    { id: 'bookings', path: '/bookings', label: 'Bookings' },
    { id: 'services', path: '/services', label: 'Services' },
    { id: 'staff', path: '/staff', label: 'Staff' },
    { id: 'days-off', path: '/days-off', label: 'Days off' },
    { id: 'stats', path: '/stats', label: 'Stats' },
  ] as const;

  constructor() {
    // Guards only run on navigation: if the session ends here (signed out in
    // another tab, token revoked) or the owner role goes, leave the admin area.
    const session = inject(AdminSession);
    effect(() => {
      const access = session.access();
      if (access === 'signed-out') void this.router.navigateByUrl('/login');
      if (access === 'no-access') void this.router.navigateByUrl('/no-access');
    });
  }

  protected async signOut(): Promise<void> {
    this.signingOut.set(true);
    try {
      await this.auth.signOut();
      await this.router.navigateByUrl('/login');
    } finally {
      this.signingOut.set(false);
    }
  }
}
