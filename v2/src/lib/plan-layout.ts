// Where a plan's pictures put things (gh#174, docs/plans-on-the-map.md §7.1): the step graph,
// the design's parts and links, and each state machine as a strip. No layout library: a dozen
// boxes need only longest-path columns and one ordering pass, the way order.ts already steps a
// project's tickets. Pure and client-safe; the components draw SVG from what this returns.

export type LPt = { x: number; y: number };
export type LBox = { id: string; x: number; y: number; w: number; h: number; col: number; row: number };
/** A wire: its SVG path, its ends, and (on the design) whether it runs back against the columns. */
export type LEdge = { from: string; to: string; d: string; back?: boolean; label?: string; at?: LPt; anchor?: "start" | "end" };
export type Laid = { boxes: LBox[]; edges: LEdge[]; w: number; h: number };

export const STEP_BOX = { w: 164, h: 64 }, PART_BOX = { w: 136, h: 42 };
/** A change set's box (gh#344) grows this much for each sub-task it lists. */
export const STEP_LINE = 13;
/** The sub-task lines a step's box lists: a change set's keys, one each; none for a step with one sub-task or none. */
export const stepLines = (s: { subtask?: string | null; subtasks?: string[] }): string[] => (s.subtasks && s.subtasks.length > 1 ? s.subtasks : []);
const GAP_X = 56, GAP_Y = 18, PAD = 12;
/** Box size and spacing: the full picture's by default; the map card's strip passes its own (tiny boxes, tight gaps). */
export type Spacing = { w: number; h: number; gapX?: number; gapY?: number; pad?: number; wrap?: number; maxRows?: number; pull?: boolean }; // pull: a source sits just before what it feeds

type Node = { id: string; after: string[]; h?: number }; // after: the nodes it comes after (a step's depends_on; a link's from); h: its own height, else the box's

/** Which edges close a cycle (a part that reads one that writes back to it): found by a walk forward from each node in input order, left out of the columns and drawn as return arcs. */
function backEdges(nodes: Node[]): Set<string> {
  const ids = new Set(nodes.map((n) => n.id));
  const next = new Map(nodes.map((n) => [n.id, [] as string[]]));
  for (const n of nodes) for (const a of n.after) if (ids.has(a)) next.get(a)!.push(n.id);
  const state = new Map<string, 1 | 2>(), back = new Set<string>();
  const go = (id: string) => {
    state.set(id, 1);
    for (const b of next.get(id)!) {
      if (state.get(b) === 1) back.add(`${id}>${b}`);
      else if (!state.has(b)) go(b);
    }
    state.set(id, 2);
  };
  for (const n of nodes) if (!state.has(n.id)) go(n.id);
  return back;
}

