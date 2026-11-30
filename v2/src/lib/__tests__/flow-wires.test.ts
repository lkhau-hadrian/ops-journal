// The flow map's wires (gh#380): orthogonal elbows with rounded corners, never through a card,
// one bus per parent, no two parents' lines on top of each other, a far project reached
// along its own level's bus row, and a dragged card routed around.
import assert from "node:assert/strict";
import test from "node:test";
import { cardOf, layout, type LSeat, type Pt } from "../flow-layout.ts";
import { cuts, pathOf, RADIUS, wireKey, wires, type Box } from "../flow-wires.ts";

const KINDS = ["builder", "builder", "reviewer", "planner", "session", "builder", "check", "worker"];
// A seeded coin, so every run draws the same trees.
const coin = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647) < 0.5;

/** you → VP → Legal (projects with 1..8 task leads, each with 1..8 leaves; the last project far right) and People Ops (no projects). */
function tree(mgrs: number[], leaves: (m: number) => number, seed = 7): LSeat[] {
  const live = coin(seed);
  const s: LSeat[] = [{ id: "you", kind: "you", parent: null, dept: null }, { id: "vp", kind: "vp", parent: "you", dept: null },
    { id: "dir:legal", kind: "director", parent: "vp", dept: "legal" }, { id: "dir:ops", kind: "director", parent: "vp", dept: "ops" }];
  let n = 0;
  const lead = (parent: string, dept: string) => {
    const id = `mgr:K${++n}`;
    s.push({ id, kind: "manager", parent, dept, live: live() });
    for (let i = 0; i < leaves(n); i++) s.push({ id: `seat:K${n}:S${i}:${KINDS[i]}`, kind: KINDS[i], parent: id, dept, live: live() });
  };
  mgrs.forEach((m, p) => { s.push({ id: `proj:P${p}`, kind: "project", parent: "dir:legal", dept: "legal", live: live() }); for (let i = 0; i < m; i++) lead(`proj:P${p}`, "legal"); });
  for (let i = 0; i < 3; i++) lead("dir:ops", "ops");
  return s;
}

type Run = { h: boolean; k: number; lo: number; hi: number };
const runsOf = (pts: Pt[]): Run[] => pts.slice(1).map((b, i) => { const a = pts[i], h = a.y === b.y; return { h, k: h ? a.y : a.x, lo: h ? Math.min(a.x, b.x) : Math.min(a.y, b.y), hi: h ? Math.max(a.x, b.x) : Math.max(a.y, b.y) }; });
const overlap = (a: Run, b: Run) => a.h === b.h && Math.abs(a.k - b.k) < 2 && Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) > 2;

function check(seats: LSeat[], moved: Record<string, Pt> = {}, label = "") {
  const base = layout(seats), pos = (id: string) => moved[id] ?? base.get(id)!, size = (_: string, k: string) => cardOf(k);
  const box = new Map<string, Box>(seats.map((s) => { const p = pos(s.id), c = cardOf(s.kind); return [s.id, { l: p.x - c.w / 2, r: p.x + c.w / 2, t: p.y - c.h / 2, b: p.y + c.h / 2 }]; }));
  const w = wires(seats, pos, size), edges = seats.filter((s) => s.parent);
  assert.equal(w.size, edges.length, `${label}: a wire for every parent → child`);
  for (const s of edges) {
    const key = wireKey(s.parent!, s.id), pts = w.get(key)!, P = box.get(s.parent!)!, C = box.get(s.id)!;
    for (let i = 1; i < pts.length; i++) assert.ok(pts[i].x === pts[i - 1].x || pts[i].y === pts[i - 1].y, `${label} ${key}: run ${i} is horizontal or vertical`);
    // Every corner rounded: a short straight in, a curve, a short straight out.
    const d = pathOf(pts);
    assert.match(d, /^M-?[\d.]+,-?[\d.]+( L-?[\d.]+,-?[\d.]+ Q-?[\d.]+,-?[\d.]+ -?[\d.]+,-?[\d.]+)* L-?[\d.]+,-?[\d.]+$/, `${label} ${key}: only lines and rounded corners`);
    assert.equal(d.split(" Q").length - 1, pts.length - 2, `${label} ${key}: a rounded corner at each turn`);
    const on = (p: Pt, B: Box) => (p.x >= B.l - 0.01 && p.x <= B.r + 0.01 && (Math.abs(p.y - B.t) < 0.01 || Math.abs(p.y - B.b) < 0.01)) || (p.y >= B.t - 0.01 && p.y <= B.b + 0.01 && (Math.abs(p.x - B.l) < 0.01 || Math.abs(p.x - B.r) < 0.01));
    assert.ok(on(pts[0], P) && on(pts[pts.length - 1], C), `${label} ${key}: leaves the parent's edge, meets the child's`);
    for (const [id, B] of box) for (let i = 1; i < pts.length; i++) assert.ok(!cuts(pts[i - 1], pts[i], B), `${label} ${key}: run ${i} passes under ${id}`);
  }
  // One bus per parent: every wire that turns off the trunk turns at the same height, or (a comb) all run down the parent's own spine.
  const byParent = new Map<string, Pt[][]>();
  for (const s of edges) byParent.set(s.parent!, [...(byParent.get(s.parent!) ?? []), w.get(wireKey(s.parent!, s.id))!]);
  for (const [pid, ws] of byParent) {
    const turns = ws.filter((p) => p.length > 2).map((p) => p[1]), x0 = (box.get(pid)!.l + box.get(pid)!.r) / 2;
    assert.ok(new Set(turns.map((t) => t.y)).size <= 1 || turns.every((t) => Math.abs(t.x - x0) <= 8), `${label} ${pid}: one bus (or one spine)`);
    // Sibling drops never stack: no two children's last runs on one line.
    const last = ws.map((p) => runsOf(p).at(-1)!);
    last.forEach((a, i) => last.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), `${label} ${pid}: two drops on one line`)));
  }
  // No two parents' lines lie on each other.
  const all = [...byParent].map(([pid, ws]) => ({ pid, runs: ws.flatMap(runsOf) }));
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => a.runs.forEach((x) => b.runs.forEach((y) => assert.ok(!overlap(x, y), `${label}: ${a.pid}'s and ${b.pid}'s lines overlap`)))));
  return { w, box };
}

