// `ops kickoff --epic <EPIC>` (gh#347): on Lannon's word, the PM kicks off its epic's ready tickets.
// The floor (gh#397, floor.ts): one ticket at a time in the roadmap's order (else the board's). The
// next starts only once every ticket in flight whose parts it meets has merged all its change sets;
// two run together only when their plans build on disjoint north-star parts, and a ticket with no
// plan touches every part, so it waits its turn. A ticket that may start and waits on no open ticket
// (the roadmap's `after`, or Jira's blocked-by) and has a task lead gets exactly what `ops kickoff
// <KEY>` does; one whose plan is approved starts its change sets on the beat. The rest are next,
// each after the ticket it waits for. Lannon's word is kept (floorWord), so the beat starts the next
// when one merges. The world is passed in, so the tests run with no Planner and no Jira; ops.ts wires the real one.
import type { Crew } from "./crew.ts";
import { afterOf, nextLine, partsOf, partsWord, standing, type Holder } from "./floor.ts";
import { planKeyOf, type Plan } from "./plan.ts";
import type { Roadmap } from "./roadmap.ts";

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
  /** Other projects' tickets in flight in the same repo (hot-parts.ts repoHolds): the parts they hold. */
  holds?: () => Holder[];
  /** The epic's jumps (gh#422, jump.ts): a started one goes first in line, beside what he let it run with; a merged one frees what waited on it. */
  jumps?: () => JumpMark[];
  /** Exactly `ops kickoff <KEY>`: its result, or a throw with the reason it refused. */
  kick: (key: string) => Promise<Record<string, unknown>>;
};

/** A jump as the line reads it (jump.ts Jump). */
export type JumpMark = { key: string; state: string; pick?: { choice: string }; conflict?: { with: string[] } };

export type Why = { key: string; why: string };
/** `ready`'s `plan`: its plan is approved, so starting is its change sets starting on the beat, not a kick-off. */
export type Ready = Why & { plan?: number };
export type LineUp = { order: string; running: Why[]; ready: Ready[]; next: Why[]; skipped: Why[] };
export type EpicKickoff = LineUp & { epic: string; dry: boolean; started: (Why & Record<string, unknown>)[]; failed: Why[] };

/** Why a ticket has a plan it can't start from yet (or needs none), or null. */
function planned(c: Crew, p: Plan | null): string | null {
  if (c.plan?.skipped) return "needs no plan: Lannon skipped it";
  if (p && p.revision > 0 && p.status === "proposed") return `has a plan: r${p.revision} waits on Lannon's approval`;
  if (p && p.revision > 0 && p.status === "changes") return `has a plan: r${p.revision} is back with its Planner`;
  return null;
}

