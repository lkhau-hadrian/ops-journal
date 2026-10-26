// The ticket canvas: where every shape sits on the plane. Pure, so it can be tested.
//
// X is the ticket's timeline, the same span as its Gantt bar: from the day work began
// (or the ticket was filed) to its due date, stretched to today or to anything finished
// later. When the ticket's due date moves, the whole scale moves with it.
//
// The spine runs left to right: a "Ticket starts" rectangle, each sub-task in Jira's
// order, and a "Due" (or "Done") rectangle. A sub-task's date, in priority order:
//   1. done        → the day it was finished
//   2. target date → its own due date in Jira
//   3. neither     → spread evenly over the time still ahead (today → due), in Jira's order,
//                    between any targeted steps; open work is never drawn in the past
// The spine is one straight line, in date order. Where several shapes fall close in time
// the timeline stretches just enough to fit them side by side (and stays to scale
// everywhere else), so dates read left to right and nothing piles up.
// Requirements hang below the sub-task they unblock (the next sub-task after them in
// Jira's order). Terminal sessions hang below the sub-task they worked on.
import type { Lifecycle, Status, Step } from "./lifecycle";
import type { Session } from "@/lib/pm/sessions";

const DAY = 86_400_000;
export const PX_PER_DAY = 140; // at zoom 1
export const SPINE_Y = 0;
export const STEP_W = 200, STEP_H = 64;
export const END_W = 132, END_H = 56;
const REQ_GAP = 96, SESS_GAP = 64; // vertical spacing of attachments below the spine

export type DateSource = "done" | "target" | "spread" | "ticket";

export type Shape =
  | { id: string; kind: "start" | "end"; x: number; y: number; label: string; sub: string; done?: boolean; late?: boolean }
  | { id: string; kind: "step"; x: number; y: number; step: Step; date: string; source: DateSource; status: Status }
  | { id: string; kind: "req"; x: number; y: number; step: Step; parent: string; status: Status }
  | { id: string; kind: "session"; x: number; y: number; session: Session; parent: string };

export type Edge = { from: string; to: string; kind: "spine" | "attach" };

/** The time → x mapping: straight lines between anchors, so a stretched stretch stays in order. */
export type Anchor = { t: number; x: number };
export type Canvas = { shapes: Shape[]; edges: Edge[]; anchors: Anchor[]; from: number; to: number; today: number; due: number | null; top: number; bottom: number };

/** x for any moment, through the canvas's anchors (extrapolating at PX_PER_DAY past the ends). */
export function xAtTime(anchors: Anchor[], t: number): number {
  if (!anchors.length) return 0;
  if (t <= anchors[0].t) return anchors[0].x - ((anchors[0].t - t) / DAY) * PX_PER_DAY;
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1], b = anchors[i];
    if (t <= b.t) return b.t === a.t ? b.x : a.x + ((t - a.t) / (b.t - a.t)) * (b.x - a.x);
  }
  const z = anchors[anchors.length - 1];
  return z.x + ((t - z.t) / DAY) * PX_PER_DAY;
}

const GAP_X = 44; // the least clear space between two shapes on the spine (room for the arrow)

