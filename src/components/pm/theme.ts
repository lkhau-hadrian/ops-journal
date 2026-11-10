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
const GROUP_KEY = 'pm-group';

/** What the timeline's rows are grouped by: projects (Jira epics) or the roadmap themes. */
export type GroupChoice = 'epic' | 'theme';

export function loadGroup(): GroupChoice | null {
  try {
    const v = localStorage.getItem(GROUP_KEY);
    return v === 'epic' || v === 'theme' ? v : null;
  } catch {
    return null;
  }
}

export function saveGroup(g: GroupChoice): void {
  try {
    localStorage.setItem(GROUP_KEY, g);
  } catch {
    // Not persisting is fine.
  }
}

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