/** Column = the longest chain before it; row = its place in the column, ordered once by the mean row of what it comes after. */
function place(nodes: Node[], box: Spacing): { boxes: LBox[]; back: Set<string> } {
  const gx = box.gapX ?? GAP_X, gy = box.gapY ?? GAP_Y, pad = box.pad ?? PAD;
  const back = backEdges(nodes);
  const ids = new Set(nodes.map((n) => n.id));
  const after = new Map(nodes.map((n) => [n.id, n.after.filter((a) => ids.has(a) && a !== n.id && !back.has(`${a}>${n.id}`))]));
  const col = new Map<string, number>();
  const colOf = (id: string): number => {
    if (col.has(id)) return col.get(id)!;
    col.set(id, 0); // a guard; back edges are already out, so this never sticks
    const c = Math.max(-1, ...after.get(id)!.map(colOf)) + 1;
    col.set(id, c);
    return c;
  };
  nodes.forEach((n) => colOf(n.id));
  // pull (a north star, gh#326): a node that comes after nothing moves right, to the column before the first node it feeds, so its wire doesn't run behind the boxes between.
  if (box.pull) for (const n of nodes) {
    const feeds = nodes.filter((m) => after.get(m.id)!.includes(n.id)).map((m) => col.get(m.id)!);
    if (!after.get(n.id)!.length && feeds.length) col.set(n.id, Math.max(col.get(n.id)!, Math.min(...feeds) - 1));
  }
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const cols: string[][] = [];
  for (const n of nodes) (cols[col.get(n.id)!] ??= []).push(n.id);
  const row = new Map<string, number>();
  cols.forEach((c, ci) => {
    const key = (id: string) => { const ps = after.get(id)!.map((a) => row.get(a)!).filter((r) => r !== undefined); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : -1; };
    const sorted = ci === 0 ? c : [...c].sort((a, b) => key(a) - key(b) || order.get(a)! - order.get(b)!);
    sorted.forEach((id, r) => row.set(id, r));
  });
  // A column taller than `maxRows` (many tickets that wait on nothing, gh#195's roadmap tree) splits into columns side by side.
  if (box.maxRows && cols.some((c) => c.length > box.maxRows!)) {
    const split: string[][] = [];
    for (const c of cols) { const byRow = [...c].sort((a, b) => row.get(a)! - row.get(b)!); for (let i = 0; i < byRow.length; i += box.maxRows) split.push(byRow.slice(i, i + box.maxRows)); }
    cols.length = 0;
    split.forEach((c, ci) => { cols.push(c); c.forEach((id, r) => { col.set(id, ci); row.set(id, r); }); });
  }
  // A long chain wraps (`wrap` columns a band) so a narrow panel keeps the text readable: band b holds
  // columns b*wrap … b*wrap+wrap-1, under the band before it; each band is as tall as its tallest column.
  const wrap = box.wrap && box.wrap > 0 ? box.wrap : Math.max(1, cols.length); // no wrap: one band of every column
  const bands = Math.ceil(cols.length / wrap) || 1;
  // Heights in pixels, so a taller box (a change set's) pushes down the ones under it; all one height reads as rows did.
  const hOf = new Map(nodes.map((n) => [n.id, n.h ?? box.h]));
  const byRow = cols.map((c) => [...(c ?? [])].sort((a, b) => row.get(a)! - row.get(b)!));
  const colPx = byRow.map((c) => c.reduce((a, id) => a + hOf.get(id)! + gy, 0));
  const bandPx = Array.from({ length: bands }, (_, bi) => Math.max(box.h + gy, ...colPx.slice(bi * wrap, bi * wrap + wrap)));
  const bandTop = bandPx.map((_, bi) => pad + bandPx.slice(0, bi).reduce((a, t) => a + t + gy * 2, 0));
  const boxes = nodes.map((n) => {
    const c = col.get(n.id)!, r = row.get(n.id)!;
    const bi = Math.floor(c / wrap), ci = c % wrap;
    // A short column sits centred on its band's tallest one, so a fan-out reads as a fan.
    const top = bandTop[bi] + (bandPx[bi] - colPx[c]) / 2;
    const above = byRow[c].slice(0, byRow[c].indexOf(n.id)).reduce((a, id) => a + hOf.get(id)! + gy, 0);
    return { id: n.id, x: pad + ci * (box.w + gx), y: top + above, w: box.w, h: hOf.get(n.id)!, col: c, row: r };
  });
  return { boxes, back };
}

const right = (b: LBox): LPt => ({ x: b.x + b.w, y: b.y + b.h / 2 });
const left = (b: LBox): LPt => ({ x: b.x, y: b.y + b.h / 2 });
/** A forward wire: right edge to left edge, as a cubic the way the flow map's wires bend. */
const curve = (a: LPt, b: LPt) => { const k = Math.max(24, (b.x - a.x) / 2); return `M${a.x},${a.y} C${a.x + k},${a.y} ${b.x - k},${b.y} ${b.x},${b.y}`; };
/** A forward wire that wraps to the next band: out of the box's right edge, down the gap to the band below, back left, into the next box's left edge. */
const wrapWire = (A: LBox, B: LBox, gx: number) => { const x1 = A.x + A.w, y1 = A.y + A.h / 2, x2 = B.x, y2 = B.y + B.h / 2, mid = B.y - gx / 4; return `M${x1},${y1} C${x1 + 20},${y1} ${x1 + 20},${mid} ${x1},${mid} L${x2 + 10},${mid} C${x2 - 20},${mid} ${x2 - 20},${y2} ${x2},${y2}`; };
/** A wire that runs back (a cycle in the design, or two parts in one column): out of the bottom, round underneath, into the bottom. */
const under = (a: LBox, b: LBox, drop: number) => { const y = Math.max(a.y + a.h, b.y + b.h) + drop; return `M${a.x + a.w / 2},${a.y + a.h} C${a.x + a.w / 2},${y} ${b.x + b.w / 2},${y} ${b.x + b.w / 2},${b.y + b.h}`; };
const size = (boxes: LBox[], extra = 0, pad = PAD) => ({ w: Math.max(0, ...boxes.map((b) => b.x + b.w)) + pad, h: Math.max(0, ...boxes.map((b) => b.y + b.h)) + pad + extra });