const dayMs = (s: string) => Date.parse(s.slice(0, 10) + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Dates for the spine's sub-tasks. Done → the day it finished; targeted → its target;
 * the rest spread evenly, in order, over the open stretch they fall in: from today (or the
 * previous targeted step) to the next targeted step (or the end).
 */
export function placeSteps(steps: Step[], start: number, end: number, today = start): { step: Step; at: number; source: DateSource }[] {
  const out = steps.map((step) => ({ step, at: NaN, source: (step.status === "done" && step.finished ? "done" : step.target ? "target" : "spread") as DateSource }));
  for (const o of out) if (o.source === "done") o.at = dayMs(o.step.finished!); else if (o.source === "target") o.at = dayMs(o.step.target!);
  const open = out.filter((o) => o.source !== "done"); // Jira order
  const floor = Math.max(start, today);
  let i = 0;
  while (i < open.length) {
    if (open[i].source === "target") { i++; continue; }
    let j = i;
    while (j < open.length && open[j].source === "spread") j++;
    const left = Math.max(floor, i > 0 ? open[i - 1].at : floor);
    const right = Math.max(left, j < open.length ? open[j].at : end);
    const n = j - i;
    for (let k = 0; k < n; k++) open[i + k].at = left + ((right - left) * (k + 1)) / (n + 1);
    i = j;
  }
  return out;
}

export function buildCanvas(lc: Lifecycle, now = Date.now()): Canvas {
  const t = lc.task;
  const today = dayMs(new Date(now).toISOString());
  const startDay = t.actualStart ? dayMs(t.actualStart) : lc.created ? dayMs(lc.created) : today;
  const due = t.planEnd ? dayMs(t.planEnd) : null;
  const doneDay = t.actualEnd ? dayMs(t.actualEnd) : null;
  // The far end of the scale: done date, else due date, else two weeks out; never before today while open.
  let endDay = doneDay ?? due ?? today + 14 * DAY;
  if (!doneDay) endDay = Math.max(endDay, today + DAY);

  const all = lc.steps.filter((s) => s.key);
  const builds = all.filter((s) => !s.requirement).sort((a, b) => a.order - b.order);
  const placed = placeSteps(builds, startDay, endDay, today).sort((a, b) => a.at - b.at);
  for (const p of placed) endDay = Math.max(endDay, p.at + DAY);
  const from = startDay - DAY, to = endDay + 2 * DAY;
  const endAt = Math.max(doneDay ?? (due ?? endDay), ...placed.map((p) => p.at + DAY / 2));

  // Spine order and widths, then x: to scale, but never closer than the shapes need.
  const spine: { id: string; t: number; w: number }[] = [
    { id: "start", t: startDay, w: END_W },
    ...placed.map((p) => ({ id: `step:${p.step.key}`, t: p.at, w: STEP_W })),
    { id: "end", t: endAt, w: END_W },
  ];
  const anchors: Anchor[] = [{ t: from, x: 0 }];
  let px = 0, pt = from, pw = 0;
  for (const n of spine) {
    const x = Math.max(px + ((n.t - pt) / DAY) * PX_PER_DAY, px + (pw + n.w) / 2 + GAP_X);
    anchors.push({ t: n.t, x });
    px = x; pt = n.t; pw = n.w;
  }
  anchors.push({ t: to, x: px + ((to - pt) / DAY) * PX_PER_DAY + END_W });
  const xs = new Map(spine.map((n, i) => [n.id, anchors[i + 1].x]));

  const shapes: Shape[] = [];
  const edges: Edge[] = [];
  shapes.push({ id: "start", kind: "start", x: xs.get("start")!, y: SPINE_Y, label: "Ticket starts", sub: iso(startDay) });
  let prev = "start";
  for (const p of placed) {
    const id = `step:${p.step.key}`;
    shapes.push({ id, kind: "step", x: xs.get(id)!, y: SPINE_Y, step: p.step, date: iso(p.at), source: p.source, status: p.step.status });
    edges.push({ from: prev, to: id, kind: "spine" });
    prev = id;
  }
  shapes.push({ id: "end", kind: "end", x: xs.get("end")!, y: SPINE_Y, label: doneDay ? "Done" : "Due", sub: iso(doneDay ?? (due ?? endDay)), done: !!doneDay, late: !doneDay && due !== null && due < today });
  edges.push({ from: prev, to: "end", kind: "spine" });

  // Requirements: attach to the next build step after them in Jira's order, else the last one.
  const stack = new Map<string, number>(); // parent id → how many attachments below it so far
  const below = (parent: string, gap: number) => { const n = stack.get(parent) ?? 0; stack.set(parent, n + 1); return STEP_H / 2 + 56 + n * gap; };
  const parentOfReq = (r: Step) => {
    const next = builds.find((b) => b.order > r.order) ?? builds[builds.length - 1];
    return next ? `step:${next.key}` : "end";
  };
  const xOfShape = (id: string) => shapes.find((s) => s.id === id)!.x;
  for (const r of all.filter((s) => s.requirement).sort((a, b) => a.order - b.order)) {
    const parent = parentOfReq(r);
    const id = `req:${r.key}`;
    shapes.push({ id, kind: "req", x: xOfShape(parent), y: SPINE_Y + below(parent, REQ_GAP), step: r, parent, status: r.status });
    edges.push({ from: parent, to: id, kind: "attach" });
  }
  // Sessions: below the sub-task (or requirement) they worked on; on the ticket itself → below "Ticket starts".
  for (const st of lc.steps) for (const s of st.sessions) {
    const parent = !st.key ? "start" : st.requirement ? `req:${st.key}` : `step:${st.key}`;
    const id = `sess:${s.segmentId}`;
    const p = shapes.find((x) => x.id === parent)!;
    const n = stack.get(parent) ?? 0; stack.set(parent, n + 1);
    shapes.push({ id, kind: "session", x: p.x, y: (p.kind === "req" ? p.y + 60 : SPINE_Y + STEP_H / 2 + 56) + n * SESS_GAP, session: s, parent });
    edges.push({ from: parent, to: id, kind: "attach" });
  }
  const top = Math.min(...shapes.map((x) => x.y)) - STEP_H / 2;
  const bottom = Math.max(...shapes.map((x) => x.y)) + STEP_H / 2;
  return { shapes, edges, anchors, from, to, today, due, top, bottom };
}
