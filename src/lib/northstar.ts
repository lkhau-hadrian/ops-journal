// An epic's north star (gh#326, docs/task-lead-workshop.md §1): its system design, the parts and how
// they connect, at an epic's size. The PM draws it from the epic's repo and proposes it; it changes
// only on Lannon's word, and every version is kept with its history. A Mission Control epic has no
// file: its north star is the master blueprint (starOfBlueprint). Pure and client-safe.
//
//   checkNorthStar  a draft's shape, then #174's P-DESIGN rules through a probe plan, as checkBlueprint does
//   diffNorthStar   what one version adds, drops and changes against another
//   partsLine       that diff in one line, for the history and the Workshop
//   checkNorth      a plan's parts against it (gh#327, §2.3): P-NORTH, each part builds on one of its parts or proposes one
//   northDraft      the version a plan's asks make: the current one with their parts and links added
//   northSection    the north star in the Planner's brief, approved versions only
//   c4Of, codeCheck the north star at C4's levels (gh#392), as the blueprint is (blueprint-c4.ts): the
//                   people and outside systems, the containers, then the parts; and its links against the imports
import { checkC4, importCheck, type C4Design, type Edge } from "./blueprint-c4.ts";
import type { Actor, Blueprint, C4Link, Container, Context } from "./blueprint.ts";
import { checkPlan, PART_KINDS, type Finding, type Link, type Machine, type NorthHold, type Part, type StarAsk, type StepId, type Verify } from "./plan.ts";

export type StarPart = Omit<Part, "steps" | "builds_on" | "propose"> & {
  what: string; // the one plain sentence its box shows
  files: string[]; // where it lives in the epic's repo; [] for a part with no code yet
  planned?: true; // in the design, no code yet: drawn dashed until a version gives it files
  lands: string[]; // the tickets and sub-tasks that build on it (324-2's approvals keep it)
  container?: string; // the container (C4 level 2) it runs in, once the north star has containers (gh#392)
};
export type StarOutside = { id: string; label: string; what?: string }; // Box, Bedrock, eCFR
export type StarLine = { version: number; at: string; by: string; words: string; what: string; from?: string };
export type NorthStar = {
  epic: string;
  dept: string;
  version: number; // 1, 2, …: each approved version is kept as <EPIC>.northstar.v<n>.json once a newer one is proposed
  status: "proposed" | "approved" | "refused"; // the latest version's; refused only when no version was ever approved
  written: string;
  repo: string;
  read_from: { commit: string; date: string };
  design: { parts: StarPart[]; links: Link[]; machines: Machine[] };
  outside: StarOutside[];
  // C4 (gh#392), the blueprint's fields and rules: level 1 who uses it and what it talks to, level 2 the pieces that run on their own
  context?: Context; containers?: Container[]; container_links?: C4Link[];
  from?: string[]; // what asked for this version ("ENTAPPS-536 r1, S10")
  history: StarLine[];
};

/** Mission Control's epics: no file, the blueprint. Every write is refused with this. */
export const MC_POINTER = "Mission Control's north star is the blueprint: fold the change (ops blueprint fold) and open its PR";

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const texts = (x: unknown) => Array.isArray(x) && x.every(isText);
const err = (rule: string, text: string): Finding => ({ rule, level: "error", text });
const warn = (rule: string, text: string): Finding => ({ rule, level: "warn", text });

/** A part drawn dashed: in the design, with no code yet. */
export const noCode = (p: Pick<StarPart, "planned" | "files">) => !!p.planned && !p.files.length;

/**
 * Every finding on a draft (NS-SHAPE: not a north star; P-DESIGN: a name it uses isn't drawn; NS-PLANNED:
 * a planned part that already names files). Outside things are drawn, so a link may end at one.
 */
