// The flow map's wires, routed all at once so they read at a glance (gh#380): orthogonal
// elbows with small rounded corners, never under a card. A parent's wire leaves its bottom
// centre and drops to one bus half a gap below it, then into each child's top centre. A
// column of task leads hangs off a comb (a spine in the gap, a stub into each card's side at
// its middle); a leaf block's lower rows are reached down the gap between its columns. Two
// parents' buses and spines never share a line, and a wire that would cross a card (a
// dragged one) is routed around it. Pure and client-safe; pulses ride the same points.
import type { LSeat, Pt, Size } from "./flow-layout.ts";

export type Box = { l: number; r: number; t: number; b: number };
/** Corner radius; a spine's distance from the cards it serves; how far apart two parents' lines sit. */
export const RADIUS = 6, OFF = 16, NUDGE = 4;
const isLeaf = (k: string) => ["planner", "builder", "reviewer", "check", "worker", "session"].includes(k);
export const wireKey = (parent: string, child: string) => `${parent}>${child}`;
const boxOf = (p: Pt, s: Size): Box => ({ l: p.x - s.w / 2, r: p.x + s.w / 2, t: p.y - s.h / 2, b: p.y + s.h / 2 });
const cx = (b: Box) => (b.l + b.r) / 2, cy = (b: Box) => (b.t + b.b) / 2;

/** Every parent → child wire on the map, as its corner points from the parent's edge to the child's. */
export function wires(seats: LSeat[], pos: (id: string) => Pt, sizeOf: (id: string, kind: string) => Size): Map<string, Pt[]> {
  const box = new Map(seats.map((s) => [s.id, boxOf(pos(s.id), sizeOf(s.id, s.kind))]));
  const all = [...box.values()];
  const kids = new Map<string, LSeat[]>();
  for (const s of seats) if (s.parent && box.has(s.parent)) kids.set(s.parent, [...(kids.get(s.parent) ?? []), s]);
  // Upper levels claim their lines first; a lower parent moves its bus or spine off them.
  const up = new Map(seats.map((s) => [s.id, s.parent]));
  const depth = (id: string) => { let d = 0; for (let p = up.get(id); p && d < 20; p = up.get(p)) d++; return d; };
  const parents = [...kids.keys()].sort((a, b) => depth(a) - depth(b));
  const out = new Map<string, Pt[]>();
  const claimed = new Lines();
  for (const pid of parents) {
    const P = box.get(pid)!, ks = kids.get(pid)!;
    let best: Map<string, Pt[]> | null = null;
    for (const n of [0, NUDGE, -NUDGE, 2 * NUDGE, -2 * NUDGE]) {
      const plan = planParent(P, ks.map((k) => ({ id: k.id, kind: k.kind, B: box.get(k.id)! })), n, all, claimed);
      for (const k of ks) if (crosses(plan.get(k.id)!, all)) plan.set(k.id, detour(P, box.get(k.id)!, all, claimed));
      best ??= plan;
      if (![...plan.values()].some((pts) => claimed.hits(pts))) { best = plan; break; }
    }
    for (const [id, pts] of best!) { const p = simplify(pts); out.set(wireKey(pid, id), p); claimed.add(p); }
  }
  return out;
}

type Kid = { id: string; kind: string; B: Box };

