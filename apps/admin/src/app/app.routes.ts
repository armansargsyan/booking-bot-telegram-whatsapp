import { Route } from '@angular/router';
import {
  adminGuard,
  noAccessGuard,
  signedOutGuard,
} from './core/auth/auth.guards';

export const appRoutes: Route[] = [
  {
    path: 'login',
    title: 'Sign in · Fade & Co Admin',
    canActivate: [signedOutGuard],
    loadComponent: () =>
      import('./features/auth/login-page').then((m) => m.LoginPage),
  },
  {
    path: 'no-access',
    title: 'No access · Fade & Co Admin',
    canActivate: [noAccessGuard],
    loadComponent: () =>
      import('./features/auth/no-access-page').then((m) => m.NoAccessPage),
  },
  {
    // The admin area: owners only.
    path: '',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./features/shell/admin-shell').then((m) => m.AdminShell),
    children: [
      // The bookings calendar is the main screen.
      { path: '', pathMatch: 'full', redirectTo: 'bookings' },
      {
        path: 'bookings',
        title: 'Bookings · Fade & Co Admin',
        loadComponent: () =>
          import('./features/bookings/bookings-page').then(
            (m) => m.BookingsPage,
          ),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