export function checkNorthStar(raw: unknown): Finding[] {
  if (!isObj(raw)) return [err("NS-SHAPE", "the north star isn't a JSON object")];
  const out: Finding[] = [], d = raw.design;
  if (!isText(raw.repo) || !raw.repo.trim()) out.push(err("NS-SHAPE", "say which repo it was drawn from: repo"));
  if (!isObj(raw.read_from) || !isText(raw.read_from.commit) || !raw.read_from.commit.trim()) out.push(err("NS-SHAPE", "say the commit it was read at: read_from { commit, date }"));
  if (!isObj(d) || !Array.isArray(d.parts)) return [...out, err("NS-SHAPE", "the north star has no design.parts list")];
  d.parts.forEach((p, n) => {
    const name = isObj(p) && isText(p.id) && p.id ? p.id : `part ${n + 1}`;
    if (!isObj(p) || !isText(p.id) || !/^[a-z][a-z0-9-]*$/.test(p.id)) return out.push(err("NS-SHAPE", `${name} has no lower-case id`));
    if (!isText(p.label) || !p.label.trim()) out.push(err("NS-SHAPE", `${name} has no label`));
    if (!PART_KINDS.includes(p.kind as Part["kind"])) out.push(err("NS-SHAPE", `${name}'s kind isn't one of ${PART_KINDS.join(" | ")}`));
    if (!isText(p.what) || !p.what.trim()) out.push(err("NS-SHAPE", `${name} has no what: the one sentence its box shows`));
    if (p.files !== undefined && !texts(p.files)) out.push(err("NS-SHAPE", `${name}'s files isn't a list of paths`));
    if (p.lands !== undefined && !texts(p.lands)) out.push(err("NS-SHAPE", `${name}'s lands isn't a list of keys`));
    if (p.planned !== undefined && p.planned !== true) out.push(err("NS-SHAPE", `${name}'s planned is true or left out`));
    if (p.planned === true && texts(p.files) && (p.files as string[]).length) out.push(warn("NS-PLANNED", `${name} is planned but names files: drop planned and its dashes go`));
  });
  if (!d.parts.length) out.push(err("NS-SHAPE", "the north star has no parts"));
  const outside = raw.outside ?? [];
  if (!Array.isArray(outside) || !outside.every((o) => isObj(o) && isText(o.id) && isText(o.label) && (o.what === undefined || isText(o.what)))) out.push(err("NS-SHAPE", "outside isn't a list of { id, label, what? }"));
  out.push(...c4Shape(raw, d.parts));
  if (out.some((f) => f.level === "error")) return out;
  const parts = d.parts as StarPart[], probe = {
    key: "north star", revision: 1, status: "proposed", written: "", summary: "north star", questions: [], approved: null, changes: [],
    design: { parts: [...parts.map(({ id, label, kind }) => ({ id, label, kind })), ...(outside as StarOutside[]).map((o) => ({ id: o.id, label: o.label, kind: "external" }))], links: d.links ?? [], machines: d.machines ?? [] },
    steps: [{ id: "S1", title: "x", subtask: null, changes: ["x"], depends_on: [], criteria: ["x"], size: { est: "S" } }],
  };
  const c4 = c4Of(designOfDraft(raw, null));
  return [...out, ...checkPlan(probe).filter((f) => f.rule === "P-SHAPE" || f.rule === "P-DESIGN"), ...checkC4(c4, undefined, { name: "north star" }).map((t) => err("NS-C4", t)), ...c4Size(c4)];
}

