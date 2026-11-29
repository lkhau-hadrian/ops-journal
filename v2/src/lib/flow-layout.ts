// Where each seat sits on the flow map before you move it, drawn like an org chart: you at
// the top, the VP under you, a column per department. A director splits into its projects
// (Jira epics), each a column with its managers beneath; a director with none sits on a
// trunk that runs down between its managers (two wide). Each manager's agents and
// sessions hang under it. Pure and client-safe; the map keeps your drags and resizes on
// top of this, and passes the real size of every card in (a card grows to fit its words,
// and you can drag its corner), so the wires always meet the edges.

export type LSeat = { id: string; kind: string; parent: string | null; dept: string | null };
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
/** A task lead's seats, one fixed row under it: the Planner (a big ticket's, gh#174), then Builder, then Reviewer, then its checks (gh#193). */
const isSeat = (k: string) => k === "planner" || k === "builder" || k === "reviewer" || k === "check";
const SEAT_ORDER: Record<string, number> = { planner: 0, builder: 1, reviewer: 2, check: 3 };
const SEAT_GAP = 10, SEAT_DROP = 28;

const TRUNK = 56, PROJ_GAP = 40, PROJ_DROP = 44, ROW_GAP = 36, CREW_GAP = 14, CREW_STEP_GAP = 10, DEPT_GAP = 120, CREW_IN = 22;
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
  // A manager slot is as wide as its widest manager, so resized cards don't overlap.
  const seatRowW = (m: LSeat) => { const ss = kids(m.id).filter((k) => isSeat(k.kind)); return ss.length ? ss.reduce((a, k) => a + sizeOf(k.id, k.kind).w, 0) + SEAT_GAP * (ss.length - 1) : 0; };
  const slotW = (ms: LSeat[]) => Math.max(cardOf("manager").w, ...ms.map((m) => Math.max(sizeOf(m.id, m.kind).w, seatRowW(m), ...kids(m.id).filter((k) => !isSeat(k.kind)).map((k) => CREW_IN + sizeOf(k.id, k.kind).w))));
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
          // The two seats, one row centred under the task lead: Builder left, Reviewer right.
          const ss = kids(m.id).filter((k) => isSeat(k.kind)).sort((p, q) => SEAT_ORDER[p.kind] - SEAT_ORDER[q.kind]);
          let cy = y + M.h + CREW_GAP;
          if (ss.length) {
            const rw = seatRowW(m);
            let sx = slotX - rw / 2;
            const sh = Math.max(...ss.map((k) => sizeOf(k.id, k.kind).h));
            for (const k of ss) { const K = sizeOf(k.id, k.kind); at.set(k.id, { x: sx + K.w / 2, y: y + M.h + SEAT_DROP + K.h / 2 }); sx += K.w + SEAT_GAP; }
            cy = y + M.h + SEAT_DROP + sh + CREW_GAP;
          }
          // Any other crew (your own sessions) stack under that, left-aligned a little in from the left edge.
          for (const k of kids(m.id).filter((k) => !isSeat(k.kind))) {
            const K = sizeOf(k.id, k.kind);
            at.set(k.id, { x: slotX - W / 2 + CREW_IN + K.w / 2, y: cy + K.h / 2 });
            cy += K.h + CREW_STEP_GAP;
          }
          deepest = Math.max(deepest, cy - y);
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
 *  across into its nearer edge. Crew: down the manager's left edge, then into the card.
 *  Anything else (dragged level or above): an S between the nearest sides. */
export function linkPath(a: Pt, A: Size, ak: string, b: Pt, B: Size, bk: string): string {
  const below = b.y - B.h / 2 > a.y + A.h / 2 + 8;
  // Builder ↔ Reviewer: a short horizontal stub between the two seat cards.
  if (isSeat(ak) && isSeat(bk)) {
    const right = b.x > a.x, x1 = a.x + (right ? A.w / 2 : -A.w / 2), x2 = b.x + (right ? -B.w / 2 : B.w / 2);
    return `M${x1},${a.y} L${x2},${b.y}`;
  }
  // A task lead's two seats: both wires leave one point on the lead's bottom edge and fork,
  // down a short trunk then out and down into each seat's top ("branch out from underneath").
  if (isSeat(bk) && below) {
    const x1 = a.x, y1 = a.y + A.h / 2, y2 = b.y - B.h / 2, fork = y1 + (y2 - y1) * 0.45;
    return `M${x1},${y1} L${x1},${fork} C${x1},${fork + (y2 - fork) * 0.6} ${b.x},${fork + (y2 - fork) * 0.4} ${b.x},${y2}`;
  }
  if (isCrew(bk) && below && b.x - B.w / 2 > a.x - A.w / 2 - 4 && b.x - B.w / 2 < a.x + A.w / 2) {
    const x1 = a.x - A.w / 2 + CREW_IN / 2, y1 = a.y + A.h / 2, x2 = b.x - B.w / 2, r = Math.min(10, Math.abs(x2 - x1));
    return `M${x1},${y1} L${x1},${b.y - r} Q${x1},${b.y} ${x1 + r},${b.y} L${x2},${b.y}`;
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
