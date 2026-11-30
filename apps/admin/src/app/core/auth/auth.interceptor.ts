import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { defer, switchMap } from 'rxjs';
import { AuthService } from './auth.service';

/** Same-origin `/api` paths only: the token never goes to another host. */
export function isApiRequest(url: string): boolean {
  return url === '/api' || url.startsWith('/api/') || url.startsWith('/api?');
}

/** Adds `Authorization: Bearer <Firebase ID token>` to `/api` requests. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApiRequest(req.url)) return next(req);
  const auth = inject(AuthService);
  // defer: the token is read on subscribe (and again on any retry).
  return defer(() => auth.idToken()).pipe(
    switchMap((token) =>
      next(
        token
          ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
          : req,
      ),
    ),
  );
};
