// The retro scoreboard (Trailboss's `lib/scoreboard.ts`, #81): per ticket, a row for each item
// that went through the loop, from facts already kept. Nothing here is measured anew and no
// model writes a number:
//
//   review rounds   the Reviewer's send-backs (Item.rounds), and Lannon's `changes-requested`
//                   label on the PR (#79), counted apart
//   CI cycles       distinct head commits on the PR whose checks failed (gh)
//   lines           net lines against the 600 budget, generated files left out (prs.ts sizeOf)
//   hours           building (started → the builder's first "finished"), in review (→ the
//                   Reviewer's first approval: ready), waiting on Lannon (ready → merged); to
//                   ready and to merge from the start. Ready is the approval, not the PR
//                   opening, because the PR opens only on Lannon's word: that wait is his.
//   triage causes   the cause the task lead gave each triage it settled (triage.ts, gh#172)
//
// Unknown is not zero: a number that wasn't measured is null and shows as "–" (Trailboss's 0
// sometimes meant "not observed"). Over budget is shown, never enforced: when Trailboss blocked
// on it, 13 agents stopped with finished, green work and no PR. The "more than 2 rounds" flag
// only shows; the second send-back already goes to the task lead for triage (loop-cli.ts review).
// Client-safe: no node imports. The PRs board imports it.
import type { Item, Loop } from "./build-loop.ts";
import type { History, Size } from "./prs.ts";
import { causesLine, causesOf, type Cause } from "./triage.ts";

export const MAX_ROUNDS = 2;
export type Flag = "rounds" | "over" | "reworked";
export const FLAG_LABEL: Record<Flag, string> = { rounds: "more than 2 rounds", over: "over budget", reworked: "reworked" };

export type Row = {
  key: string;
  state: Item["state"];
  pr: { number: number; url: string } | null;
  /** The Reviewer's send-backs. */
  sentBack: number;
  /** Lannon's `changes-requested` rounds on the PR; null when not measured. */
  yours: number | null;
  /** Head commits whose checks failed; null when no head had checks, or the PR wasn't read. */
  ci: number | null;
  size: Size | null;
  hours: { building: number | null; review: number | null; lannon: number | null; ready: number | null; merge: number | null };
  flags: Flag[];
  /** The causes of the triages settled on it, oldest first. */
  causes: Cause[];
};

export type Score = {
  key: string;
  rows: Row[];
  merged: number;
  sentBack: number;
  yours: number | null;
  ci: number | null;
  over: number;
  /** Median hours from start to merge over the merged items; null when none merged. */
  medianMerge: number | null;
  flags: Flag[];
  /** Triages settled on the ticket, counted by cause. */
  causes: Partial<Record<Cause, number>>;
};

/** Hours between two times, to a tenth; null when either is unknown. */
export function hoursBetween(from?: string | null, to?: string | null): number | null {
  const a = from ? Date.parse(from) : NaN, b = to ? Date.parse(to) : NaN;
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round(Math.max(0, b - a) / 360_000) / 10 : null;
}

/** When the builder first said it was done with an item, from the crew log (loop and old path alike). */
export function firstDone(log: { ts: string; text: string }[], key: string): string | null {
  const said = new RegExp(`\\bfinished ${key}\\b`);
  return log.find((l) => said.test(l.text))?.ts ?? null;
}

/** One item's row: its rounds from the loop, its PR's facts from gh (null when not read yet). */
export function rowOf(i: Item, h: History | null, doneAt: string | null): Row {
  const sentBack = i.rounds.filter((r) => r.verdict === "changes").length;
  const checked = h?.heads.filter((x) => x.ci === "success" || x.ci === "failure") ?? [];
  const ci = checked.length ? checked.filter((x) => x.ci === "failure").length : null;
  const opened = h?.created ?? null, merged = h?.merged ?? i.pr?.merged ?? null;
  const ready = i.rounds.find((r) => r.verdict === "approved")?.at ?? opened;
  // Rework: a new head on the PR after it opened (Lannon's notes or red checks being fixed).
  // The loop pushes before it opens the PR, so the opening head never counts.
  const reworked = !!opened && !!h?.heads.some((x) => Date.parse(x.at) > Date.parse(opened) + 60_000);
  const yours = h?.labelled ?? null;
  const flags: Flag[] = [];
  if (sentBack + (yours ?? 0) > MAX_ROUNDS) flags.push("rounds");
  if (h?.size.over) flags.push("over");
  if (reworked) flags.push("reworked");
  return {
    // GitHub's word on merged wins: an old-path item folds in as pr-open until the watcher settles it.
    key: i.key, state: merged && i.state === "pr-open" ? "merged" : i.state, pr: i.pr ? { number: i.pr.number, url: i.pr.url } : null, sentBack, yours, ci, size: h?.size ?? null,
    hours: {
      building: hoursBetween(i.started, doneAt), review: hoursBetween(doneAt, ready), lannon: hoursBetween(ready, merged),
      ready: hoursBetween(i.started, ready), merge: hoursBetween(i.started, merged),
    },
    flags,
    causes: (i.triaged ?? []).map((t) => t.cause),
  };
}

