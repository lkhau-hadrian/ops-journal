import { afterEach, describe, expect, it } from './expect.ts';
import { applyTheme, loadScale, loadTheme, saveScale } from '../theme.ts';

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  document: { documentElement: { attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; }, removeAttribute(k: string) { delete this.attrs[k]; } } },
});
const attrs = () => (document.documentElement as unknown as { attrs: Record<string, string> }).attrs;

describe('theme', () => {
  afterEach(() => store.clear());

  it('defaults to following the system', () => {
    expect(loadTheme()).toBe('system');
  });

  it('pins light or dark and remembers it', () => {
    applyTheme('dark');
    expect(attrs()['data-theme']).toBe('dark');
    expect(loadTheme()).toBe('dark');
  });

  it('opens on the day view, and remembers a switch to weeks', () => {
    expect(loadScale()).toBe('day');
    saveScale('week');
    expect(loadScale()).toBe('week');
  });

  it('system clears the override', () => {
    applyTheme('light');
    applyTheme('system');
    expect(attrs()['data-theme']).toBeUndefined();
    expect(loadTheme()).toBe('system');
  });
});
