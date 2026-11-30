import {
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  inject,
  Injectable,
  signal,
} from '@angular/core';

export type Theme = 'light' | 'dark';

/** Where the owner's explicit choice is kept (read early by public/theme-init.js too). */
export const THEME_STORAGE_KEY = 'admin-theme';

/** `<meta name="theme-color">` per theme (the browser chrome on phones). */
const THEME_COLORS: Record<Theme, string> = {
  light: '#ffffff',
  dark: '#09090b',
};

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

/**
 * Light or dark: the owner's saved choice, else the OS preference (followed
 * live). Applied as the `.dark` class on `<html>`, which the spartan theme
 * tokens in `styles.css` switch on. `public/theme-init.js` (loaded by
 * index.html) applies the same rule before Angular starts, so there's no
 * flash of the wrong theme.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  /** Reading `localStorage` itself throws when site data is blocked. */
  private readonly storage = (() => {
    try {
      return this.document.defaultView?.localStorage ?? null;
    } catch {
      return null;
    }
  })();
  private readonly media =
    typeof this.document.defaultView?.matchMedia === 'function'
      ? this.document.defaultView.matchMedia('(prefers-color-scheme: dark)')
      : null;

  private readonly systemDark = signal(this.media?.matches ?? false);
  private readonly saved = signal<Theme | null>(this.readSaved());

  readonly theme = computed<Theme>(
    () => this.saved() ?? (this.systemDark() ? 'dark' : 'light'),
  );

  constructor() {
    const onChange = (event: MediaQueryListEvent) =>
      this.systemDark.set(event.matches);
    this.media?.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() =>
      this.media?.removeEventListener('change', onChange),
    );

    // Another admin tab changed the theme: follow it.
    const view = this.document.defaultView;
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null)
        this.saved.set(isTheme(event.newValue) ? event.newValue : null);
    };
    view?.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() =>
      view?.removeEventListener('storage', onStorage),
    );

    effect(() => {
      const theme = this.theme();
      this.document.documentElement.classList.toggle('dark', theme === 'dark');
      for (const meta of this.document.querySelectorAll(
        'meta[name="theme-color"]',
      )) {
        meta.setAttribute('content', THEME_COLORS[theme]);
      }
    });
  }

  /** Switches to the other theme and remembers the choice. */
  toggle(): void {
    const next: Theme = this.theme() === 'dark' ? 'light' : 'dark';
    this.saved.set(next);
    try {
      this.storage?.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage blocked (private mode, policy): the choice lasts this visit.
    }
  }

  private readSaved(): Theme | null {
    try {
      const value = this.storage?.getItem(THEME_STORAGE_KEY);
      return isTheme(value) ? value : null;
    } catch {
      return null;
    }
  }
}