/** The step graph: each step a box, an arrow from each step it waits on. A cycle never reaches here (the check refuses it); if one did, it's drawn as a return arc rather than looped on. */
/** `lines`: a change set's sub-task lines (stepLines), its box a line taller for each. */
export function layoutSteps(steps: { id: string; depends_on: string[]; lines?: number }[], box: Spacing = STEP_BOX): Laid {
  const { boxes, back } = place(steps.map((s) => ({ id: s.id, after: s.depends_on, ...(s.lines ? { h: box.h + s.lines * STEP_LINE } : {}) })), box);
  const at = new Map(boxes.map((b) => [b.id, b]));
  const edges: LEdge[] = [];
  let drop = 18;
  for (const s of steps) for (const d of s.depends_on) {
    const a = at.get(d), b = at.get(s.id);
    if (!a || !b || a === b) continue;
    const isBack = back.has(`${d}>${s.id}`) || a.col >= b.col;
    const wrapped = !isBack && b.x <= a.x;
    edges.push({ from: d, to: s.id, d: isBack ? under(a, b, drop) : wrapped ? wrapWire(a, b, box.gapY ?? GAP_Y) : curve(right(a), left(b)), ...(isBack ? { back: true } : {}) });
    if (isBack) drop += 10;
  }
  const extra = edges.some((e) => e.back) ? drop : 0;
  return { boxes, edges, ...size(boxes, extra, box.pad ?? PAD) };
}

/** The design's parts and links: columns by links (from → to), cycles as dashed return arcs, each link labelled at its middle. */
export function layoutDesign(parts: { id: string }[], links: { from: string; to: string; label?: string }[], wrap?: number, box: { w: number; h: number; pull?: boolean } = PART_BOX): Laid {
  const into = new Map(parts.map((p) => [p.id, [] as string[]]));
  for (const l of links) into.get(l.to)?.push(l.from);
  const { boxes, back } = place(parts.map((p) => ({ id: p.id, after: into.get(p.id)! })), { ...box, gapX: 96, gapY: 26, ...(wrap ? { wrap } : {}) });
  const at = new Map(boxes.map((b) => [b.id, b]));
  const edges: LEdge[] = [];
  let drop = 18;
  for (const l of links) {
    const a = at.get(l.from), b = at.get(l.to);
    if (!a || !b || a === b) continue;
    const isBack = back.has(`${l.from}>${l.to}`) || a.col >= b.col;
    const wrapped = !isBack && b.x <= a.x;
    const ra = right(a), lb = left(b);
    const mid = isBack ? { x: (a.x + a.w / 2 + b.x + b.w / 2) / 2, y: Math.max(a.y + a.h, b.y + b.h) + drop * 0.75 }
      : wrapped ? { x: (a.x + a.w + b.x) / 2, y: b.y - 26 / 4 } : { x: (ra.x + lb.x) / 2, y: (ra.y + lb.y) / 2 };
    edges.push({ from: l.from, to: l.to, d: isBack ? under(a, b, drop) : wrapped ? wrapWire(a, b, 26) : curve(ra, lb), ...(isBack ? { back: true } : {}), ...(l.label ? { label: l.label } : {}), at: mid });
    if (isBack) drop += 10;
  }
  const extra = edges.some((e) => e.back) ? drop : 0;
  return { boxes, edges, ...size(boxes, extra) };
}

export type LMachine = { states: LBox[]; moves: { from: string; to: string; on: string; d: string; at: LPt; back: boolean }[]; w: number; h: number };
const STATE_BOX = { w: 92, h: 28 }, STATE_GAP = 104, ARC = 26;

