// The Now line (gh#451): which ticket in a project is working right now, and what's next. One
// line, the same words on the floor's project card, the project page, the department page and at
// the top of `ops chain pm`, read from the floor (kickoff-epic.ts lineUp: crew, plans, the roadmap's
// order, parked tickets), never from Jira, where every ticket reads In Progress.
//
//   Now:  ENTAPPS-746 · Request to Be Added · its task lead · step S1, review round 5 approved, pushed 82a808e · PR #213 · waiting on: CodeRabbit and CI on 82a808e · since 4:50 PM PT
//   Next: ENTAPPS-742 (its task lead), then ENTAPPS-738 (no task lead yet), and 9 more · parked: ENTAPPS-737, ENTAPPS-293
//
// A parked ticket (gh#436) is never Now. A sub-task ticket's plan working under a board key
// (ENTAPPS-831 under ENTAPPS-744, gh#408) is in flight under that key. A master plan (gh#460) is Now
// on the epic's own key, named by its phases; its tickets are under it, never next. Pure and client-safe.
import { approved, onRing, sentBackSince, SENT_BACK, type Item } from "./build-loop.ts";
import type { Crew } from "./crew.ts";
import { standing } from "./floor.ts";
import { lineUp, masterTitle, type EpicKickoffIo, type EpicRow } from "./kickoff-epic.ts";
import { planKeyOf, type Plan } from "./plan.ts";

export type NowIo = Omit<EpicKickoffIo, "kick" | "holds" | "rows"> & {
  rows: () => (EpicRow & { title?: string })[];
  /** Plan keys that work under a board key (a sub-task ticket's, gh#408): ENTAPPS-744 → [ENTAPPS-831]. */
  under?: (key: string) => string[];
  /** Where one click on the key goes: its task lead's Workshop. */
  href: (key: string) => string;
};

/** The ticket working now: its step in words, its PR, who it waits on and since when. */
export type Now = {
  key: string; under: string | null; title: string; href: string;
  step: string; // "step S1, review round 5 approved, pushed 82a808e"
  also: string[]; // its other steps at work: "S2 building"
  pr: { number: number; url: string } | null;
  waits: string; // "CodeRabbit and CI on 82a808e"
  waitsYou: boolean; // it waits on Lannon: the line links to /approve
  since: string | null; // ISO
};
export type NextUp = { key: string; under: string | null; step: string | null; what: string | null; who: string; href: string };
export type NowLine = { epic: string; order: string; now: Now | null; also: Now[]; next: NextUp[]; more: number; parked: string[] };

const NEXT_SHOWN = 2;
const RANK: Record<string, number> = { "pr-open": 0, "in review": 1, changes: 2, building: 3, queued: 4 };
const sha7 = (s?: string | null) => (s ? s.slice(0, 7) : null);
const stepNo = (id: string | null) => (id ? Number(id.slice(1)) : 0);