/** The epic's open tickets in order: in flight, ready to start, next (after whom), or skipped with why. */
export function lineUp(io: Omit<EpicKickoffIo, "kick">): LineUp {
  const rows = io.rows().map((r) => ({ ...r, key: planKeyOf(r.key) }));
  const open = new Map(rows.filter((r) => r.statusCategory !== "done").map((r) => [r.key, r]));
  const map = io.roadmap(), placed = map?.rows.map((r) => planKeyOf(r.key)).filter((k) => open.has(k)) ?? [];
  const dropped = new Map((map?.dropped ?? []).map((d) => [planKeyOf(d.key), d.because]));
  // The roadmap's order; a ticket it hasn't placed yet comes after, in the board's, and is skipped until it's placed.
  // A jump he started goes first (gh#422): his word put it there, whatever revision the map is on.
  const jumps = io.jumps?.() ?? [], live = jumps.filter((j) => j.state === "started");
  const jumped = [...new Set(live.map((j) => planKeyOf(j.key)))].filter((k) => placed.includes(k));
  const freed = new Set(jumps.filter((j) => j.state === "merged").map((j) => planKeyOf(j.key)));
  const beside = (k: string) => new Set(live.filter((j) => planKeyOf(j.key) === k && (j.pick?.choice === "side" || j.pick?.choice === "pause")).flatMap((j) => (j.conflict?.with ?? []).map(planKeyOf)));
  const keys = [...jumped, ...placed.filter((k) => !jumped.includes(k)), ...[...open.keys()].filter((k) => !placed.includes(k))];
  const after = new Map((map?.rows ?? []).map((r) => [planKeyOf(r.key), r.after.map(planKeyOf)]));
  const out: LineUp = { order: map ? `roadmap r${map.revision} (${map.status})` : "the board", running: [], ready: [], next: [], skipped: [] };
  // First, what's in flight anywhere in the line: it holds its parts whatever its place.
  // Another project's tickets in the same repo hold only the parts they name: projects run side by side (#396).
  const held: Holder[] = (io.holds?.() ?? []).filter((h) => h.parts !== null).map((h) => ({ ...h, flight: true })), idle: string[] = [];
  for (const key of keys) {
    // Parked on his word (gh#436): it starts nothing and holds no part, so the next in line can run.
    const pk = io.crew(key).plan?.parked;
    if (pk) { out.skipped.push({ key, why: `parked: "${pk.because}" (ops plan unpark ${key})` }); continue; }
    const s = standing(io.crew(key), io.plan(key));
    if (s.at === "flight") { out.running.push({ key, why: `in flight: ${s.why}; holds ${partsWord(s.holds)}` }); held.push({ key, parts: s.holds, flight: true }); }
    else if (s.at === "merged") out.skipped.push({ key, why: s.why });
    else idle.push(key);
  }
  for (const key of idle) {
    const c = io.crew(key), p = io.plan(key), has = planned(c, p);
    const skip = (why: string) => out.skipped.push({ key, why });
    if (dropped.has(key)) { skip(`dropped from the roadmap: "${dropped.get(key)}"`); continue; }
    if (map && !placed.includes(key)) { skip(`isn't on roadmap r${map.revision} yet: place it first (ops roadmap propose)`); continue; }
    if (c.loop) { skip(ON_THE_LOOP); continue; }
    if (has) { skip(has); continue; }
    // A jump waits on nothing he jumped it over; what waited on a jump is free once its change sets merged (gh#422).
    const waits = jumped.includes(key) ? [] : [...new Set([...(after.get(key) ?? []), ...(open.get(key)!.blockedBy ?? []).map(planKeyOf)])].filter((k) => k !== key && open.has(k) && !freed.has(k));
    // In line from here: what it waits on comes first in it, so it holds its place; one waiting on a later ticket steps out until that merges.
    const parts = p?.status === "approved" ? partsOf(p) : null, inLine = waits.every((k) => keys.indexOf(k) < keys.indexOf(key));
    const by = beside(key), on = afterOf(parts, by.size ? held.filter((h) => !by.has(h.key)) : held), lead = io.hasLead(key);
    if (inLine) held.push({ key, parts, flight: false });
    if (on.length) out.next.push({ key, why: `${nextLine(key, on)}${lead ? "" : `; it has no task lead yet (ops launch ${key} --task-lead)`}` });
    else if (waits.length) skip(`waits on ${waits.join(", ")}, still open`);
    else if (!lead) skip(`has no task lead: open one first (ops launch ${key} --task-lead)`);
    else if (p?.status === "approved") out.ready.push({ key, why: `its plan r${p.revision} is approved and the parts it builds on (${partsWord(parts)}) are free: its change sets start on the beat`, plan: p.revision });
    else out.ready.push({ key, why: "no plan yet, waits on nothing, has a task lead" });
  }
  return out;
}

/** The kick-off for the epic: each ready ticket kicked off in order (an approved plan's is the beat's); `dry` kicks off none. */
export async function kickoffEpic(epic: string, o: { dry?: boolean }, io: EpicKickoffIo): Promise<EpicKickoff> {
  const l = lineUp(io), r: EpicKickoff = { epic, dry: !!o.dry, ...l, started: [], failed: [] };
  for (const t of l.ready) {
    if (o.dry) { r.started.push({ ...t, why: `would start: ${t.why}` }); continue; }
    if (t.plan) { r.started.push({ ...t, why: `starts: ${t.why}` }); continue; }
    try { r.started.push({ ...t, ...(await io.kick(t.key)), key: t.key, why: `started: ${t.why}` }); } catch (e) { r.failed.push({ key: t.key, why: (e as Error).message }); }
  }
  return r;
}

/** Lannon's word for an epic's kick-off, kept so the beat starts the next ticket when one merges. */
export type FloorWord = { epic: string; because: string; by: "pm" | "task-lead" | "workshop"; at: string };

/** The beat (gh#397): each epic Lannon kicked off, run again; what started, by epic. A run that fails is told, never thrown. */
export async function beatFloors(words: FloorWord[], run: (w: FloorWord) => Promise<Pick<EpicKickoff, "started" | "failed">>): Promise<string[]> {
  const lines: string[] = [];
  for (const w of words) {
    try {
      const r = await run(w);
      for (const s of r.started) lines.push(`${w.epic}: ${s.why.replace(/^started: /, `${s.key} started: `).replace(/^starts: /, `${s.key} starts: `)}`);
      for (const f of r.failed) lines.push(`${w.epic}: ${f.key} couldn't start: ${f.why}`);
    } catch (e) { lines.push(`${w.epic}: the kick-off didn't run: ${(e as Error).message.slice(0, 200)}`); }
  }
  return lines;
}
