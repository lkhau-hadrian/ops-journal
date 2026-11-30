// Jumps (gh#422, FLOOR-17 of #396): Lannon starts any ticket out of its roadmap's order, from the map, a
// ticket's Workshop, any chat (`ops kickoff <KEY> --jump --because "<his words>"`) or a task lead started by
// hand, and the PM absorbs it. Every way in is the one start (gh#411), and a start out of order is a jump:
// who, what, his words, when, kept in ~/.ops/jumps.json, with kind `jump` in the PM's inbox at once.
//
//   classify     whether a start is a jump: an approved roadmap, and open tickets not started before it
//   conflictOf   what it would step on: a part a ticket in flight holds (gh#397), a claim (gh#411), or one
//                of its sub-tasks another plan is building. Only these come back to him: one Needs you
//                row (Run side by side / Pause X until this merges / Cancel the jump); nothing starts first
//   absorb       the order alone needs no approval: an absorbed revision (the new order, his words, no date
//                moved), one line to each affected task lead (posted and read back) and one to him. A jump
//                that moves a date (it waits on what it jumped, or the epic's last day moves) is a proposed
//                revision for his Approve instead; only that Approve writes Jira
//   beatJumps    once it merges, what waited on it is free, and those leads hear so
//
// The world is passed in (JumpIo), so the tests run with no Jira and no windows. Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME } from "./store.ts";
import { post, ring, seatDir, seatOf, windowOf } from "./inbox.ts";
import { addPing } from "./pings.ts";
import { openSurfaces, typeIntoPane } from "./surface.ts";
import { lineUp, type EpicKickoffIo } from "./kickoff-epic.ts";
import { overlap, partsWord, standing, type Holder, type Parts } from "./floor.ts";
import { planKeyOf } from "./plan.ts";
import { checkRoadmap, layoutRoadmap, type BoardTicket, type Day, type DraftRow, type Roadmap, type RoadmapRow } from "./roadmap.ts";
import type { Claim } from "./claims.ts";

export const PICKS = ["side", "pause", "cancel"] as const;
export type JumpPick = (typeof PICKS)[number];
/** His three buttons on a held jump's Needs you row. */
export const pickLabel = (p: JumpPick, j: Pick<Jump, "conflict">) => (p === "side" ? "Run side by side (rebase risk)" : p === "pause" ? `Pause ${and(j.conflict?.with ?? [])} until this merges` : "Cancel the jump");

/** One line to a seat: its inbox file, and whether it was read back there (`read`: the seat took it, seen on a later beat). */
export type Told = { seat: string; key: string; file: string | null; confirmed: boolean; at: string; read?: string };

export type Jump = {
  id: string;
  epic: string;
  key: string; // the ticket started out of order
  by: string; // workshop | pm | task-lead | floor | terminal
  who: string; // in words: "Lannon, from the Workshop's Kick off"
  words: string; // his
  at: string;
  ahead: string[]; // the open tickets before it in the order, not started: it goes ahead of them
  waits: string[]; // those it waits on (the roadmap's after, Jira's blocked-by): starting it moves a date
  state: "held" | "started" | "merged" | "cancelled";
  conflict?: { with: string[]; why: string[] };
  pick?: { choice: JumpPick; at: string; words: string; by: string };
  roadmap?: { as: "absorbed" | "proposed" | "none"; revision?: number; why?: string };
  told: Told[];
  pm?: Told;
  said?: string; // the one line to him
  merged?: string;
};

