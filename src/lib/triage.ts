// Triage (Trailboss daemon/hooks/triage.ts, trailboss-plan §14, TP-48/50/67/91; gh#172): a seat
// that's stuck (quiet.ts quietStep), a Builder whose report says blocked, or an item sent back
// twice goes to the ticket's task lead first, never straight to Lannon. One message in its inbox
// says what the seat last did, its last screen, its last commit and the notes; the task lead
// picks one outcome with a cause (`ops agent triage`, loop-cli.ts). Lannon hears only on an
// escalate (one question with a default, ask.ts) or when the task lead hasn't triaged it in 30
// minutes. Each settled triage keeps its cause on the item, for the scoreboard (#81). Pure: client-safe.
import type { Criterion } from "./criteria.ts";

export const OUTCOMES = ["rewrite", "rerun", "split", "false-alarm", "escalate"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const CAUSES = ["budget", "environment", "sub-task", "research", "model", "outside"] as const;
export type Cause = (typeof CAUSES)[number];
/** What raised it: quiet too long, the Builder's report, or the Reviewer's second send-back. */
export type Raised = "stuck" | "blocked" | "sent-back";

/** Minutes the task lead has before Lannon hears it wasn't triaged. */
export const TRIAGE_MIN = 30;

/** An open triage on an item: raised for the task lead, not settled yet. */
export type Triage = {
  id: string;
  why: Raised;
  seat: "builder" | "reviewer"; // the seat it's about
  at: string;
  title: string; // the line Lannon would have had
  body: string;
  /** When Lannon heard of it: no triage in time, or no task lead to tell. */
  escalated?: string;
  /** A rewrite or split held for his OK, because it would drop uncommitted work. */
  held?: { at: string; outcome: Outcome; cause: Cause; why: string; files: string[] };
};
/** A settled triage, kept on the item. */
export type Triaged = { at: string; raised: Raised; outcome: Outcome; cause: Cause; why: string; into?: string[] };

/** What the task lead passes `ops agent triage`. */
export type TriageInput = { outcome: string; cause?: string; why?: string; note?: string; wording?: string; criteria?: string[]; into?: string[]; ok?: string };

export const RAISED_WORD: Record<Raised, string> = { stuck: "stuck", blocked: "blocked in its report", "sent-back": "sent back twice" };
export const CAUSE_WORD: Record<Cause, string> = { budget: "budget", environment: "environment", "sub-task": "sub-task", research: "research", model: "model", outside: "outside (waits on someone else)" };

/** Why the input is refused, or null. A missing cause is always refused. */
export function triageRefusal(x: TriageInput): string | null {
  if (!(OUTCOMES as readonly string[]).includes(x.outcome)) return `say the outcome: ${OUTCOMES.join(", ")}`;
  if (!x.cause) return `refused: every outcome needs a cause: --cause ${CAUSES.join("|")}`;
  if (!(CAUSES as readonly string[]).includes(x.cause)) return `refused: --cause "${x.cause}" isn't one of ${CAUSES.join(", ")}`;
  if (!x.why?.trim()) return 'refused: say why, in one line: --why "…"';
  if (x.outcome === "rewrite" && !x.wording?.trim() && !x.criteria?.length) return 'refused: a rewrite says what changes: --wording "<the new wording>" and/or --criterion "AC-1: <criterion>"…';
  if (x.outcome === "split" && intoOf((x.into ?? []).join("|")).length < 2) return 'refused: a split names two or more smaller sub-tasks: --into "<SUB-TASK> | <SUB-TASK>" (create them in Jira first)';
  for (const c of x.criteria ?? []) if (!criterionOf(c)) return `can't read --criterion "${c}": write it as "AC-1: <criterion>" or "DNT-1: <path or area>"`;
  return null;
}

/** "AC-1: text" or "DNT-2: text" as a criterion; null when it isn't one. */
export function criterionOf(line: string): Criterion | null {
  const m = line.trim().match(/^(AC|DNT)-(\d+)\s*:\s*(.+)$/i);
  return m ? { id: `${m[1].toUpperCase()}-${m[2]}`, kind: m[1].toUpperCase() === "AC" ? "ac" : "dnt", text: m[3].trim() } : null;
}

/** "A-7 | A-8" as keys. */
export const intoOf = (s: string | undefined) => (s ?? "").split(/[|,]/).map((k) => k.trim().toUpperCase()).filter(Boolean);

/** Whether Lannon is owed a ping now: open, not told, not held for him, 30 minutes since it was raised. */
export const triageLate = (t: Triage | undefined, at: string) => !!t && !t.escalated && !t.held && (Date.parse(at) - Date.parse(t.at)) / 60_000 >= TRIAGE_MIN;

/** The question a held rework puts to Lannon; the same words each time, so the decision log finds it. */
export const reworkQuestion = (sub: string, outcome: Outcome) => `${outcome === "split" ? "Split" : "Rewrite"} ${sub} though it drops uncommitted work in the worktree?`;

/** The task lead's inbox message: what the seat last did, its last screen and commit, the notes, and how to answer. */
export function triageText(f: { key: string; sub: string; t: Triage; last: string; commit: string | null; screen: string | null; report?: string | null; ops?: string }): string {
  const me = `${f.ops ?? "ops"} agent triage ${f.sub}`, who = f.t.seat === "reviewer" ? "Reviewer" : "Builder";
  const screen = f.screen?.split("\n").map((l) => l.trimEnd()).filter((l, i, a) => l || (i > 0 && a[i - 1])).slice(-15).join("\n").trim();
  return [
    `[From Mission Control's heartbeat · not Lannon] Triage ${f.sub} on ${f.key}: ${f.t.title}. It's ${RAISED_WORD[f.t.why]}, and it comes to you first: Lannon hasn't been told. If you haven't triaged it in ${TRIAGE_MIN} minutes, he hears that you didn't.`,
    "",
    `What the ${who} last did: ${f.last}`,
    `Its last commit: ${f.commit ?? "none on the branch yet"}`,
    `Notes: ${f.t.body}`,
    ...(f.report ? [`Its report: ${f.report}/index.html`] : []),
    "Its last screen (the tail of its window):",
    screen ? screen.split("\n").map((l) => `    ${l}`).join("\n") : "    (its window is closed, or couldn't be read)",
    "",
    "Look at it (its window, the branch, its conversation), then pick one outcome. Each needs a cause:",
    `budget, environment, sub-task, research, model, or outside (it waits on someone else).`,
    `- ${me} rewrite --cause <cause> --why "<one line>" --wording "<the new wording>" [--criterion "AC-1: …"]…   the sub-task changes; the Builder is told`,
    `- ${me} rerun --cause <cause> --why "<one line>" --note "<what the seat hears>"   the seat is woken again (or resumed) with your note`,
    `- ${me} split --cause <cause> --why "<one line>" --into "<SUB-TASK> | <SUB-TASK>"   smaller sub-tasks you made in Jira; they go first in the queue`,
    `- ${me} false-alarm --cause <cause> --why "<one line>"   it wasn't stuck (a long test, a big read): the quiet clock restarts`,
    `- ${me} escalate --cause <cause> --why "<one line>" --question "<one line>" --options "<a> | <b>" --recommend <letter> --because "<one line>" --default <letter>   only for a real decision: Lannon hears your one question`,
    `A rewrite or split that would drop uncommitted work in the worktree waits for Lannon's OK: ask him, then run it again with --ok "<his words>".`,
  ].join("\n");
}

/** A ticket's causes, counted: the scoreboard's look-back. */
export function causesOf(items: { triaged?: Triaged[] }[]): Partial<Record<Cause, number>> {
  const n: Partial<Record<Cause, number>> = {};
  for (const i of items) for (const t of i.triaged ?? []) n[t.cause] = (n[t.cause] ?? 0) + 1;
  return n;
}

/** "environment 2, sub-task 1", in the order causes are listed; "" when none. */
export const causesLine = (n: Partial<Record<Cause, number>>) => CAUSES.filter((c) => n[c]).map((c) => `${c} ${n[c]}`).join(", ");
