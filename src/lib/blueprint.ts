// The master blueprint (gh#257, docs/blueprint-stays-current.md): the whole app's system design,
// kept in docs/blueprint/blueprint.json and redone from the code at each version. Pure and
// client-safe; the facts come from blueprint-read.ts, the pages from blueprint-render.ts.
//
//   checkBlueprint  what no longer matches the code: a file in no part or two, a part naming a
//                   file that's gone, a link whose part or `via` file isn't there, a machine state
//                   its source no longer names, a design checkPlan's shape rules refuse
//   suggestPart     where an unplaced file most likely goes: the part most of its imports and
//                   importers sit in. A suggestion only; a fold never places a source file by it
//   fold            the next version: files placed, gone files dropped, tests placed by name or
//                   imports, everything derived redone, and a history line saying what changed
//
// What a person writes (parts, each file's part, links, machines, the beat) changes only by a fold
// or a hand edit a fold records. Everything else (lines, tests, epics, hot files) is derived.
import { checkC4, edgesOf, importCheck } from "./blueprint-c4.ts";
import { checkPlan, PART_KINDS, type Design } from "./plan.ts";

export const FOLDERS = ["src/lib", "src/cli", "v2/src"] as const;
export type Layer = "runs" | "screens" | "work" | "keeps" | "outside";
export type Part = {
  id: string; label: string; kind: (typeof PART_KINDS)[number]; what: string; rules: string[]; owns: string[];
  files: { path: string; loc: number }[]; tests: string[];
  layer?: Layer; at?: [number, number, number?]; abbr?: string; // its place on the map (x, y, width) and its short name in the matrix
  touched_by?: { epic: number; n: number; code: string; state: string }[];
  container?: string; // the container (C4 level 2) it runs in
};
export type Outside = { id: string; label: string; kind: "external"; what: string; at?: [number, number] };
export type Link = { from: string; to: string; label: string; why: string; via: string[]; imports?: number }; // imports: its strength, derived
// C4 (gh#361, gh#373): level 1 is who uses the app and what it talks to, level 2 the pieces that run on
// their own; parts are level 3, their files level 4. `line` is the box's one plain line; `at` its place.
export type Actor = { id: string; label: string; line: string; what: string; at?: [number, number, number?] }; // at: x, y and its width when not the template's
export type C4Link = { from: string; to: string; label: string; why: string; via: string[] };
export type Context = { system: { id: string; label: string; line: string; what: string; at?: [number, number] }; people: Actor[]; systems: Actor[]; links: C4Link[] };
export type Container = Actor & { runs: string };
export type Machine = { of: string; source: string; start: string; states: string[]; moves: { from: string; to: string; on: string }[]; note?: string };
export type Sub = { n: number; code: string; title: string; state: string; parts: string[]; files: string[]; new?: [string, string][]; planned?: string[]; outside?: string[]; note?: string };
export type Epic = { n: number; title: string; short: string; what: string; on_main: string; subs: Sub[] };
export type Hot = { path: string; part: string; new: boolean; subs: number[]; open: number[]; epics: number[]; commits_30d: number; loc: number | null };
export type Version = {
  version: number; at: string; by: string | string[]; commit: string; what: string; prs?: number[];
  added?: { parts: string[]; files: string[]; links: string[]; containers?: string[] }; removed?: { parts: string[]; files: string[]; links: string[]; containers?: string[] };
  folded?: string[]; // the proposals this version took in (plan:gh#N:r3, roadmap:gh#257:r2), so none is folded twice
};
export type Blueprint = {
  name: string; about: string; version: number;
  read_from: { repo: string; branch: string; commit: string; date: string };
  history: Version[];
  stats: Record<string, number>;
  design: Design;
  parts: Part[]; outside: Outside[]; links: Link[];
  context?: Context; containers?: Container[]; container_links?: C4Link[];
  minor_links: { from: string; to: string; imports: number; via: string[] }[];
  machines: Machine[];
  beat?: [string, string, string, string][]; // the heartbeat's tick in its order: name, what, files, part
  epics: Epic[];
  loose_issues: { n: number; title: string; parts: string[]; files: string[] }[];
  hot_files: Hot[];
  board?: string[]; // the hot-file board's files (gh#259, hot-files.ts): a Builder waits on one another ticket holds
};