// ── where jumps live ─────────────────────────────────────────────────────────
export const jumpsFile = () => path.join(OPS_HOME, "jumps.json");
const KEEP_MS = 30 * 86_400_000;
export function readJumps(epic?: string): Jump[] {
  let all: Jump[] = [];
  try { all = readJson<{ jumps?: Jump[] }>(jumpsFile()).jumps ?? []; } catch { /* none yet */ }
  return epic ? all.filter((j) => j.epic === epic.toUpperCase()) : all;
}
/** Saves one jump under the file's lock; merged and cancelled ones older than 30 days go. */
export function saveJump(j: Jump, at = new Date().toISOString()): Jump {
  fs.mkdirSync(path.dirname(jumpsFile()), { recursive: true });
  return withLock(jumpsFile(), () => {
    const all = readJumps().filter((x) => x.id !== j.id && !((x.state === "merged" || x.state === "cancelled") && Date.parse(at) - Date.parse(x.merged ?? x.pick?.at ?? x.at) > KEEP_MS));
    writeJson(jumpsFile(), { jumps: [...all, j].sort((a, b) => a.at.localeCompare(b.at)) });
    return j;
  });
}
export const jumpById = (id: string) => readJumps().find((j) => j.id === id) ?? null;
/** The ticket's jump still open: held for his pick, or started and not merged. */
export const openJump = (key: string) => readJumps().filter((j) => planKeyOf(j.key) === planKeyOf(key) && (j.state === "held" || j.state === "started")).at(-1) ?? null;
/** Jumps waiting on his pick: the Needs you rows. */
export const heldJumps = () => readJumps().filter((j) => j.state === "held" && !j.pick);

/** A held jump's one Needs you row: what it would step on, his words, and his three buttons (no default). */
export function jumpRow(j: Jump): { title: string; detail: string; actions: { label: string; pick: JumpPick }[] } {
  const w = j.conflict?.with ?? [];
  return {
    title: `${j.key} jumped the queue onto what ${and(w)} ${w.length === 1 ? "holds" : "hold"}: nothing has started`,
    detail: `${j.conflict?.why.join("; ") ?? ""}. Your words: "${j.words.slice(0, 200)}".`,
    actions: PICKS.map((p) => ({ label: pickLabel(p, j), pick: p })),
  };
}

/** Why a ticket's next change sets wait: he paused it until a jumped ticket merges; null when he didn't. */
export function pausedBy(key: string, jumps = readJumps()): string | null {
  const k = planKeyOf(key), j = jumps.find((x) => x.state === "started" && x.pick?.choice === "pause" && (x.conflict?.with ?? []).map(planKeyOf).includes(k));
  return j ? `paused on Lannon's word until ${j.key} merges ("${j.pick!.words.slice(0, 160)}")` : null;
}

// ── is it a jump ─────────────────────────────────────────────────────────────
export type LineIo = Omit<EpicKickoffIo, "kick">;
export type Order = { jump: false; why: string } | { jump: true; ahead: string[]; waits: string[]; flight: Holder[] };

const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** A start of `key` against its epic's line: a jump when the roadmap is approved and it isn't next (open tickets not started come before it, or it waits on a part). */
export function classify(key: string, io: LineIo): Order {
  const k = planKeyOf(key), map = io.roadmap();
  if (!map?.approved) return { jump: false, why: map ? `roadmap r${map.revision} was never approved: there's no order to jump` : "no roadmap: there's no order to jump" };
  const l = lineUp({ ...io, hasLead: () => true });
  if (l.running.some((x) => x.key === k)) return { jump: false, why: `${k} is in flight already` };
  if (l.ready.some((x) => x.key === k)) return { jump: false, why: `${k} is next in line` };
  const order = map.rows.map((r) => planKeyOf(r.key)), at = order.indexOf(k);
  if (at < 0) return { jump: false, why: `${k} isn't on roadmap r${map.revision}` };
  const rows = io.rows().map((r) => ({ ...r, key: planKeyOf(r.key) })), open = new Set(rows.filter((r) => r.statusCategory !== "done").map((r) => r.key));
  if (!open.has(k)) return { jump: false, why: `${k} is done` };
  const ahead = order.slice(0, at).filter((x) => open.has(x) && standing(io.crew(x), io.plan(x)).at === "idle");
  const deps = new Set([...map.rows[at].after, ...(rows.find((r) => r.key === k)?.blockedBy ?? [])].map(planKeyOf));
  if (!ahead.length && !l.next.some((x) => x.key === k)) return { jump: false, why: l.skipped.find((x) => x.key === k)?.why ?? `${k} isn't held back` };
  // What's in flight: the epic's own tickets, and other projects' in the same repo that name their parts.
  const flight: Holder[] = [...open].flatMap((x) => { const s = standing(io.crew(x), io.plan(x)); return s.at === "flight" ? [{ key: x, parts: s.holds, flight: true }] : []; });
  for (const h of io.holds?.() ?? []) if (h.parts !== null && !flight.some((f) => f.key === h.key)) flight.push({ ...h, flight: true });
  return { jump: true, ahead, waits: ahead.filter((x) => deps.has(x)), flight };
}

