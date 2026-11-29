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
import { checkPlan, PART_KINDS, type Design } from "./plan.ts";

export const FOLDERS = ["src/lib", "src/cli", "v2/src"] as const;
export type Layer = "runs" | "screens" | "work" | "keeps" | "outside";
export type Part = {
  id: string; label: string; kind: (typeof PART_KINDS)[number]; what: string; rules: string[]; owns: string[];
  files: { path: string; loc: number }[]; tests: string[];
  layer?: Layer; at?: [number, number, number?]; abbr?: string; // its place on the map (x, y, width) and its short name in the matrix
  touched_by?: { epic: number; n: number; code: string; state: string }[];
};
export type Outside = { id: string; label: string; kind: "external"; what: string; at?: [number, number] };
export type Link = { from: string; to: string; label: string; why: string; via: string[] };
export type Machine = { of: string; source: string; start: string; states: string[]; moves: { from: string; to: string; on: string }[]; note?: string };
export type Sub = { n: number; code: string; title: string; state: string; parts: string[]; files: string[]; new?: [string, string][]; planned?: string[]; outside?: string[]; note?: string };
export type Epic = { n: number; title: string; short: string; what: string; on_main: string; subs: Sub[] };
export type Hot = { path: string; part: string; new: boolean; subs: number[]; open: number[]; epics: number[]; commits_30d: number; loc: number | null };
export type Version = {
  version: number; at: string; by: string | string[]; commit: string; what: string; prs?: number[];
  added?: { parts: string[]; files: string[]; links: string[] }; removed?: { parts: string[]; files: string[]; links: string[] };
};
export type Blueprint = {
  name: string; about: string; version: number;
  read_from: { repo: string; branch: string; commit: string; date: string };
  history: Version[];
  stats: Record<string, number>;
  design: Design;
  parts: Part[]; outside: Outside[]; links: Link[];
  minor_links: { from: string; to: string; imports: number; via: string[] }[];
  machines: Machine[];
  beat?: [string, string, string, string][]; // the heartbeat's tick in its order: name, what, files, part
  epics: Epic[];
  loose_issues: { n: number; title: string; parts: string[]; files: string[] }[];
  hot_files: Hot[];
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
  for (const f of designShape(bp)) out.push(`the design: ${f}`);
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
};
export type FoldInput = { facts: Facts; at: string; by: string | string[]; what: string; prs?: number[]; assign?: Record<string, string>; changes?: Change[] };
export type Folded = { ok: true; bp: Blueprint; added: Version["added"]; removed: Version["removed"] } | { ok: false; unplaced: { file: string; suggest: { part: string; why: string } | null }[]; problems: string[] };

/** The next version: files placed and dropped, the history line written. Derived fields are redone by derive(). */
export function fold(bp: Blueprint, input: FoldInput): Folded {
  const { facts } = input, have = new Set(facts.files), next: Blueprint = structuredClone(bp);
  const ids = new Set(next.parts.map((p) => p.id)), problems: string[] = [];
  const added = { parts: [] as string[], files: [] as string[], links: [] as string[] }, removed = { parts: [] as string[], files: [] as string[], links: [] as string[] };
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
  const placing = Object.assign({}, ...(input.changes ?? []).map((c) => ({ ...c.files, ...c.moves })), input.assign ?? {}) as Record<string, string>;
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
  next.version = bp.version + 1;
  next.read_from = { ...next.read_from, commit: facts.commit, date: facts.date };
  next.history = [...bp.history, { version: next.version, at: input.at, by: input.by, commit: facts.commit, what: input.what, ...(input.prs?.length ? { prs: input.prs } : {}), added, removed }];
  return { ok: true, bp: next, added, removed };
}

/** Lines, stats, the design and the smaller import pairs, from the facts; epics and hot files come from blueprint-read. */
export function derive(bp: Blueprint, facts: Facts): Blueprint {
  const out = structuredClone(bp), owner = ownerOf(out);
  for (const p of out.parts) for (const f of p.files) f.loc = facts.loc[f.path] ?? f.loc;
  const drawn = new Set(out.links.map((l) => `${l.from}>${l.to}`)), pairs = new Map<string, string[]>();
  for (const [f, is] of Object.entries(facts.imports)) {
    const a = owner.get(f); if (!a || isTest(f)) continue;
    for (const i of is) { const b = owner.get(i); if (b && b !== a && !drawn.has(`${a}>${b}`)) { const k = `${a}>${b}`; pairs.set(k, [...(pairs.get(k) ?? []), `${f} → ${i}`]); } }
  }
  out.minor_links = [...pairs.entries()].map(([k, v]) => { const [from, to] = k.split(">"); return { from, to, imports: v.length, via: v.slice(0, 4) }; }).sort((a, b) => b.imports - a.imports || `${a.from}${a.to}`.localeCompare(`${b.from}${b.to}`));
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
