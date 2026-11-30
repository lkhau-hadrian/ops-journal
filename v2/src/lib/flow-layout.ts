// Where each seat sits on the flow map before you move it, drawn like an org chart: you at
// the top, the VP under you, a column per department. A director splits into its projects
// (Jira epics), each a column with its managers beneath; a director with none sits on a
// trunk that runs down between its managers (two wide). Each manager's agents and
// sessions hang under it in a block at most 3 across (gh#377). Pure and client-safe; the map keeps your drags and resizes on
// top of this, and passes the real size of every card in (a card grows to fit its words,
// and you can drag its corner), so the wires always meet the edges.

export type LSeat = { id: string; kind: string; parent: string | null; dept: string | null; live?: boolean };
export type Pt = { x: number; y: number };
export type Size = { w: number; h: number };

/** Default card sizes by kind; a card may be taller (its text) or any size (dragged). */
export const CARD: Record<string, Size> = {
  you: { w: 260, h: 64 }, vp: { w: 400, h: 112 }, director: { w: 320, h: 112 }, project: { w: 280, h: 100 }, manager: { w: 260, h: 126 },
  planner: { w: 216, h: 86 }, builder: { w: 216, h: 86 }, reviewer: { w: 216, h: 86 }, check: { w: 216, h: 86 }, worker: { w: 224, h: 72 }, session: { w: 224, h: 72 }, issue: { w: 260, h: 96 },
};
export const cardOf = (kind: string) => CARD[kind] ?? CARD.manager;
export const MIN_CARD: Size = { w: 160, h: 56 };
export const MAX_CARD: Size = { w: 720, h: 600 };
const isCrew = (k: string) => k === "worker" || k === "session";
/** A task lead's seats: the Planner (a big ticket's, gh#174), then Builders, then Reviewer, then its checks (gh#193). */
const isSeat = (k: string) => k === "planner" || k === "builder" || k === "reviewer" || k === "check";
/** Its leaves: the seats, then your sessions, running first within each, then by step (gh#377). */
const isLeaf = (k: string) => isSeat(k) || isCrew(k);
const LEAF_ORDER: Record<string, number> = { planner: 0, builder: 1, reviewer: 2, check: 3, worker: 4, session: 4 };
const byLeaf = (p: LSeat, q: LSeat) => LEAF_ORDER[p.kind] - LEAF_ORDER[q.kind] || Number(p.live === false) - Number(q.live === false) || p.id.localeCompare(q.id, "en", { numeric: true });
/** Leaves per row in the block under a card: one row up to 3, four as 2×2, then rows of 3 (gh#377). */
export const leafCols = (n: number) => (n === 4 ? 2 : Math.min(3, n));
const SEAT_GAP = 10, SEAT_DROP = 28;

const TRUNK = 56, PROJ_GAP = 40, PROJ_DROP = 44, ROW_GAP = 36, CREW_GAP = 14, DEPT_GAP = 120;
const ROW = { you: 0, vp: 160, dir: 360, mgr: 520 };

/** The default position of every seat (its centre), given each seat's current size. A
 *  director with projects under it splits into one column per project (the epic's card,
 *  its managers stacked beneath), side by side: the tree gets wider, not longer. A director
 *  without projects keeps its managers two wide on its own trunk. */
