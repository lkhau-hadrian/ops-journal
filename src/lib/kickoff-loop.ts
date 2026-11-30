// Onto the Workshop from the loop (gh#331, docs/task-lead-workshop.md §6): a Jira ticket running on
// the old build loop is kicked off onto a plan whose steps are its open sub-tasks. Here: what the
// loop holds, read into the kick-off payload's `loop` part, what each sub-task becomes, and the
// section of the Planner's brief it adds. Q11, settled (a) by Lannon on 29 Nov: a sub-task is done
// when it's merged on GitHub or Done in Jira; one closed without a merge is open work that starts
// from its tag. So the kick-off asks nothing: the rule decides each one. Client-safe.
import type { Item, ItemState, Loop } from "./build-loop.ts";
import type { Crew, LogLine } from "./crew.ts";
import type { CheckCtx } from "./plan.ts";

export type LoopPart = {
  branch: string;
  worktree: string;
  done: { key: string; how: string }[]; // 701: "merged · PR #174, 21 Nov"
  running: { key: string; state: ItemState; pr?: number; rounds: number }[]; // 843: pr-open, #203, 16
  tagged: { key: string; tag: string | null; because: string }[]; // 492: closed without a merge, its commits under a tag
  queued: string[]; // 839
  never: string[]; // the sub-tasks never handed to the loop
};

type Sub = { key: string; title?: string; status?: string; open: boolean };
const up = (k: string) => k.toUpperCase();
const RUNNING: ItemState[] = ["building", "in review", "changes", "pr-open"];
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "America/Los_Angeles" });

/** The tag a closed item's commits were kept under, from the loop's own log line (loop-cli freeBranch). */
export function tagOf(log: LogLine[], key: string): string | null {
  for (const e of [...log].reverse()) {
    const m = /'s commits were kept under tag (\S+?)\.?$/.exec(e.text);
    if (m && (e.subtask ? up(e.subtask) === up(key) : e.text.startsWith(`${key}'s`))) return m[1];
  }
  return null;
}