const actorOk = (a: unknown) => isObj(a) && isText(a.id) && isText(a.label) && ["line", "what", "runs"].every((k) => a[k] === undefined || isText(a[k]));
const c4LinkOk = (l: unknown) => isObj(l) && isText(l.from) && isText(l.to) && (l.label === undefined || isText(l.label)) && (l.via === undefined || texts(l.via));
/** NS-SHAPE for the C4 fields: each optional, and each the blueprint's shape when there. */
function c4Shape(raw: Record<string, unknown>, parts: unknown[]): Finding[] {
  const out: Finding[] = [], { containers: cs, container_links: cl, context: cx } = raw;
  if (cs !== undefined && !(Array.isArray(cs) && cs.every((c) => actorOk(c) && /^[a-z][a-z0-9-]*$/.test((c as { id: string }).id)))) out.push(err("NS-SHAPE", "containers isn't a list of { id: lower-case, label, line, what, runs }"));
  if (cl !== undefined && !(Array.isArray(cl) && cl.every(c4LinkOk))) out.push(err("NS-SHAPE", "container_links isn't a list of { from, to, label, via? }"));
  if (cx !== undefined && !(isObj(cx) && actorOk(cx.system) && ["people", "systems"].every((k) => cx[k] === undefined || (Array.isArray(cx[k]) && (cx[k] as unknown[]).every(actorOk))) && (cx.links === undefined || (Array.isArray(cx.links) && cx.links.every(c4LinkOk)))))
    out.push(err("NS-SHAPE", "context isn't { system: { id, label, line }, people: [...], systems: [...], links: [{ from, to, label, via? }] }"));
  for (const p of parts) if (isObj(p) && p.container !== undefined && !isText(p.container)) out.push(err("NS-SHAPE", `${String(p.id)}'s container isn't a container's id`));
  return out;
}

/** NS-C4-SIZE: the template's eight boxes at most at level 1 and seven below (gh#373); more is drawn, but crowded. */
function c4Size(c4: C4Design): Finding[] {
  if (!c4.containers || !c4.context) return [];
  const one = 1 + c4.context.people.length + c4.context.systems.length, out: Finding[] = [];
  if (one > 8) out.push(warn("NS-C4-SIZE", `the context draws ${one} boxes: the template draws 8 at most, so fold some outside systems together`));
  const two = c4.containers.length + c4.context.systems.filter((s) => (c4.container_links ?? []).some((l) => l.to === s.id)).length;
  if (two > 7) out.push(warn("NS-C4-SIZE", `the containers level draws ${two} boxes (${c4.containers.length} containers and the outside systems they use): the template draws 7 at most a level`));
  for (const c of c4.containers) { const k = c4.parts.filter((p) => p.container === c.id).length; if (k > 7) out.push(warn("NS-C4-SIZE", `the container ${c.id} holds ${k} parts: the template draws 7 at most a level, so merge some or split the container`)); }
  return out;
}

/** The north star in the blueprint's C4 shape, for blueprint-c4.ts to check and draw: its parts' files, its links' words. */
export function c4Of(ns: Pick<NorthStar, "design" | "context" | "containers" | "container_links">): C4Design {
  return {
    parts: ns.design.parts.map((p) => ({ id: p.id, label: p.label, files: p.files.map((f) => ({ path: f, loc: 0 })), ...(p.container ? { container: p.container } : {}) })),
    links: ns.design.links.map((l) => ({ from: l.from, to: l.to, label: l.label ?? "" })),
    ...(ns.context ? { context: ns.context } : {}), ...(ns.containers ? { containers: ns.containers } : {}), ...(ns.container_links ? { container_links: ns.container_links } : {}),
  };
}

/**
 * `ops northstar check` (gh#392), as `ops blueprint check`: the links between parts against the repo's imports at
 * the commit it was read at, both ways, and the files its C4 links name. A part with no code yet isn't checked, nor
 * is a link from one container to another going unimported: a web app calls its server, its container link carries it.
 */
export function codeCheck(ns: NorthStar, g: { sha: string; files: string[]; edges: Edge[] }) {
  const c4 = c4Of(ns), ic = importCheck({ ...c4, parts: c4.parts.filter((p) => p.files.length) }, g.edges);
  const home = new Map(c4.parts.map((p) => [p.id, p.container])), across = (l: { from: string; to: string }) => !!home.get(l.from) && !!home.get(l.to) && home.get(l.from) !== home.get(l.to);
  return { ...ic, unbacked: ic.unbacked.filter((u) => !across(u)), c4: checkC4(c4, new Set(g.files), { name: "north star", where: `in the repo at ${g.sha.slice(0, 7)}` }) };
}

