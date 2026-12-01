// The jump's world (gh#422, lib/jump.ts): ~/.ops, the board, the inboxes and the bell. One gate for every start
// out of order (ops kickoff <KEY> --jump, the map's and Workshop's Kick off, a task lead started by hand), and
// the absorb after it, so they're one path. Jira is never written here: only his Approve writes it.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { BoardTicket } from "../lib/roadmap.ts";
import { listTickets, now } from "../lib/store.ts";
import { readCrew } from "../lib/crew.ts";
import { planParts, standing } from "../lib/floor.ts";
import { held, readClaims } from "../lib/claims.ts";
import { addPing } from "../lib/pings.ts";
import { seatDir } from "../lib/inbox.ts";
import { isIssueKey, planKeyOf } from "../lib/plan.ts";
import { planKeys, readPlanFile } from "../lib/plan-store.ts";
import { readRoadmapFile } from "../lib/roadmap-store.ts";
import * as parts from "../lib/hot-parts.ts";
import * as jump from "../lib/jump.ts";
import { BOARD_URL, DEPT_NAMES, allRows, boardRows, findRow } from "./shared.ts";

/** Who started it, as the jump's record and its lines say it. */
export const JUMP_WHO: Record<string, string> = {
  workshop: "Lannon, from Kick off (the map or the Workshop)", pm: "his project manager", "task-lead": "the task lead", floor: "Lannon, from the floor's Start", terminal: "Lannon, from a terminal",
};

export const hasLead = (k: string) => listTickets().some((t) => t.segments.some((g) => g.role === "manager" && g.jira_key && planKeyOf(g.jira_key) === planKeyOf(k)));

const tell = jump.inboxTell;

/** The epic's tickets with their real dates, from the app's board (what the Gantt reads); null when it doesn't answer. */
function appBoard(epic: string, dept: string): BoardTicket[] | null {
  try {
    const b = JSON.parse(execFileSync("curl", ["-sS", "-m", "60", `${BOARD_URL}/api/pm/${dept}/board`], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] })) as { tasks?: (BoardTicket & { epic?: string; isEpic?: boolean })[] };
    const t = (b.tasks ?? []).filter((x) => x.epic === epic && !x.isEpic).map((x) => ({ key: x.key, statusCategory: x.statusCategory, actualStart: x.actualStart ?? "", actualEnd: x.actualEnd ?? "" }));
    return t.length ? t : null;
  } catch { return null; }
}

export async function liveJumpIo(epic: string): Promise<jump.JumpIo> {
  const { liveRoadmapIo } = await import("../lib/roadmap-cli.ts");
  const r = await liveRoadmapIo(epic);
  return {
    now, hasLead, tell,
    // The app's board first (no Jira call of its own); Jira's, through the roadmap's reader, when it isn't up.
    roadmap: { read: r.read, save: r.save, board: async (dept) => { const t = dept ? appBoard(epic, dept) : null; return t ? { tickets: t } : r.board(dept); }, parts: r.parts },
    ping: (key, line) => { addPing({ kind: "manager", key, dept: readRoadmapFile(epic)?.dept ?? null, title: line }); },
  };
}

/** The epic's tickets on its board, as the line reads them. */
const rowsOf = (epic: string, dept: string | undefined) => (dept && DEPT_NAMES[dept] ? boardRows(dept) : allRows()).filter((x) => x.epic === epic && !x.isEpic);

/** One of its sub-tasks in another plan, and whether that plan is building it now. */
function shared(key: string, subs: string[]) {
  const want = new Set(subs.map((s) => s.toUpperCase())), out: { key: string; subtask: string; building: boolean }[] = [];
  if (!want.size) return out;
  for (const f of planKeys()) {
    const k = planKeyOf(f.replace(/^GH_(\d+)$/, "gh#$1")), p = k === key ? null : readPlanFile(k);
    if (!p || p.status !== "approved") continue;
    const c = readCrew(k);
    for (const s of p.steps) if (s.subtask && want.has(s.subtask.toUpperCase())) {
      const i = c.plan?.steps?.[s.id]?.items[0];
      out.push({ key: k, subtask: s.subtask, building: !!c.plan?.started?.[s.id] && !!i && i.state !== "merged" && i.state !== "closed" });
    }
  }
  return out;
}

export type Gate =
  | { at: "none"; why: string }
  | { at: "held"; jump: jump.Jump } // nothing starts until he picks
  | { at: "go"; jump: jump.Jump | null; draft: Omit<jump.Jump, "id" | "at" | "state" | "told"> | null }; // starts; recorded (or marked started) once it has

