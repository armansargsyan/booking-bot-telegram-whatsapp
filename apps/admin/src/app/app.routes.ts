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
      {
        path: 'services',
        title: 'Services · Fade & Co Admin',
        loadComponent: () =>
          import('./features/services/services-page').then(
            (m) => m.ServicesPage,
          ),
      },
      {
        path: 'staff',
        title: 'Staff · Fade & Co Admin',
        loadComponent: () =>
          import('./features/staff/staff-page').then((m) => m.StaffPage),
      },
      {
        path: 'staff/:id/hours',
        title: 'Working hours · Fade & Co Admin',
        loadComponent: () =>
          import('./features/staff/working-hours-page').then(
            (m) => m.WorkingHoursPage,
          ),
      },
      {
        path: 'days-off',
        title: 'Days off · Fade & Co Admin',
        loadComponent: () =>
          import('./features/days-off/days-off-page').then(
            (m) => m.DaysOffPage,
          ),
      },
      {
        path: 'stats',
        title: 'Stats · Fade & Co Admin',
        loadComponent: () =>
          import('./features/stats/stats-page').then((m) => m.StatsPage),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
