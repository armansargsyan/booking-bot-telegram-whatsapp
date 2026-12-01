import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { Component } from '@angular/core';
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
import { click, one, text } from '../../core/testing/dom';
import { AdminShell } from './admin-shell';

@Component({ template: '<h1>Page</h1>' })
class Page {}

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
        provideRouter([
          { path: 'bookings', component: Page },
          { path: 'stats', component: Page },
        ]),
        provideHttpClient(),
        { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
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
    // The logo is decorative: brand links are still named "Fade & Co Admin".
    const brands = Array.from(el.querySelectorAll('a[href="/"]'));
    expect(brands.length).toBeGreaterThan(0);
    for (const brand of brands) {
      expect(brand.textContent?.trim()).toBe('Fade & Co Admin');
      expect(brand.querySelector('app-logo')?.getAttribute('aria-hidden')).toBe(
        'true',
      );
    }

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

  describe('phone menu, skip link and current page', () => {
    const sheet = () => one('[data-testid="menu-sheet"]');

    async function render() {
      const fixture = TestBed.createComponent(AdminShell);
      await grantAccess();
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      return {
        fixture,
        el,
        menuButton: one('[data-testid="menu-button"]', el),
      };
    }

    afterEach(() => document.querySelector('.cdk-overlay-container')?.remove());

    it('opens the nav in a sheet and closes it when a section is chosen', async () => {
      const { menuButton } = await render();
      expect(menuButton?.getAttribute('aria-label')).toBe('Open menu');
      expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
      expect(sheet()).toBeNull();

      await click(menuButton);
      expect(sheet()).not.toBeNull();
      expect(menuButton?.getAttribute('aria-expanded')).toBe('true');
      expect(sheet()?.closest('[role="dialog"]')).not.toBeNull();
      // The menu's title (its accessible name) ignores the decorative logo.
      const title = document.querySelector('[hlmSheetTitle]');
      expect(title?.textContent?.trim()).toBe('Fade & Co Admin');
      expect(
        title?.querySelector('app-logo')?.getAttribute('aria-hidden'),
      ).toBe('true');
      expect(text(one('[data-testid="account"]', sheet() ?? undefined))).toBe(
        'owner@example.com',
      );

      await click(one('[data-testid="nav-stats"]', sheet() ?? undefined));
      await settle();

      expect(TestBed.inject(Router).url).toBe('/stats');
      expect(sheet()).toBeNull();
      expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
    });

    it('closes on any navigation (back / forward too)', async () => {
      const { menuButton } = await render();
      await click(menuButton);
      expect(sheet()).not.toBeNull();

      await TestBed.inject(Router).navigateByUrl('/bookings');
      await settle();
      expect(sheet()).toBeNull();
    });

    it('closes with its close button and gives focus back', async () => {
      const { menuButton } = await render();
      menuButton?.focus();
      await click(menuButton);
      const close = one(
        'button[data-slot="sheet-close"]',
        sheet() ?? undefined,
      );
      expect(text(close)).toBe('Close menu');

      await click(close);
      await settle();
      expect(sheet()).toBeNull();
      expect(document.activeElement).toBe(menuButton); // focus restored
    });

    it('traps focus inside and closes with Escape', async () => {
      const { menuButton } = await render();
      menuButton?.focus();
      await click(menuButton);
      // A CDK focus trap wraps the sheet (jsdom has no layout, so moving
      // focus to the first tabbable is checked in the browser instead).
      expect(one('.cdk-focus-trap-anchor')).not.toBeNull();

      sheet()?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await settle();
      expect(sheet()).toBeNull();
      expect(document.activeElement).toBe(menuButton);
    });

    it('signs out from the sheet', async () => {
      vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      const { menuButton } = await render();
      await click(menuButton);

      await click(one('[data-testid="sign-out"]', sheet() ?? undefined));
      await settle();

      expect(fake.calls.signOut).toBe(1);
      expect(sheet()).toBeNull();
    });

    it('closes when the window widens to the desktop layout', async () => {
      let onChange: ((e: MediaQueryListEvent) => void) | undefined;
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (query: string) => ({
          matches: false,
          media: query,
          addEventListener: (
            _: string,
            l: (e: MediaQueryListEvent) => void,
          ) => {
            // The theme listens too (prefers-color-scheme): keep the width one.
            if (query.includes('min-width')) onChange = l;
          },
          removeEventListener: () => undefined,
        }),
      });
      try {
        const { menuButton } = await render();
        await click(menuButton);
        expect(sheet()).not.toBeNull();

        onChange?.({ matches: true } as MediaQueryListEvent);
        await settle();
        expect(sheet()).toBeNull();
      } finally {
        delete (window as { matchMedia?: unknown }).matchMedia;
      }
    });

    it('marks the current section with aria-current', async () => {
      const { el } = await render();
      await TestBed.inject(Router).navigateByUrl('/stats');
      await settle();

      const current = Array.from(
        el.querySelectorAll('[data-testid="sidebar"] a[aria-current="page"]'),
      ).map((a) => text(a));
      expect(current).toEqual(['Stats']);
    });

    it('the skip link moves focus to <main> without changing the URL', async () => {
      const { el } = await render();
      const skip = one('[data-testid="skip-link"]', el);
      expect(el.firstElementChild).toBe(skip); // the first tab stop
      expect(text(skip)).toBe('Skip to main content');
      const urlBefore = TestBed.inject(Router).url;

      await click(skip);

      const main = one('main', el);
      expect(main?.id).toBe('main');
      expect(document.activeElement).toBe(main);
      expect(TestBed.inject(Router).url).toBe(urlBefore);
    });
  });
});