/** A step's title cut to its first clause, lower-cased: "retire the purge template". */
export function shortWhat(title: string): string {
  const t = title.split(/[,:;.(]| - | — /)[0].trim();
  const cut = t.length > 56 ? `${t.slice(0, 55).replace(/\s+\S*$/, "")}…` : t;
  return cut && /^[A-Z][a-z]/.test(cut) ? cut[0].toLowerCase() + cut.slice(1) : cut;
}

/** One item at work in words: where it stands, and who it waits on. */
export function itemNow(id: string | null, i: Item): { step: string; waits: string; waitsYou: boolean } {
  const at = id ? `step ${id}` : `sub-task ${i.key}`, r = i.rounds.length;
  const w = (step: string, waits: string, waitsYou = false) => ({ step: `${at}, ${step}`, waits, waitsYou });
  switch (i.state) {
    case "queued": return w("queued", "the step before it");
    case "building": return w(r ? `building after review round ${r}` : "building", "its Builder");
    case "changes": return w(`fixing review round ${r}`, "its Builder");
    case "in review":
      if (approved(i)) return w(`review round ${r} approved`, "its Builder to open the PR");
      return w(`review round ${r + 1}${sha7(i.pushed?.sha) ? ` (Reviewer checking ${sha7(i.pushed?.sha)})` : ""}`, "the Reviewer");
    case "pr-open": {
      if (sentBackSince(i)) {
        const last = i.rounds.at(-1)?.at ?? "", back = (i.github ?? []).filter((g) => SENT_BACK.includes(g.kind) && g.at > last).at(-1);
        return w(`PR sent back${back ? ` (${back.text})` : ""}`, "its Builder");
      }
      if (i.stale) return w(`review round ${r + 1} (Reviewer checking ${sha7(i.stale.head)})`, "the Reviewer");
      const lastRound = i.rounds.at(-1)?.at ?? "", pushed = (i.github ?? []).filter((g) => g.kind === "pushed" && g.at >= lastRound).at(-1);
      if (pushed?.sha) return w(`review round ${r} approved, pushed ${sha7(pushed.sha)}`, `CodeRabbit and CI on ${sha7(pushed.sha)}`);
      return w(r ? `review round ${r} approved, PR open` : "PR open", "CodeRabbit, CI and the merge");
    }
    default: return w(i.state, "nobody");
  }
}

/** A ticket's items at work, the furthest along first: its loop's ring, or each started step's one item. */
function atWork(c: Crew): { id: string | null; item: Item }[] {
  const live = (i: Item | undefined) => !!i && i.state !== "merged" && i.state !== "closed";
  if (c.loop) { const i = onRing(c.loop); return live(i) ? [{ id: null, item: i! }] : []; }
  return Object.entries(c.plan?.steps ?? {}).map(([id, l]) => ({ id, item: l.items[0] })).filter((x) => live(x.item))
    .sort((a, b) => (RANK[a.item.state] ?? 9) - (RANK[b.item.state] ?? 9) || stepNo(a.id) - stepNo(b.id));
}

/** The first step of an approved plan that hasn't started, or null. */
function nextStep(c: Crew, p: Plan | null): { id: string; what: string } | null {
  if (!p || p.status !== "approved") return null;
  const s = p.steps.find((x) => !c.plan?.started?.[x.id] && !c.plan?.steps?.[x.id]);
  return s ? { id: s.id, what: shortWhat(s.title) } : null;
}

function nowOf(key: string, under: string | null, title: string, io: NowIo): Now {
  const c = io.crew(key), p = io.plan(key), work = atWork(c);
  const base = { key, under, title, href: io.href(key) };
  if (work.length) {
    const [top, ...rest] = work, n = itemNow(top.id, top.item);
    return { ...base, ...n, also: rest.map((x) => `${x.id ?? x.item.key} ${itemNow(x.id, x.item).step.replace(/^(step|sub-task) \S+, /, "")}`), pr: top.item.pr ? { number: top.item.pr.number, url: top.item.pr.url } : null, since: top.item.updated ?? null };
  }
  // In flight with no item at work: its plan, or the old path.
  const old = !c.plan && c.workers.length > 0;
  const plan = (step: string, waits: string, waitsYou = false) => ({ ...base, step, waits, waitsYou, also: [], pr: null, since: p?.written ?? c.plan?.since ?? null });
  if (old) return plan("agents on the old path at work", "its agents");
  if (p && p.revision > 0 && p.status === "proposed") return plan(`plan r${p.revision} proposed`, "you: its approval", true);
  if (p && p.revision > 0 && p.status === "changes") return plan(`plan r${p.revision} back with its Planner`, "its Planner");
  if (p?.status === "approved") { const s = nextStep(c, p); return plan(s ? `${s.id} next: ${s.what}` : "its steps between runs", "the scheduler"); }
  return plan("its Planner is drawing the plan", "its Planner");
}

/** The project's Now and Next, from the floor's line-up. */
export function nowLine(epic: string, io: NowIo): NowLine {
  const rows = io.rows(), title = new Map(rows.map((r) => [planKeyOf(r.key), r.title ?? ""]));
  const l = lineUp(io), map = io.roadmap();
  const placed = (map?.rows ?? []).map((r) => planKeyOf(r.key)), board = rows.map((r) => planKeyOf(r.key));
  // The master plan (gh#460) goes first, under its phases' name.
  const master = io.crew(planKeyOf(epic)).master;
  if (master) title.set(planKeyOf(epic), masterTitle(master));
  const pos = (k: string) => { if (master && k === planKeyOf(epic)) return -1; const i = placed.indexOf(k); return i >= 0 ? i : placed.length + board.indexOf(k); };
  const parked = l.skipped.filter((s) => s.why.startsWith("parked:")).map((s) => s.key);
  // In flight: the line's running, and a sub-task ticket's plan working under a board key; parked never.
  const flight: { key: string; under: string | null }[] = l.running.map((r) => ({ key: r.key, under: null }));
  const homes = new Set<string>();
  for (const k of board) for (const sub of (io.under?.(k) ?? []).map(planKeyOf)) {
    if (sub === k || flight.some((f) => f.key === sub)) continue;
    const c = io.crew(sub);
    if (c.plan?.parked) { if (!parked.includes(sub)) parked.push(sub); continue; }
    if (standing(c, io.plan(sub)).at === "flight") { flight.push({ key: sub, under: k }); homes.add(k); }
  }
  flight.sort((a, b) => pos(a.under ?? a.key) - pos(b.under ?? b.key));
  const [now, ...also] = flight.map((f) => nowOf(f.key, f.under, title.get(f.under ?? f.key) ?? "", io));
  const next: NextUp[] = [];
  // The next step of what's in flight first (Now's, then the rest), then the line in the roadmap's order; a key in flight under a sub-task ticket isn't next.
  for (const f of now ? [now, ...also] : []) { const s = nextStep(io.crew(f.key), io.plan(f.key)); if (s) next.push({ key: f.key, under: f.under, step: s.id, what: s.what, who: "its task lead", href: f.href }); }
  for (const x of [...l.ready, ...l.next].sort((a, b) => pos(a.key) - pos(b.key))) {
    if (homes.has(x.key) || flight.some((f) => f.key === x.key)) continue;
    const s = nextStep(io.crew(x.key), io.plan(x.key));
    next.push({ key: x.key, under: null, step: s && io.crew(x.key).plan?.started ? s.id : null, what: s && io.crew(x.key).plan?.started ? s.what : null, who: io.hasLead(x.key) ? "its task lead" : "no task lead yet", href: io.href(x.key) });
  }
  return { epic, order: l.order, now: now ?? null, also, next: next.slice(0, NEXT_SHOWN), more: Math.max(0, next.length - NEXT_SHOWN), parked };
}

// ── the words: every surface draws these parts, so every surface says the same ─────────────
export type Part = { t: string; href?: string; key?: boolean };

/** "4:50 PM PT", or "Sat 28 Nov, 4:50 PM PT" when it isn't today in Pacific time. */
export function ptTime(iso: string, at = new Date().toISOString()): string {
  const day = (s: string) => new Date(s).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const time = new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
  return day(iso) === day(at) ? `${time} PT` : `${new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Los_Angeles" })}, ${time} PT`;
}

const keyParts = (n: Pick<Now, "key" | "under" | "href">): Part[] => [{ t: n.key, href: n.href, key: true }, ...(n.under ? [{ t: ` (under ${n.under})` }] : [])];

/** The Now line's parts, after "Now: ". */
export function nowParts(n: NowLine, at?: string): Part[] {
  const x = n.now;
  if (!x) return [{ t: `nothing running${n.parked.length ? ` · parked: ${n.parked.join(", ")}` : ""}` }];
  return [
    ...keyParts(x), ...(x.title ? [{ t: ` · ${x.title}` }] : []), { t: " · its task lead · " },
    { t: x.step }, ...(x.also.length ? [{ t: ` (also ${x.also.join("; ")})` }] : []),
    ...(x.pr ? [{ t: " · " }, { t: `PR #${x.pr.number}`, href: x.pr.url }] : []),
    { t: " · waiting on: " }, x.waitsYou ? { t: x.waits, href: "/approve" } : { t: x.waits },
    ...(x.since ? [{ t: ` · since ${ptTime(x.since, at)}` }] : []),
  ];
}

/** Each other ticket in flight, after "Also in flight: ". Empty when there's none. */
export function alsoParts(n: NowLine): Part[] {
  return n.also.flatMap((x, i) => [...(i ? [{ t: "; " }] : []), ...keyParts(x), { t: ` · ${x.step} · waiting on: ${x.waits}` }]);
}

/** The Next line's parts, after "Next: ". */
export function nextParts(n: NowLine): Part[] {
  const out: Part[] = [];
  n.next.forEach((x, i) => {
    if (i) out.push({ t: ", then " });
    out.push({ t: x.key, href: x.href, key: true }, { t: `${x.step ? ` ${x.step}` : ""}${x.what ? `, ${x.what}` : ""} (${x.who})` });
  });
  if (!n.next.length) out.push({ t: "nothing in line" });
  if (n.more) out.push({ t: `, and ${n.more} more` });
  if (n.now && n.parked.length) out.push({ t: ` · parked: ${n.parked.join(", ")}` });
  return out;
}

export const partsText = (ps: Part[]) => ps.map((p) => p.t).join("");

/** The lines as plain text: what `ops chain pm` prints and the tests read. */
export function nowText(n: NowLine, at?: string): string[] {
  const also = alsoParts(n);
  return [`Now: ${partsText(nowParts(n, at))}`, ...(also.length ? [`Also in flight: ${partsText(also)}`] : []), `Next: ${partsText(nextParts(n))}`];
}
