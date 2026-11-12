// PRs in flight by department (#77): every PR sits under its ticket's department, a PR that
// names no ticket under "No ticket", and one whose ticket no department claims under "No
// department". And a week's (or a month's) output, counted: the PRs merged in a window, by
// department, from the same groups the page lists, so a count always matches its rows.
// Pure and client-safe: the PRs route resolves each ticket's department, the page groups.

export const NO_TICKET = "no-ticket";
export const NO_DEPT = "no-dept";
export const GROUP_NAME: Record<string, string> = { [NO_TICKET]: "No ticket", [NO_DEPT]: "No department" };

/** A PR's group: its ticket's department, else "No department"; "No ticket" when it names none. */
export function deptOfPr(p: { ticket: string | null }, deptOfTicket: Map<string, string | null>): string {
  if (!p.ticket) return NO_TICKET;
  return deptOfTicket.get(p.ticket) ?? NO_DEPT;
}

/** Rows by department, in the departments' order (tab order), any other department after them
 *  by id, then "No department", then "No ticket". Each row lands in exactly one group. */
export function groupByDept<T extends { dept: string }>(rows: T[], order: string[]): { dept: string; rows: T[] }[] {
  const by = new Map<string, T[]>();
  for (const r of rows) (by.get(r.dept) ?? by.set(r.dept, []).get(r.dept)!).push(r);
  const rank = (d: string) => d === NO_TICKET ? 1e6 + 1 : d === NO_DEPT ? 1e6 : order.includes(d) ? order.indexOf(d) : order.length;
  return [...by.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((dept) => ({ dept, rows: by.get(dept)! }));
}

/** The PRs merged in the last `days` days, newest first. */
export function mergedIn<T extends { state: string; merged: string | null }>(prs: T[], days: number, now: number): T[] {
  const from = now - days * 86_400_000;
  return prs.filter((p) => p.state === "merged" && p.merged && Date.parse(p.merged) >= from).sort((a, b) => b.merged!.localeCompare(a.merged!));
}

/** A ticket's open PRs: its own key or a sub-task's in the PR's ticket or branch (agent/entapps-407
 *  for a 407 sub-task), the way the Flow map finds a leaf's PR. */
export function openPrsOf<T extends { state: string; ticket: string | null; branch: string }>(prs: T[], keys: string[]): T[] {
  const want = new Set(keys.map((k) => k.toUpperCase()));
  return prs.filter((p) => p.state === "open" && [p.ticket, p.branch.match(/([a-z][a-z0-9]+-\d+)/i)?.[1]?.toUpperCase()].some((k) => k && want.has(k)));
}