test("wires: 1 to 8 task leads under a project and 1 to 8 leaves under each, orthogonal, rounded, clear of every card (gh#380)", () => {
  for (let n = 1; n <= 8; n++) check(tree([n], () => n, n), {}, `${n} children`);
});

test("wires: a director's six projects, the last far right, on one bus row between the director and its projects (gh#380)", () => {
  const seats = tree([1, 3, 6, 2, 5, 8], (m) => 1 + (m % 8));
  const { w, box } = check(seats, {}, "six projects");
  const D = box.get("dir:legal")!, far = box.get("proj:P5")!;
  assert.ok(far.l - D.r > 1500, "the last project sits far to the right");
  const across = runsOf(w.get(wireKey("dir:legal", "proj:P5"))!).filter((r) => r.h);
  assert.equal(across.length, 1, "one run across");
  assert.ok(across[0].k > D.b && across[0].k < far.t, "along the bus row between the director and its projects, never an edge of the canvas");
  // The same bus for every project.
  const ys = new Set(seats.filter((s) => s.parent === "dir:legal").map((s) => w.get(wireKey("dir:legal", s.id))![1].y));
  assert.equal(ys.size, 1, "one bus for all six");
});

test("wires: a column of task leads hangs off a comb, a stub of the same length into each card's middle (gh#380)", () => {
  const seats = tree([6], () => 2);
  const { w, box } = check(seats, {}, "comb");
  const leads = seats.filter((s) => s.parent === "proj:P0");
  const stubs = leads.map((s) => { const pts = w.get(wireKey("proj:P0", s.id))!, a = pts.at(-2)!, b = pts.at(-1)!, B = box.get(s.id)!; assert.equal(b.y, (B.t + B.b) / 2, "into the card's vertical middle"); assert.equal(a.y, b.y, "a side stub"); return Math.abs(b.x - a.x); });
  assert.ok(Math.max(...stubs) - Math.min(...stubs) < 0.01, `every stub the same length (${stubs.join(", ")})`);
});

test("wires: a leaf block gets a short drop to a bus over it, and every leaf is entered at its top (gh#380)", () => {
  const seats = tree([1], () => 5);
  const { w, box } = check(seats, {}, "block");
  for (const s of seats.filter((x) => x.parent === "mgr:K1")) {
    const pts = w.get(wireKey("mgr:K1", s.id))!, end = pts.at(-1)!, B = box.get(s.id)!;
    assert.equal(end.y, B.t, `${s.id}: enters its top`); assert.equal(end.x, (B.l + B.r) / 2, `${s.id}: at its centre`);
  }
});

test("wires: saved positions win, and a card dragged onto a bus is routed around (gh#380)", () => {
  const seats = tree([3], () => 3);
  const base = layout(seats), D = base.get("dir:ops")!, M = base.get("mgr:K4")!;
  // People Ops' first task lead dragged below everything, and Legal's project dragged onto People Ops' trunk.
  const moved = { "mgr:K4": { x: M.x + 300, y: M.y + 1400 }, "proj:P0": { x: D.x, y: D.y + 150 } };
  const { w, box } = check(seats, moved, "dragged");
  const end = w.get(wireKey("dir:ops", "mgr:K4"))!.at(-1)!, B = box.get("mgr:K4")!;
  assert.ok(end.x >= B.l && end.x <= B.r && end.y >= B.t && end.y <= B.b, "the wire follows the card to where it was put");
});