const actorOf = (a: Partial<Actor>): Actor => ({ id: a.id!, label: a.label!, line: a.line ?? "", what: a.what ?? a.line ?? "", ...(a.at ? { at: a.at } : {}) });
const c4LinkOf = (l: Partial<C4Link>): C4Link => ({ from: l.from!, to: l.to!, label: l.label ?? "", why: l.why ?? "", via: l.via ?? [] });

/** A checked draft as the next version's design: each part's files and lands filled, lands kept from the version before; its C4 levels kept, in the blueprint's shape. */
export function designOfDraft(raw: Record<string, unknown>, base: NorthStar | null): Pick<NorthStar, "design" | "outside" | "context" | "containers" | "container_links"> {
  const d = raw.design as { parts: Partial<StarPart>[]; links?: Link[]; machines?: Machine[] }, had = new Map(base?.design.parts.map((p) => [p.id, p]));
  const cx = raw.context as { system?: Partial<Actor>; people?: Partial<Actor>[]; systems?: Partial<Actor>[]; links?: Partial<C4Link>[] } | undefined, cs = raw.containers as Partial<Container>[] | undefined, cl = raw.container_links as Partial<C4Link>[] | undefined;
  return {
    design: {
      parts: d.parts.map((p) => ({ id: p.id!, label: p.label!, kind: p.kind!, what: p.what!.trim(), files: p.files ?? [], ...(p.planned ? { planned: true as const } : {}), lands: p.lands ?? had.get(p.id!)?.lands ?? [], ...(p.container ? { container: p.container } : {}) })),
      links: (d.links ?? []).map(({ from, to, label }) => ({ from, to, ...(label ? { label } : {}) })), machines: d.machines ?? [],
    },
    outside: ((raw.outside ?? []) as StarOutside[]).map(({ id, label, what }) => ({ id, label, ...(what ? { what } : {}) })),
    ...(cx?.system ? { context: { system: actorOf(cx.system) as Context["system"], people: (cx.people ?? []).map(actorOf), systems: (cx.systems ?? []).map(actorOf), links: (cx.links ?? []).map(c4LinkOf) } } : {}),
    ...(cs ? { containers: cs.map((c) => ({ ...actorOf(c), runs: c.runs ?? "" })) } : {}),
    ...(cl ? { container_links: cl.map(c4LinkOf) } : {}),
  };
}

/** The C4 fields of a version, to carry into the next draft unchanged. */
export const c4Fields = (ns: Pick<NorthStar, "context" | "containers" | "container_links">) =>
  ({ ...(ns.context ? { context: ns.context } : {}), ...(ns.containers ? { containers: ns.containers } : {}), ...(ns.container_links ? { container_links: ns.container_links } : {}) });

export type StarDiff = { added: StarPart[]; dropped: StarPart[]; changed: string[]; links: { added: string[]; dropped: string[] }; containers: { added: string[]; dropped: string[] } };
const linkKey = (l: Pick<Link, "from" | "to">) => `${l.from} → ${l.to}`;

/** What `next` adds, drops and changes against `base`: parts by id (a part moved to another container is changed), links by their ends, containers by id. */
export function diffNorthStar(base: Pick<NorthStar, "design" | "containers">, next: Pick<NorthStar, "design" | "containers">): StarDiff {
  const was = new Map(base.design.parts.map((p) => [p.id, p])), now = new Set(next.design.parts.map((p) => p.id));
  const same = (a: StarPart, b: StarPart) => JSON.stringify([a.label, a.kind, a.what, a.files, !!a.planned, a.container ?? null]) === JSON.stringify([b.label, b.kind, b.what, b.files, !!b.planned, b.container ?? null]);
  const wc = new Set((base.containers ?? []).map((c) => c.id)), nc = new Set((next.containers ?? []).map((c) => c.id));
  const wl = new Set(base.design.links.map(linkKey)), nl = new Set(next.design.links.map(linkKey));
  return {
    added: next.design.parts.filter((p) => !was.has(p.id)),
    dropped: base.design.parts.filter((p) => !now.has(p.id)),
    changed: next.design.parts.filter((p) => was.has(p.id) && !same(was.get(p.id)!, p)).map((p) => p.id),
    links: { added: [...nl].filter((k) => !wl.has(k)), dropped: [...wl].filter((k) => !nl.has(k)) },
    containers: { added: [...nc].filter((k) => !wc.has(k)), dropped: [...wc].filter((k) => !nc.has(k)) },
  };
}

