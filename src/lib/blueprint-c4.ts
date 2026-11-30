// The blueprint at C4 levels (gh#373, C4-2 of gh#361): level 1 the context (who uses Mission Control,
// the outside systems), level 2 its containers (the pieces that run on their own), level 3 the parts,
// level 4 their files. Pure and client-safe: the import edges come in from imports.ts (gh#363).
//
//   checkC4       the levels hold together: every part in one container that is one, every part link
//                 that crosses containers drawn between them, every link's ends and files there
//   importCheck   the parts' links against the code, both ways: a link no import backs ("drawn but not
//                 in the code"), and imports across two parts no link draws ("in the code but not
//                 drawn"), with their counts; a link's strength is its import count
//   c4Views       each level as the template draws it (layoutPlaced, layoutColumns): one picture a level
//   boxText       a box's words as the template sets them, for blueprint.html and the PM's Workshop alike
//
// An epic's north star (gh#392) is checked and drawn by the same functions: northstar.ts c4Of gives it this shape.
import { AGENT_BOX, layoutColumns, layoutPlaced, type Laid, type LBox } from "../../v2/src/lib/plan-layout.ts";
import type { Blueprint, C4Link, Facts, Link, Part } from "./blueprint.ts";

/** What the levels are checked and drawn from: the blueprint, or an epic's north star in its shape. */
export type C4Design = Pick<Blueprint, "context" | "containers" | "container_links"> & { parts: Pick<Part, "id" | "label" | "files" | "container">[]; links: Pick<Link, "from" | "to" | "label" | "imports">[] };

export type Edge = { from: string; to: string };
export type Crossing = { from: string; to: string; imports: number; via: string[] };
export type Unbacked = { from: string; to: string; label: string; back: number }; // back: imports the other way

const isTest = (f: string) => f.includes("/__tests__/");
const key = (a: string, b: string) => `${a}>${b}`;
const owners = (bp: Pick<C4Design, "parts">) => new Map(bp.parts.flatMap((p) => p.files.map((f) => [f.path, p.id] as const)));

/** Facts' imports as edges, the shape importGraph gives. */
export const edgesOf = (imports: Facts["imports"]): Edge[] => Object.entries(imports).flatMap(([from, to]) => to.map((t) => ({ from, to: t })));

/** Every import from one part's source files into another's, by pair, most first; tests and files in no part left out. */
export function crossings(bp: Pick<C4Design, "parts">, edges: Edge[]): Crossing[] {
  const own = owners(bp), pairs = new Map<string, string[]>();
  for (const e of edges) {
    const a = own.get(e.from), b = own.get(e.to);
    if (a && b && a !== b && !isTest(e.from)) pairs.set(key(a, b), [...(pairs.get(key(a, b)) ?? []), `${e.from} → ${e.to}`]);
  }
  return [...pairs].map(([k, v]) => { const [from, to] = k.split(">"); return { from, to, imports: v.length, via: v }; })
    .sort((a, b) => b.imports - a.imports || key(a.from, a.to).localeCompare(key(b.from, b.to)));
}

/** The drawn links between parts against the imports: the ones no import backs, the crossings no link draws, and each link's count. Links to an outside box aren't files, so aren't checked. */
export function importCheck(bp: Pick<C4Design, "parts" | "links">, edges: Edge[]): { unbacked: Unbacked[]; undrawn: Crossing[]; strength: Record<string, number> } {
  const ids = new Set(bp.parts.map((p) => p.id)), all = crossings(bp, edges), n = new Map(all.map((c) => [key(c.from, c.to), c.imports]));
  const between = bp.links.filter((l) => ids.has(l.from) && ids.has(l.to)), drawn = new Set(between.map((l) => key(l.from, l.to)));
  return {
    unbacked: between.filter((l) => !n.get(key(l.from, l.to))).map((l) => ({ from: l.from, to: l.to, label: l.label, back: n.get(key(l.to, l.from)) ?? 0 })),
    undrawn: all.filter((c) => !drawn.has(key(c.from, c.to))).map((c) => ({ ...c, via: c.via.slice(0, 4) })),
    strength: Object.fromEntries(between.map((l) => [key(l.from, l.to), n.get(key(l.from, l.to)) ?? 0])),
  };
}

/** One line for each, as `ops blueprint check` says them. */
export const unbackedLine = (u: Unbacked) => `the link ${u.from} → ${u.to} (${u.label}) is drawn but not in the code: no file of ${u.from} imports one of ${u.to}${u.back ? ` (${u.back} import${u.back === 1 ? "" : "s"} run the other way)` : ""}`;
export const undrawnLine = (c: Crossing) => `${String(c.imports).padStart(4)}  ${c.from} → ${c.to}, in the code but not drawn (${c.via[0]})`;

