import { TestBed } from '@angular/core/testing';
import { settle } from '../auth/testing/settle';
import { click, one } from '../testing/dom';
import { THEME_STORAGE_KEY, ThemeService } from './theme.service';
import { ThemeToggle } from './theme-toggle';

/** A controllable `(prefers-color-scheme: dark)` media query. */
class FakeMediaQuery {
  private listeners: ((event: MediaQueryListEvent) => void)[] = [];
  constructor(public matches: boolean) {}
  addEventListener(_: 'change', listener: (e: MediaQueryListEvent) => void) {
    this.listeners.push(listener);
  }
  removeEventListener(_: 'change', listener: (e: MediaQueryListEvent) => void) {
    this.listeners = this.listeners.filter((l) => l !== listener);
  }
  /** The OS switches its colour scheme. */
  change(matches: boolean) {
    this.matches = matches;
    for (const l of this.listeners)
      l({ matches } as unknown as MediaQueryListEvent);
  }
  get listenerCount() {
    return this.listeners.length;
  }
}

/** jsdom here has no Web Storage: a minimal in-memory one. */
class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  clear() {
    this.items.clear();
  }
}

describe('ThemeService', () => {
  let localStorage: MemoryStorage;
  let media: FakeMediaQuery;
  const html = document.documentElement;
  const isDark = () => html.classList.contains('dark');

  function useSystem(dark: boolean) {
    media = new FakeMediaQuery(dark);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: () => media,
    });
  }

  async function start(): Promise<ThemeService> {
    const theme = TestBed.inject(ThemeService);
    await settle(1);
    return theme;
  }

  beforeEach(() => {
    localStorage = new MemoryStorage();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: localStorage,
    });
    html.classList.remove('dark');
    useSystem(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as { localStorage?: unknown }).localStorage;
    html.classList.remove('dark');
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it('follows the OS preference while nothing is saved, live', async () => {
    useSystem(true);
    const theme = await start();
    expect(theme.theme()).toBe('dark');
    expect(isDark()).toBe(true);

    media.change(false);
    await settle(1);
    expect(theme.theme()).toBe('light');
    expect(isDark()).toBe(false);
  });

  it("toggles, saves the owner's choice and keeps it over the OS", async () => {
    const theme = await start();
    expect(isDark()).toBe(false);

    theme.toggle();
    await settle(1);
    expect(isDark()).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    media.change(false); // the OS says light: the saved choice wins
    await settle(1);
    expect(isDark()).toBe(true);

    theme.toggle();
    await settle(1);
    expect(isDark()).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('starts from a saved choice and ignores junk in storage', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect((await start()).theme()).toBe('dark');

    TestBed.resetTestingModule();
    localStorage.setItem(THEME_STORAGE_KEY, 'purple');
    useSystem(true);
    expect((await start()).theme()).toBe('dark');
    useSystem(false);
    TestBed.resetTestingModule();
    expect((await start()).theme()).toBe('light');
  });

  it('follows a theme change made in another tab', async () => {
    const theme = await start();
    window.dispatchEvent(
      new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }),
    );
    await settle(1);
    expect(theme.theme()).toBe('dark');
    expect(isDark()).toBe(true);

    // Cleared there (key null): back to the OS preference.
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    await settle(1);
    expect(theme.theme()).toBe('light');
  });

  it('sets the browser theme color to match', async () => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
    try {
      const theme = await start();
      expect(meta.content).toBe('#ffffff');
      theme.toggle();
      await settle(1);
      expect(meta.content).toBe('#09090b');
    } finally {
      meta.remove();
    }
  });

  it('still toggles when storage is blocked', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const theme = await start();
    theme.toggle();
    await settle(1);
    expect(theme.theme()).toBe('dark');
  });

  it('starts (light, nothing saved) when reading localStorage throws', async () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    const theme = await start();
    expect(theme.theme()).toBe('light');
    theme.toggle();
    await settle(1);
    expect(isDark()).toBe(true);
  });

  it('works without matchMedia (light)', async () => {
    delete (window as { matchMedia?: unknown }).matchMedia;
    expect((await start()).theme()).toBe('light');
  });

  it('stops listening to the OS when destroyed', async () => {
    await start();
    expect(media.listenerCount).toBe(1);
    TestBed.resetTestingModule();
    expect(media.listenerCount).toBe(0);
  });

  it('the toggle button reflects and switches the theme (aria-pressed)', async () => {
    const fixture = TestBed.createComponent(ThemeToggle);
    await fixture.whenStable();
    const button = one('[data-testid="theme-toggle"]', fixture.nativeElement);
    expect(button?.getAttribute('aria-pressed')).toBe('false');
    expect(button?.textContent?.trim()).toBe('Dark theme');

    await click(button);
    await fixture.whenStable();
    expect(button?.getAttribute('aria-pressed')).toBe('true');
    expect(isDark()).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });
});
