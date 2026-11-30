import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthClient } from '../../core/auth/auth-client';
import { AuthService } from '../../core/auth/auth.service';
import {
  FakeAuthClient,
  OWNER,
} from '../../core/auth/testing/fake-auth-client';
import { AdminShell } from './admin-shell';

describe('AdminShell', () => {
  let fake: FakeAuthClient;

  beforeEach(() => {
    fake = new FakeAuthClient();
    fake.restore(OWNER);
    TestBed.configureTestingModule({
      imports: [AdminShell],
      providers: [provideRouter([]), { provide: AuthClient, useValue: fake }],
    });
  });

  it("shows the owner's account and signs out to /login", async () => {
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    const fixture = TestBed.createComponent(AdminShell);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(
      el.querySelector('[data-testid="account"]')?.textContent?.trim(),
    ).toBe('owner@example.com');
    expect(el.querySelector('router-outlet')).not.toBeNull();

    el.querySelector<HTMLButtonElement>('[data-testid="sign-out"]')?.click();
    await fixture.whenStable();

    expect(fake.calls.signOut).toBe(1);
    expect(TestBed.inject(AuthService).status()).toBe('signed-out');
    expect(navigate).toHaveBeenCalledWith('/login');
  });
});
