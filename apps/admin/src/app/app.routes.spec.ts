import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  NavigationEnd,
  provideRouter,
  Router,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { AdminMe } from '@booking-bot/shared';
import { filter, firstValueFrom } from 'rxjs';
import { appRoutes } from './app.routes';
import { AdminSession } from './core/auth/admin-session';
import { AuthClient } from './core/auth/auth-client';
import { authInterceptor } from './core/auth/auth.interceptor';
import {
  FakeAuthClient,
  OWNER,
  STRANGER,
} from './core/auth/testing/fake-auth-client';
import { settle } from './core/auth/testing/settle';
import { Clock, FixedClock } from './core/time/business-time';

const ME: AdminMe = {
  uid: OWNER.uid,
  email: OWNER.email,
  businessId: 'fade-and-co',
};

describe('app routes', () => {
  let fake: FakeAuthClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    fake = new FakeAuthClient();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(appRoutes, withComponentInputBinding()),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthClient, useValue: fake },
        // 22:00 UTC on 30 Nov is already 1 Dec in Yerevan.
        {
          provide: Clock,
          useValue: new FixedClock(new Date('2026-11-30T22:00:00Z')),
        },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  it('shows the login page to signed-out visitors, then the admin area after Google sign-in', async () => {
    fake.restore(null);
    const harness = await RouterTestingHarness.create('/');
    const router = TestBed.inject(Router);
    // `/` redirects to the bookings calendar first.
    expect(router.url).toBe('/login?returnUrl=%2Fbookings');
    expect(harness.routeNativeElement?.textContent).toContain(
      'Sign in with Google',
    );

    harness.routeNativeElement
      ?.querySelector<HTMLButtonElement>('[data-testid="google-sign-in"]')
      ?.click();
    await settle();
    const me = backend.expectOne('/api/admin/me');
    expect(me.request.headers.get('Authorization')).toBe(
      'Bearer fake-id-token',
    );
    const entered = firstValueFrom(
      router.events.pipe(filter((e) => e instanceof NavigationEnd)),
    );
    me.flush(ME);
    await entered; // the lazy shell and the bookings page are loaded
    await settle();
    // The main screen: today's bookings, in Asia/Yerevan.
    const bookings = backend.expectOne(
      '/api/admin/bookings?from=2026-12-01&to=2026-12-01',
    );
    expect(bookings.request.headers.get('Authorization')).toBe(
      'Bearer fake-id-token',
    );
    bookings.flush([]);
    backend.expectOne('/api/admin/staff').flush([]);
    backend.expectOne('/api/admin/services').flush([]);
    await harness.fixture.whenStable();

    expect(router.url).toBe('/bookings');
    expect(TestBed.inject(AdminSession).access()).toBe('owner');
    const page = harness.fixture.nativeElement as HTMLElement;
    expect(
      page.querySelector('[data-testid="account"]')?.textContent,
    ).toContain('owner@example.com');

    // The lazy stats page: the last 7 days, ending today in Yerevan.
    await harness.navigateByUrl('/stats');
    await settle();
    expect(router.url).toBe('/stats');
    const stats = backend.expectOne(
      '/api/admin/stats?from=2026-11-25&to=2026-12-01',
    );
    expect(stats.request.headers.get('Authorization')).toBe(
      'Bearer fake-id-token',
    );
    stats.flush(null, { status: 500, statusText: 'Server Error' });
    backend.expectOne('/api/admin/staff').flush([]);
    await settle();
    expect(page.querySelector('h1')?.textContent).toContain('Stats');
  });

  it('shows the no-access page with sign-out to a non-owner', async () => {
    fake.restore(STRANGER);
    const harness = await RouterTestingHarness.create('/');

    expect(TestBed.inject(Router).url).toBe('/no-access');
    expect(harness.routeNativeElement?.textContent).toContain('No access');
    expect(
      harness.routeNativeElement?.querySelector('[data-testid="sign-out"]'),
    ).not.toBeNull();
  });
});
