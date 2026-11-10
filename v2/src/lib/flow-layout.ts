// Where each seat sits on the flow map before you move it, drawn like an org chart: you at
// the top, the VP under you, a column per department. In a column the director sits on a
// trunk that runs down between its managers (two wide), and each manager's agents and
// sessions hang under it. Pure and client-safe; the map keeps your drags and resizes on
// top of this, and passes the real size of every card in (a card grows to fit its words,
// and you can drag its corner), so the wires always meet the edges.

export type LSeat = { id: string; kind: string; parent: string | null; dept: string | null };
export type Pt = { x: number; y: number };
export type Size = { w: number; h: number };

/** Default card sizes by kind; a card may be taller (its text) or any size (dragged). */
export const CARD: Record<string, Size> = {
  you: { w: 260, h: 64 }, vp: { w: 400, h: 112 }, director: { w: 320, h: 112 }, manager: { w: 260, h: 126 },
  worker: { w: 224, h: 72 }, reviewer: { w: 224, h: 72 }, session: { w: 224, h: 72 },
};
export const cardOf = (kind: string) => CARD[kind] ?? CARD.manager;
export const MIN_CARD: Size = { w: 160, h: 56 };
export const MAX_CARD: Size = { w: 720, h: 600 };
const isCrew = (k: string) => k === "worker" || k === "reviewer" || k === "session";

const TRUNK = 56, ROW_GAP = 36, CREW_GAP = 14, CREW_STEP_GAP = 10, DEPT_GAP = 120, CREW_IN = 22;
const ROW = { you: 0, vp: 160, dir: 360, mgr: 520 };

/** The default position of every seat (its centre), given each seat's current size. */
export function layout(seats: LSeat[], sizeOf: (id: string, kind: string) => Size = (_, k) => cardOf(k)): Map<string, Pt> {
  const at = new Map<string, Pt>();
  const kids = (id: string) => seats.filter((s) => s.parent === id);
  const dirs = seats.filter((s) => s.kind === "director");
  const loose = seats.filter((s) => s.kind === "manager" && s.parent === "vp");
  const columns = [...dirs.map((d) => ({ head: d as LSeat | null, mgrs: kids(d.id).filter((m) => m.kind === "manager") })), ...(loose.length ? [{ head: null, mgrs: loose }] : [])];
  // A column's manager slot is as wide as its widest manager, so resized cards don't overlap.
  const slotW = (ms: LSeat[]) => Math.max(cardOf("manager").w, ...ms.map((m) => Math.max(sizeOf(m.id, m.kind).w, ...kids(m.id).map((k) => CREW_IN + sizeOf(k.id, k.kind).w))));
  const widths = columns.map((c) => { const w = slotW(c.mgrs); const head = c.head ? sizeOf(c.head.id, c.head.kind).w : 0; return Math.max(head, c.mgrs.length > 1 ? 2 * w + TRUNK : w); });
  const total = widths.reduce((a, b) => a + b, 0) + DEPT_GAP * (columns.length - 1);
  let x = -total / 2;
  columns.forEach((c, i) => {
    const mid = x + widths[i] / 2;
    if (c.head) at.set(c.head.id, { x: mid, y: ROW.dir });
    const two = c.mgrs.length > 1;
    const W = slotW(c.mgrs);
    let y = ROW.mgr;
    for (let r = 0; r * 2 < c.mgrs.length || (!two && r < c.mgrs.length); r++) {
      const row = two ? c.mgrs.slice(r * 2, r * 2 + 2) : [c.mgrs[r]];
      let deepest = 0;
      row.forEach((m, j) => {
        const M = sizeOf(m.id, m.kind);
        const slotX = !two ? mid : j === 0 ? mid - TRUNK / 2 - W / 2 : mid + TRUNK / 2 + W / 2;
        at.set(m.id, { x: slotX, y: y + M.h / 2 });
        // Crew stack under the manager, left-aligned a little in from its left edge.
        let cy = y + M.h + CREW_GAP;
        for (const k of kids(m.id)) {
          const K = sizeOf(k.id, k.kind);
          at.set(k.id, { x: slotX - W / 2 + CREW_IN + K.w / 2, y: cy + K.h / 2 });
          cy += K.h + CREW_STEP_GAP;
        }
        deepest = Math.max(deepest, cy - y);
      });
      y += Math.max(deepest, ...row.map((m) => sizeOf(m.id, m.kind).h)) + ROW_GAP;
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
 *  across into its nearer edge. Crew: down the manager's left edge, then into the card.
 *  Anything else (dragged level or above): an S between the nearest sides. */
export function linkPath(a: Pt, A: Size, ak: string, b: Pt, B: Size, bk: string): string {
  const below = b.y - B.h / 2 > a.y + A.h / 2 + 8;
  if (isCrew(bk) && below && b.x - B.w / 2 > a.x - A.w / 2 - 4 && b.x - B.w / 2 < a.x + A.w / 2) {
    const x1 = a.x - A.w / 2 + CREW_IN / 2, y1 = a.y + A.h / 2, x2 = b.x - B.w / 2, r = Math.min(10, Math.abs(x2 - x1));
    return `M${x1},${y1} L${x1},${b.y - r} Q${x1},${b.y} ${x1 + r},${b.y} L${x2},${b.y}`;
  }
  if (below && Math.abs(b.x - a.x) > B.w / 2 - 10 && (ak === "director" || ak === "vp") && bk === "manager") {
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