/** One parent's wires: a bus to its row of children, a comb down a stacked column, lanes into a leaf block's lower rows. */
function planParent(P: Box, ks: Kid[], nudge: number, all: Box[], taken?: Lines): Map<string, Pt[]> {
  const out = new Map<string, Pt[]>();
  const x0 = cx(P), top: Pt = { x: x0, y: P.b };
  const below = ks.filter((k) => k.B.t > P.b + 8);
  for (const k of ks) if (!below.includes(k)) out.set(k.id, detour(P, k.B, all, taken));
  if (!below.length) return out;
  // Columns: children whose boxes overlap left to right, top to bottom within each.
  const cols: Kid[][] = [];
  for (const k of [...below].sort((a, b) => a.B.l - b.B.l)) {
    const c = cols.find((c) => c.some((o) => k.B.l < o.B.r - 1 && o.B.l < k.B.r - 1));
    if (c) c.push(k); else cols.push([k]);
  }
  cols.forEach((c) => c.sort((a, b) => a.B.t - b.B.t));
  const span = (c: Kid[]) => ({ l: Math.min(...c.map((k) => k.B.l)), r: Math.max(...c.map((k) => k.B.r)) });
  const stacked = (c: Kid[]) => c.length > 1 && !isLeaf(c[0].kind);
  // A trunk: the parent sits over the gap between (at most) two columns of task leads, the spine runs straight down it.
  const clear = below.every((k) => x0 <= k.B.l || x0 >= k.B.r);
  const trunk = clear && cols.some(stacked) && cols.every((c) => !isLeaf(c[0].kind)) && (cols.length === 1 || (cols.length === 2 && span(cols[0]).r <= x0 && span(cols[1]).l >= x0));
  if (trunk) {
    const sx = x0 + nudge;
    for (const k of below) { const y = cy(k.B); out.set(k.id, [{ x: sx, y: P.b }, { x: sx, y }, { x: cx(k.B) > sx ? k.B.l : k.B.r, y }]); }
    return out;
  }
  const minTop = Math.min(...below.map((k) => k.B.t));
  const busY = clamp(P.b + (minTop - P.b) / 2 + nudge, P.b + 3, minTop - 3);
  const bus = (x: number): Pt[] => [top, { x: x0, y: busY }, { x, y: busY }];
  for (const c of cols) {
    if (stacked(c)) {
      // A comb on the side facing the parent: the spine in the gap beside the column, pushed clear of what hangs under it.
      const s = span(c), left = x0 <= s.r, y1 = cy(c[c.length - 1].B);
      let sx = (left ? s.l - OFF : s.r + OFF) + nudge;
      for (let i = 0; i < 6; i++) {
        const hit = all.filter((b) => b.t < y1 && b.b > busY && b.l < sx && b.r > sx);
        if (!hit.length) break;
        sx = left ? Math.min(...hit.map((b) => b.l)) - OFF : Math.max(...hit.map((b) => b.r)) + OFF;
      }
      for (const k of c) { const y = cy(k.B); out.set(k.id, [...bus(sx), { x: sx, y }, { x: left ? k.B.l : k.B.r, y }]); }
      continue;
    }
    // The top of a column drops straight in; a leaf below it goes down the gap beside the leaf above, across the row gap, into its top.
    c.forEach((k, i) => {
      const x = cx(k.B);
      if (!i) { out.set(k.id, [...bus(x), { x, y: k.B.t }]); return; }
      const S = c[i - 1].B, gy = (S.b + k.B.t) / 2, right = x < x0 - 1;
      const row = below.filter((o) => o.B.t < S.b && o.B.b > S.t && (right ? o.B.l >= S.r - 1 : o.B.r <= S.l + 1)).map((o) => o.B);
      const n = right ? Math.min(...row.map((o) => o.l)) : Math.max(...row.map((o) => o.r));
      const lane = row.length ? ((right ? S.r : S.l) + n) / 2 : right ? S.r + OFF / 2 : S.l - OFF / 2;
      out.set(k.id, [...bus(lane), { x: lane, y: gy }, { x, y: gy }, { x, y: k.B.t }]);
    });
  }
  return out;
}

/** True when any straight run of the wire passes through a card. */
export function crosses(pts: Pt[], boxes: Box[]): boolean {
  for (let i = 1; i < pts.length; i++) if (boxes.some((b) => cuts(pts[i - 1], pts[i], b))) return true;
  return false;
}
/** A straight run through a box's inside (running along its edge or ending on it is fine). */
export function cuts(a: Pt, b: Pt, B: Box, e = 0.5): boolean {
  if (Math.abs(a.y - b.y) < 1e-6) return a.y > B.t + e && a.y < B.b - e && Math.max(a.x, b.x) > B.l + e && Math.min(a.x, b.x) < B.r - e;
  if (Math.abs(a.x - b.x) < 1e-6) return a.x > B.l + e && a.x < B.r - e && Math.max(a.y, b.y) > B.t + e && Math.min(a.y, b.y) < B.b - e;
  return true;
}

/** Straight runs already drawn, by line: a parent's lines may not lie on another parent's. */
class Lines {
  private h = new Map<number, [number, number][]>();
  private v = new Map<number, [number, number][]>();
  add(pts: Pt[]) { for (const [m, k, lo, hi] of runs(pts)) { const at = this[m]; at.set(k, [...(at.get(k) ?? []), [lo, hi]]); } }
  hits(pts: Pt[]) {
    return runs(pts).some(([m, k, lo, hi]) => [k - 1, k, k + 1].some((j) => (this[m].get(j) ?? []).some(([a, b]) => Math.min(b, hi) - Math.max(a, lo) > 2)));
  }
  /** The lines in use, so a detour can step beside them. */
  lines(m: "h" | "v") { return [...this[m].keys()]; }
}
type Run = ["h" | "v", number, number, number];
const runs = (pts: Pt[]): Run[] => pts.slice(1).flatMap((b, i): Run[] => {
  const a = pts[i];
  if (Math.abs(a.y - b.y) < 1e-6 && a.x !== b.x) return [["h", Math.round(a.y), Math.min(a.x, b.x), Math.max(a.x, b.x)]];
  if (Math.abs(a.x - b.x) < 1e-6 && a.y !== b.y) return [["v", Math.round(a.x), Math.min(a.y, b.y), Math.max(a.y, b.y)]];
  return [];
});