/** What the code says at one commit: the files, their lines and imports, and a way to read a source. */
export type Facts = {
  commit: string; date: string;
  files: string[]; // every file under FOLDERS, sorted
  loc: Record<string, number>;
  imports: Record<string, string[]>; // in-repo imports of every .ts/.tsx under src and v2/src (V1's too)
  source: (path: string) => string | null;
  recent: Record<string, number>; // commits touching each file in the month before `date`
  commands: number; // ops's top-level commands
};

const isTest = (f: string) => f.includes("/__tests__/");
const base = (f: string) => f.split("/").pop()!.replace(/\.(test|spec)\.tsx?$|\.(tsx?|css)$/, "");
export const ownerOf = (bp: Pick<Blueprint, "parts">) => {
  const m = new Map<string, string>();
  for (const p of bp.parts) { for (const f of p.files) m.set(f.path, p.id); for (const t of p.tests) m.set(t, p.id); }
  return m;
};

/** Every way the blueprint no longer matches the code. Empty when it all holds. */
export function checkBlueprint(bp: Blueprint, facts: Facts): string[] {
  const out: string[] = [], seen = new Map<string, string>(), have = new Set(facts.files);
  const ids = new Set([...bp.parts, ...bp.outside].map((p) => p.id));
  for (const p of bp.parts) for (const f of [...p.files.map((x) => x.path), ...p.tests]) {
    if (seen.has(f)) out.push(`${f} is in two parts: ${seen.get(f)} and ${p.id}`);
    seen.set(f, p.id);
    if (!have.has(f)) out.push(`${f} is in ${p.id}, but it isn't on main any more`);
  }
  for (const f of facts.files) if (!seen.has(f)) out.push(`${f} is in no part`);
  for (const l of bp.links) {
    if (!ids.has(l.from) || !ids.has(l.to)) out.push(`the link ${l.from} → ${l.to} names a part that isn't one`);
    for (const v of l.via) {
      if (!have.has(v)) out.push(`the link ${l.from} → ${l.to} is carried by ${v}, which isn't on main`);
      else if (seen.get(v) !== l.from && seen.get(v) !== l.to) out.push(`the link ${l.from} → ${l.to} is carried by ${v}, which is in ${seen.get(v)}, at neither end`);
    }
  }
  for (const m of bp.machines) {
    const file = m.source.split(" ")[0], src = facts.source(file);
    if (src === null) { out.push(`the machine "${m.of}" reads from ${file}, which isn't on main`); continue; }
    for (const s of m.states) if (!src.includes(`"${s}"`)) out.push(`the machine "${m.of}": ${file} no longer names the state "${s}"`);
  }
  for (const e of bp.epics) for (const s of e.subs) for (const p of s.parts) if (!ids.has(p)) out.push(`#${s.n} names the part ${p}, which isn't one`);
  for (const f of bp.board ?? []) if (!seen.has(f)) out.push(`the hot-file board names ${f}, which is in no part`);
  for (const f of designShape(bp)) out.push(`the design: ${f}`);
  out.push(...checkC4(bp, have));
  return out;
}

/** The design in #174's shape, so plan-view.tsx's DesignPicture draws it like any plan. */
export const designOf = (bp: Pick<Blueprint, "parts" | "outside" | "links" | "machines">): Design => ({
  parts: [...bp.parts, ...bp.outside].map((p) => ({ id: p.id, label: p.label, kind: p.kind })),
  links: bp.links.map(({ from, to, label }) => ({ from, to, label })),
  machines: bp.machines.map(({ of, start, states, moves }) => ({ of, start, states, moves })),
});
function designShape(bp: Blueprint): string[] {
  const probe = { key: "gh#257", revision: 1, status: "proposed", written: "2026-11-29T00:00:00Z", summary: "blueprint", design: designOf(bp), questions: [], approved: null, changes: [],
    steps: [{ id: "S1", title: "x", subtask: null, changes: ["docs/blueprint"], depends_on: [], criteria: ["x"], size: { est: "S" } }] };
  return checkPlan(probe).filter((f) => f.rule === "P-SHAPE").map((f) => f.text);
}

