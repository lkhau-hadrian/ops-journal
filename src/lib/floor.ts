// The factory floor (gh#397, FLOOR-1 of #396): in a project, one ticket at a time in the roadmap's
// order; two run together only when their plans build on disjoint north-star parts. Here: the parts
// a ticket's plan builds on, what a ticket in flight holds now (the hot-part board, like
// hot-files.ts but by north-star part), and who a waiting ticket is after. A ticket with no plan,
// or a plan part that names no north-star part, touches every part: it waits its turn. Client-safe.
import type { Crew } from "./crew.ts";
import type { Plan, StepId } from "./plan.ts";

/** North-star part ids, or null: every part. */
export type Parts = string[] | null;
export const EVERY = "every part";

/** Whether two tickets' parts meet: every part meets anything that names one. */
export const overlap = (a: Parts, b: Parts) => (a === null ? b === null || b.length > 0 : b === null ? a.length > 0 : a.some((x) => b.includes(x)));
export const partsWord = (p: Parts) => (p === null ? EVERY : p.length ? p.join(", ") : "no part");

/** The north-star parts a plan's design builds on (builds_on, and the ones it proposes); `only`, just the design parts of those steps. Null: no plan, or a part naming none. */
export function partsOf(p: Pick<Plan, "revision" | "design"> | null, only?: (id: StepId) => boolean): Parts {
  if (!p || p.revision < 1 || !p.design.parts.length) return null;
  const parts = only ? p.design.parts.filter((x) => !x.steps?.length || x.steps.some(only)) : p.design.parts, out = new Set<string>();
  for (const x of parts) {
    const ids = [...(x.builds_on ?? []), ...(x.propose ? [x.propose.id] : [])];
    if (!ids.length) return null;
    for (const id of ids) out.add(id);
  }
  return [...out].sort();
}

/** A ticket's parts for the forecast: its proposed or approved plan's, else every part. */
export const planParts = (p: Pick<Plan, "revision" | "status" | "design"> | null): Parts => (p && (p.status === "approved" || p.status === "proposed") ? partsOf(p) : null);

/** Where a ticket stands on the floor: in flight (holding parts), its change sets all merged, or not started. */
export type Standing = { at: "flight"; holds: Parts; why: string } | { at: "merged"; why: string } | { at: "idle" };

const landed = (i: { state: string; pr?: { merged?: string } } | undefined) => !!i && (i.state === "merged" || (i.state === "closed" && !i.pr));
const OLD_PATH = ["working", "needs-you", "review", "changes", "approved"];

/** A ticket's standing from its crew and plan: in flight from its kick-off until every change set has merged. */
export function standing(c: Crew, p: Plan | null): Standing {
  if (c.loop) {
    const open = c.loop.items.filter((i) => i.state !== "merged" && i.state !== "closed");
    return open.length ? { at: "flight", holds: null, why: `on the build loop: ${open.length} sub-task${open.length === 1 ? "" : "s"} not merged` } : { at: "idle" };
  }
  if (c.workers.some((w) => OLD_PATH.includes(w.state))) return { at: "flight", holds: null, why: "agents on the old path at work" };
  if (!c.plan || c.plan.skipped) return { at: "idle" };
  const started = Object.keys(c.plan.started ?? {});
  const merged = (id: StepId) => landed(c.plan!.steps?.[id]?.items[0]);
  if (p?.status === "approved" && p.steps.length && p.steps.every((s) => merged(s.id))) return { at: "merged", why: `its ${p.steps.length} change set${p.steps.length === 1 ? "" : "s"} merged: waits on Jira's Done` };
  if (started.length) {
    const left = (p?.steps ?? []).filter((s) => !merged(s.id)), holds = partsOf(p, (id) => left.some((s) => s.id === id));
    return { at: "flight", holds, why: `${left.length} of ${p?.steps.length ?? started.length} change sets not merged yet` };
  }
  // Approved with nothing started: not in flight yet, so it waits its turn like any other.
  if (p?.status === "approved") return { at: "idle" };
  const holds = p && p.revision > 0 ? partsOf(p) : null;
  return { at: "flight", holds, why: p && p.revision > 0 ? `its plan r${p.revision} is ${p.status === "proposed" ? "waiting on Lannon" : "with its Planner"}` : "its Planner is drawing" };
}

/** A ticket that holds parts, or is in line for them. */
export type Holder = { key: string; parts: Parts; flight: boolean };

/** The keys a ticket wanting `parts` is after: the nearest one in line before it that meets them, else every ticket in flight that does. */
export function afterOf(parts: Parts, held: Holder[]): string[] {
  const line = held.filter((h) => !h.flight && overlap(h.parts, parts));
  if (line.length) return [line.at(-1)!.key];
  return held.filter((h) => h.flight && overlap(h.parts, parts)).map((h) => h.key);
}

const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
/** "next: ENTAPPS-80, after ENTAPPS-320 and ENTAPPS-497 merge". */
export const nextLine = (key: string, after: string[]) => `next: ${key}, after ${and(after)} merge${after.length === 1 ? "s" : ""}`;

/** The hot-part board of one repo: each north-star part (or every part) and the tickets in flight holding it. */
export function partBoard(held: Pick<Holder, "key" | "parts">[]): { part: string; keys: string[] }[] {
  const by = new Map<string, string[]>();
  for (const h of held) for (const part of h.parts ?? [EVERY]) by.set(part, [...(by.get(part) ?? []), h.key]);
  return [...by].map(([part, keys]) => ({ part, keys })).sort((a, b) => (a.part === EVERY ? -1 : b.part === EVERY ? 1 : a.part.localeCompare(b.part)));
}