export function layout(seats: LSeat[], sizeOf: (id: string, kind: string) => Size = (_, k) => cardOf(k)): Map<string, Pt> {
  const at = new Map<string, Pt>();
  const kids = (id: string) => seats.filter((s) => s.parent === id);
  const dirs = seats.filter((s) => s.kind === "director");
  const loose = seats.filter((s) => s.kind === "manager" && s.parent === "vp");
  // A group is a project's managers (head: the project) or a director's own (head: null).
  type Group = { head: LSeat | null; mgrs: LSeat[] };
  type Column = { head: LSeat | null; groups: Group[]; split: boolean };
  const columns: Column[] = [
    ...dirs.map((d) => {
      const ps = kids(d.id).filter((k) => k.kind === "project");
      const own = kids(d.id).filter((k) => k.kind === "manager" || k.kind === "issue"); // an issue is Mission Control's leaf
      const groups = ps.length ? [...ps.map((p) => ({ head: p, mgrs: kids(p.id).filter((m) => m.kind === "manager") })), ...(own.length ? [{ head: null, mgrs: own }] : [])] : [{ head: null, mgrs: own }];
      return { head: d as LSeat | null, groups, split: ps.length > 0 };
    }),
    ...(loose.length ? [{ head: null, groups: [{ head: null, mgrs: loose }], split: false }] : []),
  ];
  // A card's leaves as a block: each column as wide as its widest card, each row as tall as its tallest.
  const blockOf = (m: LSeat) => {
    const ls = kids(m.id).filter((k) => isLeaf(k.kind)).sort(byLeaf), n = leafCols(ls.length), sz = ls.map((k) => sizeOf(k.id, k.kind));
    const colW = Array.from({ length: n }, (_, j) => Math.max(...sz.filter((_, i) => i % n === j).map((z) => z.w)));
    const rowH = Array.from({ length: Math.ceil(ls.length / Math.max(1, n)) }, (_, r) => Math.max(...sz.slice(r * n, r * n + n).map((z) => z.h)));
    const w = colW.reduce((a, b) => a + b, 0) + SEAT_GAP * Math.max(0, n - 1), h = rowH.reduce((a, b) => a + b, 0) + SEAT_GAP * Math.max(0, rowH.length - 1);
    return { ls, sz, n, colW, rowH, w, h };
  };
  // A manager slot is as wide as its widest manager or leaf block, so resized cards don't overlap.
  const slotW = (ms: LSeat[]) => Math.max(cardOf("manager").w, ...ms.map((m) => Math.max(sizeOf(m.id, m.kind).w, blockOf(m).w)));
  // Under a project, two wide only once it's long; straight under a director, as soon as there are two.
  const wide = (g: Group, split: boolean) => (split ? g.mgrs.length > 4 : g.mgrs.length > 1);
  const groupW = (g: Group, split: boolean) => Math.max(g.head ? sizeOf(g.head.id, g.head.kind).w : 0, wide(g, split) ? 2 * slotW(g.mgrs) + TRUNK : slotW(g.mgrs));
  const innerW = (c: Column) => c.groups.reduce((a, g) => a + groupW(g, c.split), 0) + PROJ_GAP * (c.groups.length - 1);
  const widths = columns.map((c) => Math.max(c.head ? sizeOf(c.head.id, c.head.kind).w : 0, innerW(c)));
  const total = widths.reduce((a, b) => a + b, 0) + DEPT_GAP * (columns.length - 1);
  let x = -total / 2;
  columns.forEach((c, i) => {
    const mid = x + widths[i] / 2;
    if (c.head) at.set(c.head.id, { x: mid, y: ROW.dir });
    // Every project card in a column on one row; managers start below the tallest.
    const projH = Math.max(0, ...c.groups.map((g) => (g.head ? sizeOf(g.head.id, g.head.kind).h : 0)));
    const top = c.split ? ROW.mgr + projH + PROJ_DROP : ROW.mgr;
    let gx = mid - innerW(c) / 2;
    for (const g of c.groups) {
      const gw = groupW(g, c.split), gmid = gx + gw / 2, W = slotW(g.mgrs), two = wide(g, c.split);
      if (g.head) at.set(g.head.id, { x: gmid, y: ROW.mgr + sizeOf(g.head.id, g.head.kind).h / 2 });
      let y = top;
      for (let r = 0; r * 2 < g.mgrs.length || (!two && r < g.mgrs.length); r++) {
        const row = two ? g.mgrs.slice(r * 2, r * 2 + 2) : [g.mgrs[r]];
        let deepest = 0;
        row.forEach((m, j) => {
          const M = sizeOf(m.id, m.kind);
          const slotX = !two ? gmid : j === 0 ? gmid - TRUNK / 2 - W / 2 : gmid + TRUNK / 2 + W / 2;
          at.set(m.id, { x: slotX, y: y + M.h / 2 });
          // Its leaves, a block centred under the task lead, left to right then top to bottom: Builders before the Reviewer.
          const B = blockOf(m), top = y + M.h + SEAT_DROP;
          B.ls.forEach((k, i) => {
            const c = i % B.n, r = Math.floor(i / B.n);
            const cx = slotX - B.w / 2 + B.colW.slice(0, c).reduce((a, b) => a + b + SEAT_GAP, 0) + B.colW[c] / 2;
            at.set(k.id, { x: cx, y: top + B.rowH.slice(0, r).reduce((a, b) => a + b + SEAT_GAP, 0) + B.sz[i].h / 2 });
          });
          deepest = Math.max(deepest, (B.ls.length ? M.h + SEAT_DROP + B.h : M.h) + CREW_GAP);
        });
        y += Math.max(deepest, ...row.map((m) => sizeOf(m.id, m.kind).h)) + ROW_GAP;
      }
      gx += gw + PROJ_GAP;
    }
    x += widths[i] + DEPT_GAP;
  });
  at.set("vp", { x: 0, y: ROW.vp });
  at.set("you", { x: 0, y: ROW.you });
  for (const s of seats) if (!at.has(s.id)) at.set(s.id, { x: 0, y: ROW.mgr + 1200 });
  return at;
}