/**
 * Whether this start is a jump, and what it may do: none (in order, or no approved roadmap), held (it would
 * step on a running ticket: one Needs you row, nothing starts), or go. A jump from a chat needs --jump; his own
 * click (the map's or Workshop's Kick off, the floor's Start) or his terminal is his word already. `dry` records nothing.
 */
export function jumpGate(key: string, epic: string | null, by: string, words: string, o: { explicit: boolean; subtasks?: string[]; dry?: boolean }): Gate {
  if (!epic || isIssueKey(epic)) return { at: "none", why: "in no Jira project" };
  const map = readRoadmapFile(epic);
  if (!map?.approved) return { at: "none", why: "no approved roadmap" };
  const open = jump.openJump(key);
  if (open?.state === "started") return { at: "none", why: `it jumped already (${open.id})` };
  if (open?.state === "held") return open.pick && open.pick.choice !== "cancel" ? { at: "go", jump: open, draft: null } : { at: "held", jump: open };
  // Its plan is already running (ENTAPPS-831, 30 Nov): a task lead opened on it again starts nothing new, so it's no jump.
  if (Object.keys(readCrew(planKeyOf(key)).plan?.started ?? {}).length) return { at: "none", why: "its plan is already running" };
  const rows = rowsOf(epic, map.dept);
  if (!rows.length) return { at: "none", why: "the board isn't answering: the order can't be read, so it isn't held back" };
  const own = new Set(rows.map((x) => planKeyOf(x.key))), repo = parts.repoOf(key);
  const c = jump.classify(key, { rows: () => rows, roadmap: () => map, crew: readCrew, plan: readPlanFile, hasLead: () => true, holds: () => parts.repoHolds(repo, own), jumps: () => jump.readJumps(epic) });
  if (!c.jump) return { at: "none", why: c.why };
  if (!o.explicit) throw new jump.Refused(`${key} is out of order on ${epic}'s roadmap r${map.revision}${c.ahead.length ? `: ${c.ahead.join(", ")} come${c.ahead.length === 1 ? "s" : ""} first` : ""}. Starting it now is a jump, which the PM absorbs: ops kickoff ${key} --jump --because "<his words>"`);
  const p = readPlanFile(key), mine = planParts(p);
  const conflict = jump.conflictOf(key, mine, c.flight, { claims: held(readClaims(epic)), files: p?.status === "approved" || p?.status === "proposed" ? p.steps.flatMap((s) => s.changes) : [], shared: shared(planKeyOf(key), o.subtasks ?? []) });
  const draft = { epic, key: planKeyOf(key), by, who: JUMP_WHO[by] ?? by, words, ahead: c.ahead, waits: c.waits, ...(conflict ? { conflict } : {}) };
  if (o.dry) return conflict ? { at: "held", jump: { ...draft, id: "(dry)", at: now(), state: "held", told: [] } } : { at: "go", jump: null, draft };
  if (conflict) return { at: "held", jump: jump.holdJump(jump.recordJump({ ...draft, conflict }, now()), jump.tellIo()) };
  return { at: "go", jump: null, draft };
}

/** Telling and the bell only: what holding or picking a jump needs. */
export const pickIo = jump.tellIo;

/** After the start went through: the jump recorded as started (or the held one marked so), then absorbed by its PM. */
export async function startedJump(g: Extract<Gate, { at: "go" }>): Promise<jump.Jump | null> {
  let j = g.jump;
  if (j) { j.state = "started"; j = jump.saveJump(j, now()); }
  else if (g.draft) j = jump.recordJump({ ...g.draft, conflict: null }, now());
  if (!j) return null;
  return jump.absorb(j, await liveJumpIo(j.epic));
}

/** What a jump tells whoever started it. */
export const jumpOut = (j: jump.Jump) => ({ id: j.id, state: j.state, ahead: j.ahead, ...(j.conflict ? { conflict: j.conflict } : {}), ...(j.pick ? { pick: j.pick.choice } : {}), ...(j.roadmap ? { roadmap: j.roadmap } : {}), told: j.told.map((t) => ({ seat: t.seat, confirmed: t.confirmed })), ...(j.said ? { said: j.said } : {}) });

/** The beat (heartbeat): merged jumps free what waited on them; lines the leads took are marked read. */
export function beatJumpsLive(): string[] {
  return jump.beatJumps({
    now, tell, hasLead,
    merged: (k) => standing(readCrew(k), readPlanFile(k)).at === "merged" || findRow((r) => planKeyOf(r.key) === planKeyOf(k) && !r.isEpic)?.statusCategory === "done",
    taken: (seat, file) => fs.existsSync(path.join(seatDir(seat), "read", file)),
  });
}