/** Around the cards in the way, for a child that isn't simply below (or a dragged card on the bus): the
 *  fewest-corner orthogonal route on the grid of card edges near the two ends. It tries the natural
 *  sides first (bottom into top), then the others, then a tighter clearance. */
export function detour(A: Box, B: Box, all: Box[], taken?: Lines): Pt[] {
  const below = B.t > A.b + 8, above = B.b < A.t - 8, right = cx(B) > cx(A);
  type Port = [Pt, Pt]; // a point on the edge, and the way out of the card
  const ports = (X: Box): Record<"b" | "t" | "l" | "r", Port> => ({ b: [{ x: cx(X), y: X.b }, { x: 0, y: 1 }], t: [{ x: cx(X), y: X.t }, { x: 0, y: -1 }], l: [{ x: X.l, y: cy(X) }, { x: -1, y: 0 }], r: [{ x: X.r, y: cy(X) }, { x: 1, y: 0 }] });
  const pa = ports(A), pb = ports(B);
  const first = below ? ["b", "t"] : above ? ["t", "b"] : right ? ["r", "l"] : ["l", "r"];
  const outs = [first[0], ...(["b", "r", "l", "t"] as const).filter((k) => k !== first[0])], ins = [first[1], ...(["t", "l", "r", "b"] as const).filter((k) => k !== first[1])];
  const pairs = [...ins.map((i) => [outs[0], i]), ...outs.slice(1).flatMap((o) => ins.map((i) => [o, i]))] as ["b" | "t" | "l" | "r", "b" | "t" | "l" | "r"][];
  for (const [margin, stub, pad] of [[8, 12, 240], [8, 12, 520], [3, 5, 520]]) for (const [o, i] of pairs.slice(0, margin === 8 && pad === 240 ? pairs.length : 4)) {
    const [s, sd] = pa[o], [t, td] = pb[i], s1 = { x: s.x + sd.x * stub, y: s.y + sd.y * stub }, t1 = { x: t.x + td.x * stub, y: t.y + td.y * stub };
    if (taken?.hits([s, s1]) || taken?.hits([t1, t])) continue; // a port another wire already uses
    const path = grid(s1, t1, all, pad, margin, taken);
    if (path) return simplify([s, ...path, t]);
  }
  const [s, sd] = pa[first[0] as "b"], [t, td] = pb[first[1] as "t"], s1 = { x: s.x + sd.x * 12, y: s.y + sd.y * 12 }, t1 = { x: t.x + td.x * 12, y: t.y + td.y * 12 };
  return simplify([s, s1, { x: s1.x, y: (s1.y + t1.y) / 2 }, { x: t1.x, y: (s1.y + t1.y) / 2 }, t1, t]);
}