/** The loop's part of the payload: each sub-task by the rule (Q11 (a)), Jira's word first, then the loop's. */
export function loopPart(l: Loop, log: LogLine[], subs: Sub[]): LoopPart {
  const items = new Map(l.items.map((i) => [up(i.key), i]));
  const keys = [...new Set([...subs.map((s) => up(s.key)), ...items.keys()])];
  const jira = new Map(subs.map((s) => [up(s.key), s]));
  const out: LoopPart = { branch: l.branch, worktree: l.worktree, done: [], running: [], tagged: [], queued: [], never: [] };
  for (const k of keys) {
    const i: Item | undefined = items.get(k), j = jira.get(k);
    if (j && !j.open) { out.done.push({ key: k, how: `Done in Jira${i?.pr?.merged ? ` · PR #${i.pr.number} merged` : ""}` }); continue; }
    if (!i) { out.never.push(k); continue; }
    if (i.state === "merged" || i.pr?.merged) { out.done.push({ key: k, how: `merged · PR #${i.pr?.number ?? "?"}${i.pr?.merged ? `, ${day(i.pr.merged)}` : ""}` }); continue; }
    if (RUNNING.includes(i.state) && !i.legacy) { out.running.push({ key: k, state: i.state, ...(i.pr ? { pr: i.pr.number } : {}), rounds: i.rounds.length }); continue; }
    if (i.state === "queued") { out.queued.push(k); continue; }
    // Closed without a merge, or an old agent's item: not done (Q11 (a)), so open work, from its tag when one was kept.
    const tag = tagOf(log, k);
    out.tagged.push({ key: k, tag, because: `${i.state === "closed" ? "closed without a merge" : `left as ${i.state}`}${tag ? `; its commits are under ${tag}` : ""}` });
  }
  return out;
}

export type Becomes = { key: string; title: string; loop: string; jira: string; becomes: string; kind: "done" | "adopted" | "from-tag" | "set" };

/** "What each sub-task becomes" (§6.2): one row per sub-task, the table the kick-off view and `--dry` show. */
export function becomes(p: LoopPart, subs: Sub[]): Becomes[] {
  const j = new Map(subs.map((s) => [up(s.key), s]));
  const row = (key: string, loop: string, becomes: string, kind: Becomes["kind"]): Becomes => ({ key, title: j.get(key)?.title ?? "", loop, jira: j.get(key)?.status ?? "", becomes, kind });
  return [
    ...p.done.map((d) => row(d.key, d.how, "done: in no change set", "done")),
    ...p.running.map((r) => row(r.key, `${r.state}${r.pr ? `, PR #${r.pr}` : ""}, ${r.rounds} round${r.rounds === 1 ? "" : "s"}`, "a change set of its own, first: adopted as running", "adopted")),
    ...p.tagged.map((t) => row(t.key, t.because, t.tag ? "part of a change set that starts from its tag" : "part of a change set, from main", t.tag ? "from-tag" : "set")),
    ...p.queued.map((k) => row(k, "queued", "part of a change set: the plan orders it", "set")),
    ...p.never.map((k) => row(k, "never on the loop", "part of a change set", "set")),
  ];
}

/** The table as plain text, for the terminal. */
export function becomesTable(rows: Becomes[]): string {
  const w = (f: (r: Becomes) => string, h: string) => Math.max(h.length, ...rows.map((r) => f(r).length));
  const cols: [string, (r: Becomes) => string][] = [["Sub-task", (r) => r.key], ["On the loop", (r) => r.loop], ["In Jira", (r) => r.jira], ["Becomes", (r) => r.becomes]];
  const ws = cols.map(([h, f]) => w(f, h));
  const line = (xs: string[]) => xs.map((x, n) => x.padEnd(ws[n])).join("  ").trimEnd();
  return [line(cols.map(([h]) => h)), line(ws.map((n) => "-".repeat(n))), ...rows.map((r) => line(cols.map(([, f]) => f(r))))].join("\n");
}

/** The brief's section (§6.1): what the loop holds, and the instruction for each kind. */
export function loopSection(key: string, p: LoopPart): string[] {
  const L = [`From the loop: ${key} is running on the build loop (branch ${p.branch}). It comes onto this plan with nothing restarted:`, ""];
  if (p.done.length) L.push(`- Done, in no change set (merged on GitHub or Done in Jira): ${p.done.map((d) => `${d.key} (${d.how})`).join(", ")}.`);
  for (const r of p.running) L.push(`- Running: ${r.key} (${r.state}${r.pr ? `, PR #${r.pr}` : ""}, ${r.rounds} round${r.rounds === 1 ? "" : "s"}). It must be a change set of its own, first in the plan, waiting on nothing: on approve its step takes over the loop's branch, seats and PR as they are. Its Builder and Reviewer keep going while you draw.`);
  for (const t of p.tagged) L.push(`- ${t.key} was ${t.because}. It isn't done: put it in a change set${t.tag ? `, which starts from ${t.tag}, not main, so that work is kept` : ""}.`);
  if (p.queued.length) L.push(`- Queued on the loop: ${p.queued.join(", ")}. Its place in the queue is dropped: order it with the rest.`);
  if (p.never.length) L.push(`- Never on the loop: ${p.never.join(", ")}.`);
  L.push("", "Group the open ones into change sets, each with its why, ordered as your brief says.");
  return L;
}

/** What the check needs from the loop (plan.ts P-ADOPT): what's done there, and what's running and must be adopted. */
export function loopCtx(p: LoopPart): Pick<CheckCtx, "doneOnLoop" | "adopt"> {
  return { doneOnLoop: p.done.map((d) => d.key), adopt: p.running.map((r) => ({ key: r.key, ...(r.pr ? { pr: r.pr } : {}) })) };
}

/** The check's loop context for a crew: read from its loop while the plan is drafted beside it, kept on the plan once adopted. */
export function crewLoopCtx(c: Crew, subs: Sub[] | null): Pick<CheckCtx, "doneOnLoop" | "adopt"> {
  const from = c.plan?.fromLoop;
  if (!from || c.plan?.skipped) return {};
  if (c.loop) return loopCtx(loopPart(c.loop, c.log, subs ?? []));
  return from.done?.length ? { doneOnLoop: from.done } : {};
}
