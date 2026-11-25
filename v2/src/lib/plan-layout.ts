// Where a plan's pictures put things (gh#174, docs/plans-on-the-map.md §7.1): the step graph,
// the design's parts and links, and each state machine as a strip. No layout library: a dozen
// boxes need only longest-path columns and one ordering pass, the way order.ts already steps a
// project's tickets. Pure and client-safe; the components draw SVG from what this returns.

export type LPt = { x: number; y: number };
export type LBox = { id: string; x: number; y: number; w: number; h: number; col: number; row: number };
/** A wire: its SVG path, its ends, and (on the design) whether it runs back against the columns. */
export type LEdge = { from: string; to: string; d: string; back?: boolean; label?: string; at?: LPt };
export type Laid = { boxes: LBox[]; edges: LEdge[]; w: number; h: number };

export const STEP_BOX = { w: 164, h: 64 }, PART_BOX = { w: 136, h: 42 };
const GAP_X = 56, GAP_Y = 18, PAD = 12;
/** Box size and spacing: the full picture's by default; the map card's strip passes its own (tiny boxes, tight gaps). */
export type Spacing = { w: number; h: number; gapX?: number; gapY?: number; pad?: number; wrap?: number };

type Node = { id: string; after: string[] }; // after: the nodes it comes after (a step's depends_on; a link's from)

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
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const cols: string[][] = [];
  for (const n of nodes) (cols[col.get(n.id)!] ??= []).push(n.id);
  const row = new Map<string, number>();
  cols.forEach((c, ci) => {
    const key = (id: string) => { const ps = after.get(id)!.map((a) => row.get(a)!).filter((r) => r !== undefined); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : -1; };
    const sorted = ci === 0 ? c : [...c].sort((a, b) => key(a) - key(b) || order.get(a)! - order.get(b)!);
    sorted.forEach((id, r) => row.set(id, r));
  });
  // A long chain wraps (`wrap` columns a band) so a narrow panel keeps the text readable: band b holds
  // columns b*wrap … b*wrap+wrap-1, under the band before it; each band is as tall as its tallest column.
  const wrap = box.wrap && box.wrap > 0 ? box.wrap : Math.max(1, cols.length); // no wrap: one band of every column
  const bands = Math.ceil(cols.length / wrap) || 1;
  const bandTall = Array.from({ length: bands }, (_, bi) => Math.max(1, ...cols.slice(bi * wrap, bi * wrap + wrap).map((c) => c?.length ?? 0)));
  const bandTop = bandTall.map((_, bi) => pad + bandTall.slice(0, bi).reduce((a, t) => a + t * (box.h + gy) + gy * 2, 0));
  const boxes = nodes.map((n) => {
    const c = col.get(n.id)!, r = row.get(n.id)!, inCol = cols[c].length;
    const bi = Math.floor(c / wrap), ci = c % wrap;
    // A short column sits centred on its band's tallest one, so a fan-out reads as a fan.
    const top = bandTop[bi] + ((bandTall[bi] - inCol) * (box.h + gy)) / 2;
    return { id: n.id, x: pad + ci * (box.w + gx), y: top + r * (box.h + gy), w: box.w, h: box.h, col: c, row: r };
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
export function layoutSteps(steps: { id: string; depends_on: string[] }[], box: Spacing = STEP_BOX): Laid {
  const { boxes, back } = place(steps.map((s) => ({ id: s.id, after: s.depends_on })), box);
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
export function layoutDesign(parts: { id: string }[], links: { from: string; to: string; label?: string }[], wrap?: number): Laid {
  const into = new Map(parts.map((p) => [p.id, [] as string[]]));
  for (const l of links) into.get(l.to)?.push(l.from);
  const { boxes, back } = place(parts.map((p) => ({ id: p.id, after: into.get(p.id)! })), { ...PART_BOX, gapX: 96, gapY: 26, ...(wrap ? { wrap } : {}) });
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