/** A state machine as one strip: the states in a row from `start` in the order its moves reach them (any it never reaches, after), a move forward arcs over the row, a move back arcs under it. */
export function layoutMachine(m: { start: string; states: string[]; moves: { from: string; to: string; on: string }[] }): LMachine {
  const seen: string[] = [];
  const queue = m.states.includes(m.start) ? [m.start] : [];
  while (queue.length) {
    const s = queue.shift()!;
    if (seen.includes(s)) continue;
    seen.push(s);
    for (const v of m.moves) if (v.from === s && m.states.includes(v.to) && !seen.includes(v.to)) queue.push(v.to);
  }
  const row = [...seen, ...m.states.filter((s) => !seen.includes(s))];
  // Arcs over the row need room above it; each further-reaching arc rises higher.
  const span = (v: { from: string; to: string }) => Math.abs(row.indexOf(v.to) - row.indexOf(v.from));
  const over = m.moves.filter((v) => row.indexOf(v.to) > row.indexOf(v.from));
  const top = PAD + (over.length ? ARC * Math.min(3, Math.max(...over.map(span))) : 0);
  const states = row.map((id, i) => ({ id, x: PAD + i * (STATE_BOX.w + STATE_GAP), y: top, w: STATE_BOX.w, h: STATE_BOX.h, col: i, row: 0 }));
  const at = new Map(states.map((b) => [b.id, b]));
  const moves: LMachine["moves"] = [];
  let lowest = top + STATE_BOX.h;
  for (const v of m.moves) {
    const a = at.get(v.from), b = at.get(v.to);
    if (!a || !b) continue;
    const fwd = b.col > a.col, n = Math.min(3, Math.max(1, span(v)));
    if (a === b) {
      // A move that stays put: a small loop over the box.
      const x = a.x + a.w / 2, y = a.y;
      moves.push({ ...v, d: `M${x - 10},${y} C${x - 18},${y - 26} ${x + 18},${y - 26} ${x + 10},${y}`, at: { x, y: y - 22 }, back: false });
      continue;
    }
    const x1 = a.x + a.w / 2, x2 = b.x + b.w / 2;
    if (fwd) {
      const y = a.y, peak = y - ARC * n;
      moves.push({ ...v, d: span(v) === 1 ? `M${a.x + a.w},${y + a.h / 2} L${b.x},${y + b.h / 2}` : `M${x1},${y} C${x1},${peak} ${x2},${peak} ${x2},${y}`, at: span(v) === 1 ? { x: (a.x + a.w + b.x) / 2, y: y + a.h / 2 - 6 } : { x: (x1 + x2) / 2, y: peak + ARC * 0.25 * n }, back: false });
    } else {
      const y = a.y + a.h, low = y + ARC * n;
      lowest = Math.max(lowest, low);
      moves.push({ ...v, d: `M${x1},${y} C${x1},${low} ${x2},${low} ${x2},${y}`, at: { x: (x1 + x2) / 2, y: low - ARC * 0.25 * n }, back: true });
    }
  }
  return { states, moves, w: Math.max(0, ...states.map((b) => b.x + b.w)) + PAD, h: lowest + PAD };
}

// ── the Workshop's agent graph (gh#193 §3.2) ──────────────────────────────────

/** The template's boxes (docs/ticket-workshop-wireframes.html): a page's, the middle panel's, and the kick-off's two. */
export const AGENT_BOX = { lr: { w: 156, h: 58 }, tb: { w: 160, h: 58 }, kick: { w: 196, h: 58 } } as const;

/** One wire, as the template bends it: across when the boxes sit side by side, else down; a return runs 12px off its pair. `q`: its four points, for placing its label. */
function agentWire(a: LBox, b: LBox, back: boolean, tb: boolean): Pick<LEdge, "d" | "at" | "anchor"> & { q: LPt[]; across: boolean } {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 }, off = back ? 12 : 0;
  if (tb ? Math.abs(bc.y - ac.y) < 20 : Math.abs(bc.x - ac.x) > Math.abs(bc.y - ac.y)) {
    const s = Math.sign(bc.x - ac.x) || 1, p1 = { x: ac.x + (s * a.w) / 2, y: ac.y + off }, p2 = { x: bc.x - (s * b.w) / 2, y: bc.y + off }, m = (p2.x - p1.x) / 2;
    return { d: `M${p1.x},${p1.y} C${p1.x + m},${p1.y} ${p2.x - m},${p2.y} ${p2.x},${p2.y}`, at: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 + (back ? 16 : 0) - 4 }, q: [p1, { x: p1.x + m, y: p1.y }, { x: p2.x - m, y: p2.y }, p2], across: true };
  }
  const s = Math.sign(bc.y - ac.y) || 1, p1 = { x: ac.x + off, y: ac.y + (s * a.h) / 2 }, p2 = { x: bc.x + off, y: bc.y - (s * b.h) / 2 }, m = (p2.y - p1.y) / 2;
  // A wire past a row (a check back to its lane) is labelled near its end, in the gap between rows, clear of the box it passes.
  const t = Math.abs(p2.y - p1.y) > 150 ? 0.75 : 0.5;
  return { d: `M${p1.x},${p1.y} C${p1.x},${p1.y + m} ${p2.x},${p2.y - m} ${p2.x},${p2.y}`, at: { x: p1.x + (p2.x - p1.x) * t + (back ? 6 : -6), y: p1.y + (p2.y - p1.y) * t }, anchor: back ? "start" : "end", q: [p1, { x: p1.x, y: p1.y + m }, { x: p2.x, y: p2.y - m }, p2], across: false };
}