/** The wire between a parent card and a child card, as an SVG path from parent to child,
 *  given each card's centre and size. A child straight below: an S from the parent's
 *  bottom into its top. A child off to one side below: down a trunk from the parent, then
 *  across into its nearer edge. A leaf: forked from under its card into the block.
 *  Anything else (dragged level or above): an S between the nearest sides. */
export function linkPath(a: Pt, A: Size, ak: string, b: Pt, B: Size, bk: string): string {
  const below = b.y - B.h / 2 > a.y + A.h / 2 + 8;
  // Builder ↔ Reviewer: a short horizontal stub between the two seat cards; across rows of the block, down the row gap into the other's top.
  if (isSeat(ak) && isSeat(bk)) {
    if (Math.abs(b.y - a.y) > Math.min(A.h, B.h) / 2) {
      const dn = b.y > a.y, y1 = a.y + (dn ? A.h / 2 : -A.h / 2), y2 = b.y + (dn ? -B.h / 2 : B.h / 2), gy = y2 + (dn ? -SEAT_GAP / 2 : SEAT_GAP / 2);
      return `M${a.x},${y1} L${a.x},${gy} L${b.x},${gy} L${b.x},${y2}`;
    }
    const right = b.x > a.x, x1 = a.x + (right ? A.w / 2 : -A.w / 2), x2 = b.x + (right ? -B.w / 2 : B.w / 2);
    return `M${x1},${a.y} L${x2},${b.y}`;
  }
  // A card's leaves: every wire leaves one point on its bottom edge and forks, down a short
  // trunk then out and down into each top-row leaf ("branch out from underneath").
  if (isLeaf(bk) && below) {
    const x1 = a.x, y1 = a.y + A.h / 2, y2 = b.y - B.h / 2;
    // A leaf in a lower row of the block (gh#377): the fork runs into the column gap beside it, down that gap, and into its side.
    if (y2 - y1 > SEAT_DROP + MIN_CARD.h) {
      const top = y1 + SEAT_DROP, fork = y1 + SEAT_DROP * 0.45, side = b.x < a.x - 1 ? 1 : -1, lane = b.x + side * (B.w / 2 + SEAT_GAP / 2);
      return `M${x1},${y1} L${x1},${fork} C${x1},${fork + (top - fork) * 0.6} ${lane},${fork + (top - fork) * 0.4} ${lane},${top} L${lane},${b.y} L${b.x + (side * B.w) / 2},${b.y}`;
    }
    const fork = y1 + (y2 - y1) * 0.45;
    return `M${x1},${y1} L${x1},${fork} C${x1},${fork + (y2 - fork) * 0.6} ${b.x},${fork + (y2 - fork) * 0.4} ${b.x},${y2}`;
  }
  if (below && Math.abs(b.x - a.x) > B.w / 2 - 10 && (ak === "director" || ak === "vp" || ak === "project") && (bk === "manager" || bk === "project")) {
    const y1 = a.y + A.h / 2, side = b.x > a.x ? -1 : 1, x2 = b.x + (side * B.w) / 2, r = Math.min(12, Math.abs(x2 - a.x));
    return `M${a.x},${y1} L${a.x},${b.y - r} Q${a.x},${b.y} ${a.x - side * r},${b.y} L${x2},${b.y}`;
  }
  if (below) {
    const x1 = a.x, y1 = a.y + A.h / 2, x2 = b.x, y2 = b.y - B.h / 2, my = (y1 + y2) / 2;
    return `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`;
  }
  const right = b.x > a.x;
  const x1 = a.x + (right ? A.w / 2 : -A.w / 2), x2 = b.x + (right ? -B.w / 2 : B.w / 2), mx = (x1 + x2) / 2;
  return `M${x1},${a.y} C${mx},${a.y} ${mx},${b.y} ${x2},${b.y}`;
}

/** The path a message travels: along the tree, from its sender up or down to its receiver. */
export function route(from: string, to: string, parentOf: (id: string) => string | null): string[] {
  const up = (id: string) => { const p: string[] = [id]; let c = parentOf(id); while (c) { p.push(c); c = parentOf(c); } return p; };
  const a = up(from), b = up(to);
  const common = a.find((x) => b.includes(x));
  if (!common) return [from, to];
  return [...a.slice(0, a.indexOf(common) + 1), ...b.slice(0, b.indexOf(common)).reverse()];
}
