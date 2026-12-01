import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthClient } from '../../core/auth/auth-client';
import {
  authError,
  FakeAuthClient,
} from '../../core/auth/testing/fake-auth-client';
import { LoginPage } from './login-page';

describe('LoginPage', () => {
  let fake: FakeAuthClient;
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fake = new FakeAuthClient();
    fake.restore(null);
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [provideRouter([]), { provide: AuthClient, useValue: fake }],
    });
    navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
  });

  async function render(returnUrl?: string) {
    const fixture = TestBed.createComponent(LoginPage);
    if (returnUrl !== undefined) {
      fixture.componentRef.setInput('returnUrl', returnUrl);
    }
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const button = el.querySelector<HTMLButtonElement>(
      '[data-testid="google-sign-in"]',
    );
    if (!button) throw new Error('no sign-in button');
    const text = (id: string) =>
      el.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? null;
    return { fixture, button, text };
  }

  it('signs in with Google and goes to the admin area', async () => {
    const { fixture, button, text } = await render();
    expect(button.textContent).toContain('Sign in with Google');
    expect(button.disabled).toBe(false);

    button.click();
    await fixture.whenStable();

    expect(fake.calls.signIn).toBe(1);
    expect(navigate).toHaveBeenCalledWith('/');
    expect(text('sign-in-error')).toBeNull();
  });

  it('links to the privacy policy (a static page, outside the app)', async () => {
    const { fixture, text } = await render();
    const link = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="privacy-link"]',
    );
    expect(text('privacy-link')).toBe('Privacy policy');
    expect(link?.getAttribute('href')).toBe('/privacy.html');
  });

  it('returns to the page the guard came from', async () => {
    const { fixture, button } = await render('/bookings?from=2026-12-01');
    button.click();
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/bookings?from=2026-12-01');
  });

  it('ignores an off-site return url', async () => {
    const { fixture, button } = await render('//evil.example');
    button.click();
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('shows why sign-in failed and lets the user retry', async () => {
    fake.nextSignIn = authError('auth/popup-blocked');
    const { fixture, button, text } = await render();

    button.click();
    await fixture.whenStable();

    expect(text('sign-in-error')).toContain('pop-up was blocked');
    expect(navigate).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });

  it('stays quiet when the user closes the pop-up', async () => {
    fake.nextSignIn = authError('auth/popup-closed-by-user');
    const { fixture, button, text } = await render();

    button.click();
    await fixture.whenStable();

    expect(text('sign-in-error')).toBeNull();
  });

  it('says so and disables sign-in when Firebase is not configured', async () => {
    fake.configured = false;
    const { button, text } = await render();

    expect(text('not-configured')).toContain("Sign-in isn't configured");
    expect(button.disabled).toBe(true);
  });
});
