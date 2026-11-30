import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { AdminSession } from '../../core/auth/admin-session';
import { AuthService } from '../../core/auth/auth.service';
import { ThemeToggle } from '../../core/theme/theme-toggle';

/** For signed-in users who aren't owners, or whose access check failed. */
@Component({
  selector: 'app-no-access-page',
  imports: [ThemeToggle, HlmButtonImports, HlmCardImports],
  templateUrl: './no-access-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NoAccessPage {
  private readonly auth = inject(AuthService);
  private readonly session = inject(AdminSession);
  private readonly router = inject(Router);

  protected readonly email = computed(() => this.auth.user()?.email ?? null);
  protected readonly access = this.session.access;
  protected readonly busy = signal(false);

  constructor() {
    // "Check again" succeeded (or the session ended): leave this page.
    effect(() => {
      const access = this.access();
      if (access === 'owner') void this.router.navigateByUrl('/');
      if (access === 'signed-out') void this.router.navigateByUrl('/login');
    });
  }

  protected async checkAgain(): Promise<void> {
    this.busy.set(true);
    try {
      await this.session.recheck();
    } catch {
      // Still offline or the api is down: the error state stays on screen.
    } finally {
      this.busy.set(false);
    }
  }

  protected async signOut(): Promise<void> {
    this.busy.set(true);
    try {
      await this.auth.signOut();
    } finally {
      this.busy.set(false);
    }
  }
}
