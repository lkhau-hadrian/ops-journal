// The /approve row's anchor and a key's own page (gh#404), the same on both sides: the reader names its rows
// with these, and a Needs you line links to them. Client-safe.

/** A row's id: plan-ENTAPPS-831-r1, northstar-ENTAPPS-292-v2, ask-gh-404-q_abc. */
export const rowId = (kind: string, key: string, tail: string | number) => `${kind}-${key.replace(/[^A-Za-z0-9-]/g, "-")}-${tail}`;
/** A key's own page, with no board lookup: its plan's Workshop, or an epic's roadmap and north star (an issue's gh#404 as gh%23404). */
export const approveHref = (key: string) => `/approve/${encodeURIComponent(key)}`;
/** The row a ping is about on /approve, or null when it isn't one: a plan proposed, or a must-ask question. */
export function approveRowOf(p: { key: string; title: string; body?: string; kind: string }): string | null {
  const r = p.title.match(/^The plan for \S+ waits on you: r(\d+)/);
  if (r) return `/approve#${rowId("plan", p.key, `r${r[1]}`)}`;
  if (p.kind === "question" && /Must ask: it waits for you|must-ask question/.test(`${p.title}\n${p.body ?? ""}`)) return "/approve";
  return null;
}