/** A diff in one line: "+1 part (Box classification), +1 link". */
export function partsLine(d: StarDiff): string {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  const bits = [
    d.added.length ? `+${n(d.added.length, "part")} (${d.added.map((p) => p.label).join(", ")})` : "",
    d.dropped.length ? `−${n(d.dropped.length, "part")} (${d.dropped.map((p) => p.label).join(", ")})` : "",
    d.changed.length ? `${n(d.changed.length, "part")} changed` : "",
    d.links.added.length ? `+${n(d.links.added.length, "link")}` : "",
    d.links.dropped.length ? `−${n(d.links.dropped.length, "link")}` : "",
    d.containers.added.length ? `+${n(d.containers.added.length, "container")}` : "",
    d.containers.dropped.length ? `−${n(d.containers.dropped.length, "container")}` : "",
  ].filter(Boolean);
  return bits.length ? bits.join(", ") : "no change to the parts";
}

/** The approved version: the current one, or under a proposal the one before it (refused versions aren't kept). */
export function approvedOf(cur: NorthStar | null, version: (n: number) => NorthStar | null): NorthStar | null {
  if (!cur || cur.status === "refused") return null;
  if (cur.status === "approved") return cur;
  return cur.version > 1 ? version(cur.version - 1) : null;
}

/** The needs-you mark on the PM's card and Workshop (toVerify's rule): a proposed version waits on his word. */
export function northStarToVerify(ns: Pick<NorthStar, "status" | "version" | "written"> | null): Verify | null {
  return ns?.status === "proposed" ? { revision: ns.version, since: ns.written, words: "North star to verify" } : null;
}

/** A Mission Control epic's north star: the master blueprint's parts, links and outside things, its history the blueprint's. */
export function starOfBlueprint(epic: string, bp: Pick<Blueprint, "version" | "read_from" | "history" | "parts" | "outside" | "links" | "machines" | "context" | "containers" | "container_links">): NorthStar {
  const last = bp.history.at(-1);
  return {
    epic, dept: "mc", version: bp.version, status: "approved", written: last?.at ?? bp.read_from.date, repo: bp.read_from.repo, read_from: { commit: bp.read_from.commit, date: bp.read_from.date },
    design: {
      parts: bp.parts.map((p) => ({ id: p.id, label: p.label, kind: p.kind, what: p.what, files: p.files.map((f) => f.path), lands: (p.touched_by ?? []).map((t) => `gh#${t.n}`), ...(p.container ? { container: p.container } : {}) })),
      links: bp.links.map(({ from, to, label }) => ({ from, to, label })),
      machines: bp.machines.map(({ of, start, states, moves }) => ({ of, start, states, moves })),
    },
    outside: bp.outside.map(({ id, label, what }) => ({ id, label, what })), ...c4Fields(bp),
    history: bp.history.map((v) => ({ version: v.version, at: v.at, by: Array.isArray(v.by) ? v.by.join(", ") : v.by, words: "", what: v.what })),
  };
}

// ── plans drawn against it (gh#327, docs/task-lead-workshop.md §2) ─────────────

/** What a plan is checked against: its epic, the approved north star (null: none yet), the one waiting, and what it can't ask for again. */
export type NorthCtx = {
  epic: string;
  star: NorthStar | null;
  proposed?: NorthStar | null;
  refused?: { star: string; words: string }[]; // asks Lannon refused for this ticket: the next revision redraws them
  issue?: boolean; // a Mission Control plan: its north star is the blueprint, and a new part goes in its blueprint change
  added?: string[]; // the parts a Mission Control plan's blueprint change adds
};

const nameOf = (ctx: Pick<NorthCtx, "epic" | "issue">) => (ctx.issue ? "Mission Control's blueprint" : `${ctx.epic}'s north star`);
const stepsWord = (p: Pick<Part, "id" | "steps">) => (p.steps?.length ? p.steps.join(", ") : `the part ${p.id}`);

