// Auto mode, per ticket (gh#193, docs/ticket-workshop.md §8): once Lannon approves the plan, it runs
// to "PRs ready" without stopping for him. One gate decides each ping: through to his bell, or held
// on the ticket's Workshop. It is the table in §8.1 and nothing else, so it's tested row by row.
// Never on Mission Control's own issues (Q6): he reviews every one of their diffs himself.
//
// It never approves a plan and never merges: approval and merging have no row here, and no code
// path in auto mode has either (piece 8's tests check that). A must-ask question, a PR to merge, and
// a seat only he can unstick always reach him. Off is today's behaviour: every ping goes through.
// Client-safe.
import { isIssueKey } from "./plan.ts";

/** The switch on the crew file: who turned it on or off, when, and his words (also a decision-log line). */
export type AutoMode = { on: boolean; at: string; by: string; words: string };

/** Every ping a planned ticket raises, by what it's about (§8.1's rows). */
export const PING_CASES = [
  "plan", // a plan waits on his approval
  "plan-waited", // …and has waited a day
  "question", // a seat's question that has a default (#171)
  "question-waited", // …raised again after a day
  "must-ask", // a --must-ask question, or rework that would drop uncommitted work (#172)
  "must-ask-waited",
  "escalate", // the task lead's triage escalated, with a question that has a default
  "stuck", // a seat is stuck: it went to the task lead for triage
  "triage-late", // the task lead hasn't triaged in 30 minutes
  "complete", // a step's report is ready
  "window", // a seat's window closed; it wakes on the next command
  "merge", // a PR is open and ready to merge
  "merge-waited",
  "dialog", // a login or a permission dialog only he can clear
  "stall", // nothing moved on the ticket for STALL_H hours
] as const;
export type PingCase = (typeof PING_CASES)[number];

/** What auto mode holds back from his bell; everything else goes through, on or off. */
const HELD: ReadonlySet<PingCase> = new Set<PingCase>(["question", "question-waited", "escalate", "stuck", "triage-late", "complete", "window"]);

/** Hours with nothing moving, under auto mode, before he hears once that it stalled. */
export const STALL_H = 3;

/** Whether a ticket may have auto mode at all: never a Mission Control issue's plan (gh#<n>). */
export const autoAllowed = (key: string) => !isIssueKey(key);

/** Auto mode applies only where it's allowed, to a plan he has approved, while the switch is on. */
export const autoOn = (c: { key: string; auto?: AutoMode }, plan: { status: string } | null) => autoAllowed(c.key) && !!c.auto?.on && plan?.status === "approved";

/** The gate: "ping" rings his bell as today; "workshop" holds it on the ticket's Workshop list instead. */
export const autoGate = (c: { key: string; auto?: AutoMode }, plan: { status: string } | null, ping: PingCase): "ping" | "workshop" => (autoOn(c, plan) && HELD.has(ping) ? "workshop" : "ping");

/** The stall ping is due: auto mode is on, nothing moved for STALL_H hours, and it hasn't been sent for this quiet. */
export function stallDue(on: boolean, lastMove: string, at: string, sent?: string): boolean {
  if (!on) return false;
  if (sent && Date.parse(sent) >= Date.parse(lastMove)) return false;
  return Date.parse(at) - Date.parse(lastMove) >= STALL_H * 3_600_000;
}

/** The words a PR opened under auto mode carries as its --because: his switch, not a new word from him. */
export const autoWords = (a: AutoMode) => `Auto mode, switched on by ${a.by} at ${new Date(a.at).toLocaleTimeString("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hour12: false })} PT (decision log): "${a.words.slice(0, 120)}"`;
