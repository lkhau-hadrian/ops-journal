export type ThemeChoice = 'system' | 'light' | 'dark';

const KEY = 'pm-theme';

export function loadTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    // Storage can be blocked (private window); fall back to the OS setting.
  }
  return 'system';
}

/** "system" removes the attribute so the stylesheet's prefers-color-scheme rule applies. */
export function applyTheme(choice: ThemeChoice, root: HTMLElement = document.documentElement): void {
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // Not persisting is fine; the choice still applies for this visit.
  }
}

export type ScaleChoice = 'week' | 'day';

const SCALE_KEY = 'pm-scale';

export function loadScale(): ScaleChoice {
  try {
    return localStorage.getItem(SCALE_KEY) === 'week' ? 'week' : 'day';
  } catch {
    return 'day';
  }
}

export function saveScale(scale: ScaleChoice): void {
  try {
    localStorage.setItem(SCALE_KEY, scale);
  } catch {
    // Not persisting is fine.
  }
}
