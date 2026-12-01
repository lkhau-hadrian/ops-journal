// Work built outside the floor (gh#399, FLOOR-7): a ticket's pull requests that no Mission Control
// seat made. From 25 to 28 Nov the 292 PM built the V2 tickets with its own subagents (litt
// #197–#205), and their task-lead cards read NOT RUNNING over Jira-only progress bars. A PR is on a
// ticket when it names the ticket or one of its sub-tasks, in its title or its branch
// (agent/entapps-742-form). It's outside when no task lead or loop seat sat on the ticket when it
// opened, and no loop item recorded it. Facts from gh (prs.ts) and ~/.ops; pure, so the map's
// client and the CLI read the same words. The reads are in outside-read.ts.

/** The bit of a PR (prs.ts Pr) this reads. */
export type PrFact = { repo: string; number: number; url: string; title: string; branch: string; state: "open" | "merged" | "closed"; created: string; merged: string | null; ticket: string | null };
/** One PR on a ticket that no Mission Control seat made. */
export type OutsidePr = { repo: string; number: number; url: string; state: "open" | "merged"; created: string; merged: string | null };
/** What Mission Control knows of a ticket's seats: when the first one opened, and the PRs its loops recorded (by URL). */
export type SeatTrace = { since: string | null; prs: Set<string> };

/** The card's and the CLI's words for it. */
export const OUTSIDE_CARD = "built outside Mission Control";
export const OUTSIDE_FLOOR = "built outside the floor";

const KEY = /\b([A-Za-z][A-Za-z0-9]+-\d+)\b/g;
/** A title's own keys: "[ENTAPPS-743] …" anywhere, or one that leads it ("ENTAPPS-831: …"); a key only mentioned in passing ("(ENTAPPS-831)") isn't. */
const TITLE_KEY = /\[([A-Z][A-Z0-9]+-\d+)\]|^\s*([A-Z][A-Z0-9]+-\d+)\b/g;
/** Every Jira key a PR names: its ticket (prs.ts ticketOf), its title's own keys, and any in its branch. A v2-… branch word isn't one. */
export function keysOf(p: Pick<PrFact, "ticket" | "title" | "branch">): Set<string> {
  const out = new Set<string>(p.ticket && !p.ticket.startsWith("gh#") ? [p.ticket.toUpperCase()] : []);
  for (const m of p.title.matchAll(TITLE_KEY)) out.add((m[1] ?? m[2]).toUpperCase());
  for (const m of p.branch.matchAll(KEY)) if (!/^v\d+-/i.test(m[1])) out.add(m[1].toUpperCase());
  return out;
}

/** The PRs on a ticket (its key or a sub-task's) that no Mission Control seat made, newest first. */
export function outsidePrs(keys: string[], prs: PrFact[], seat: SeatTrace): OutsidePr[] {
  const mine = new Set(keys.map((k) => k.toUpperCase()));
  return prs
    .filter((p) => p.state !== "closed" && [...keysOf(p)].some((k) => mine.has(k)))
    .filter((p) => !seat.prs.has(p.url) && !(seat.since && p.created >= seat.since))
    .sort((a, b) => (b.merged ?? b.created).localeCompare(a.merged ?? a.created))
    .map((p) => ({ repo: p.repo, number: p.number, url: p.url, state: p.state as OutsidePr["state"], created: p.created, merged: p.merged }));
}

const prWord = (p: OutsidePr) => `PR #${p.number} ${p.state}`;
/** The card's line: "built outside Mission Control · PR #205 merged", "· 2 more" when there are others; null when there are none. */
export function outsideWord(prs: OutsidePr[], lead = OUTSIDE_CARD): string | null {
  if (!prs.length) return null;
  return `${lead} · ${prWord(prs[0])}${prs.length > 1 ? ` · ${prs.length - 1} more` : ""}`;
}
/** Every one of them, for a tooltip or a CLI line: "PR #205 merged 30 Nov, PR #201 merged 28 Nov". */
export const outsideList = (prs: OutsidePr[]) => prs.map((p) => `${prWord(p)} ${shortDay(p.merged ?? p.created)}`).join(", ");

const PT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
/** An instant's day in Pacific time, YYYY-MM-DD: "today" is Lannon's. */
export const ptDay = (iso: string | number) => PT.format(new Date(iso));
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "America/Los_Angeles" });

/** It moved outside the floor today (Pacific): one of its outside PRs opened or merged today. */
export const movedToday = (prs: OutsidePr[], at: number | string = Date.now()) => prs.some((p) => [p.created, p.merged].some((d) => d && ptDay(d) === ptDay(at)));

/** The header's tooltip: "3 task leads running in Mission Control · 8 tickets moved outside it today". */
export function floorLine(leads: number, outsideToday: number): string {
  return `${leads} task lead${leads === 1 ? "" : "s"} running in Mission Control · ${outsideToday} ticket${outsideToday === 1 ? "" : "s"} moved outside it today`;
}
