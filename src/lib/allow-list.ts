// The allow-list for agents' own jobs (gh#417, FLOOR-14, Lannon's D1). Permission prompts stopped task
// leads on their own work (ops inbox, closing their own windows, gh pr create) in windows nobody
// watched. This is a proposal for him, never a setting: D1's options sit on Needs you until he picks
// one, and only then do its commands count as allowed. His "Always for task leads" on a permission
// row adds one command the same way, by his click. Mission Control applies none of it: it never
// writes a permission setting and never answers a prompt without his click. Applying the accepted
// list to the seats it launches is a later change, on his word. ~/.ops/allow-list.json. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { addDecision } from "./decisions.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, now } from "./store.ts";

/** Who a seat is, as a permission row and the allow-list name it. */
export type SeatRole = "task lead" | "project manager" | "director" | "VP" | "Builder" | "Reviewer" | "Planner" | "agent";
/** An allowed command: who, the command's leading words, and where it holds, in words. */
export type AllowEntry = { role: SeatRole | "every agent"; command: string; scope: string; by: "Lannon"; at: string; from: string };
export type AllowList = { d1: { choice: number; answer: string; by: "Lannon"; at: string } | null; entries: AllowEntry[] };

type Proposed = Omit<AllowEntry, "by" | "at" | "from">;
/** D1 as the floor plan put it to him (30 Nov): the recommended answer first. Nothing in it is allowed until he picks. */
export const D1: { id: "D1"; proposed: string; question: string; because: string; options: { label: string; short: string; entries: Proposed[] }[]; recommend: number } = {
  id: "D1",
  proposed: "2026-11-30T20:14:00Z", // the floor plan, 30 Nov 12:14 PT
  question: "Which agent jobs may run without a permission prompt?",
  because: "These are each agent's own housekeeping; gh pr create stays with the PM, which opens PRs on its own judgment.",
  options: [
    { label: "ops inbox, and ops agent wake/close on its own seats", short: "Accept: inbox, wake/close own seats", entries: [
      { role: "every agent", command: "ops inbox", scope: "its own inbox" },
      { role: "task lead", command: "ops agent wake", scope: "its own seats only" },
      { role: "task lead", command: "ops agent close", scope: "its own seats only" },
    ] },
    { label: "Those, and gh pr create by task leads from their own step branch", short: "Also gh pr create from step branches", entries: [
      { role: "every agent", command: "ops inbox", scope: "its own inbox" },
      { role: "task lead", command: "ops agent wake", scope: "its own seats only" },
      { role: "task lead", command: "ops agent close", scope: "its own seats only" },
      { role: "task lead", command: "gh pr create", scope: "from its own step branch" },
    ] },
    { label: "Nothing: keep every prompt, now on Needs you", short: "Nothing: keep every prompt", entries: [] },
  ],
  recommend: 0,
};

const FILE = () => path.join(OPS_HOME, "allow-list.json");
export function readAllowList(): AllowList {
  try { const l = JSON.parse(fs.readFileSync(FILE(), "utf8")) as AllowList; return { d1: l.d1 ?? null, entries: l.entries ?? [] }; } catch { return { d1: null, entries: [] }; }
}
const locked = <T>(fn: () => T) => { fs.mkdirSync(OPS_HOME, { recursive: true }); return withLock(path.join(OPS_HOME, ".allow-list"), fn); };
const save = (l: AllowList) => writeJson(FILE(), l);

/** Words that start the command: "gh pr create --title x" starts with "gh pr create". */
const startsWith = (command: string, words: string) => command === words || command.startsWith(`${words} `);

/** The entry that allows `role` to run `command`, or null. Only what Lannon accepted counts; a proposal never does. Pure. */
export function allowedBy(list: AllowList, role: SeatRole | null, command: string | null): AllowEntry | null {
  if (!role || !command) return null;
  return list.entries.find((e) => (e.role === "every agent" || e.role === role) && startsWith(command.trim(), e.command)) ?? null;
}

/** Lannon's D1 answer: the option's commands become the accepted list (with any "Always" he clicked since). Once only. */
export function answerD1(choice: number, at = now()): { ok: true; list: AllowList } | { ok: false; error: string } {
  const opt = D1.options[choice];
  if (!opt) return { ok: false, error: `D1 has no option ${choice + 1}` };
  return locked(() => {
    const l = readAllowList();
    if (l.d1) return { ok: false, error: `D1 was answered ${l.d1.at.slice(0, 10)}: ${l.d1.answer}` };
    const add = opt.entries.filter((p) => !l.entries.some((e) => e.role === p.role && e.command === p.command)).map((p): AllowEntry => ({ ...p, by: "Lannon", at, from: "D1" }));
    const next: AllowList = { d1: { choice, answer: opt.label, by: "Lannon", at }, entries: [...l.entries, ...add] };
    save(next);
    addDecision({ ts: at, key: "gh#417", id: "D1", question: D1.question, options: D1.options.map((o) => o.label), recommend: D1.recommend, because: D1.because, choice, answer: opt.label, by: "Lannon", from: "Mission Control" });
    return { ok: true, list: next };
  });
}

/** His "Always for task leads" on a permission row: that command, for that role, from now on. */
export function allowAlways(role: SeatRole, command: string, from: string, at = now()): AllowEntry {
  return locked(() => {
    const l = readAllowList();
    const had = l.entries.find((e) => e.role === role && e.command === command);
    if (had) return had;
    const e: AllowEntry = { role, command, scope: "anywhere it runs", by: "Lannon", at, from };
    save({ ...l, entries: [...l.entries, e] });
    return e;
  });
}

/** A role in a button's words: "task leads", "Builders", "the VP". */
export const rolePlural = (r: SeatRole) => (r === "VP" ? "the VP" : r === "agent" ? "agents" : `${r}s`);