function grid(s0: Pt, t0: Pt, all: Box[], pad: number, M: number, taken?: Lines): Pt[] | null {
  const q = (p: Pt) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }), s = q(s0), t = q(t0);
  const R = { l: Math.min(s.x, t.x) - pad, r: Math.max(s.x, t.x) + pad, t: Math.min(s.y, t.y) - pad, b: Math.max(s.y, t.y) + pad };
  const obs = all.filter((b) => b.r > R.l && b.l < R.r && b.b > R.t && b.t < R.b).map((b) => ({ l: b.l - M, r: b.r + M, t: b.t - M, b: b.b + M }));
  // Card edges, and a step either side of every line already drawn here, priced so a detour runs beside them, not on them.
  const beside = (m: "h" | "v", lo: number, hi: number) => (taken?.lines(m) ?? []).filter((k) => k > lo && k < hi).flatMap((k) => [k - 2 * NUDGE, k + 2 * NUDGE]);
  const xs = uniq([s.x, t.x, R.l, R.r, ...obs.flatMap((b) => [b.l, b.r]), ...beside("v", R.l, R.r)]), ys = uniq([s.y, t.y, R.t, R.b, ...obs.flatMap((b) => [b.t, b.b]), ...beside("h", R.t, R.b)]);
  const W = xs.length, H = ys.length, id = (i: number, j: number) => j * W + i;
  // What each card blocks, marked once: the grid points inside it, and the steps that pass through it.
  const lb = (v: number[], x: number) => { let lo = 0, hi = v.length; while (lo < hi) { const m = (lo + hi) >> 1; if (v[m] <= x) lo = m + 1; else hi = m; } return lo; }; // first index > x
  const inPt = new Uint8Array(W * H), hStep = new Uint8Array(W * H), vStep = new Uint8Array(W * H);
  for (const o of obs) {
    const i0 = lb(xs, o.l), i1 = lb(xs, o.r - 1e-9) - 1, j0 = lb(ys, o.t), j1 = lb(ys, o.b - 1e-9) - 1; // points strictly inside
    for (let j = j0; j <= j1; j++) for (let i = Math.max(0, i0 - 1); i <= i1 && i < W - 1; i++) hStep[id(i, j)] = 1; // a step i → i+1 on row j
    for (let i = i0; i <= i1; i++) for (let j = Math.max(0, j0 - 1); j <= j1 && j < H - 1; j++) vStep[id(i, j)] = 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) inPt[id(i, j)] = 1;
  }
  const si = id(xs.indexOf(s.x), ys.indexOf(s.y)), ti = id(xs.indexOf(t.x), ys.indexOf(t.y));
  // A* over (point, heading): length plus a price on every corner, and a high one on a line another wire uses.
  const BEND = 60, N = W * H * 4, cost = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1);
  const heap = new Heap(), guess = (n: number) => Math.abs(xs[n % W] - t.x) + Math.abs(ys[(n - (n % W)) / W] - t.y);
  for (let d = 0; d < 4; d++) { cost[si * 4 + d] = 0; heap.push(guess(si), si * 4 + d); }
  const step = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let end = -1;
  while (heap.size) {
    const [f, st] = heap.pop()!;
    const node = st >> 2, d = st & 3, c = cost[st];
    if (f > c + guess(node) + 1e-9) continue;
    if (node === ti) { end = st; break; }
    const i = node % W, j = (node - i) / W;
    for (let nd = 0; nd < 4; nd++) {
      const ni = i + step[nd][0], nj = j + step[nd][1];
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const nn = id(ni, nj);
      if ((inPt[nn] && nn !== ti) || (nd < 2 ? hStep[id(Math.min(i, ni), j)] : vStep[id(i, Math.min(j, nj))])) continue;
      const a = { x: xs[i], y: ys[j] }, b = { x: xs[ni], y: ys[nj] };
      const nc = c + Math.abs(b.x - a.x) + Math.abs(b.y - a.y) + (nd === d || node === si ? 0 : BEND) + (taken?.hits([a, b]) ? 2000 : 0), ns = nn * 4 + nd;
      if (nc < cost[ns]) { cost[ns] = nc; from[ns] = st; heap.push(nc + guess(nn), ns); }
    }
  }
  if (end < 0) return null;
  const pts: Pt[] = [];
  for (let st = end; st >= 0; st = from[st]) { const n = st >> 2, i = n % W; pts.push({ x: xs[i], y: ys[(n - i) / W] }); if (n === si) break; }
  return pts.reverse();
}

class Heap {
  private a: [number, number][] = [];
  get size() { return this.a.length; }
  push(k: number, v: number) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a, top = a[0], last = a.pop()!;
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
}

const uniq = (v: number[]) => [...new Set(v.map((x) => Math.round(x * 100) / 100))].sort((a, b) => a - b);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Drop repeated points and the middle of three in a line, so every point left is a corner. */
export function simplify(pts: Pt[]): Pt[] {
  const p = pts.filter((q, i) => !i || Math.abs(q.x - pts[i - 1].x) > 1e-6 || Math.abs(q.y - pts[i - 1].y) > 1e-6);
  return p.filter((q, i) => i === 0 || i === p.length - 1 || !((Math.abs(p[i - 1].x - q.x) < 1e-6 && Math.abs(q.x - p[i + 1].x) < 1e-6) || (Math.abs(p[i - 1].y - q.y) < 1e-6 && Math.abs(q.y - p[i + 1].y) < 1e-6)));
}

/** The wire as an SVG path: straight runs, each corner rounded (never more than half the shorter run beside it). */
export function pathOf(raw: Pt[], r = RADIUS): string {
  const p = simplify(raw);
  if (!p.length) return "";
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M${f(p[0].x)},${f(p[0].y)}`;
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1], b = p[i], c = p[i + 1];
    const k = Math.min(r, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const u = unit(a, b), v = unit(b, c);
    d += ` L${f(b.x - u.x * k)},${f(b.y - u.y * k)} Q${f(b.x)},${f(b.y)} ${f(b.x + v.x * k)},${f(b.y + v.y * k)}`;
  }
  if (p.length > 1) d += ` L${f(p[p.length - 1].x)},${f(p[p.length - 1].y)}`;
  return d;
}
const unit = (a: Pt, b: Pt) => { const n = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / n, y: (b.y - a.y) / n }; };
