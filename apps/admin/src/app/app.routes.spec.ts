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
import type { AdminMe, HealthResponse } from '@booking-bot/shared';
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

const ME: AdminMe = {
  uid: OWNER.uid,
  email: OWNER.email,
  businessId: 'fade-and-co',
};
const OK: HealthResponse = {
  status: 'ok',
  timestamp: new Date(0).toISOString(),
};

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  }
}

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
      ],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  it('shows the login page to signed-out visitors, then the admin area after Google sign-in', async () => {
    fake.restore(null);
    const harness = await RouterTestingHarness.create('/');
    const router = TestBed.inject(Router);
    expect(router.url).toBe('/login?returnUrl=%2F');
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
    await entered; // the lazy shell and home page are loaded
    await settle();
    backend.expectOne('/api/health').flush(OK);
    await harness.fixture.whenStable();

    expect(router.url).toBe('/');
    expect(TestBed.inject(AdminSession).access()).toBe('owner');
    const page = harness.fixture.nativeElement as HTMLElement;
    expect(
      page.querySelector('[data-testid="account"]')?.textContent,
    ).toContain('owner@example.com');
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