const sum = (xs: (number | null)[]) => (xs.some((x) => x !== null) ? xs.reduce<number>((n, x) => n + (x ?? 0), 0) : null);
function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 10) / 10;
}

/** A ticket's scoreboard: every item that started (queued ones haven't), in loop order. */
export function scoreOf(key: string, l: Loop, log: { ts: string; text: string }[], history: (url: string) => History | null): Score {
  const rows = l.items.filter((i) => i.state !== "queued").map((i) => rowOf(i, i.pr ? history(i.pr.url) : null, firstDone(log, i.key)));
  return {
    key, rows,
    merged: rows.filter((r) => r.state === "merged").length,
    sentBack: rows.reduce((n, r) => n + r.sentBack, 0),
    yours: sum(rows.map((r) => r.yours)),
    ci: sum(rows.map((r) => r.ci)),
    over: rows.filter((r) => r.flags.includes("over")).length,
    medianMerge: median(rows.map((r) => r.hours.merge).filter((h): h is number => h !== null)),
    flags: (["rounds", "over", "reworked"] as Flag[]).filter((f) => rows.some((r) => r.flags.includes(f))),
    causes: causesOf(l.items),
  };
}

// ── words ─────────────────────────────────────────────────────────────────────

/** A number, or "–" when it wasn't measured. */
export const n = (x: number | null | undefined) => (x === null || x === undefined ? "–" : String(x));
/** Hours as "0.6h", "41h", "3.2d"; "–" when unknown. */
export const hrs = (h: number | null) => (h === null ? "–" : h < 10 ? `${h}h` : h < 72 ? `${Math.round(h)}h` : `${Math.round(h / 2.4) / 10}d`);
const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;

/** The ticket in one line: the PRs page's row and the CLI's first line. */
export function line(s: Score): string {
  const parts = [
    `${plural(s.rows.length, "item")}, ${s.merged} merged`,
    `${plural(s.sentBack, "send-back")} by the Reviewer${s.yours === null ? "" : `, ${s.yours} by you`}`,
    `${n(s.ci)} CI cycle${s.ci === 1 ? "" : "s"}`,
    `${s.over} over budget`,
    `${hrs(s.medianMerge)} median to merge`,
    ...(causesLine(s.causes) ? [`triaged: ${causesLine(s.causes)}`] : []),
  ];
  return parts.join(" · ");
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The Scoreboard section for a ticket's completion report, in the change-digest framework's
 *  classes (.section, .cases, .chip), pasted as is: the numbers are Mission Control's. */
export function sectionHtml(s: Score): string {
  const size = (z: Size | null) => (z ? `+${z.add} −${z.del}` : "–");
  const chips = (fs: Flag[]) => fs.map((f) => `<span class="chip ${f === "reworked" ? "warn" : "bad"}">${FLAG_LABEL[f]}</span>`).join(" ");
  const rows = s.rows.map((r) => `<tr><td>${r.pr ? `<a href="${esc(r.pr.url)}">${esc(r.key)}</a> · #${r.pr.number}` : esc(r.key)}</td><td>${esc(r.state)}</td><td>${r.sentBack} · ${n(r.yours)}</td><td>${n(r.ci)}</td><td>${size(r.size)}</td><td>${hrs(r.hours.building)} · ${hrs(r.hours.review)} · ${hrs(r.hours.lannon)}</td><td>${hrs(r.hours.ready)}</td><td>${hrs(r.hours.merge)}</td><td>${chips(r.flags)}</td><td>${r.causes.length ? esc(r.causes.join(", ")) : "–"}</td></tr>`).join("\n        ");
  return `<section class="section" id="scoreboard">
    <header>
      <p class="eyebrow">Scoreboard</p>
      <h2>How the work went</h2>
      <p>${esc(line(s))}. From the build loop's records and GitHub; “–” means not measured, not zero. Budget is 600 net lines each way, generated files left out.</p>
    </header>
    <div class="table-scroll">
      <table class="cases">
        <thead><tr><th>Item</th><th>State</th><th>Rounds (Reviewer · you)</th><th>CI cycles</th><th>Lines</th><th>Build · review · you</th><th>To ready</th><th>To merge</th><th>Flags</th><th>Triage causes</th></tr></thead>
        <tbody>
        ${rows}
        </tbody>
      </table>
    </div>
  </section>`;
}