/** What a jump would step on, or null: only these come back to him. */
export function conflictOf(key: string, parts: Parts, flight: Holder[], o: { claims?: Claim[]; files?: string[]; shared?: { key: string; subtask: string; building: boolean }[] } = {}): Jump["conflict"] | null {
  const k = planKeyOf(key), keys = new Set<string>(), why: string[] = [];
  for (const h of flight) if (planKeyOf(h.key) !== k && overlap(parts, h.parts)) { keys.add(h.key); why.push(`${h.key} is in flight on ${partsWord(h.parts)}${parts === null ? ` (${k} has no plan yet: it touches every part)` : ""}`); }
  for (const c of o.claims ?? []) {
    if (planKeyOf(c.key) === k || c.released) continue;
    if ((c.kind === "part" && (parts === null || parts.includes(c.value))) || (c.kind === "file" && (o.files ?? []).includes(c.value))) { keys.add(c.key); why.push(`${c.key} holds ${c.kind} ${c.value} (its claim)`); }
  }
  for (const s of o.shared ?? []) if (s.building && planKeyOf(s.key) !== k) { keys.add(s.key); why.push(`${s.key}'s plan is building ${s.subtask}, one of ${k}'s sub-tasks`); }
  return keys.size ? { with: [...keys], why: [...new Set(why)] } : null;
}

// ── the roadmap ──────────────────────────────────────────────────────────────
/** The rows with the jumped one moved to just before the first ticket it goes ahead of. */
function reorder(rows: RoadmapRow[], key: string, ahead: string[]): RoadmapRow[] {
  const i = rows.findIndex((r) => planKeyOf(r.key) === key);
  if (i < 0) return rows;
  const rest = rows.filter((_, n) => n !== i), at = rest.findIndex((r) => ahead.includes(planKeyOf(r.key)));
  rest.splice(at < 0 ? i : Math.min(at, i), 0, rows[i]);
  return rest;
}
const mark = (rows: RoadmapRow[], j: Pick<Jump, "id" | "key" | "at" | "words">) => rows.map((r) => (planKeyOf(r.key) === j.key ? { ...r, jumped: { id: j.id, at: j.at, words: j.words.slice(0, 300) } } : r));
/** A row as the layout takes it: dates only where the PM set them. */
const draft = (rows: RoadmapRow[]): DraftRow[] => rows.map((x) => { const { start, end, ...r } = x; delete r.locked; return r.set === "pm" ? { ...r, start, end } : r; });
const lastDay = (rows: Pick<RoadmapRow, "end">[]) => rows.reduce((a, r) => (r.end > a ? r.end : a), "");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (d: Day) => { const t = new Date(`${d}T00:00:00Z`); return `${t.getUTCDate()} ${MON[t.getUTCMonth()]}`; };
/** Today as Lannon's calendar has it (Pacific). */
export const todayOf = (at: string): Day => new Date(Date.parse(at)).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

export type LayoutCtx = { today: Day; tickets: BoardTicket[]; parts?: (key: string) => Parts };

