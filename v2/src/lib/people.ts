// Who a ticket belongs to, as a small circle: initials on a colour that is the same person's
// everywhere on the map, so "who is tackling what" reads at a glance across every branch
// (Lannon, 29 Oct: "add little circles on them to indicate who each ticket belongs to").
// The owner is the ticket's Jira assignee. Pure and client-safe.

/** "Lannon Khau" → "LK", "Greg" → "G", "" → "". */
export function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

// Mid-tone hues that stay readable behind white initials, on the light and the dark theme.
const HUES = ["#2563eb", "#c2410c", "#047857", "#7c3aed", "#b91c1c", "#0e7490", "#a16207", "#be185d", "#4d7c0f", "#475569"];

/** The same colour for the same person, on every card and every visit. */
export function personColor(name: string): string {
  const key = name.trim().toLowerCase();
  let h = 7;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

/** A project's people, most tickets first, then by name: [{ name, n }]. Unassigned is "". */
export function peopleOf(owners: string[]): { name: string; n: number }[] {
  const c = new Map<string, number>();
  for (const o of owners) c.set(o.trim(), (c.get(o.trim()) ?? 0) + 1);
  return [...c].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || (a.name ? (b.name ? a.name.localeCompare(b.name) : -1) : 1));
}
