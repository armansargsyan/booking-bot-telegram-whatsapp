import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { AdminMe } from '@booking-bot/shared';
import { AuthClient } from '../../core/auth/auth-client';
import { authInterceptor } from '../../core/auth/auth.interceptor';
import {
  FakeAuthClient,
  OWNER,
  STRANGER,
} from '../../core/auth/testing/fake-auth-client';
import { NoAccessPage } from './no-access-page';
import { settle } from '../../core/auth/testing/settle';

const ME: AdminMe = {
  uid: STRANGER.uid,
  email: STRANGER.email,
  businessId: 'fade-and-co',
};

/** Lets the token lookup, the resource and the effects run. */
describe('NoAccessPage', () => {
  let fake: FakeAuthClient;
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fake = new FakeAuthClient();
    TestBed.configureTestingModule({
      imports: [NoAccessPage],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthClient, useValue: fake },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
  });

  afterEach(() => backend.verify());

  async function render() {
    const fixture = TestBed.createComponent(NoAccessPage);
    await settle();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const byId = (id: string) =>
      el.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
    const text = (id: string) =>
      byId(id)?.textContent?.replace(/\s+/g, ' ').trim();
    return { fixture, el, byId, text };
  }

  it('tells a non-owner they have no access, naming the account', async () => {
    fake.restore(STRANGER);
    const { el, text } = await render();

    expect(text('title')).toBe('No access');
    const body = el.textContent?.replace(/\s+/g, ' ');
    expect(body).toContain(
      "someone@example.com isn't an owner of this business",
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it('signs out and goes to /login', async () => {
    fake.restore(STRANGER);
    const { fixture, byId } = await render();

    byId('sign-out')?.click();
    await settle();
    await fixture.whenStable();

    expect(fake.calls.signOut).toBe(1);
    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('checks again with fresh claims and enters once the owner role is granted', async () => {
    fake.restore(STRANGER);
    const { fixture, byId } = await render();

    byId('check-again')?.click();
    // Firebase reports the refreshed token with the new claims.
    fake.emit({ ...STRANGER, isOwner: true });
    await settle();
    backend.expectOne('/api/admin/me').flush(ME);
    await settle();
    await fixture.whenStable();

    expect(fake.calls.forceRefresh).toBe(1);
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('says it is checking while the access check runs', async () => {
    fake.restore(OWNER);
    // Not `render()`: whenStable would wait for the pending request.
    const fixture = TestBed.createComponent(NoAccessPage);
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const title = () =>
      el.querySelector('[data-testid="title"]')?.textContent?.trim();
    expect(title()).toBe('Checking your access…');
    expect(
      el.querySelector<HTMLButtonElement>('[data-testid="check-again"]')
        ?.disabled,
    ).toBe(true);

    backend
      .expectOne('/api/admin/me')
      .flush('down', { status: 503, statusText: 'Unavailable' });
    await settle();
    await fixture.whenStable();
    expect(title()).toBe("Couldn't check your access");
  });

  it('shows the api error state and retries the access check', async () => {
    fake.restore(OWNER);
    const fixture = TestBed.createComponent(NoAccessPage);
    await settle();
    backend
      .expectOne('/api/admin/me')
      .flush('down', { status: 503, statusText: 'Unavailable' });
    await settle();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="title"]')?.textContent?.trim()).toBe(
      "Couldn't check your access",
    );

    el.querySelector<HTMLButtonElement>('[data-testid="check-again"]')?.click();
    await settle();
    backend.expectOne('/api/admin/me').flush({ ...ME, uid: OWNER.uid });
    await settle();
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('a failing "Check again" (offline) keeps the error state, no unhandled error', async () => {
    fake.restore({ ...OWNER, isOwner: false, claimsUnknown: true });
    vi.spyOn(fake, 'getIdToken').mockRejectedValue(new Error('offline'));
    const { fixture, byId, text } = await render();
    expect(text('title')).toBe("Couldn't check your access");

    byId('check-again')?.click();
    await settle();
    await fixture.whenStable();

    expect(text('title')).toBe("Couldn't check your access");
    expect(byId('check-again')?.disabled).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});
