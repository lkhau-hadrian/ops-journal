// `ops kickoff --epic <EPIC>` (gh#347): on Lannon's word, the PM kicks off its epic's ready tickets.
// The floor (gh#397, floor.ts): one ticket at a time in the roadmap's order (else the board's). The
// next starts only once every ticket in flight whose parts it meets has merged all its change sets;
// two run together only when their plans build on disjoint north-star parts, and a ticket with no
// plan touches every part, so it waits its turn. A ticket that may start and waits on no open ticket
// (the roadmap's `after`, or Jira's blocked-by) and has a task lead gets exactly what `ops kickoff
// <KEY>` does; one whose plan is approved starts its change sets on the beat. The rest are next,
// each after the ticket it waits for. Lannon's word is kept (floorWord), so the beat starts the next
// when one merges. The world is passed in, so the tests run with no Planner and no Jira; ops.ts wires the real one.
// A master plan (gh#460, `--master`): one task lead and one plan on the epic's own key over its phases'
// tickets. It is the project's one lead: its tickets stay under it, and the rest of the line waits on it.
import type { Crew } from "./crew.ts";
import { afterOf, nextLine, partsOf, partsWord, standing, type Holder } from "./floor.ts";
import type { KickoffBy } from "./kickoff.ts";
import { planKeyOf, type Plan } from "./plan.ts";
import type { Phase, Roadmap } from "./roadmap.ts";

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

/** A sub-task of a master plan's ticket, as Jira had it at the kick-off. */
export type MasterSub = { key: string; parent: string; title: string; status: string; open: boolean; on?: MasterOn };
/** Where a sub-task already sits on its ticket's own plan, not merged: its step, state, branch and PR. It stays out of the master plan and finishes there. */
export type MasterOn = { step: string; state: string; branch: string; pr?: number };

/** Each open sub-task on its ticket's own started change sets, not merged: it finishes on that plan, and the master takes the rest. */
export function onOwnPlan(c: Pick<Crew, "plan">): Record<string, MasterOn> {
  const out: Record<string, MasterOn> = {};
  for (const [step, l] of Object.entries(c.plan?.steps ?? {})) for (const i of l.items)
    if (i.state !== "merged" && i.state !== "closed") out[i.key.toUpperCase()] = { step, state: i.state, branch: l.branch, ...(i.pr ? { pr: i.pr.number } : {}) };
  return out;
}
/** A master plan's scope (gh#460), on the epic's crew: its phases, their tickets in the roadmap's order, every sub-task of them (`on`: finishing on its own ticket's plan, not the master's), and the phases' tickets it left out and why. */
export type Master = { epic: string; phases: Phase[]; tickets: string[]; subtasks: MasterSub[]; left: Why[]; at: string; by: KickoffBy; because: string };

/** "phases B, D" */
export const masterPhases = (m: Pick<Master, "phases">) => `phase${m.phases.length === 1 ? "" : "s"} ${m.phases.map((p) => p.id).join(", ")}`;
/** What the Now line and the floor call it: "master plan · B · Match the memo, D · The platform · 10 tickets". */
export const masterTitle = (m: Pick<Master, "phases" | "tickets">) => `master plan · ${m.phases.map((p) => `${p.id} · ${p.name}`).join(", ")} · ${m.tickets.length} ticket${m.tickets.length === 1 ? "" : "s"}`;
/** A ticket under the master plan, in the line's words. */
/** "finishing on its own plan (PR #212)" */
export const finishingWord = (on: MasterOn) => `finishing on its own plan (${on.pr ? `PR #${on.pr}` : `${on.step}, ${on.state}`})`;
export const underMaster = (m: Pick<Master, "epic" | "phases">) => `under ${m.epic}'s master plan (${masterPhases(m)}): its task lead builds it, and it opens no lead of its own`;