/** Why the jump moves a date (his Approve), or null when it only changes the order: it waits on what it jumped, or the epic's last day moves. */
export function movesDate(cur: Roadmap, j: Pick<Jump, "key" | "ahead" | "waits">, o: LayoutCtx): string | null {
  if (j.waits.length) return `${j.key} waits on ${and(j.waits)}, not started yet: starting it now moves its start ahead of ${j.waits.length === 1 ? "that one's" : "their"} end`;
  const lay = (rows: RoadmapRow[]) => layoutRoadmap(draft(rows), { today: o.today, wip: cur.wip, window: cur.window, tickets: o.tickets, parts: o.parts });
  const was = lastDay(lay(cur.rows)), now = lastDay(lay(reorder(cur.rows, j.key, j.ahead)));
  if (was && now > was) return `the epic's last day moves from ${fmt(was)} to ${fmt(now)}${cur.window.due && now > cur.window.due ? `, past its due date (${fmt(cur.window.due)})` : ""}`;
  return null;
}

/** The absorbed revision: the new order and his words; every date as it was, and nothing to approve. */
export function absorbedRevision(cur: Roadmap, j: Jump): Roadmap {
  const n = cur.revision + 1, was = { ...cur };
  delete was.jump;
  return { ...was, revision: n, written: j.at, rows: mark(reorder(cur.rows, j.key, j.ahead), j),
    absorbed: { jump: j.id, key: j.key, ahead: j.ahead, words: j.words.slice(0, 600), at: j.at, from: cur.revision },
    changes: [...cur.changes, { at: j.at, revision: n, note: `absorbed: ${j.key} jumped${j.ahead.length ? ` ahead of ${and(j.ahead)}` : ""}${j.pick?.choice === "side" ? ` and runs beside ${and(j.conflict?.with ?? [])}` : j.pick?.choice === "pause" ? `, ${and(j.conflict?.with ?? [])} paused until it merges` : ""}; order only, no date moved`, because: j.words.slice(0, 1200) }] };
}

/** A jump that moves dates: the new order laid out again from today, proposed for his Approve as any revision is. */
export function proposedRevision(cur: Roadmap, j: Jump, why: string, o: LayoutCtx): Roadmap {
  const n = cur.revision + 1;
  const rows = mark(reorder(cur.rows, j.key, j.ahead), j).map((r) => (planKeyOf(r.key) === j.key ? { ...r, after: r.after.filter((a) => !j.waits.includes(planKeyOf(a))), why: `jumped on Lannon's word: "${j.words.slice(0, 200)}"` } : r));
  const next: Roadmap = { ...cur, revision: n, status: "proposed", written: j.at, rows: layoutRoadmap(draft(rows), { today: o.today, wip: cur.wip, window: cur.window, tickets: o.tickets, parts: o.parts }), jump: j.id,
    changes: [...cur.changes, { at: j.at, revision: n, note: `${j.key} jumped${j.ahead.length ? ` ahead of ${and(j.ahead)}` : ""}, and that moves dates (${why}): r${n} waits on his Approve`, because: j.words.slice(0, 1200) }] };
  delete next.absorbed;
  const warnings = checkRoadmap(next, { tickets: o.tickets, parts: o.parts }).filter((f) => f.level === "warn");
  if (warnings.length) next.warnings = warnings; else delete next.warnings;
  return next;
}

// ── the lines ────────────────────────────────────────────────────────────────
const MC = "[From Mission Control · not Lannon]";

/** The one line to him. */
export function saidLine(j: Jump): string {
  const head = `Jumped ${j.key}${j.ahead.length ? ` ahead of ${and(j.ahead)}` : ""}.`, w = and(j.conflict?.with ?? []);
  if (j.state === "cancelled") return `Cancelled the jump of ${j.key}: nothing started, the order stays.`;
  if (j.roadmap?.as === "proposed") return `${head} That moves dates (${j.roadmap.why}): roadmap r${j.roadmap.revision} waits on your Approve, and Jira keeps its dates until then.`;
  const then = j.ahead.length ? ` ${j.ahead[0]} starts after ${j.key} merges.` : "";
  if (j.pick?.choice === "side") return `${head} It runs side by side with ${w} (rebase risk). Nothing else moves.${then}`;
  if (j.pick?.choice === "pause") return `${head} ${w} ${j.conflict!.with.length === 1 ? "is" : "are"} paused until ${j.key} merges. Nothing else moves.${then}`;
  if (j.roadmap?.as === "none") return `${head} ${j.roadmap.why}.${then}`;
  return `${head} Nothing else moves.${then}`;
}

