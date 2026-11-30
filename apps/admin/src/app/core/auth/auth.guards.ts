import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AdminSession } from './admin-session';
import { AuthService } from './auth.service';

/** The admin area: owners only; others go to /login or /no-access. */
export const adminGuard: CanActivateFn = async (_route, state) => {
  const router = inject(Router);
  switch (await inject(AdminSession).whenSettled()) {
    case 'owner':
      return true;
    case 'signed-out':
      return router.createUrlTree(['/login'], {
        queryParams: { returnUrl: state.url },
      });
    default:
      return router.createUrlTree(['/no-access']);
  }
};

/** /login: signed-in users go on to the admin area. */
export const signedOutGuard: CanActivateFn = async () => {
  const router = inject(Router); // before any await: injection context
  const user = await inject(AuthService).whenRestored();
  return user ? router.createUrlTree(['/']) : true;
};

/** /no-access: only for signed-in users who aren't (yet) owners. */
export const noAccessGuard: CanActivateFn = async () => {
  const router = inject(Router);
  switch (await inject(AdminSession).whenSettled()) {
    case 'signed-out':
      return router.createUrlTree(['/login']);
    case 'owner':
      return router.createUrlTree(['/']);
    default:
      return true;
  }
};

/** Only same-app paths, so `?returnUrl=` can't send the user off-site. */
export function safeReturnUrl(url: string | null | undefined): string {
  return url &&
    url.startsWith('/') &&
    !url.startsWith('//') &&
    !url.includes('\\')
    ? url
    : '/';
}