/** P-NORTH: every part of the plan builds on a part of the north star, or proposes one; P-NORTH-PLANNED: it builds on one with no code yet. */
export function checkNorth(parts: Part[], ctx: NorthCtx): Finding[] {
  if (!ctx.star) return [warn("P-NORTH", `${ctx.issue ? "Mission Control's blueprint can't be read" : `${ctx.epic} has no north star yet`}: the plan isn't checked against one`)];
  const star = ctx.star, ids = new Set([...star.design.parts.map((p) => p.id), ...star.outside.map((o) => o.id), ...(ctx.added ?? [])]);
  const byId = new Map(star.design.parts.map((p) => [p.id, p])), out: Finding[] = [];
  const their = star.design.parts.map((p) => p.id), list = their.length > 8 ? `${their.slice(0, 8).join(", ")}, …` : their.join(", ");
  for (const p of parts) {
    const on = p.builds_on ?? [], a = p.propose;
    if (!on.length && !a) out.push(err("P-NORTH", `the part "${p.label}" builds on no part of ${nameOf(ctx)}: name one in builds_on, or ${ctx.issue ? "add it in the plan's blueprint change" : "propose one"}`));
    for (const x of on) {
      if (!ids.has(x)) out.push(err("P-NORTH", `the part ${p.id} builds on "${x}", which isn't a part of ${nameOf(ctx)} (its parts: ${list})`));
      else if (byId.get(x) && noCode(byId.get(x)!)) out.push(warn("P-NORTH-PLANNED", `${stepsWord(p)} builds on ${x}, which has no code yet: ${stepsWord(p)} is where it starts`));
    }
    if (!a || ids.has(a.id)) continue; // asking for a part it already has: it builds on it
    if (ctx.issue) { out.push(err("P-NORTH", `the part ${p.id} proposes "${a.label}", but Mission Control's north star is the blueprint: add the part in the plan's blueprint change`)); continue; }
    const no = ctx.refused?.find((r) => r.star === a.id);
    if (no) { out.push(err("P-NORTH", `Lannon refused the north-star part "${a.label}": "${no.words.slice(0, 200)}". Draw "${p.label}" on the parts there are, or send a Change`)); continue; }
    out.push(warn("P-NORTH", `"${p.label}" proposes a north-star part, ${a.label}: it goes to the project manager, and ${stepsWord(p)} waits on Lannon's word`));
  }
  // The version the asks would make has to pass the north star's own check, so propose never fails after the plan is saved.
  const asks = askedOf(parts, ctx);
  if (asks.length) for (const f of checkNorthStar(northDraft(star, ctx.proposed ?? null, asks)).filter((x) => x.level === "error")) out.push(err("P-NORTH", `the north-star part${asks.length === 1 ? "" : "s"} ${asks.map((x) => `"${x.label}"`).join(", ")} can't join ${nameOf(ctx)}: ${f.text}`));
  return out;
}

/** The asks a plan sends to the PM: parts it proposes that the north star hasn't got and Lannon hasn't refused. */
export function askedOf(parts: Part[], ctx: NorthCtx): (StarAsk & { part: string; steps: StepId[] })[] {
  if (!ctx.star || ctx.issue) return [];
  const have = new Set([...ctx.star.design.parts.map((p) => p.id), ...ctx.star.outside.map((o) => o.id)]), no = new Set((ctx.refused ?? []).map((r) => r.star));
  return parts.filter((p) => p.propose && !have.has(p.propose.id) && !no.has(p.propose.id)).map((p) => ({ ...p.propose!, part: p.id, steps: p.steps ?? [] }));
}

/**
 * The draft `ops northstar propose` gets: the version waiting (one proposal at a time) or the approved one, with each
 * ask's part, dashed, and its links. Under containers, an ask's part runs in the one it names, else the one of the first part it links to.
 */