/** One line to each affected task lead, by ticket: the jumped one, those it went ahead of, and those it runs beside or paused. */
export function leadLines(j: Jump): [string, string][] {
  const q = `("${j.words.slice(0, 200)}")`, out = new Map<string, string>(), w = j.conflict?.with ?? [];
  const dates = j.roadmap?.as === "proposed" ? ` Its dates move only once he approves roadmap r${j.roadmap.revision}.` : " Order only: no date moved.";
  out.set(j.key, `${MC} ${j.key} jumped the queue on Lannon's word ${q}${j.ahead.length ? `: it goes ahead of ${and(j.ahead)}` : ""}.${j.pick?.choice === "side" ? ` It runs beside ${and(w)}, which ${w.length === 1 ? "holds" : "hold"} the same parts: rebase on main after each of their merges, and claim what you touch (ops claim).` : j.pick?.choice === "pause" ? ` ${and(w)} ${w.length === 1 ? "is" : "are"} paused until it merges.` : ""}${dates} Build it as usual.`);
  for (const a of j.ahead) out.set(a, `${MC} ${j.key} jumped ahead of ${a} on Lannon's word ${q}. ${a} keeps its place in line${j.roadmap?.as === "proposed" ? "" : " and its dates"}; it starts after ${j.key} merges. Nothing to do now.`);
  const qp = j.pick ? `("${j.pick.words.slice(0, 200)}")` : q; // his pick's words, for what his pick did
  for (const x of w) {
    if (j.pick?.choice === "side") out.set(x, `${MC} ${j.key} starts beside ${x} on Lannon's word ${qp}: both touch the same parts. Rebase risk: rebase on main after each merge, and claim what you touch (ops claim).`);
    if (j.pick?.choice === "pause") out.set(x, `${MC} Lannon paused ${x} until ${j.key} merges ${qp}: no new change set of ${x} starts until then; what's open carries on. You hear when it merges.`);
  }
  return [...out];
}

/** To the PM, kind jump: what was recorded and what was absorbed, the line for him, and who was told. */
export function pmText(j: Jump, ops = "ops"): string {
  const head = `${MC} Jump on ${j.epic}: ${j.who} started ${j.key} out of order, on his word "${j.words.slice(0, 300)}" (${j.at.slice(0, 16).replace("T", " ")} UTC).`;
  if (j.state === "held") return [head, "", `Nothing started: ${j.conflict!.why.join("; ")}.`, `It's one row on his Needs you: ${PICKS.map((p) => pickLabel(p, j)).join(" / ")}. When he tells you which, carry it:`, `  ${ops} floor jump ${j.id} side|pause|cancel --because "<his words>"`].join("\n");
  if (j.state === "cancelled") return [head, "", `He cancelled it ("${j.pick?.words.slice(0, 200) ?? ""}"): nothing started, the order stays.`].join("\n");
  const told = j.told.map((t) => `${t.seat} ${t.confirmed ? "(in its inbox)" : "(NOT delivered: tell it again)"}`);
  const map = j.roadmap?.as === "absorbed" ? `Absorbed as roadmap r${j.roadmap.revision}: the new order with his words, no date moved, nothing for him to approve. Jira isn't written.`
    : j.roadmap?.as === "proposed" ? `It moves dates (${j.roadmap.why}), so roadmap r${j.roadmap.revision} is proposed and waits on his Approve; only that writes Jira.` : `No revision: ${j.roadmap?.why ?? "no approved roadmap"}.`;
  return [head, "", map, told.length ? `Told: ${told.join(", ")}.` : "No other task lead to tell.", `He has this line on his bell; say it to him as it is: "${j.said}"`].join("\n");
}

