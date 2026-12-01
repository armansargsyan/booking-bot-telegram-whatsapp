import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { signInErrorMessage } from '../../core/auth/auth-client';
import { safeReturnUrl } from '../../core/auth/auth.guards';
import { AuthService } from '../../core/auth/auth.service';
import { AppLogo } from '../../core/ui/app-logo';
import { ThemeToggle } from '../../core/theme/theme-toggle';

@Component({
  selector: 'app-login-page',
  imports: [
    AppLogo,
    ThemeToggle,
    HlmAlertImports,
    HlmButtonImports,
    HlmCardImports,
  ],
  templateUrl: './login-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** `?returnUrl=` from the guard that sent the user here. */
  readonly returnUrl = input<string>();

  protected readonly configured = this.auth.configured;
  protected readonly pending = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async signIn(): Promise<void> {
    this.pending.set(true);
    this.error.set(null);
    try {
      await this.auth.signInWithGoogle();
      await this.router.navigateByUrl(safeReturnUrl(this.returnUrl()));
    } catch (err) {
      this.error.set(signInErrorMessage(err));
    } finally {
      this.pending.set(false);
    }
  }
}
