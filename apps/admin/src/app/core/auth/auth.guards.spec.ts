import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { AdminMe } from '@booking-bot/shared';
import { AdminSession } from './admin-session';
import { AuthClient } from './auth-client';
import {
  adminGuard,
  noAccessGuard,
  safeReturnUrl,
  signedOutGuard,
} from './auth.guards';
import { authInterceptor } from './auth.interceptor';
import { FakeAuthClient, OWNER, STRANGER } from './testing/fake-auth-client';
import { settle } from './testing/settle';

@Component({ template: 'page' })
class Page {}

const ME: AdminMe = {
  uid: OWNER.uid,
  email: OWNER.email,
  businessId: 'fade-and-co',
};

/** Lets the async guards, the token lookup and the resource effects run. */
describe('auth guards', () => {
  let fake: FakeAuthClient;
  let backend: HttpTestingController;
  let router: Router;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    fake = new FakeAuthClient();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'login', canActivate: [signedOutGuard], component: Page },
          { path: 'no-access', canActivate: [noAccessGuard], component: Page },
          {
            path: '',
            canActivate: [adminGuard],
            children: [
              { path: '', component: Page },
              { path: 'bookings', component: Page },
            ],
          },
        ]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthClient, useValue: fake },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  /** Starts a navigation; `done` resolves when the guards have decided. */
  function navigate(url: string) {
    const done = harness.navigateByUrl(url);
    return { done };
  }

  describe('adminGuard', () => {
    it('waits for the session restore, then sends signed-out users to /login with a return url', async () => {
      const { done } = navigate('/bookings');
      await settle();
      expect(router.url).toBe('/'); // still undecided

      fake.restore(null);
      await done;

      expect(router.url).toBe('/login?returnUrl=%2Fbookings');
    });

    it('lets owners in once GET /api/admin/me accepts their token', async () => {
      fake.restore(OWNER);
      const { done } = navigate('/bookings');
      await settle();

      const req = backend.expectOne('/api/admin/me');
      expect(req.request.headers.get('Authorization')).toBe(
        'Bearer fake-id-token',
      );
      req.flush(ME);
      await done;

      expect(router.url).toBe('/bookings');
      expect(TestBed.inject(AdminSession).access()).toBe('owner');
    });

    it('sends users without the owner claim to /no-access without asking the api', async () => {
      fake.restore(STRANGER);
      await navigate('/bookings').done;

      backend.expectNone('/api/admin/me');
      expect(router.url).toBe('/no-access');
    });

    it.each([403, 401])(
      'sends users the api refuses (%s) to /no-access',
      async (status) => {
        fake.restore(OWNER);
        const { done } = navigate('/');
        await settle();
        backend
          .expectOne('/api/admin/me')
          .flush({ message: 'Forbidden' }, { status, statusText: 'Nope' });
        await done;

        expect(router.url).toBe('/no-access');
        expect(TestBed.inject(AdminSession).access()).toBe('no-access');
      },
    );

    it('sends users to /no-access (error state) when the api is down', async () => {
      fake.restore(OWNER);
      const { done } = navigate('/');
      await settle();
      backend
        .expectOne('/api/admin/me')
        .flush('down', { status: 502, statusText: 'Bad Gateway' });
      await done;

      expect(router.url).toBe('/no-access');
      expect(TestBed.inject(AdminSession).access()).toBe('error');
    });

    it('unreadable claims (offline) are the error state, not "no access"', async () => {
      fake.restore({ ...OWNER, isOwner: false, claimsUnknown: true });
      await navigate('/').done;

      backend.expectNone('/api/admin/me');
      expect(router.url).toBe('/no-access');
      expect(TestBed.inject(AdminSession).access()).toBe('error');
    });
  });

  describe('signedOutGuard', () => {
    it('shows /login to signed-out users', async () => {
      fake.restore(null);
      await navigate('/login').done;
      expect(router.url).toBe('/login');
    });

    it('sends signed-in users on to the admin area', async () => {
      fake.restore(STRANGER);
      await navigate('/login').done;
      // and from there, being no owner, to /no-access
      expect(router.url).toBe('/no-access');
    });
  });

  describe('noAccessGuard', () => {
    it('sends signed-out users to /login', async () => {
      fake.restore(null);
      await navigate('/no-access').done;
      expect(router.url).toBe('/login');
    });

    it('sends owners to the admin area', async () => {
      fake.restore(OWNER);
      const { done } = navigate('/no-access');
      await settle();
      backend.expectOne('/api/admin/me').flush(ME);
      await done;
      expect(router.url).toBe('/');
    });
  });

  describe('safeReturnUrl', () => {
    it.each([
      ['/bookings?from=2026-12-01', '/bookings?from=2026-12-01'],
      [undefined, '/'],
      ['', '/'],
      ['https://evil.example', '/'],
      ['//evil.example', '/'],
      ['/\\evil.example', '/'],
    ])('%s → %s', (input, expected) => {
      expect(safeReturnUrl(input)).toBe(expected);
    });
  });
});
