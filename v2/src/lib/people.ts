// Who a ticket belongs to, as a small circle: initials on a colour that is the same person's
// everywhere on the map, so "who is tackling what" reads at a glance across every branch
// (Lannon, 29 Oct: "add little circles on them to indicate who each ticket belongs to").
// The owner is the ticket's Jira assignee. Pure and client-safe.

/** "Lannon Khau" → "LK", "Greg" → "G", "" → "". */
export function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

// Eight hues far apart, readable behind white initials on the light and the dark theme, and
// none of them a department's colour (purple, green, yellow, teal, orange, blue, cyan, indigo).
const HUES = ["#1d4ed8", "#b45309", "#be123c", "#15803d", "#6d28d9", "#0f766e", "#a21caf", "#475569"];

const hashOf = (key: string) => { let h = 7; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };

/**
 * Everyone's colour, for one map: the people with the most tickets pick first, each the first
 * hue nobody has yet, so no two people share a colour until there are more than eight. The
 * order is the board's, so it holds from one visit to the next while the owners don't change.
 */
export function colorsFor(owners: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<number>();
  for (const { name } of peopleOf(owners.filter((o) => o.trim()))) {
    const key = name.trim().toLowerCase();
    if (out.has(key)) continue;
    let i = hashOf(key) % HUES.length;
    for (let tries = 0; taken.has(i) && tries < HUES.length; tries++) i = (i + 1) % HUES.length;
    taken.add(i);
    out.set(key, HUES[i]);
  }
  return out;
}

/** A person's colour: from the map's assignment when there is one, else from their name alone. */
export function personColor(name: string, colors?: Map<string, string>): string {
  const key = name.trim().toLowerCase();
  return colors?.get(key) ?? HUES[hashOf(key) % HUES.length];
}

/** A project's people, most tickets first, then by name: [{ name, n }]. Unassigned is "". */
export function peopleOf(owners: string[]): { name: string; n: number }[] {
  const c = new Map<string, number>();
  for (const o of owners) c.set(o.trim(), (c.get(o.trim()) ?? 0) + 1);
  return [...c].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || (a.name ? (b.name ? a.name.localeCompare(b.name) : -1) : 1));
}