const bez = (q: LPt[], t: number): LPt => { const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return { x: k.reduce((a, c, i) => a + c * q[i].x, 0), y: k.reduce((a, c, i) => a + c * q[i].y, 0) }; };
const hits = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Each label on its own wire, clear of every box and every label placed before it (gh#356): the
 * template's place when it's clear, else the first clear one along the wire, beside it on either side.
 */
function placeLabels(edges: (LEdge & { q: LPt[]; across: boolean })[], boxes: LBox[], W: number, H: number): LEdge[] {
  const taken: { x: number; y: number; w: number; h: number }[] = [];
  const clear = (e: Pick<LEdge, "label" | "at" | "anchor">) => { const r = labelBox(e)!; return r.x >= 0 && r.x + r.w <= W && r.y >= 0 && r.y + r.h <= H && !boxes.some((b) => hits(r, b)) && !taken.some((t) => hits(r, t)) ? r : null; };
  return edges.map(({ q, across, ...e }) => {
    if (!e.label || !e.at) return e;
    const tries: Pick<LEdge, "at" | "anchor">[] = [{ at: e.at, anchor: e.anchor }];
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.15, 0.85]) {
      const p = bez(q, t);
      tries.push(...(across ? [{ at: { x: p.x, y: p.y - 4 } }, { at: { x: p.x, y: p.y + 12 } }] : [{ at: { x: p.x - 6, y: p.y + 4 }, anchor: "end" as const }, { at: { x: p.x + 6, y: p.y + 4 }, anchor: "start" as const }]));
    }
    for (const c of tries) { const r = clear({ label: e.label, ...c }); if (r) { taken.push(r); return { ...e, at: c.at, anchor: c.anchor }; } }
    return e; // nowhere clear: the template's place (the layout test says so)
  });
}

/**
 * The agents where the template puts them. A page ("lr"), in four columns: the Planner over the task
 * lead, the Builder lanes, the Reviewer, then the checks over You (a check before a step under the task
 * lead). The middle panel ("tb"), in rows: the task lead and the Planner, the lanes, the Reviewer, then
 * the checks and You. "kick" is the kick-off's two boxes side by side. A label that repeats into the same
 * box (each lane's "diff of the step") is drawn once.
 */
