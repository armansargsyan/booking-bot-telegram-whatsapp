import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthClient } from '../../core/auth/auth-client';
import { AuthService } from '../../core/auth/auth.service';
import {
  FakeAuthClient,
  OWNER,
  STRANGER,
} from '../../core/auth/testing/fake-auth-client';
import { settle } from '../../core/auth/testing/settle';
import { AdminShell } from './admin-shell';

describe('AdminShell', () => {
  let fake: FakeAuthClient;

  /** Answers the shell's access check as the api would for the owner. */
  async function grantAccess(): Promise<void> {
    await settle();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/admin/me')
      .flush({ uid: OWNER.uid, email: OWNER.email, businessId: 'fade-and-co' });
    await settle();
  }

  beforeEach(() => {
    fake = new FakeAuthClient();
    fake.restore(OWNER);
    TestBed.configureTestingModule({
      imports: [AdminShell],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthClient, useValue: fake },
      ],
    });
  });

  it("shows the owner's account and signs out to /login", async () => {
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    const fixture = TestBed.createComponent(AdminShell);
    await grantAccess();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(
      el.querySelector('[data-testid="account"]')?.textContent?.trim(),
    ).toBe('owner@example.com');
    expect(el.querySelector('router-outlet')).not.toBeNull();
    const nav = el.querySelector('nav[aria-label="Admin sections"]');
    expect(
      Array.from(nav?.querySelectorAll('a') ?? []).map((a) => [
        a.textContent?.trim(),
        a.getAttribute('href'),
      ]),
    ).toEqual([
      ['Bookings', '/bookings'],
      ['Services', '/services'],
      ['Staff', '/staff'],
      ['Days off', '/days-off'],
      ['Stats', '/stats'],
    ]);

    el.querySelector<HTMLButtonElement>('[data-testid="sign-out"]')?.click();
    await fixture.whenStable();

    expect(fake.calls.signOut).toBe(1);
    expect(TestBed.inject(AuthService).status()).toBe('signed-out');
    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('leaves the admin area when the session ends outside a navigation', async () => {
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    TestBed.createComponent(AdminShell);
    await grantAccess();
    expect(navigate).not.toHaveBeenCalled();

    fake.emit(null); // signed out in another tab, or the token was revoked
    await settle();
    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('goes to /no-access when the owner role is gone', async () => {
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    TestBed.createComponent(AdminShell);
    await settle();
    fake.emit({ ...STRANGER, uid: OWNER.uid });
    await settle();
    expect(navigate).toHaveBeenCalledWith('/no-access');
  });

  it('a failed sign-out still clears the local session', async () => {
    vi.spyOn(fake, 'signOut').mockRejectedValue(new Error('network'));
    await expect(TestBed.inject(AuthService).signOut()).rejects.toThrow();
    expect(TestBed.inject(AuthService).status()).toBe('signed-out');
  });
});
