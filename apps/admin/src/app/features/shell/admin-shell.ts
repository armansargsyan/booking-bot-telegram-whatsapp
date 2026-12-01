import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  NavigationEnd,
  NavigationSkipped,
  Router,
  RouterLink,
  RouterOutlet,
} from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMenu } from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmSheetImports } from '@spartan-ng/helm/sheet';
import { AdminSession } from '../../core/auth/admin-session';
import { AuthService } from '../../core/auth/auth.service';
import { AppLogo } from '../../core/ui/app-logo';
import { AdminNav } from './admin-nav';

/**
 * The signed-in owner's frame around every admin page: a sidebar on desktop,
 * a header with a menu button that opens the same nav in a sheet on phones,
 * a skip link, and the page in `<main>`.
 */
@Component({
  selector: 'app-admin-shell',
  imports: [
    AdminNav,
    AppLogo,
    HlmButtonImports,
    HlmSheetImports,
    NgIcon,
    RouterLink,
    RouterOutlet,
  ],
  providers: [provideIcons({ lucideMenu })],
  templateUrl: './admin-shell.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminShell {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');

  protected readonly account = computed(() => {
    const user = this.auth.user();
    return user?.email ?? user?.displayName ?? '';
  });
  protected readonly signingOut = signal(false);

  /** The phone menu (sheet). Focus returns to the menu button on close. */
  protected readonly menuOpen = signal(false);
  protected readonly menuState = computed(() =>
    this.menuOpen() ? 'open' : 'closed',
  );

  constructor() {
    // Guards only run on navigation: if the session ends here (signed out in
    // another tab, token revoked) or the owner role goes, leave the admin area.
    const session = inject(AdminSession);
    effect(() => {
      const access = session.access();
      if (access === 'signed-out') void this.router.navigateByUrl('/login');
      if (access === 'no-access') void this.router.navigateByUrl('/no-access');
    });

    // Any navigation (a link, back / forward) closes the phone menu.
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd || event instanceof NavigationSkipped)
        this.menuOpen.set(false);
    });

    // The sheet is for phones: widening the window past `md` (where the
    // sidebar shows) closes it, so no focus trap is left over the desktop.
    const view = inject(DOCUMENT).defaultView;
    const desktop =
      typeof view?.matchMedia === 'function'
        ? view.matchMedia('(min-width: 48rem)')
        : null;
    const onResize = (event: MediaQueryListEvent) => {
      if (event.matches) this.menuOpen.set(false);
    };
    desktop?.addEventListener('change', onResize);
    inject(DestroyRef).onDestroy(() =>
      desktop?.removeEventListener('change', onResize),
    );
  }

  /**
   * In-page jump without changing the URL (`#main` would resolve against
   * `<base href>` and navigate away).
   */
  protected skipToMain(event: Event): void {
    event.preventDefault();
    const main = this.main().nativeElement;
    main.focus();
    main.scrollIntoView?.();
  }

  protected async signOut(): Promise<void> {
    this.menuOpen.set(false);
    this.signingOut.set(true);
    try {
      await this.auth.signOut();
      await this.router.navigateByUrl('/login');
    } finally {
      this.signingOut.set(false);
    }
  }
}