// ── the acts ─────────────────────────────────────────────────────────────────
export type JumpIo = {
  now: () => string;
  roadmap: { read: () => Roadmap | null; save: (r: Roadmap) => void; board: (dept?: string) => Promise<{ tickets: BoardTicket[] }>; parts?: (key: string) => Parts };
  hasLead: (key: string) => boolean;
  /** One message into a seat's inbox and its doorbell; `confirmed` when the file is read back there. */
  tell: (seat: string, m: { kind: string; key: string; text: string }) => { file: string | null; confirmed: boolean };
  /** One line on his bell. */
  ping: (key: string, line: string) => void;
};

/** Into a seat's inbox, read back from disk, and its doorbell when its window is open (else the heartbeat rings it when it opens). */
export function inboxTell(seat: string, m: { kind: string; key: string; text: string }): { file: string | null; confirmed: boolean } {
  const r = post(seat, { ...m, from: "Mission Control, not Lannon" });
  const confirmed = fs.existsSync(path.join(seatDir(seat), r.name)) || fs.existsSync(path.join(seatDir(seat), "read", r.name));
  const w = windowOf(seat, openSurfaces());
  if (w && r.fresh) ring(seat, w, typeIntoPane, { seat, via: "the jump" });
  return { file: r.name, confirmed };
}
/** Telling and the bell: what holding, picking and the beat need (absorbing also reads the roadmap: cli/jumps.ts). */
export const tellIo = (): Pick<JumpIo, "now" | "tell" | "ping"> => ({ now: () => new Date().toISOString(), tell: inboxTell, ping: (key, line) => { addPing({ kind: "manager", key, dept: null, title: line }); } });

class JumpRefused extends Error {}
export { JumpRefused as Refused };
const refuse = (m: string): never => { throw new JumpRefused(m); };

/** A new jump, recorded: held when it would step on something, else started. */
export function recordJump(x: Pick<Jump, "epic" | "key" | "by" | "who" | "words" | "ahead" | "waits"> & { conflict: Jump["conflict"] | null }, at: string): Jump {
  const { conflict, ...rest } = x;
  const j: Jump = { ...rest, epic: x.epic.toUpperCase(), key: planKeyOf(x.key), id: `j_${planKeyOf(x.key).replace(/[^A-Z0-9]/g, "")}_${at.replace(/\D/g, "").slice(0, 14)}`, at, state: conflict ? "held" : "started", ...(conflict ? { conflict } : {}), told: [] };
  return saveJump(j, at);
}

const toPm = (j: Jump, io: Pick<JumpIo, "now" | "tell">, suffix: string) => { const seat = seatOf({ role: "pm", scope: j.epic }); if (seat) j.pm = { seat, key: `jump:${j.id}${suffix}`, at: io.now(), ...io.tell(seat, { kind: "jump", key: `jump:${j.id}${suffix}`, text: pmText(j) }) }; };

/** A held jump: the PM hears at once, and his Needs you row is the jump itself (heldJumps). Nothing starts. */
export function holdJump(j: Jump, io: Pick<JumpIo, "now" | "tell">): Jump {
  toPm(j, io, ":held");
  return saveJump(j, io.now());
}

/** The PM absorbs a started jump: a revision (absorbed, or proposed when a date moves), each affected lead told, one line to him. Never writes Jira. */
export async function absorb(j: Jump, io: JumpIo): Promise<Jump> {
  const at = io.now(), cur = io.roadmap.read();
  if (!cur?.approved) j.roadmap = { as: "none", why: "the roadmap has no approved revision to absorb it into" };
  else if (cur.status !== "approved") j.roadmap = { as: "none", revision: cur.revision, why: `roadmap r${cur.revision} is ${cur.status === "proposed" ? "waiting on your Approve" : "back with the PM"}: its next draft places ${j.key} first` };
  else {
    const b = await io.roadmap.board(cur.dept), o = { today: todayOf(at), tickets: b.tickets, parts: io.roadmap.parts };
    const why = movesDate(cur, j, o), next = why ? proposedRevision(cur, j, why, o) : absorbedRevision(cur, j);
    io.roadmap.save(next);
    j.roadmap = { as: why ? "proposed" : "absorbed", revision: next.revision, ...(why ? { why } : {}) };
  }
  j.said = saidLine(j);
  for (const [k, text] of leadLines(j)) {
    if (!io.hasLead(k) || j.told.some((t) => t.key === k && t.confirmed)) continue;
    const seat = seatOf({ role: "manager", key: k })!, r = io.tell(seat, { kind: "jump", key: `jump:${j.id}:${k}`, text });
    j.told = [...j.told.filter((t) => t.key !== k), { seat, key: k, at, ...r }];
  }
  toPm(j, io, "");
  io.ping(j.key, j.said);
  return saveJump(j, at);
}

