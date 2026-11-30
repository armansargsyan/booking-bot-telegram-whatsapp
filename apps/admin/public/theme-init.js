// Apply the theme before the app starts (no flash): the owner's saved choice,
// else the OS preference. ThemeService takes over from here (same storage
// key). A file rather than an inline <script>, so the Content-Security-Policy
// (firebase.json) needs no 'unsafe-inline' or hash for scripts.
(() => {
  let saved = null;
  try {
    saved = localStorage.getItem('admin-theme');
  } catch {
    // Site data blocked: follow the OS preference.
  }
  const dark =
    saved === 'dark' ||
    (saved !== 'light' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute('content', dark ? '#09090b' : '#ffffff');
  }
})();