/** The tickets a master plan takes (gh#460): the open roadmap rows in `want` (else every phase with open, unparked work), in the roadmap's order. One in flight on its own keeps running; one merged waits on Done. A parked one comes: his park holds for its own lead only. A string is why there's none. */
export function masterScope(io: Pick<EpicKickoffIo, "rows" | "roadmap" | "crew" | "plan">, want?: string[]): Pick<Master, "phases" | "tickets" | "left"> | string {
  const map = io.roadmap();
  if (!map) return "no roadmap: a master plan takes its phases from the approved roadmap (ops roadmap propose)";
  if (!map.approved) return `roadmap r${map.revision} was never approved: a master plan takes its phases from an approved one`;
  const open = new Set(io.rows().filter((r) => r.statusCategory !== "done").map((r) => planKeyOf(r.key)));
  const rows = map.rows.filter((r) => r.phase && open.has(planKeyOf(r.key)));
  const known = new Map(map.rows.flatMap((r) => (r.phase ? [[r.phase.id.toUpperCase(), r.phase] as const] : [])));
  if (!known.size) return `roadmap r${map.revision} has no phases: give its rows a phase first`;
  const ids = want?.length ? want.map((x) => x.trim().toUpperCase()) : [...known.keys()].filter((id) => rows.some((r) => r.phase!.id.toUpperCase() === id && !io.crew(planKeyOf(r.key)).plan?.parked));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) return `roadmap r${map.revision} has no phase ${unknown.join(", ")}: its phases are ${[...known.keys()].join(", ")}`;
  const tickets: string[] = [], left: Why[] = [];
  for (const r of rows.filter((x) => ids.includes(x.phase!.id.toUpperCase()))) {
    const key = planKeyOf(r.key), c = io.crew(key), s = standing(c, io.plan(key));
    if (c.plan?.parked) tickets.push(key); // parked holds nothing, whatever its crew says (as lineUp reads it)
    else if (s.at === "flight") left.push({ key, why: `in flight on its own (${s.why}): it keeps running` });
    else if (s.at === "merged") left.push({ key, why: s.why });
    else tickets.push(key);
  }
  if (!tickets.length) return `${ids.join(", ")} ${ids.length === 1 ? "has" : "have"} no open ticket to take${left.length ? `: ${left.map((l) => `${l.key} ${l.why}`).join("; ")}` : ""}`;
  return { phases: ids.map((id) => known.get(id)!), tickets, left };
}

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
  // A master plan on the epic's key (gh#460): its tickets stay under it, whatever their own crews say.
  const epic = map ? planKeyOf(map.epic) : null, master = epic ? io.crew(epic).master : undefined, mine = new Set((master?.tickets ?? []).map(planKeyOf));
  // First, what's in flight anywhere in the line: it holds its parts whatever its place.
  // Another project's tickets in the same repo hold only the parts they name: projects run side by side (#396).
  const held: Holder[] = (io.holds?.() ?? []).filter((h) => h.parts !== null && h.key !== epic).map((h) => ({ ...h, flight: true })), idle: string[] = [];
  for (const key of keys) {
    if (mine.has(key)) { out.skipped.push({ key, why: underMaster(master!) }); continue; }
    // Parked on his word (gh#436): it starts nothing and holds no part, so the next in line can run.
    const pk = io.crew(key).plan?.parked;
    if (pk) { out.skipped.push({ key, why: `parked: "${pk.because}" (ops plan unpark ${key})` }); continue; }
    const s = standing(io.crew(key), io.plan(key));
    if (s.at === "flight") { out.running.push({ key, why: `in flight: ${s.why}; holds ${partsWord(s.holds)}` }); held.push({ key, parts: s.holds, flight: true }); }
    else if (s.at === "merged") out.skipped.push({ key, why: s.why });
    else idle.push(key);
  }
  // The master plan, before the rest of the line: in flight it holds its parts; approved with nothing started, its first change set waits on what's in flight that it meets.
  if (master && epic) {
    const p = io.plan(epic), s = standing(io.crew(epic), p), name = masterTitle(master);
    if (s.at === "flight") { out.running.unshift({ key: epic, why: `${name}: ${s.why}; holds ${partsWord(s.holds)}` }); held.push({ key: epic, parts: s.holds, flight: true }); }
    else if (s.at === "merged") out.skipped.unshift({ key: epic, why: `${name}: ${s.why}` });
    else if (p?.status === "approved") {
      const parts = partsOf(p), on = afterOf(parts, held);
      held.push({ key: epic, parts, flight: false });
      if (on.length) out.next.unshift({ key: epic, why: `${name}: ${nextLine(epic, on)}` });
      else out.ready.unshift({ key: epic, why: `${name}: its plan r${p.revision} is approved and the parts it builds on (${partsWord(parts)}) are free: its change sets start on the beat`, plan: p.revision });
    } else { out.skipped.unshift({ key: epic, why: `${name}: has no Planner: kick it off again (ops kickoff --epic ${epic} --master --because "<his words>")` }); held.push({ key: epic, parts: null, flight: false }); }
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