/** The part most of a file's in-scope imports and importers sit in, or null when nothing links it. */
export function suggestPart(file: string, imports: Facts["imports"], owner: Map<string, string>): { part: string; why: string } | null {
  const n = new Map<string, number>();
  const bump = (f: string) => { const p = owner.get(f); if (p) n.set(p, (n.get(p) ?? 0) + 1); };
  for (const i of imports[file] ?? []) bump(i);
  for (const [f, is] of Object.entries(imports)) if (is.includes(file)) bump(f);
  const top = [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (!top.length) return null;
  return { part: top[0][0], why: top.slice(0, 3).map(([p, k]) => `${p} ${k}`).join(", ") };
}

/** A test's part, by rule: the module it's named for, else the part it imports most; a fixture goes with the test its folder names. */
export function testPart(test: string, facts: Facts, owner: Map<string, string>): string | null {
  const fx = /\/__tests__\/fixtures\/([^/]+)\//.exec(test) ?? /\/__tests__\/fixtures\/([^/.]+)/.exec(test);
  if (fx) {
    const t = facts.files.find((f) => isTest(f) && base(f) === fx[1]) ?? facts.files.find((f) => isTest(f) && fx[1].startsWith(base(f)));
    if (t && owner.get(t)) return owner.get(t)!;
  }
  const named = facts.files.filter((f) => !isTest(f) && base(f) === base(test) && owner.has(f));
  const near = named.filter((f) => f.startsWith("v2/") === test.startsWith("v2/"));
  if ((near.length || named.length) === 1) return owner.get((near[0] ?? named[0]))!;
  return suggestPart(test, facts.imports, owner)?.part ?? null;
}

/** A blueprint change, as a plan or roadmap proposes it (§2.2): new parts, where new files go, links added and dropped, files moving part. */
export type Change = {
  why?: string;
  parts?: (Omit<Part, "files" | "tests"> & { layer: Layer })[];
  files?: Record<string, string>;
  links?: { add?: Link[]; drop?: { from: string; to: string }[] };
  moves?: Record<string, string>;
  // C4 (gh#373): containers added, each part's container (`homes`), container links added and dropped, the context replaced
  containers?: Container[]; homes?: Record<string, string>; container_links?: { add?: C4Link[]; drop?: { from: string; to: string }[] }; context?: Context;
};
export type FoldInput = { facts: Facts; at: string; by: string | string[]; what: string; prs?: number[]; assign?: Record<string, string>; changes?: Change[]; folded?: string[] };
export type Folded = { ok: true; bp: Blueprint; added: NonNullable<Version["added"]>; removed: NonNullable<Version["removed"]>; skipped: string[] } | { ok: false; unplaced: { file: string; suggest: { part: string; why: string } | null }[]; problems: string[] };

/** The next version: files placed and dropped, the history line written. Derived fields are redone by derive(). */
export function fold(bp: Blueprint, input: FoldInput): Folded {
  const { facts } = input, have = new Set(facts.files), next: Blueprint = structuredClone(bp);
  const ids = new Set(next.parts.map((p) => p.id)), problems: string[] = [];
  const added = { parts: [] as string[], files: [] as string[], links: [] as string[], containers: [] as string[] }, removed = { parts: [] as string[], files: [] as string[], links: [] as string[], containers: [] as string[] };
  for (const p of next.parts) {
    for (const f of p.files) if (!have.has(f.path)) removed.files.push(f.path);
    for (const t of p.tests) if (!have.has(t)) removed.files.push(t);
    p.files = p.files.filter((f) => have.has(f.path)); p.tests = p.tests.filter((t) => have.has(t));
  }
  for (const c of input.changes ?? []) {
    for (const np of c.parts ?? []) {
      if (ids.has(np.id) || next.outside.some((o) => o.id === np.id)) { problems.push(`the new part ${np.id} is already a part`); continue; }
      next.parts.push({ ...np, files: [], tests: [] }); ids.add(np.id); added.parts.push(np.id);
    }
    for (const d of c.links?.drop ?? []) {
      const had = next.links.length; next.links = next.links.filter((l) => !(l.from === d.from && l.to === d.to));
      if (next.links.length === had) problems.push(`the link ${d.from} → ${d.to} to drop isn't there`); else removed.links.push(`${d.from} → ${d.to}`);
    }
  }
  const proposed = Object.assign({}, ...(input.changes ?? []).map((c) => ({ ...c.files, ...c.moves }))) as Record<string, string>;
  const skipped = Object.keys(proposed).filter((f) => !have.has(f) && !(input.assign ?? {})[f]); // a plan named it, but it was never made
  const placing = { ...Object.fromEntries(Object.entries(proposed).filter(([f]) => have.has(f))), ...input.assign } as Record<string, string>;
  for (const [f, p] of Object.entries(placing)) {
    if (!ids.has(p)) { problems.push(`${f} is assigned to ${p}, which isn't a part`); continue; }
    if (!have.has(f)) { problems.push(`${f} is assigned, but it isn't on main`); continue; }
    for (const q of next.parts) { q.files = q.files.filter((x) => x.path !== f); q.tests = q.tests.filter((x) => x !== f); }
    const part = next.parts.find((q) => q.id === p)!;
    if (isTest(f)) part.tests.push(f); else part.files.push({ path: f, loc: facts.loc[f] ?? 0 });
    if (!bp.parts.some((q) => q.files.some((x) => x.path === f) || q.tests.includes(f))) added.files.push(f);
  }
  const known = new Set([...ids, ...next.outside.map((o) => o.id)]);
  for (const c of input.changes ?? []) for (const l of c.links?.add ?? []) {
    if (!known.has(l.from) || !known.has(l.to)) { problems.push(`the link ${l.from} → ${l.to} names a part that isn't one`); continue; }
    if (next.links.some((x) => x.from === l.from && x.to === l.to)) { problems.push(`the link ${l.from} → ${l.to} is already there`); continue; }
    next.links.push(l); added.links.push(`${l.from} → ${l.to}`);
  }
  for (const c of input.changes ?? []) {
    for (const k of c.containers ?? []) {
      if ((next.containers ?? []).some((x) => x.id === k.id) || known.has(k.id)) { problems.push(`the new container ${k.id} is already one`); continue; }
      next.containers = [...(next.containers ?? []), k]; added.containers.push(k.id);
    }
    for (const [p, k] of Object.entries(c.homes ?? {})) { const part = next.parts.find((q) => q.id === p); if (part) part.container = k; else problems.push(`${p} is given a container, but it isn't a part`); }
    for (const d of c.container_links?.drop ?? []) {
      const had = (next.container_links ?? []).length; next.container_links = (next.container_links ?? []).filter((l) => !(l.from === d.from && l.to === d.to));
      if (next.container_links.length === had) problems.push(`the container link ${d.from} → ${d.to} to drop isn't there`); else removed.links.push(`${d.from} → ${d.to}`);
    }
    for (const l of c.container_links?.add ?? []) {
      if ((next.container_links ?? []).some((x) => x.from === l.from && x.to === l.to)) { problems.push(`the container link ${l.from} → ${l.to} is already there`); continue; }
      next.container_links = [...(next.container_links ?? []), l]; added.links.push(`${l.from} → ${l.to}`);
    }
    if (c.context) next.context = c.context;
  }
  let owner = ownerOf(next);
  const unplaced = facts.files.filter((f) => !isTest(f) && !owner.has(f));
  if (unplaced.length || problems.length) return { ok: false, unplaced: unplaced.map((file) => ({ file, suggest: suggestPart(file, facts.imports, owner) })), problems };
  for (const t of facts.files.filter((f) => isTest(f) && !owner.has(f))) {
    const p = testPart(t, facts, owner);
    if (!p) { problems.push(`${t} is a test no rule places: assign it`); continue; }
    next.parts.find((q) => q.id === p)!.tests.push(t); added.files.push(t); owner = ownerOf(next);
  }
  if (problems.length) return { ok: false, unplaced: [], problems };
  for (const p of next.parts) { p.files.sort((a, b) => a.path.localeCompare(b.path)); p.tests.sort(); }
  for (const l of next.links) l.via = l.via.filter((v) => have.has(v) || !removed.files.includes(v));
  for (const x of [added, removed] as { containers?: string[] }[]) if (!x.containers?.length) delete x.containers;
  next.version = bp.version + 1;
  next.read_from = { ...next.read_from, commit: facts.commit, date: facts.date };
  const by = Array.isArray(input.by) ? input.by : [input.by];
  next.history = [...bp.history, { version: next.version, at: input.at, by: input.by, commit: facts.commit, what: input.what.trim() || whatOf(by, added, removed), ...(input.prs?.length ? { prs: input.prs } : {}), added, removed, ...(input.folded?.length ? { folded: input.folded } : {}) }];
  return { ok: true, bp: next, added, removed, skipped };
}

/** Lines, stats, the design and the smaller import pairs, from the facts; epics and hot files come from blueprint-read. */
export function derive(bp: Blueprint, facts: Facts): Blueprint {
  const out = structuredClone(bp);
  for (const p of out.parts) for (const f of p.files) f.loc = facts.loc[f.path] ?? f.loc;
  const ic = importCheck(out, edgesOf(facts.imports));
  for (const l of out.links) { const k = `${l.from}>${l.to}`; if (k in ic.strength) l.imports = ic.strength[k]; else delete l.imports; }
  out.minor_links = ic.undrawn;
  out.design = designOf(out);
  const src = facts.files.filter((f) => !isTest(f));
  out.stats = {
    parts: out.parts.length, source_files: src.length, test_files: facts.files.length - src.length, files: facts.files.length,
    lines: src.reduce((a, f) => a + (facts.loc[f] ?? 0), 0), links: out.links.length, epics: out.epics.length,
    sub_issues: out.epics.reduce((a, e) => a + e.subs.length, 0), open_sub_issues: out.epics.reduce((a, e) => a + e.subs.filter((s) => s.state === "open").length, 0), ops_commands: facts.commands,
  };
  for (const p of out.parts) p.touched_by = out.epics.flatMap((e) => e.subs.filter((s) => s.parts.includes(p.id)).map((s) => ({ epic: e.n, n: s.n, code: s.code, state: s.state })));
  return out;
}

/** Hot files, the ones many epics share: named by three or more sub-issues of the open epics, or by two or more of those epics. `open` is who still holds them. */
export function hotFiles(bp: Blueprint, facts: Facts): Hot[] {
  const owner = ownerOf(bp), have = new Set(facts.files), hot = new Map<string, { part: string; isNew: boolean; subs: number[]; open: number[]; epics: Set<number> }>();
  for (const e of bp.epics) for (const s of e.subs) {
    const named: [string, string][] = [...s.files.map((f) => [f, owner.get(f) ?? "?"] as [string, string]), ...(s.new ?? []).filter(([f]) => !f.startsWith("~")).map(([f, p]) => [f.replace(/ \(.*\)$/, ""), p] as [string, string]), ...(s.planned ?? []).map((f) => [f, owner.get(f) ?? "ticket"] as [string, string])];
    for (const [f, p] of named) { const h = hot.get(f) ?? { part: owner.get(f) ?? p, isNew: !have.has(f), subs: [], open: [], epics: new Set<number>() }; if (!h.subs.includes(s.n)) { h.subs.push(s.n); if (s.state === "open") h.open.push(s.n); } h.epics.add(e.n); hot.set(f, h); }
  }
  return [...hot.entries()].filter(([, h]) => h.subs.length >= 3 || h.epics.size >= 2)
    .map(([path, h]) => ({ path, part: h.part, new: h.isNew, subs: h.subs, open: h.open, epics: [...h.epics], commits_30d: facts.recent[path] ?? 0, loc: h.isNew ? null : facts.loc[path] ?? null }))
    .sort((a, b) => b.epics.length - a.epics.length || b.open.length - a.open.length || b.subs.length - a.subs.length || b.commits_30d - a.commits_30d || a.path.localeCompare(b.path));
}

/** What changed from one version to the next, in one line each: for a brief or the weekly report. */
export function since(bp: Pick<Blueprint, "history">, from: number): Version[] {
  return bp.history.filter((v) => v.version > from);
}

// ── a proposed change (§2.2): checked when a plan or roadmap is proposed ─────────────────────────

/** What a change is checked against: the blueprint's part ids (outside ones too) and its placed files. */
export type Known = { parts: string[]; files: string[] };
export const knownOf = (bp: Pick<Blueprint, "parts" | "outside">): Known => ({ parts: [...bp.parts, ...bp.outside].map((p) => p.id), files: [...ownerOf(bp).keys()] });
const LAYERS: Layer[] = ["runs", "screens", "work", "keeps"];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const texts = (x: unknown) => Array.isArray(x) && x.every(isText);
const inFolders = (f: string) => FOLDERS.some((d) => f.startsWith(`${d}/`));

/**
 * Every reason a proposed change can't be folded, as one line each (B-SHAPE: not a change; B-PART: a
 * new part that's already one, or a file sent to a part that isn't; B-LINK: a link naming one; B-FILE:
 * a path outside the three folders, or a "new" file that already has a part). With no blueprint to
 * check against (known null), only the shape is checked. Files that don't exist yet are fine.
 */
export function checkChange(raw: unknown, known: Known | null): string[] {
  if (raw === undefined) return [];
  if (!isObj(raw)) return ["B-SHAPE: the blueprint change isn't an object { why, parts, files, links, moves }"];
  const out: string[] = [];
  if (raw.why !== undefined && !isText(raw.why)) out.push("B-SHAPE: why isn't text");
  const parts = raw.parts === undefined ? [] : raw.parts;
  if (!Array.isArray(parts) || !parts.every((p) => isObj(p) && isText(p.id) && /^[a-z][a-z0-9-]*$/.test(p.id) && isText(p.label) && PART_KINDS.includes(p.kind as Part["kind"]) && LAYERS.includes(p.layer as Layer) && isText(p.what) && texts(p.rules) && texts(p.owns)))
    out.push(`B-SHAPE: parts isn't a list of { id (lower-case), label, kind: ${PART_KINDS.join(" | ")}, layer: ${LAYERS.join(" | ")}, what, rules, owns }`);
  const maps = (k: "files" | "moves") => raw[k] === undefined ? {} : isObj(raw[k]) && Object.values(raw[k] as object).every(isText) ? (raw[k] as Record<string, string>) : (out.push(`B-SHAPE: ${k} isn't { "<file>": "<part>" }`), {});
  const files = maps("files"), moves = maps("moves");
  const l = raw.links === undefined ? {} : raw.links;
  const link = (x: unknown) => isObj(x) && isText(x.from) && isText(x.to) && isText(x.label) && isText(x.why) && texts(x.via);
  const add = isObj(l) && Array.isArray(l.add ?? []) && ((l.add ?? []) as unknown[]).every(link) ? ((l.add ?? []) as Link[]) : (out.push("B-SHAPE: links.add isn't a list of { from, to, label, why, via }"), []);
  const drop = isObj(l) && Array.isArray(l.drop ?? []) && ((l.drop ?? []) as unknown[]).every((x) => isObj(x) && isText(x.from) && isText(x.to)) ? ((l.drop ?? []) as { from: string; to: string }[]) : (out.push("B-SHAPE: links.drop isn't a list of { from, to }"), []);
  if (out.length || !known) return out;
  const fresh = new Set((parts as Part[]).map((p) => p.id)), all = new Set([...known.parts, ...fresh]), placed = new Set(known.files);
  for (const p of fresh) if (known.parts.includes(p)) out.push(`B-PART: the new part ${p} is already a part`);
  for (const [f, p] of Object.entries(files)) {
    if (!inFolders(f)) out.push(`B-FILE: ${f} isn't under ${FOLDERS.join(", ")}`);
    else if (placed.has(f)) out.push(`B-FILE: ${f} already has a part: move it with moves, not files`);
    if (!all.has(p)) out.push(`B-PART: ${f} goes to ${p}, which isn't a part`);
  }
  for (const [f, p] of Object.entries(moves)) {
    if (!placed.has(f)) out.push(`B-FILE: ${f} has no part to move from: place it with files`);
    if (!all.has(p)) out.push(`B-PART: ${f} moves to ${p}, which isn't a part`);
  }
  for (const x of [...add, ...drop]) if (!all.has(x.from) || !all.has(x.to)) out.push(`B-LINK: the link ${x.from} → ${x.to} names a part that isn't one`);
  return out;
}

/** The history line a fold writes when it's given none: who, and what the changes added. */
export function whatOf(by: string[], added: NonNullable<Version["added"]>, removed: NonNullable<Version["removed"]>): string {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  const bits = [
    added.parts.length ? `new part${added.parts.length === 1 ? "" : "s"} ${added.parts.join(", ")}` : "",
    added.containers?.length ? `${n(added.containers.length, "container")} drawn` : "",
    added.files.length ? `${n(added.files.length, "file")} placed` : "",
    added.links.length ? `${n(added.links.length, "link")} added` : "",
    removed.files.length ? `${n(removed.files.length, "file")} gone` : "",
    removed.links.length ? `${n(removed.links.length, "link")} dropped` : "",
  ].filter(Boolean);
  return `${by.join(", ")}: ${bits.length ? bits.join("; ") : "nothing in the architecture changed"}.`;
}

/** The merged PRs a fold takes in, from `git log --first-parent --merges --format=%H%x09%s`: each with the issue its branch names. */
export function mergesOf(log: string): { sha: string; pr: number; issue: number | null }[] {
  return log.split("\n").map((l) => /^([0-9a-f]+)\tMerge pull request #(\d+) from [^/\s]+\/(\S+)/.exec(l)).filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ sha: m[1].slice(0, 7), pr: Number(m[2]), issue: Number(/^issue\/(\d+)/.exec(m[3])?.[1]) || null })).reverse();
}

/** The proposals a fold has already taken in, across every version. */
export const foldedOf = (bp: Pick<Blueprint, "history">) => new Set(bp.history.flatMap((v) => v.folded ?? []));

/** A proposed change in one line, for the plan card and the Workshop: "Blueprint: +1 part (Workshops), 6 files, +2 links". */
export function changeLine(c: Change): string {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`, parts = c.parts ?? [];
  const bits = [
    parts.length ? `+${n(parts.length, "part")} (${parts.map((p) => p.label).join(", ")})` : "",
    Object.keys(c.files ?? {}).length ? n(Object.keys(c.files ?? {}).length, "file") : "",
    Object.keys(c.moves ?? {}).length ? `${n(Object.keys(c.moves ?? {}).length, "file")} moved` : "",
    c.links?.add?.length ? `+${n(c.links.add.length, "link")}` : "",
    c.links?.drop?.length ? `−${n(c.links.drop.length, "link")}` : "",
  ].filter(Boolean);
  return `Blueprint: ${bits.length ? bits.join(", ") : "no change"}`;
}

// ── what changed, by version (§2.4, §2.5) ─────────────────────────────────────────────────────

/** The parts each version changed: parts it added, parts its files went into, both ends of each link it added or dropped. */
export function changedParts(bp: Pick<Blueprint, "parts" | "history">): Record<number, string[]> {
  const owner = ownerOf(bp), out: Record<number, string[]> = {};
  for (const v of bp.history) {
    const ends = [...(v.added?.links ?? []), ...(v.removed?.links ?? [])].flatMap((l) => l.split(" → "));
    const ps = [...(v.added?.parts ?? []), ...(v.added?.files ?? []).map((f) => owner.get(f)).filter((p): p is string => !!p), ...ends];
    out[v.version] = [...new Set(ps)].filter((p) => bp.parts.some((q) => q.id === p)).sort();
  }
  return out;
}

/** The weekly report's line (Q2: on the digest draft page): every version dated in the week, or null when none was. */
export function weekLine(bp: Pick<Blueprint, "history">, from: string, to: string): { head: string; versions: { version: number; at: string; what: string }[] } | null {
  const vs = bp.history.filter((v) => v.at >= from && v.at <= to);
  if (!vs.length) return null;
  const first = vs[0].version - 1, last = vs[vs.length - 1].version;
  const added = (k: "parts" | "files" | "links") => vs.reduce((a, v) => a + (v.added?.[k].length ?? 0), 0);
  const parts = vs.flatMap((v) => v.added?.parts ?? []);
  const bits = [parts.length ? `new part${parts.length === 1 ? "" : "s"} ${parts.join(", ")}` : "", `${added("files")} file${added("files") === 1 ? "" : "s"} placed`, added("links") ? `${added("links")} link${added("links") === 1 ? "" : "s"} added` : ""].filter(Boolean);
  return { head: `Architecture: ${first ? `v${first} → ` : ""}v${last}. ${bits.join("; ")}.`, versions: vs.map(({ version, at, what }) => ({ version, at, what })) };
}
