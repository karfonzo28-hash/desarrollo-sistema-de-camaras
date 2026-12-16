const THEME_STORAGE_KEY = 'sentinel_theme';
const DEFAULT_THEME = 'dark';

function normalizeTheme(value) {
  return value === 'light' || value === 'dark' ? value : DEFAULT_THEME;
}

export function getTheme() {
  try {
    return normalizeTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function applyTheme(theme, persist = true) {
  const next = normalizeTheme(theme);
  document.documentElement.dataset.theme = next;
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {}
  }
  const isDark = next === 'dark';
  const label = isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', String(!isDark));
  });
  return next;
}

export function toggleTheme() {
  const current = normalizeTheme(document.documentElement.dataset.theme || getTheme());
  return applyTheme(current === 'dark' ? 'light' : 'dark', true);
}

export function initTheme() {
  applyTheme(getTheme(), false);
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', toggleTheme);
  });
}
