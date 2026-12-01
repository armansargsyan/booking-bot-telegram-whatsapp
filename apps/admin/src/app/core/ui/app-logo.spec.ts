import { TestBed } from '@angular/core/testing';
import { AppLogo } from './app-logo';

describe('AppLogo', () => {
  it('is a decorative mark drawn only with theme colour tokens', async () => {
    const fixture = TestBed.createComponent(AppLogo);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('aria-hidden')).toBe('true');
    // No built-in size: every use sets its own.
    expect(host.className).not.toMatch(/\bsize-/);

    const shapes = Array.from(host.querySelectorAll('rect, path'));
    expect(shapes.map((s) => s.getAttribute('class'))).toEqual([
      'fill-primary',
      'fill-primary-foreground',
      'stroke-primary',
    ]);
    // Colours come only from those classes, so light and dark themes work.
    for (const el of [host.querySelector('svg'), ...shapes]) {
      for (const attr of ['fill', 'stroke']) {
        const value = el?.getAttribute(attr);
        expect(value === null || value === 'none', `${attr}=${value}`).toBe(
          true,
        );
      }
    }
  });
});