export function northDraft(base: NorthStar, waiting: NorthStar | null, asks: StarAsk[]): Record<string, unknown> {
  const on = waiting?.status === "proposed" ? waiting : base, have = new Set(on.design.parts.map((p) => p.id)), key = (l: Link) => `${l.from} → ${l.to}`;
  const home = new Map(on.design.parts.flatMap((p) => (p.container ? [[p.id, p.container] as const] : [])));
  const homeOf = (a: StarAsk) => a.container ?? a.links.map((l) => home.get(l.from === a.id ? l.to : l.from)).find(Boolean);
  const links = new Map(on.design.links.map((l) => [key(l), l]));
  for (const a of asks) for (const l of a.links) links.set(key(l), { from: l.from, to: l.to, ...(l.label ? { label: l.label } : {}) });
  return {
    dept: on.dept, repo: on.repo, read_from: on.read_from,
    design: { parts: [...on.design.parts, ...asks.filter((a) => !have.has(a.id)).map((a) => { const c = on.containers && homeOf(a); return { id: a.id, label: a.label, kind: a.kind, what: a.what, files: [], planned: true, lands: [], ...(c ? { container: c } : {}) }; })], links: [...links.values()], machines: on.design.machines },
    outside: on.outside, ...c4Fields(on),
  };
}

/** The Planner's brief: the approved north star, never one proposed, and how to draw against it. */
export function northSection(epic: string, star: NorthStar | null, issue = false): string[] {
  if (!star) return [`The north star: ${issue ? "Mission Control's blueprint can't be read" : `${epic} has no approved north star yet`}, so the plan isn't checked against one. Leave builds_on out.`];
  const label = new Map([...star.design.parts.map((p) => [p.id, p.label] as const), ...star.outside.map((o) => [o.id, o.label] as const)]);
  return [
    `The north star (${issue ? `Mission Control's master blueprint v${star.version}` : `${epic} v${star.version}`}): the epic's system design, its parts and how they connect.`,
    ...star.design.parts.map((p) => `- ${p.id} (${p.kind}) ${p.label}: ${p.what}${noCode(p) ? " No code yet." : p.files.length ? ` Files: ${p.files.slice(0, 6).join(", ")}${p.files.length > 6 ? ", …" : ""}.` : ""}`),
    ...(star.design.links.length ? [`Links: ${star.design.links.map((l) => `${label.get(l.from) ?? l.from} → ${label.get(l.to) ?? l.to}${l.label ? `: ${l.label}` : ""}`).join("; ")}.`] : []),
    ...(star.outside.length ? [`Outside: ${star.outside.map((o) => `${o.id} (${o.label}${o.what ? `: ${o.what}` : ""})`).join("; ")}.`] : []),
    ...(star.containers?.length ? [`Containers, the pieces that run on their own: ${star.containers.map((c) => `${c.id} (${c.label}: ${star.design.parts.filter((p) => p.container === c.id).map((p) => p.id).join(", ") || "no parts"})`).join("; ")}. A part you propose runs in the container of the first part it links to unless its propose names one (container).`] : []),
    issue
      ? "Every part of your design builds on one or more of these parts: write their ids in the part's builds_on. A part the work really adds goes in the plan's blueprint change, and builds_on names it there."
      : "Every part of your design builds on one or more of these parts: write their ids in the part's builds_on. If what you draw belongs to none of them, don't stretch one to fit. Put propose on the part instead, with the north-star part you'd add ({ id, label, kind, what, links, why }). The project manager gets it as a change to the north star, and the steps on that part wait until Lannon approves it.",
  ];
}

/** The beat's lift: an ask whose part is in the approved north star now stops holding its steps. Refused asks stay until a revision redraws them. */
export function liftNorth(hold: NorthHold, star: NorthStar | null): { hold: NorthHold; lifted: NorthHold["waits"] } {
  const have = new Set(star?.design.parts.map((p) => p.id) ?? []);
  const lifted = hold.waits.filter((w) => !w.refused && have.has(w.star));
  return { hold: { ...hold, waits: hold.waits.filter((w) => !lifted.includes(w)) }, lifted };
}
