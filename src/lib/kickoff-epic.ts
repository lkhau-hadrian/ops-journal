// `ops kickoff --epic <EPIC>` (gh#347): on Lannon's word, the PM kicks off its epic's ready tickets.
// In the roadmap's order (else the board's), each open ticket on it that has no plan, waits on no open
// ticket (the roadmap's `after`, or Jira's blocked-by) and has a task lead gets exactly what
// `ops kickoff <KEY>` does. At most KICKOFF_AT_ONCE plans are drawn at once: the rest are next, and
// wait for one of those plans to be approved. The world is passed in, so the tests run with no
// Planner and no Jira; ops.ts wires the real one.
import type { Crew } from "./crew.ts";
import { planKeyOf, type Plan } from "./plan.ts";
import type { Roadmap } from "./roadmap.ts";

/** Plans drawn at once in one epic: a Planner drawing, or a plan waiting on his approval. */
export const KICKOFF_AT_ONCE = 3;
export const ON_THE_LOOP = "on the loop: moves over with #331";

/** A ticket under the epic as the board has it, in the board's order. */
export type EpicRow = { key: string; statusCategory: string; blockedBy?: string[] };

export type EpicKickoffIo = {
  /** The epic's tickets on its board, in the board's order; epics themselves left out. */
  rows: () => EpicRow[];
  roadmap: () => Roadmap | null;
  crew: (key: string) => Crew;
  plan: (key: string) => Plan | null;
  /** Whether the ticket has a task lead (its window opened at least once). */
  hasLead: (key: string) => boolean;
  /** Exactly `ops kickoff <KEY>`: its result, or a throw with the reason it refused. */
  kick: (key: string) => Promise<Record<string, unknown>>;
};

export type Why = { key: string; why: string };
export type LineUp = { order: string; ready: Why[]; skipped: Why[]; drawing: Why[] };
export type EpicKickoff = LineUp & { epic: string; dry: boolean; started: (Why & Record<string, unknown>)[]; next: Why[]; failed: Why[] };

/** Why a ticket already has a plan (or needs none), or null when it has none yet. */
function planned(c: Crew, p: Plan | null): string | null {
  if (c.plan?.skipped) return "needs no plan: Lannon skipped it";
  if (p?.status === "approved") return `has a plan: r${p.revision} is approved`;
  if (p && p.revision > 0 && p.status === "proposed") return `has a plan: r${p.revision} waits on Lannon's approval`;
  if (p && p.revision > 0 && p.status === "changes") return `has a plan: r${p.revision} is back with its Planner`;
  if (c.plan) return "has a plan: a Planner is drawing it";
  return null;
}

/** The epic's open tickets in order, each ready or skipped with its reason; `drawing` are the plans in flight now. */
export function lineUp(io: Omit<EpicKickoffIo, "kick">): LineUp {
  const rows = io.rows().map((r) => ({ ...r, key: planKeyOf(r.key) }));
  const open = new Map(rows.filter((r) => r.statusCategory !== "done").map((r) => [r.key, r]));
  const map = io.roadmap(), placed = map?.rows.map((r) => planKeyOf(r.key)).filter((k) => open.has(k)) ?? [];
  const dropped = new Map((map?.dropped ?? []).map((d) => [planKeyOf(d.key), d.because]));
  // The roadmap's order; a ticket it hasn't placed yet comes after, in the board's, and is skipped until it's placed.
  const keys = [...placed, ...[...open.keys()].filter((k) => !placed.includes(k))];
  const after = new Map((map?.rows ?? []).map((r) => [planKeyOf(r.key), r.after.map(planKeyOf)]));
  const out: LineUp = { order: map ? `roadmap r${map.revision} (${map.status})` : "the board", ready: [], skipped: [], drawing: [] };
  for (const key of keys) {
    const c = io.crew(key), p = io.plan(key), has = planned(c, p);
    const skip = (why: string) => out.skipped.push({ key, why });
    if (has && c.plan && !c.plan.skipped && p?.status !== "approved") out.drawing.push({ key, why: has });
    if (dropped.has(key)) skip(`dropped from the roadmap: "${dropped.get(key)}"`);
    else if (map && !placed.includes(key)) skip(`isn't on roadmap r${map.revision} yet: place it first (ops roadmap propose)`);
    else if (c.loop) skip(ON_THE_LOOP);
    else if (has) skip(has);
    else if (c.workers.some((w) => ["working", "needs-you", "review", "changes", "approved"].includes(w.state))) skip("has agents on the old path: they finish first");
    else {
      const waits = [...new Set([...(after.get(key) ?? []), ...(open.get(key)!.blockedBy ?? []).map(planKeyOf)])].filter((k) => k !== key && open.has(k));
      if (waits.length) skip(`waits on ${waits.join(", ")}, still open`);
      else if (!io.hasLead(key)) skip(`has no task lead: open one first (ops launch ${key} --task-lead)`);
      else out.ready.push({ key, why: "no plan yet, waits on nothing, has a task lead" });
    }
  }
  return out;
}

/** The kick-off for the epic: the ready tickets kicked off in order while fewer than KICKOFF_AT_ONCE plans are drawn; `dry` kicks off none. */
export async function kickoffEpic(epic: string, o: { dry?: boolean }, io: EpicKickoffIo): Promise<EpicKickoff> {
  const l = lineUp(io), r: EpicKickoff = { epic, dry: !!o.dry, ...l, started: [], next: [], failed: [] };
  let free = KICKOFF_AT_ONCE - l.drawing.length;
  const full = () => `next: ${KICKOFF_AT_ONCE} plans are being drawn at once; it starts when one of them is approved`;
  for (const t of l.ready) {
    if (free <= 0) { r.next.push({ key: t.key, why: full() }); continue; }
    if (o.dry) { r.started.push({ ...t, why: `would start: ${t.why}` }); free--; continue; }
    try { r.started.push({ ...t, ...(await io.kick(t.key)), key: t.key, why: `started: ${t.why}` }); free--; } catch (e) { r.failed.push({ key: t.key, why: (e as Error).message }); }
  }
  return r;
}