/** Every way the C4 levels don't hold together. Empty for a blueprint without them (v5 and before). With no `have`, the files a link names aren't looked for. */
export function checkC4(bp: C4Design, have?: Set<string>, o: { name?: string; where?: string } = {}): string[] {
  if (!bp.containers) return [];
  const out: string[] = [], cs = new Set<string>(), parts = new Set(bp.parts.map((p) => p.id)), home = new Map<string, string>();
  for (const c of bp.containers) { if (cs.has(c.id) || parts.has(c.id)) out.push(`the container ${c.id} is named twice`); cs.add(c.id); }
  for (const p of bp.parts) {
    if (!p.container) out.push(`the part ${p.id} names no container`);
    else if (!cs.has(p.container)) out.push(`the part ${p.id} is in ${p.container}, which isn't a container`);
    else home.set(p.id, p.container);
  }
  for (const c of bp.containers) if (![...home.values()].includes(c.id)) out.push(`the container ${c.id} holds no part`);
  const own = owners(bp), cl = bp.container_links ?? [], drawn = new Set(cl.map((l) => key(l.from, l.to))), out2 = new Set(bp.context?.systems.map((s) => s.id));
  const files = (what: string, l: C4Link, at?: string[]) => {
    for (const v of l.via) {
      if (have && !have.has(v)) out.push(`the ${what} link ${l.from} → ${l.to} is carried by ${v}, which isn't ${o.where ?? "on main"}`);
      else if (at && !at.includes(home.get(own.get(v) ?? "") ?? "")) out.push(`the ${what} link ${l.from} → ${l.to} is carried by ${v}, which ${at.length === 1 ? `doesn't run in ${at[0]}` : "runs in neither"}`);
    }
  };
  // A container link runs to another container, or to an outside system of the context (gh#392): its files then run in the first.
  for (const l of cl) {
    if (!cs.has(l.from) || !(cs.has(l.to) || out2.has(l.to))) out.push(`the container link ${l.from} → ${l.to} names a container that isn't one`);
    else files("container", l, cs.has(l.to) ? [l.from, l.to] : [l.from]);
  }
  for (const l of bp.links) {
    const a = home.get(l.from), b = home.get(l.to);
    if (a && b && a !== b && !drawn.has(key(a, b))) out.push(`the link ${l.from} → ${l.to} runs from ${a} to ${b}, and no container link does`);
  }
  if (!bp.context) out.push(`the ${o.name ?? "blueprint"} has containers but no context`);
  else {
    const ids = new Set<string>([bp.context.system.id]);
    for (const a of [...bp.context.people, ...bp.context.systems]) { if (ids.has(a.id)) out.push(`the context names ${a.id} twice`); ids.add(a.id); }
    for (const l of bp.context.links) { if (!ids.has(l.from) || !ids.has(l.to)) out.push(`the context link ${l.from} → ${l.to} names one that isn't there`); else files("context", l); }
  }
  return out;
}

// ── the picture, a level at a time ──────────────────────────────────────────────────────────────

/** A box as the template has it: a bold name and two plain lines. `down` is the view a click opens; `parts`, the parts it holds (for lighting an epic). */
export type C4Box = { id: string; label: string; s: string; s2: string; look: "you" | "mc" | "ext" | "plain"; down?: string; parts: string[] };
export type C4View = { id: string; level: 1 | 2 | 3; title: string; up?: string; boxes: C4Box[]; laid: Laid; imports: Record<string, number> };

/** A part's box: the template's height, wide enough for a part's name. */
const PART = { w: 168, h: AGENT_BOX.lr.h, gapX: 88, gapY: 40, pad: 20 };
const pl = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
/** Boxes at their `at`, else in columns by their links. */
function lay(items: { id: string; at?: [number, number, number?]; w?: number }[], links: { from: string; to: string; label: string }[]): Laid {
  if (!items.length || items.some((i) => !i.at)) return layoutColumns(items, links, PART);
  const { w, h } = AGENT_BOX.lr;
  const boxes: LBox[] = items.map((i, n) => ({ id: i.id, x: i.at![0], y: i.at![1], w: i.w ?? i.at![2] ?? w, h, col: 0, row: n }));
  const W = Math.max(...boxes.map((b) => b.x + b.w)) + 24, H = Math.max(...boxes.map((b) => b.y + b.h)) + 16;
  return layoutPlaced(boxes, links.map((l, n) => ({ ...l, back: links.slice(0, n).some((x) => x.from === l.to && x.to === l.from) })), W, H);
}

/** Level 1, level 2 and a level 3 for each container; a blueprint without containers (v5 and before) is one level 3 of every part. Level 4 (a part's files) is a list, not a drawing. `say` gives a part box its two plain lines. */
export function c4Views(bp: C4Design, say?: (p: C4Design["parts"][number]) => [string, string]): C4View[] {
  type P = C4Design["parts"];
  const files = (ps: P) => ps.reduce((a, p) => a + p.files.length, 0);
  const partsView = (id: string, title: string, ps: P, up?: string): C4View => {
    const ids = new Set(ps.map((p) => p.id)), ls = bp.links.filter((l) => ids.has(l.from) && ids.has(l.to));
    return {
      id, level: 3, title, ...(up ? { up } : {}),
      boxes: ps.map((p) => {
        const [s, s2] = say?.(p) ?? [`${pl(p.files.length, "file")} · ${p.files.reduce((a, f) => a + f.loc, 0).toLocaleString("en-US")} lines`, `${pl(bp.links.filter((l) => l.from === p.id || l.to === p.id).length, "link")} · click for files`];
        return { id: p.id, label: p.label, s, s2, look: "plain", down: `p:${p.id}`, parts: [p.id] };
      }),
      laid: lay(ps.map((p) => ({ id: p.id })), ls), imports: Object.fromEntries(ls.map((l) => [key(l.from, l.to), l.imports ?? 0])),
    };
  };
  if (!bp.context || !bp.containers) return [partsView("parts", "The parts", bp.parts)];
  const { system, people, systems, links } = bp.context, cs = bp.containers;
  const inC = (c: string) => bp.parts.filter((p) => p.container === c);
  const l1: C4View = {
    id: "context", level: 1, title: "Context", imports: {},
    boxes: [
      ...people.map((p, i) => ({ id: p.id, label: p.label, s: p.line, s2: "person", look: (i === 0 ? "you" : "plain") as C4Box["look"], parts: [] })),
      { id: system.id, label: system.label, s: system.line, s2: `${pl(cs.length, "container")} · click to open`, look: "mc", down: "containers", parts: bp.parts.map((p) => p.id) },
      ...systems.map((s) => ({ id: s.id, label: s.label, s: s.line, s2: "outside system", look: "ext" as const, parts: [] })),
    ],
    laid: lay([...people, { ...system, w: AGENT_BOX.kick.w }, ...systems], links),
  };
  const ext = systems.filter((s) => (bp.container_links ?? []).some((l) => l.to === s.id)); // the outside systems a container link reaches, laid out with them
  const l2: C4View = {
    id: "containers", level: 2, title: system.label, up: "context", imports: {},
    boxes: [...cs.map((c) => ({ id: c.id, label: c.label, s: c.line, s2: `${pl(inC(c.id).length, "part")} · ${pl(files(inC(c.id)), "file")}`, look: "plain" as const, down: `c:${c.id}`, parts: inC(c.id).map((p) => p.id) })),
      ...ext.map((s) => ({ id: s.id, label: s.label, s: s.line, s2: "outside system", look: "ext" as const, parts: [] }))],
    laid: lay([...cs, ...ext.map(({ id }) => ({ id }))], bp.container_links ?? []),
  };
  return [l1, l2, ...cs.map((c) => partsView(`c:${c.id}`, c.label, inC(c.id), "containers"))];
}

/** A label in two lines of at most `max` characters, split at a space. */
export const two = (s: string, max: number) => { if (s.length <= max) return [s]; const w = s.split(" "); let a = ""; while (w.length && (a + " " + w[0]).trim().length <= max) a = (a + " " + w.shift()).trim(); return [a, w.join(" ")]; };
const fit = (t: string, w: number, px: number) => { const k = Math.floor(w / px); return t.length > k ? `${t.slice(0, k - 1)}…` : t; };

/** A box's words as the template sets them: its name on one line, or on two when it's long (its second plain line then gives way). */
export function boxText(x: Pick<C4Box, "label" | "s" | "s2">, w: number): { cls: "bp-t" | "bp-s" | "bp-s2"; y: number; text: string }[] {
  const k = Math.floor((w - 18) / 6.3), name = x.label.length <= k ? [x.label] : (([a, b]) => [a, fit(b ?? "", w - 18, 6.3)])(two(x.label, k));
  const t = name.map((text, i) => ({ cls: "bp-t" as const, y: 17 + i * 14, text }));
  return name.length > 1 ? [...t, { cls: "bp-s", y: 49, text: fit(x.s, w - 18, 5.4) }] : [...t, { cls: "bp-s", y: 33, text: fit(x.s, w - 18, 5.4) }, { cls: "bp-s2", y: 49, text: fit(x.s2, w - 18, 5.2) }];
}

/** A level-3 wire's width by its import count. */
export const wireWeight = (k: number | undefined) => (k ? (1.2 + Math.min(2.3, Math.log2(k) * 0.5)).toFixed(2) : "1.2");