export function layoutAgents(nodes: { id: string; kind: string; at?: "before" | "end" }[], edges: { from: string; to: string; label: string; back?: boolean }[], dir: "lr" | "tb" | "kick"): Laid {
  const { w, h } = AGENT_BOX[dir];
  const of = (k: string) => nodes.filter((n) => n.kind === k);
  const lanes = of("lane"), checks = of("check"), before = checks.filter((c) => c.at === "before"), after = checks.filter((c) => c.at !== "before"), rv = of("reviewer").length > 0;
  const pos = new Map<string, LPt>();
  if (dir === "kick") { pos.set("lead", { x: 8, y: 26 }); pos.set("planner", { x: 316, y: 26 }); }
  else if (dir === "lr") {
    // The template's four columns, spread to 860 (gh#356): "diff of the step" fits between the lanes and the Reviewer, and
    // "kick-off payload" left of its wire, each clear of every box.
    const X = [28, 258, 516, 696], mid = 176, gap = lanes.length > 2 ? 110 : 134;
    pos.set("planner", { x: X[0], y: 14 }); pos.set("lead", { x: X[0], y: 150 });
    lanes.forEach((n, i) => pos.set(n.id, { x: X[1], y: mid - h / 2 + (i - (lanes.length - 1) / 2) * gap }));
    pos.set("reviewer", { x: X[2], y: mid - h / 2 });
    before.forEach((n, i) => pos.set(n.id, { x: X[0], y: 230 + i * 70 }));
    after.forEach((n, i) => pos.set(n.id, { x: X[3], y: 24 + i * 70 }));
    pos.set("you", { x: X[3], y: Math.max(232, 24 + after.length * 70 + 8) });
  } else {
    const X = [20, 184, 348], row = h + 60;
    pos.set("lead", { x: X[0], y: 10 }); pos.set("planner", { x: X[2], y: 10 });
    const lx = lanes.length === 1 ? [X[1]] : lanes.length === 2 ? [X[0], X[2]] : X;
    lanes.forEach((n, i) => pos.set(n.id, { x: lx[i % 3], y: 118 + Math.floor(i / 3) * row }));
    pos.set("reviewer", { x: X[1], y: 236 });
    // The last rows: checks from the left, You at the right of the first.
    const top = rv ? 366 : 236, slots = [X[0], X[1]];
    [...before, ...after].forEach((n, i) => { const r = i < 2 ? 0 : Math.floor((i - 2) / 3) + 1, x = i < 2 ? slots[i] : X[(i - 2) % 3]; pos.set(n.id, { x, y: top + r * (h + 40) }); });
    pos.set("you", { x: X[2], y: top });
  }
  const boxes: LBox[] = nodes.filter((n) => pos.has(n.id)).map((n, i) => ({ id: n.id, ...pos.get(n.id)!, w, h, col: 0, row: i }));
  const at = new Map(boxes.map((b) => [b.id, b]));
  const said = new Set<string>(), out: (LEdge & { q: LPt[]; across: boolean })[] = [];
  for (const e of edges) {
    const a = at.get(e.from), b = at.get(e.to);
    if (!a || !b || a === b) continue;
    const label = e.label && !said.has(`${e.label}>${e.to}`) ? (said.add(`${e.label}>${e.to}`), e.label) : undefined;
    out.push({ from: e.from, to: e.to, ...agentWire(a, b, !!e.back, dir === "tb"), ...(e.back ? { back: true } : {}), ...(label ? { label } : {}) });
  }
  const W = dir === "kick" ? 520 : dir === "lr" ? 860 : 528, H = Math.max(0, ...boxes.map((b) => b.y + b.h)) + (dir === "tb" ? 16 : 10);
  return { boxes, edges: placeLabels(out, boxes, W, H), w: W, h: H };
}

/** Boxes at their own places (a C4 level, gh#373), wired and labelled as the template's agent graph is: across or down, each label clear of every box and label. */
export function layoutPlaced(boxes: LBox[], edges: { from: string; to: string; label?: string; back?: boolean }[], W: number, H: number): Laid {
  const at = new Map(boxes.map((b) => [b.id, b])), out: (LEdge & { q: LPt[]; across: boolean })[] = [];
  for (const e of edges) {
    const a = at.get(e.from), b = at.get(e.to);
    if (a && b && a !== b) out.push({ from: e.from, to: e.to, ...agentWire(a, b, !!e.back, false), ...(e.back ? { back: true } : {}), ...(e.label ? { label: e.label } : {}) });
  }
  return { boxes, edges: placeLabels(out, boxes, W, H), w: W, h: H };
}

/** The template's boxes in columns by their links (sources left, as layoutDesign puts them), wired by layoutPlaced; of a pair both ways, the second is the return. */
export function layoutColumns(nodes: { id: string }[], edges: { from: string; to: string; label?: string }[], box: Spacing = { ...AGENT_BOX.lr, gapX: 150, gapY: 44, pad: 20 }): Laid {
  const into = new Map(nodes.map((n) => [n.id, [] as string[]]));
  for (const e of edges) into.get(e.to)?.push(e.from);
  const { boxes } = place(nodes.map((n) => ({ id: n.id, after: into.get(n.id)! })), box);
  const pad = box.pad ?? PAD, W = Math.max(0, ...boxes.map((b) => b.x + b.w)) + pad, H = Math.max(0, ...boxes.map((b) => b.y + b.h)) + pad;
  return layoutPlaced(boxes, edges.map((e, i) => ({ ...e, back: edges.slice(0, i).some((x) => x.from === e.to && x.to === e.from) })), W, H);
}

/** The box a wire's label takes on the canvas (.bp-wl, 10px italic): 5.8 a character (the browser measures 5.2 to 5.65), its halo round it. The layout test holds every label clear of the others and of every box. */
export function labelBox(e: Pick<LEdge, "label" | "at" | "anchor">): { x: number; y: number; w: number; h: number } | null {
  if (!e.label || !e.at) return null;
  const w = e.label.length * 5.8 + 4, x = e.anchor === "end" ? e.at.x - w + 2 : e.anchor === "start" ? e.at.x - 2 : e.at.x - w / 2;
  return { x, y: e.at.y - 10, w, h: 13 };
}