/** His pick on a held jump (the Needs you button, or `ops floor jump`): cancel ends it here; side and pause go on to the kick-off, which starts it. */
export function pickJump(id: string, choice: string, words: string, by: string, io: Pick<JumpIo, "now" | "tell" | "ping">): Jump {
  const j = jumpById(id) ?? refuse(`no jump ${id}: ops floor shows them on Needs you, or ops kickoff names it`);
  if (!(PICKS as readonly string[]).includes(choice)) refuse(`say his pick exactly: ${PICKS.join(", ")}; there is no default`);
  if (j.state !== "held") refuse(`${id} (${j.key}) is ${j.state}${j.pick ? `: he picked ${j.pick.choice}` : ""}; nothing to pick`);
  if (j.pick && j.pick.choice !== choice) refuse(`${id} already has his pick (${j.pick.choice}), waiting on its kick-off`);
  j.pick = { choice: choice as JumpPick, at: io.now(), words: words.slice(0, 600), by };
  if (choice === "cancel") {
    j.state = "cancelled";
    j.said = saidLine(j);
    toPm(j, io, ":cancelled");
    io.ping(j.key, j.said);
  }
  return saveJump(j, io.now());
}

export type BeatIo = Pick<JumpIo, "now" | "tell" | "hasLead"> & {
  /** Whether the ticket's change sets have all merged (floor.ts standing), or Jira has it Done. */
  merged: (key: string) => boolean;
  /** Whether the seat took the file (it's in its inbox's read/ now). */
  taken: (seat: string, file: string) => boolean;
};

/** The beat: a started jump that merged frees what waited on it (lineUp reads it merged), and those leads hear; lines read are marked. */
export function beatJumps(io: BeatIo, jumps = readJumps()): string[] {
  const lines: string[] = [], at = io.now();
  for (const j of jumps) {
    if (j.state !== "started") continue;
    let changed = false;
    for (const t of [...j.told, ...(j.pm ? [j.pm] : [])]) if (t.file && !t.read && io.taken(t.seat, t.file)) { t.read = at; changed = true; }
    if (io.merged(j.key)) {
      j.state = "merged";
      j.merged = at;
      const free = [...(j.ahead[0] ? [j.ahead[0]] : []), ...(j.pick?.choice === "pause" ? j.conflict?.with ?? [] : [])];
      for (const k of free) if (io.hasLead(k)) {
        const seat = seatOf({ role: "manager", key: k })!;
        j.told.push({ seat, key: k, at, ...io.tell(seat, { kind: "jump", key: `jump:${j.id}:merged:${k}`, text: `${MC} ${j.key} merged. ${j.pick?.choice === "pause" && j.conflict?.with.includes(k) ? `${k} isn't paused any more: its next change sets start on the beat.` : `${k} is next in line: it starts on the beat.`}` }) });
      }
      const seat = seatOf({ role: "pm", scope: j.epic });
      if (seat) io.tell(seat, { kind: "jump", key: `jump:${j.id}:merged`, text: `${MC} ${j.key}, which he jumped on ${j.epic}, merged. ${free.length ? `${and(free)} ${free.length === 1 ? "is" : "are"} free and start${free.length === 1 ? "s" : ""} on the beat` : "Nothing waited on it"}; the roadmap's order carries on.` });
      lines.push(`${j.epic}: ${j.key} merged; ${free.length ? `${and(free)} free` : "nothing waited on it"}`);
      changed = true;
    }
    if (changed) saveJump(j, at);
  }
  return lines;
}
