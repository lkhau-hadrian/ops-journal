// The flow map's one read: every seat in the org (you, the VP, each director, each ticket's
// manager, each agent, and your own sessions the managers talk to), and every message that
// went between them, with when it went and whether it went down the chain or up it.
//
// Where the messages come from, all already on disk:
//   - each crew log (~/.ops/crew/<KEY>.json): hand-offs, reviews, work finished, verdicts
//   - each lead's transcript (VP, directors, managers): what was typed into it (your asks,
//     a director's order, the report cadence, a session's reply), what it answered you,
//     the reports it wrote up (`ops report`), the reports it read down (`ops chain`), and
//     what it told one of your sessions (`ops tell`)
// Transcripts are read incrementally: each poll reads only what was appended. Server only.
import fs from "node:fs";
import path from "node:path";
import { liveAgents, type LiveAgent } from "@/lib/agents-live";
import { autoAllowed } from "@/lib/auto";
import { onRing, type LoopSummary, type SeatView } from "@/lib/build-loop";
import { unpushedLine } from "@/lib/unpushed";
import type { Ask } from "@/lib/ask";
import { readLoops } from "@/lib/loop-read";
import { planKeyOf, summarizePlan, toVerify, type PlanSummary, type Verify } from "@/lib/plan";
import { checkWord } from "@/lib/plan-agents";
import { STARTS_ON } from "@/lib/plan-run";
import { readPlanFile } from "@/lib/plan-store";
import { listReports, readReport, type Report } from "@/lib/chain";
import { progressOf, ticketProgress, type Progress } from "@/lib/built";
import { crewPlanOf, floorMerged } from "@/lib/built-read";
import { readCrew, type Worker } from "@/lib/crew";
import { readDefects } from "@/lib/defects";
import { sharePct, shareLine, type Overhead } from "@/lib/lean";
import { ticketOverhead } from "@/lib/lean-read";
import { sessionsByJiraKey } from "@/lib/pm/sessions";
import { service } from "@/lib/pm/service";
import { OPS_HOME, listTickets } from "@/lib/store";
import { MC_REPO, openIssues, type GhIssue } from "@/lib/gh-issues";
import { readPrs, type Pr } from "@/lib/prs";
import { movedToday, outsideList, outsideWord, type OutsidePr } from "@/lib/outside";
import { outsideByTicket } from "@/lib/outside-read";
import { issueSummary, prsByBranch } from "@/lib/plan-issue";
import { roadmapToVerify } from "@/lib/roadmap";
import { leadsOf, readNow } from "@/lib/now-read";
import { readRoadmapFile, readRoadmapRevision } from "@/lib/roadmap-store";
import { northStarToVerify } from "@/lib/northstar";
import { readNorthStarFile } from "@/lib/northstar-store";
import type { Segment, Ticket as McTicket } from "@/lib/types";
import { MC, deptName as nameOfDept } from "./depts";
import { liveDepts } from "./depts-live";
import { blockedIn, nowLeadKey, parkedOf, projectsOf, reportsTo, roadmapSteps, treeParent } from "./flow-projects";
import { orderOf } from "./order";
import { subtasksOf, type Subtask } from "./subtasks";
import { mcTree, type McEpic, type SubState } from "./mc-epics";
import { itemWord } from "./status-dot";
import { readInbox } from "./inbox";
import { kept } from "./shared";
import { YOU, VP, PLAN_SEAT, chainSeatOf, planRunOf, plannerTask, dirId, mgrId, projId, parseCrewLine, parseLeadRead, parseLeadTurn, parseLoopLine, type Dir, type Kind } from "./flow-parse";

export type SeatKind = "you" | "vp" | "director" | "project" | "manager" | "planner" | "builder" | "reviewer" | "check" | "worker" | "session" | "issue";
export type Seat = {
  id: string;
  kind: SeatKind;
  parent: string | null;
  dept: string | null; // department id; colour comes from it
  title: string; // "Legal director" · "ENTAPPS-221" · "Agent 6" · "ENTAPPS-99-B"
  task: string; // what it's on, in words
  live: boolean;
  state: "working" | "waiting" | "idle" | "off";
  stuck: string | null; // why it can't go on by itself ("Logged out", "Echo loop", "Waiting at the trust-this-folder question")
  canAnswer?: boolean; // the stuck prompt can be answered from the app
  ask: string | null; // the question it ended on, when waiting
  doing: string;
  lastSaid: string;
  report: Pick<Report, "health" | "headline" | "needsLannon" | "next" | "blocked" | "at" | "by"> | null;
  ticket?: Ticket;
  subtasks?: Subtask[]; // a manager's sub-tasks, in Jira's order
  /** A task lead's bar (gh#491, built.ts): its sub-tasks built (merged on the floor or GitHub) and Done in Jira, else its plan's steps. */
  progress?: Progress | null;
  subtask?: { key: string; title: string; status: Subtask["status"] } | null; // the one an agent or session holds
  workerState?: Worker["state"];
  window?: string | null; // wezterm:<pane>, when it has one
  chat?: { ticketId: string; segmentId: string }; // the conversation to open for it
  project?: Project; // a project seat: its epic and what's under it
  /** A task lead's place in its project's order: its approved roadmap's (gh#451), else Jira Blocks links, else planned dates. */
  order?: { step: number; by: "roadmap" | "links" | "dates"; waitsOn: string[]; unblocks: string[]; ready: boolean };
  /** Its project's Now ticket (gh#451, now-line.ts): on top of its project and read Now, whether or not its window is open. */
  now?: { step: string; waits: string };
  /** Parked on his word (gh#436): the task lead and its seats read Parked, his words on hover. */
  parked?: string;
  loop?: LoopSummary; // a task lead with crew records: its loop in one line (merged · closed · queued), the ring in its workspace
  plan?: PlanSummary; // a big ticket's plan (gh#174): on its task lead and its Planner, the step strip and the boxes' states
  verify?: Verify; // its plan waits on Lannon's approval (gh#207): the task lead and the issue leaf, from the plan file only
  auto?: boolean; // auto mode is switched on for its ticket (gh#193 193-7)
  seat?: SeatView; // a Builder or Reviewer leaf: its state from window + session, its item, who fills it
  question?: { ask: Ask; key: string; subtask: string; agent?: string }; // the Builder's open question with its options (ask.ts); agent on the old path
  /** A Mission Control task lead (or epic project): its GitHub issue, its ~/.ops ticket when one exists, and its Builder's state (null: no session yet). */
  issue?: GhIssue & { ticket: string | null; builder?: SubState | null };
  epic?: McEpic; // a Mission Control epic's project (gh#248): GitHub's counts, its open sub-issues, what the fold hides
  /** Its open pull request (the newest, when it has several), from gh (lib/prs.ts): a task lead's ticket's, or an issue's. */
  pr?: Pick<Pr, "repo" | "number" | "url" | "ci" | "review" | "draft" | "waits" | "size">;
  blueprint?: { version: number; at: string; commit: string }; // Mission Control's director: the master blueprint's version, opened at /blueprint (gh#261)
  item?: string; // a Builder's item in plain words (gh#399): "waiting for the Reviewer", "fixing round 2"
  /** Where a task lead's ticket's item time went (gh#509, lean.ts): "building n% · waiting on MC m% · waiting on people k%". */
  overhead?: { line: string; pct: Overhead };
  /** A task lead whose ticket has PRs no Mission Control seat made (gh#399): the card's line, every PR for its tooltip, and the PRs. */
  outside?: { word: string; list: string; prs: OutsidePr[] };
};
export type { Project } from "./flow-projects";
import type { Project } from "./flow-projects";
/** A ticket as the Gantt knows it: status, the dates that place its bar, and how late it is. */
export type Ticket = { key: string; title: string; status: string; done: boolean; due: string | null; url: string; theme: string; owner: string;
  planStart: string | null; planEnd: string | null; actualStart: string | null; actualEnd: string | null; lateDays: number; scheduled: boolean };
/** One row of a department's Gantt, as the side panel draws it: the ticket, its bar, who owns it, how late. */
export type GanttRow = { key: string; title: string; owner: string; status: string; done: boolean; start: string | null; end: string | null; lateDays: number; seat: string | null; project: string; subtasks: Progress };
export type DeptGantt = { dept: string; from: string; to: string; today: string; rows: GanttRow[] };
export type Message = { id: string; ts: string; from: string; to: string; dir: Dir; kind: Kind; text: string };
export type Flow = { at: string; since: string; seats: Seat[]; messages: Message[]; inbox: number; gantts: DeptGantt[]; depts: { id: string; name: string; color: string }[];
  /** Mission Control's own branch (its GitHub issues): when gh last answered, and why not when it couldn't. */
  mc: { at: number; error: string | null };
  /** The header's tooltip (gh#399): task leads running in Mission Control, and tickets that moved outside it today (Pacific). */
  floor: { leads: number; outsideToday: number } };

export { MC };
export const issueId = (n: number) => `issue:${n}`;

const JIRA = /^[A-Z][A-Z0-9]+-\d+$/;

/** An epic's roadmap as last approved: the current one when it's approved, else the approved revision it replaces; null with none. */
function approvedMap(epic: string) {
  const r = readRoadmapFile(epic);
  if (!r) return null;
  if (r.status === "approved") return r;
  return r.approved ? readRoadmapRevision(epic, r.approved.revision) : null;
}

// ── transcripts, read incrementally ──────────────────────────────────────────
// A lead's message to a seat comes out as `rawFrom` ids that may need resolving (your
// session labels, segment ids), so the file cache keeps them raw.
type Raw = Omit<Message, "id"> & { gather?: { level: "vp" } | { level: "director"; dept: string } | { level: "pm"; epic: string } | { level: "brief"; key: string }; tellSeg?: string; sessLabel?: string };
type FileState = { off: number; size: number; carry: string; out: Raw[]; pendingAsk: boolean };
const files = new Map<string, FileState>();

const unq = (s: string) => s.replace(/^\s*(['"])([\s\S]*)\1\s*$/, "$2").replace(/\\(["'$`\\])/g, "$1").trim();

function readLead(ref: string, self: string, parent: string): Raw[] {
  let st: fs.Stats;
  try { st = fs.statSync(ref); } catch { return []; }
  let f = files.get(ref);
  if (!f || st.size < f.size) { f = { off: 0, size: 0, carry: "", out: [], pendingAsk: false }; files.set(ref, f); }
  if (st.size === f.off) return f.out;
  const fd = fs.openSync(ref, "r");
  const buf = Buffer.alloc(st.size - f.off);
  fs.readSync(fd, buf, 0, buf.length, f.off);
  fs.closeSync(fd);
  f.off = st.size; f.size = st.size;
  const lines = (f.carry + buf.toString("utf8")).split("\n");
  f.carry = lines.pop() ?? "";
  for (const raw of lines) {
    if (!raw) continue;
    let j: { type?: string; timestamp?: string; isSidechain?: boolean; message?: { stop_reason?: string; content?: unknown } };
    try { j = JSON.parse(raw); } catch { continue; }
    if (!j.timestamp || j.isSidechain) continue;
    const ts = j.timestamp;
    const content = j.message?.content;
    if (j.type === "user") {
      if (Array.isArray(content) && content.some((p: { type?: string }) => p.type === "tool_result")) continue;
      const text = typeof content === "string" ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n") : "";
      const p = parseLeadTurn(self, parent, text);
      if (!p) continue;
      f.pendingAsk = p.kind === "ask"; // only your own words get an answer back
      const label = p.from.startsWith("sesslabel:") ? p.from.slice(10) : undefined;
      f.out.push({ ...p, ts, ...(label ? { sessLabel: label } : {}) });
      if (label) f.pendingAsk = false;
      continue;
    }
    if (j.type !== "assistant" || !Array.isArray(content)) continue;
    for (const part of content as { type?: string; text?: string; name?: string; input?: { command?: string } }[]) {
      if (part.type === "tool_use" && part.name === "Bash" && typeof part.input?.command === "string") {
        // Undo the shell's quote-escaping ('"'"' and '\'') so the JSON inside reads plainly.
        const cmd = part.input.command.replace(/'"'"'|'\\''/g, "'");
        if (/--dry\b|--help\b/.test(cmd)) continue;
        const read = parseLeadRead(cmd);
        if (read) f.out.push({ ts, from: "", to: self, dir: "up", kind: "report", text: "", gather: read });
        const rep = cmd.match(/\bops\b["']?\s+report\s+(task-lead|manager|pm|director|vp)\b[\s\S]*?"headline"\s*:\s*"((?:[^"\\]|\\.)*)"/);
        if (rep) f.out.push({ ts, from: self, to: parent, dir: "up", kind: "report", text: rep[2].replace(/\\(.)/g, "$1") });
        const tell = cmd.match(/\bops\b["']?\s+tell\s+(s_[a-z0-9]+)\s+([\s\S]*?)\s+--because\b/);
        if (tell) f.out.push({ ts, from: self, to: "", dir: "down", kind: "order", text: unq(tell[2]), tellSeg: tell[1] });
        const launch = cmd.match(/\bops\b["']?\s+launch\s+([A-Z]+-\d+)\s+--(task-lead|manager|pm)\b/);
        if (launch) f.out.push({ ts, from: self, to: launch[2] === "pm" ? projId("", launch[1]) : mgrId(launch[1]), dir: "down", kind: "handoff", text: `Open a ${launch[2] === "pm" ? "project manager" : "task lead"} for ${launch[1]}` });
      }
    }
    if (j.message?.stop_reason === "end_turn" && f.pendingAsk) {
      const said = (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n").trim();
      if (said) { f.out.push({ ts, from: self, to: YOU, dir: "up", kind: "answer", text: said }); f.pendingAsk = false; }
    }
  }
  return f.out;
}

/** An old per-agent seat id (agent:<worker id>) as the loop seat that agent filled; anything else unchanged. */
function toSeat(c: { key: string; workers: Worker[] }, id: string): string {
  if (!id.startsWith("agent:")) return id;
  const w = c.workers.find((x) => x.id === id.slice(6));
  return w ? `seat:${c.key}:${w.role === "reviewer" ? "reviewer" : "builder"}` : id;
}

// ── departments, from each Gantt (Jira, cached by the tracker for a minute) ──
// `epic` is the same Epic Link the Gantt groups by, so the tree and the Gantt can't disagree.
// `isEpic` marks the epics themselves: they become project seats, not managers.
type BoardTicket = Ticket & { dept: string; owner: string; epic: string; isEpic: boolean; rank: string; blockedBy: string[] };
const DAY = 86_400_000;
const dayOf = (s: string) => Date.parse(s.slice(0, 10) + "T00:00:00Z");
export async function boards(at = Date.now(), depts?: Awaited<ReturnType<typeof liveDepts>>): Promise<BoardTicket[]> {
  const out: BoardTicket[] = [];
  const today = dayOf(new Date(at).toISOString());
  await Promise.all((depts ?? (await liveDepts())).filter((d) => d.source).map(async (d) => {
    const b = await service(d.source!)?.board().catch(() => null);
    // The epics fetched by key (off the board's own search) are projects too.
    const extra = (b?.epics ?? []).filter((e) => !(b?.tasks ?? []).some((t) => t.key === e.key));
    for (const t of [...(b?.tasks ?? []), ...extra]) {
      const done = t.statusCategory === "done";
      const end = t.planEnd || t.end || null;
      out.push({ key: t.key, title: t.title, status: t.status, done, due: end, url: t.url, dept: d.id, owner: t.owner, theme: t.theme, epic: t.epic ?? "", isEpic: !!t.isEpic, rank: t.rank ?? "", blockedBy: t.blockedBy ?? [],
        planStart: t.planStart || null, planEnd: t.planEnd || null, actualStart: t.actualStart || null, actualEnd: t.actualEnd || null,
        lateDays: done || !end ? 0 : Math.max(0, Math.round((today - dayOf(end)) / DAY)), scheduled: !!t.scheduled });
    }
  }));
  return out;
}

/** The bar a ticket draws on the Gantt (the tracker's rule): where it was placed or where
 *  work began, else today; through its planned end, else today. Done: what happened. */
export function barOf(t: Ticket, at = Date.now()): { start: string; end: string } | null {
  const today = new Date(at).toISOString().slice(0, 10);
  if (t.done) return t.actualStart ? { start: t.actualStart, end: t.actualEnd || t.actualStart } : null;
  const start = t.planStart || t.actualStart || today;
  const end = t.planEnd || (t.actualStart ? today : null);
  return end ? { start: start <= end ? start : end, end } : null;
}

/** A department's Gantt for the side panel: every open ticket (and what finished in the
 *  last two weeks), in due-date order, with its bar, owner, lateness and sub-task count.
 *  The window runs from a week before the earliest bar to a week after the latest. */
export function deptGantt(dept: string, board: BoardTicket[], subs: Map<string, Subtask[]>, at = Date.now(), projects = projectsOf(board, [dept]), built: Set<string> = new Set()): DeptGantt {
  const today = new Date(at).toISOString().slice(0, 10);

  const rows: GanttRow[] = [];
  for (const t of board) {
    if (t.dept !== dept || t.isEpic) continue;
    if (t.done) continue; // open work only: done tickets stay in Jira and on each department's Gantt
    const b = barOf(t, at);
    const st = (subs.get(t.key) ?? []).filter((x) => !x.requirement);
    rows.push({ key: t.key, title: t.title, owner: t.owner, status: t.status, done: t.done, start: b?.start ?? null, end: b?.end ?? null, lateDays: t.lateDays, seat: mgrId(t.key), project: treeParent(dept, t.epic, projects), subtasks: progressOf(st.map((x) => ({ key: x.key, done: x.status === "done" })), built) });
  }
  // Open first, soonest due first; then undated; then recently done.
  rows.sort((x, y) => Number(x.done) - Number(y.done) || (x.end ?? "9").localeCompare(y.end ?? "9") || (x.start ?? "9").localeCompare(y.start ?? "9"));
  // The window follows the open work (a week either side of it, and today); finished bars
  // clip to it rather than stretching it back into history.
  const ds = [...rows.filter((r) => !r.done).flatMap((r) => [r.start, r.end]).filter((d): d is string => !!d), today];
  const lo = dayOf(ds.reduce((p, q) => (p < q ? p : q))) - 7 * DAY, hi = dayOf(ds.reduce((p, q) => (p > q ? p : q))) + 8 * DAY;
  return { dept, from: new Date(lo).toISOString().slice(0, 10), to: new Date(hi).toISOString().slice(0, 10), today, rows };
}

const brief = (r: Report | null): Seat["report"] => (r ? { health: r.health, headline: r.headline, needsLannon: r.needsLannon, next: r.next, blocked: r.blocked, at: r.at, by: r.by } : null);
const stateOf = (a: LiveAgent | undefined): Seat["state"] => (!a || !a.live ? "off" : a.state === "closed" ? "off" : a.state);

// Each refresh asks the Jira readers, which keep their own minute-long caches: this only stops
// the map waiting on the read that finds one expired. Short, so an edit made in the app (which
// updates those caches) is on the map within a poll.
const JIRA_MS = 5000;
// The build is file and process reads on the server's one thread; between its stages it lets
// anything waiting go first, so a chat opened mid-build isn't held for the whole of it (gh#89).
const breathe = () => new Promise<void>((f) => setImmediate(f));

/** The whole org and its messages since `since` (ISO). `openEpics`: the Mission Control epics
 *  unfolded on the map (gh#248); every other epic draws only its running sub-issues. */
export async function readFlow(since: string, at = Date.now(), openEpics: Set<number> = new Set()): Promise<Flow> {
  const tickets = listTickets();
  // Every department on the board right now, listed or found by its title tag: one branch each.
  // Jira's part (the departments, their boards, the sub-tasks below) is the last answer at
  // once, refreshed behind it: the map never waits on Jira after its first read (gh#89).
  const DEPTS = await kept("flow:depts", JIRA_MS, () => liveDepts());
  const board = await kept("flow:boards", JIRA_MS, () => boards(Date.now(), DEPTS));
  const deptOf = new Map(board.map((t) => [t.key, t.dept]));
  const onBoard = new Map(board.map((t) => [t.key, t]));
  const agents = liveAgents(at);
  await breathe();
  const agentBySeg = new Map(agents.map((a) => [a.id, a]));
  // Tickets on the build loop: their two seats draw as one widget on the task lead, never as
  // agent cards; their old crew records are the seats' history. Read once for every ticket.

  // Every segment, and the seat it is.
  const seatOfSeg = new Map<string, string>();
  const segsOf = new Map<string, { t: McTicket; g: Segment }[]>();
  // Your sessions carry the map's labels (ENTAPPS-99-B), lettered as the Gantt letters them.
  const sessLabel = new Map<string, string>(); // conversation or segment id → label
  for (const list of sessionsByJiraKey(tickets, at).values()) for (const s of list) {
    if (s.manager || s.workerId) continue;
    sessLabel.set(s.conversation ?? s.segmentId, s.label);
  }
  const sessSeat = new Map<string, { key: string; label: string; sub: string | null }>(); // seat id → its label
  for (const t of tickets) {
    const alias = t.aliases.find((a) => JIRA.test(a)) ?? null;
    for (const g of t.segments) {
      const key = g.jira_key ?? alias;
      // A planned ticket's Planner or step seat (gh#174): its own leaf, never one of your sessions.
      let seat: string | null = chainSeatOf(g, key) ?? (g.seat_id && PLAN_SEAT.test(g.seat_id) ? g.seat_id : null);
      if (!seat && key) {
        const label = sessLabel.get(g.session_id ?? "") ?? sessLabel.get(g.id);
        if (!label) continue;
        seat = `sess:${label}`;
        sessSeat.set(seat, { key, label, sub: g.jira_subtask ?? null });
      }
      if (!seat) continue;
      seatOfSeg.set(g.id, seat);
      (segsOf.get(seat) ?? segsOf.set(seat, []).get(seat)!).push({ t, g });
    }
  }

  // Crews: every worker, by id, and its ticket.
  const workers = new Map<string, { w: Worker; key: string }>();
  const raws: Raw[] = [];
  const crewDir = path.join(OPS_HOME, "crew");
  const loopTickets = new Set<string>(); // every ticket with crew records: all draw as the two-seat widget
  const planned = new Set<string>(); // big tickets on a plan (gh#174): the Planner's leaf and the step strip
  for (const f of fs.existsSync(crewDir) ? fs.readdirSync(crewDir).filter((x) => x.endsWith(".json")) : []) {
    const c = readCrew(f.replace(/\.json$/, ""));
    if (c.loop || c.workers.length) loopTickets.add(c.key);
    if (c.plan && !c.plan.skipped) planned.add(c.key);
    for (const w of c.workers) workers.set(w.id, { w, key: c.key });
    const byName = (n: string) => {
      // Names repeat after a worker finishes; pick the one alive at that line's time.
      const same = c.workers.filter((w) => w.name === n);
      return same.length <= 1 ? same[0]?.id : undefined;
    };
    for (const line of c.log) {
      if (line.ts < since) continue;
      // A loop ticket's lines are between its task lead and its seats (drawn along the ring); the old per-agent lines name agents.
      const p = c.loop ? parseLoopLine(c.key, line.text) : null;
      if (p) { raws.push({ ...p, ts: line.ts }); continue; }
      const named = (n: string) => (line.worker && c.workers.find((w) => w.id === line.worker)?.name === n ? line.worker : byName(n));
      const q = parseCrewLine(c.key, line.text, named);
      // An old agent's line lands on the seat it filled (worker → Builder, reviewer → Reviewer), the leaf that's on the map now.
      if (q) raws.push({ ...q, from: toSeat(c, q.from), to: toSeat(c, q.to), ts: line.ts });
    }
  }

  await breathe();
  // Leads' transcripts, each read against the seat it reports to: a manager reports to its
  // project's manager when that PM has a live session, else to its director (reportsTo).
  const projects = projectsOf(board, DEPTS.filter((d) => d.source).map((d) => d.id));
  const pmLive = (epic: string) => (segsOf.get(projId("", epic)) ?? []).some(({ g }) => agentBySeg.get(g.id)?.live);
  const parentOf = (seat: string): string => {
    if (seat === VP) return YOU;
    if (seat.startsWith("dir:")) return VP;
    if (seat.startsWith("proj:")) { const p = projects.find((x) => x.id === seat); return p ? dirId(p.dept) : VP; }
    if (seat.startsWith("mgr:")) { const key = seat.slice(4), dept = deptOf.get(key); return dept ? reportsTo(dept, onBoard.get(key)?.epic ?? "", pmLive) : VP; }
    return YOU;
  };
  const refs = new Map<string, string>();
  for (const [seat, list] of segsOf) {
    if (!(seat === VP || seat.startsWith("dir:") || seat.startsWith("proj:") || seat.startsWith("mgr:"))) continue;
    for (const { g } of list) if (g.session_ref && (g.ended_at ?? "9") >= since) refs.set(g.session_ref, seat);
  }
  const reportsOn = new Set(listReports("manager").map((r) => r.scope));
  const dirReports = new Set(listReports("director").map((r) => r.scope));
  for (const [ref, seat] of refs) {
    for (const r of readLead(ref, seat, parentOf(seat))) {
      if (r.ts < since) continue;
      if (r.gather) {
        const g = r.gather;
        // The VP reads the directors that have a report; a department with none gave it nothing to read.
        const from = g.level === "vp" ? DEPTS.filter((d) => d.source && dirReports.has(d.id)).map((d) => dirId(d.id))
          : g.level === "director" ? board.filter((t) => t.dept === g.dept && reportsOn.has(t.key)).map((t) => mgrId(t.key))
          : g.level === "pm" ? board.filter((t) => t.epic === g.epic && reportsOn.has(t.key)).map((t) => mgrId(t.key))
          : [mgrId(g.key)];
        const what = g.level === "brief" ? "Read its ticket brief" : "Read its latest report";
        for (const s of from) if (s !== seat) raws.push({ ts: r.ts, from: s, to: seat, dir: "up", kind: "read", text: what });
        continue;
      }
      if (r.tellSeg) { const to = seatOfSeg.get(r.tellSeg); if (to) raws.push({ ...r, to }); continue; }
      if (r.sessLabel) { raws.push({ ...r, from: `sess:${r.sessLabel}` }); continue; }
      raws.push(r);
    }
  }

  await breathe();
  // Every PR gh has given the app (open, and merged in the last 30 days), once: a Builder's PR's lane, and the work built outside the floor.
  const allPrs = readPrs(MC_REPO, at).prs;
  const prByUrl = new Map(allPrs.map((p) => [p.url, p]));
  const prWaits = (url: string) => prByUrl.get(url)?.waits.on ?? null;
  // Seats.
  const seats = new Map<string, Seat>();
  const add = (s: Seat) => { if (!seats.has(s.id)) seats.set(s.id, s); return seats.get(s.id)!; };
  const liveOf = (seat: string) => {
    const segs = segsOf.get(seat) ?? [];
    const as = segs.map(({ g }) => agentBySeg.get(g.id)).filter((a): a is LiveAgent => !!a);
    return as.find((a) => a.live) ?? as[0];
  };
  const chatOf = (seat: string, a?: LiveAgent) => {
    if (a) return { ticketId: a.ticketId, segmentId: a.id };
    const last = (segsOf.get(seat) ?? []).sort((x, y) => y.g.started_at.localeCompare(x.g.started_at))[0];
    return last ? { ticketId: last.t.id, segmentId: last.g.id } : undefined;
  };
  const fill = (id: string, kind: SeatKind, parent: string | null, dept: string | null, title: string, task: string, report: Report | null, extra: Partial<Seat> = {}) => {
    const a = liveOf(id);
    const win = (segsOf.get(id) ?? []).find(({ g }) => g.ended_at === null && g.surface_id)?.g.surface_id ?? null;
    return add({ id, kind, parent, dept, title, task, live: !!a?.live, state: stateOf(a), stuck: a?.live ? a.stuck : null, canAnswer: !!(a?.live && a.prompt?.answer), ask: a?.live ? a.ask : null, doing: a?.live ? a.doing : "", lastSaid: a?.lastSaid ?? "", report: brief(report), chat: chatOf(id, a), window: a?.live ? win : null, ...extra });
  };
  const vpR = readReport("vp", "all");
  fill(YOU, "you", null, null, "You", "Every seat below reports up to you.", null);
  seats.get(YOU)!.live = true; seats.get(YOU)!.state = "idle";
  fill(VP, "vp", YOU, null, "VP", vpR?.headline ?? "Sees every department.", vpR);
  for (const d of DEPTS.filter((x) => x.source)) {
    const r = readReport("director", d.id);
    fill(dirId(d.id), "director", VP, d.id, `${d.name} director`, r?.headline ?? `${board.filter((t) => t.dept === d.id && !t.done && !t.isEpic).length} open tickets.`, r);
  }

  // Projects: one seat per epic a department's board knows, plus its "No project". A project
  // is a group until Lannon opens its project manager: then the seat is that agent, with its
  // session, chat and report (a segment with role "pm" and the epic as its chain_scope), and
  // the project's managers report through it (parentOf above).
  for (const p of projects) {
    // Its PM's light while the epic's north star waits on Lannon (gh#326).
    const nv = p.project.epic ? northStarToVerify(readNorthStarFile(p.project.epic)) : null;
    fill(p.id, "project", dirId(p.dept), p.dept, p.title, p.task, p.project.epic ? readReport("pm", p.project.epic) : null, { project: p.project, ...(nv ? { verify: nv } : {}) });
  }

  // Task leads: every open ticket on a board (with or without a task lead), plus any ticket
  // off the boards whose task lead is running or spoke in the window. A done ticket never
  // draws, even with its window still open (Lannon, 29 Oct: "we dont want to show done
  // tickets"); its chat stays a click away in the Windows tab. Epics are projects.
  const spoke = new Set(raws.flatMap((m) => [m.from, m.to]));
  const keys = new Set<string>([
    ...board.filter((t) => !t.done && !t.isEpic).map((t) => t.key),
    ...[...segsOf.keys()].filter((s) => s.startsWith("mgr:") && (liveOf(s)?.live || spoke.has(s))).map((s) => s.slice(4)),
  ].filter((k) => !onBoard.get(k)?.isEpic && !onBoard.get(k)?.done));
  const subs = await kept(`flow:subs:${[...keys].sort().join(",")}`, JIRA_MS, () => subtasksOf([...keys]));
  // What's built (gh#491): merged on a loop, a plan, its epic's master plan or GitHub; Jira's Done counts after it.
  const built = floorMerged([...keys], allPrs, [...keys].map((k) => onBoard.get(k)?.epic ?? ""));
  for (const key of keys) {
    const t = onBoard.get(key);
    const r = readReport("manager", key);
    const dept = t?.dept ?? deptOf.get(key) ?? null;
    const mine = (subs.get(key) ?? []).filter((x) => !x.requirement).map((x) => ({ key: x.key, done: x.status === "done" }));
    fill(mgrId(key), "manager", dept ? treeParent(dept, t?.epic ?? "", projects) : VP, dept, key, t?.title ?? r?.headline ?? key, r,
      { ...(t ? { ticket: t } : {}), subtasks: (subs.get(key) ?? []).map((x) => (x.status !== "done" && built.has(x.key) ? { ...x, built: true } : x)), progress: ticketProgress(mine, built, crewPlanOf(key)) });
  }
  // The order each project's tickets are done in: Jira's Blocks links between them, else their
  // planned dates. Every task lead gets its step; "No project" has no order.
  const nowLeads = leadsOf();
  for (const p of projects) {
    if (!p.project.epic) continue;
    // The Now line (gh#451): its ticket working right now and what's next, from the floor, the same words as its pages.
    const rows = board.filter((t) => t.dept === p.dept && t.epic === p.project.epic && !t.isEpic).map((t) => ({ key: t.key, title: t.title, statusCategory: t.done ? "done" : "indeterminate", blockedBy: t.blockedBy }));
    p.project.now = readNow(p.project.epic, rows, (k) => `/t/${p.dept}/${k}`, nowLeads);
    const mine = board.filter((t) => t.dept === p.dept && t.epic === p.project.epic && !t.isEpic && !t.done);
    // Jira's own planned dates only: an unscheduled ticket's placeholder end (today) is not a plan.
    const o = orderOf(mine.map((t) => ({ key: t.key, blockedBy: t.blockedBy, planStart: t.planStart, planEnd: t.planEnd, done: t.done })));
    p.project.orderBy = o.by;
    p.project.loops = o.loops;
    for (const [key, st] of o.steps) { const lead = seats.get(mgrId(key)); if (lead) lead.order = { step: st.step, by: o.by, waitsOn: st.waitsOn, unblocks: st.unblocks, ready: st.ready }; }
    // With an approved roadmap, the badge is its order (gh#451): one ticket at a time, each after the one before; a ticket it hasn't placed has none.
    const map = approvedMap(p.project.epic);
    if (map) {
      const steps = roadmapSteps(map.rows.map((r) => planKeyOf(r.key)), new Set(mine.map((t) => t.key)));
      for (const t of mine) { const lead = seats.get(mgrId(t.key)); if (lead) { const st = steps.get(t.key); if (st) lead.order = st; else delete lead.order; } }
    }
    // Its Now ticket reads Now (gh#451); a sub-task ticket's plan in flight lights the board key it works under.
    const nw = p.project.now.now, lk = nowLeadKey(nw, (k) => seats.has(mgrId(k)));
    if (nw && lk) seats.get(mgrId(lk))!.now = { step: nw.step, waits: nw.waits };
  }
  // Parked on his word (gh#436): the task lead and its own seats read Parked.
  for (const s of seats.values()) if (s.kind === "manager" && !s.issue) { const pk = readCrew(s.title).plan?.parked; if (pk) s.parked = pk.because; }
  // Where each ticket's time went (gh#509): building, or waiting on Mission Control or on people, from its crew log, GitHub and the MC stops.
  const stops = readDefects(), iso = new Date(at).toISOString();
  for (const s of seats.values()) if (s.kind === "manager" && !s.issue) { const o = ticketOverhead(s.title, onBoard.get(s.title)?.epic || null, stops, iso), line = shareLine(o); if (line) s.overhead = { line, pct: sharePct(o)! }; }
  // A project's worst state: how many of its open tickets are blocked, and how many are
  // waiting on something (late is counted from the board in projectsOf, open tickets only too).
  for (const s of seats.values()) if (s.kind === "project" && s.project) Object.assign(s.project, blockedIn(s.id, seats.values()));
  const subOf = (key: string) => { for (const l of subs.values()) for (const x of l) if (x.key === key) return { key: x.key, title: x.title, status: x.status }; return null; };

  // The two seats of every task lead with crew records, as two leaves under it: Builder left,
  // Reviewer right, always exactly two, so no ticket ever grows a train of agent cards again
  // (ENTAPPS-221 drew sixteen, 28 Oct). On the loop they are the loop's seats; on the old path
  // the newest worker and reviewer records stand in them, each with its real window/session
  // state and its chat (Agent 14 is one click away). The old commands still run the old path.
  await breathe();
  const loops = readLoops([...loopTickets], agents);
  for (const [key, { summary, loop }] of loops) {
    const mgr = seats.get(mgrId(key));
    if (!mgr) continue;
    mgr.loop = summary;
    // The question on the item on the ring: the loop's, or on the old path the worker waiting on it (answered by its id).
    const ringItem = onRing(loop);
    const asker = ringItem?.ask ? [...workers.values()].find((x) => x.key === key && x.w.state === "needs-you" && x.w.ask?.id === ringItem.ask!.id) : undefined;
    const question = ringItem?.ask ? { ask: ringItem.ask, key, subtask: ringItem.key, ...(asker ? { agent: asker.w.id } : {}) } : undefined;
    for (const role of ["builder", "reviewer"] as const) {
      const v = summary.seats[role];
      const id = `seat:${key}:${role}`;
      const cur = summary.current;
      // The Builder names the item on the ring and its stage; the Reviewer names the same item and
      // where the review stands (reviewing now, or its last verdict), so both leaves read the one item.
      const onIt = cur?.key ?? v.item ?? null;
      const stageWord = cur?.stage ? { build: "Build", review: "Review", fix: "Fix", pr: "PR" }[cur.stage] : null;
      const reviewWord = cur ? (cur.state === "in review" ? "reviewing" : cur.lastVerdict === "changes" ? `sent back · r${cur.round}` : cur.lastVerdict === "approved" ? "approved" : "not yet reviewed") : null;
      // Work its PR doesn't have yet (gh#414): "fix committed, not pushed (40 min)", on the Builder's card.
      const pushWord = role === "builder" && ringItem && ringItem.key === onIt ? unpushedLine(ringItem.unpushed, at) : null;
      // The Builder's item in plain words (gh#399): what it waits on, never "Review" under NOT RUNNING.
      const item = role === "builder" && cur && cur.key === onIt ? itemWord(cur.state, cur.round, cur.pr ? prWaits(cur.pr.url) : null) : undefined;
      const task = onIt ? `${onIt} · ${role === "builder" ? item ?? stageWord ?? cur?.state ?? "" : reviewWord ?? ""}${pushWord ? ` · ${pushWord}` : ""}` : summary.onLoop ? "free" : "nothing in flight";
      const state: Seat["state"] = v.state === "live" ? "working" : v.state === "waiting" ? "waiting" : v.state === "idle" ? "idle" : "off";
      add({ id, kind: role, parent: mgr.id, dept: mgr.dept, title: v.agent ?? (role === "builder" ? "Builder" : "Reviewer"), task, live: v.state !== "off", state,
        stuck: v.state === "dead-auth" ? "Logged out" : null, ask: role === "builder" ? ringItem?.question ?? null : null, doing: v.lastSaid, lastSaid: v.lastSaid, report: null, chat: v.chat ?? undefined, seat: v,
        subtask: onIt ? subOf(onIt) ?? { key: onIt, title: onIt, status: "todo" } : null, ...(role === "builder" && question ? { question } : {}), ...(item ? { item } : {}) });
    }
  }

  // A big ticket's plan (gh#174): its summary on the task lead's card, and the Planner as a leaf
  // under it while the plan is drawn or waits on Lannon (it closes on approval). One small file per planned ticket.
  for (const key of planned) {
    const mgr = seats.get(mgrId(key));
    const p = readPlanFile(key);
    if (!mgr || !p) continue;
    const c = readCrew(key);
    // Each started step's loop gives its box its state; a step waits for what it depends on to merge (piece 4).
    const desk = c.plan?.desk;
    mgr.plan = summarizePlan(p, planRunOf(c.plan), !!c.plan?.ask, STARTS_ON);
    const v = toVerify(p); if (v) mgr.verify = v;
    if (c.auto?.on && autoAllowed(key)) mgr.auto = true;
    // The one Reviewer (plan-desk.ts), as a leaf: the step it's on and who waits in line.
    if (desk && (desk.on || desk.line.length)) {
      const on = desk.on ? c.plan?.steps?.[desk.on] : undefined;
      const rid = on?.seats.reviewer.id ?? `seat:${key}:reviewer`;
      fill(rid, "reviewer", mgr.id, mgr.dept, "Reviewer", `${desk.on ? `${desk.on} · reviewing` : "free"}${desk.line.length ? ` · ${desk.line.length} in line (${desk.line.map((x) => x.step).join(", ")})` : ""}`, null,
        on ? { subtask: subOf(on.items[0].key) ?? { key: on.items[0].key, title: on.items[0].key, status: "inprogress" } } : {});
    }
    // The Builder of each step at work, as a leaf under the task lead, beside the Planner.
    for (const [sid, sl] of Object.entries(c.plan?.steps ?? {})) {
      const it = sl.items[0];
      if (!it || !["building", "changes", "in review"].includes(it.state)) continue;
      const bid = sl.seats.builder.id;
      const a = liveOf(bid);
      const pushWord = unpushedLine(it.unpushed, at);
      const item = itemWord(it.state, it.rounds.length, it.pr ? prWaits(it.pr.url) : null);
      fill(bid, "builder", mgr.id, mgr.dept, `Builder · ${sid}`, `${it.key} · ${item}${pushWord ? ` · ${pushWord}` : ""}`, null, { subtask: subOf(it.key) ?? { key: it.key, title: it.key, status: "inprogress" }, item, ...(a ? {} : { live: false, state: "off" as const }) });
    }
    // Each check he added while it runs (gh#193 193-6): a leaf under the task lead, beside the step Builders.
    for (const [cid, run] of Object.entries(c.plan?.checks ?? {})) {
      if (run.state !== "running") continue;
      const ch = p.agents?.checks.find((x) => x.id === cid), live = liveOf(run.seat.id);
      fill(run.seat.id, "check", mgr.id, mgr.dept, `${cid} · ${checkWord(ch?.kind ?? "check")}`, `after ${ch?.after ?? "?"} · on ${run.head.slice(0, 7)}`, null, live ? {} : { live: false, state: "off" as const });
    }
    const id = `seat:${key}:planner`;
    const a = liveOf(id);
    if (p.status === "approved" && !a?.live) continue;
    fill(id, "planner", mgr.id, mgr.dept, "Planner", plannerTask(p, !!c.plan?.ask), null, { plan: mgr.plan, ...(c.plan?.ask ? { ask: c.plan.ask.question } : {}) });
  }

  // Your own sessions: the ones the chain messaged, or running.
  for (const [seat, s] of sessSeat) {
    const running = (segsOf.get(seat) ?? []).some(({ g }) => g.ended_at === null);
    if (!spoke.has(seat) && !running) continue;
    const mgr = mgrId(s.key);
    if (!seats.has(mgr)) continue;
    fill(seat, "session", mgr, seats.get(mgr)!.dept, s.label, `Your session${s.sub ? ` on ${s.sub}` : ""}`, null, { subtask: s.sub ? subOf(s.sub) : null });
  }

  // Messages between seats that are on the map, oldest first. A resumed conversation copies
  // its history into the new transcript, so the same turn can be read twice: keep one.
  const once = new Set<string>();
  const messages: Message[] = raws
    .filter((m) => seats.has(m.from) && seats.has(m.to) && m.from !== m.to)
    .sort((a, b) => a.ts.localeCompare(b.ts))
    .filter((m) => { const k = `${m.ts}|${m.from}|${m.to}|${m.kind}|${m.text.slice(0, 80)}`; return once.has(k) ? false : (once.add(k), true); })
    .map((m) => ({ id: `${m.ts}|${m.from}|${m.to}|${m.kind}|${m.text.slice(0, 40)}`, ts: m.ts, from: m.from, to: m.to, dir: m.dir, kind: m.kind, text: m.text.replace(/\s+/g, " ").trim().slice(0, 600) }));
  await breathe();
  const inbox = readInbox((k) => deptOf.get(k) ?? null, at, (k) => onBoard.get(k)?.title ?? null, undefined, agents).length;
  const gantts = DEPTS.filter((d) => d.source).map((d) => deptGantt(d.id, board, subs, at, projects, built));

  // Mission Control's own branch, shaped exactly like a department (gh#248): its director, then a
  // project per epic issue (an issue with sub-issues; its PM seat is proj:gh#N, so `ops lead pm
  // gh#N` lights it the way a Jira epic's does) and "Issues with no epic"; a task lead per issue
  // under its project, folded to the running ones until Lannon opens the epic; and each issue's
  // session (ops launch gh#N) as that task lead's Builder. Not in Jira, so no Gantt and no
  // director report yet. The issues are gh's; an issue's ticket in ~/.ops (alias gh#N) is what
  // its session binds to.
  const gh = openIssues(at);
  if (gh.issues.length) {
    const mcTickets = tickets.filter((t) => t.status === "open");
    const sessOf = (i: GhIssue) => {
      const t = mcTickets.find((x) => x.aliases.some((a) => a.toLowerCase() === `gh#${i.number}`) && x.context.resources.some((r) => r.includes(`/issues/${i.number}`)))
        ?? mcTickets.find((x) => x.aliases.some((a) => a.toLowerCase() === `gh#${i.number}`) && x.project_id && x.context.resources.length === 0);
      // Its window open now (any of its sessions, a plain launched one too: gh#194), else its newest session.
      // Its own sessions only: not a lead's, nor its Planner's or a step's seat (gh#220).
      const segs = t?.segments.filter((g) => !g.role && !(g.seat_id && PLAN_SEAT.test(g.seat_id))).sort((x, y) => y.started_at.localeCompare(x.started_at)) ?? [];
      const last = segs.find((g) => agentBySeg.get(g.id)?.live) ?? segs[0];
      return { t, last, live: last ? agentBySeg.get(last.id) : undefined };
    };
    const sess = new Map(gh.issues.map((i) => [i.number, sessOf(i)]));
    // An issue on a plan (gh#220): its plan, its steps (gh#221: one at a time, each box from its PR as gh has it now), and
    // whether its Planner is drawn (the plan is drawn or waits on you).
    const prsBy = prsByBranch(readPrs(MC_REPO, at).prs);
    const planOf = new Map(gh.issues.flatMap((i) => {
      const key = `gh#${i.number}`, p = planned.has(key) ? readPlanFile(key) : null;
      if (!p) return [];
      const c = readCrew(key);
      return [[i.number, { p, c, sum: issueSummary(p, c.plan, !!c.plan?.ask, prsBy) }] as const];
    }));
    const plannerUp = (n: number) => { const x = planOf.get(n); return !!x && (x.p.status !== "approved" || !!liveOf(`seat:gh#${n}:planner`)?.live); };
    // The steps at work: each one's Builder is a leaf beside the Planner.
    const stepsAt = (n: number) => { const x = planOf.get(n); return x ? Object.entries(x.c.plan?.issue ?? {}).flatMap(([sid, r]) => { const box = x.sum.steps.find((y) => y.id === sid)?.box; return box && ["building", "approved"].includes(box.state) ? [{ sid, r, box }] : []; }) : []; };
    // Running, for the fold: its Builder's window is open, its Planner is up, or a step's Builder is at work.
    const subState = (n: number): { state: SubState; live: boolean } => { const a = sess.get(n)?.live; return { state: a?.live && a.stuck ? "stuck" : stateOf(a), live: !!a?.live || plannerUp(n) || stepsAt(n).some((x) => !!liveOf(`seat:gh#${n}:${x.sid}:builder`)?.live) }; };
    const tree = mcTree(gh.issues, subState, openEpics);
    const head = dirId(MC.id);
    const bp = blueprintVersion();
    fill(head, "director", VP, MC.id, `${MC.name} director`, `${tree.epics.length} epic${tree.epics.length === 1 ? "" : "s"} · ${gh.issues.length} open issue${gh.issues.length === 1 ? "" : "s"} on GitHub`, null, bp ? { blueprint: bp } : {});
    // An issue in the task lead's slot, and its session as the Builder under it (a Legal ticket's Builder card).
    const lead = (i: GhIssue, parent: string) => {
      const { t, last, live } = sess.get(i.number)!;
      const id = issueId(i.number), st = subState(i.number);
      const tl = add({ id, kind: "manager", parent, dept: MC.id, title: `#${i.number}`, task: i.title, live: false, state: "off", stuck: null, ask: null, doing: "", lastSaid: "", report: null,
        issue: { ...i, ticket: t?.id ?? null, builder: last ? st.state : null } });
      // Its plan on the task lead, as a Legal task lead carries one (gh#220, #221), what's left to verify (gh#207), and beside
      // the Builder its Planner and each step at work's Builder.
      const x = planOf.get(i.number), key = `gh#${i.number}`;
      if (x) {
        const { p, c } = x;
        tl.plan = x.sum;
        const v = toVerify(p); if (v) tl.verify = v;
        for (const { sid, r, box } of stepsAt(i.number)) {
          const bid = `seat:${key}:${sid}:builder`, a = liveOf(bid);
          fill(bid, "builder", id, MC.id, `Builder · ${sid}`, `${sid} · ${box.word}`, null, { item: box.word, ...(a ? {} : { live: false, state: "off" as const }), ...(r.done ? { lastSaid: r.done.summary } : {}) });
        }
        if (plannerUp(i.number)) fill(`seat:${key}:planner`, "planner", id, MC.id, "Planner", plannerTask(p, !!c.plan?.ask), null, { plan: tl.plan, ...(c.plan?.ask ? { ask: c.plan.ask.question } : {}) });
      }
      if (!t || !last) return;
      const chat = { ticketId: t.id, segmentId: last.id };
      const seat: SeatView = { role: "builder", state: !live?.live ? "off" : live.stuck === "Logged out" ? "dead-auth" : live.state === "working" ? "live" : live.state === "waiting" ? "waiting" : "idle",
        item: `#${i.number}`, lastSaid: live?.lastSaid ?? "", since: last.started_at, session: last.session_id ?? null, chat };
      add({ id: `seat:gh#${i.number}:builder`, kind: "builder", parent: id, dept: MC.id, title: "Builder", task: `#${i.number} · ${!live?.live ? "last session" : st.state === "working" ? "building" : st.state === "waiting" ? "asking you" : st.state === "stuck" ? "stuck" : "session open"}`,
        live: !!live?.live, state: stateOf(live), stuck: live?.live ? live.stuck : null, canAnswer: !!(live?.live && live.prompt?.answer), ask: live?.live ? live.ask : null, doing: live?.live ? live.doing : "", lastSaid: live?.lastSaid ?? "",
        report: null, chat, seat, subtask: { key: `#${i.number}`, title: i.title, status: "inprogress" } });
    };
    for (const e of tree.epics) {
      const subs = e.subs.map((i) => ({ number: i.number, title: i.title, url: i.url, ...subState(i.number) }));
      // Done is GitHub's closed count; the total is GitHub's too, never fewer than the open ones listed.
      const epic: McEpic = { number: e.issue.number, url: e.issue.url, done: e.issue.subs.done, total: Math.max(e.issue.subs.total, e.issue.subs.done + subs.length),
        working: subs.filter((x) => x.state === "working").length, subs, hidden: subs.length - e.shown.length, open: openEpics.has(e.issue.number) };
      const pid = projId(MC.id, `gh#${e.issue.number}`);
      // Its PM's light while its roadmap waits on Lannon (gh#260), as a task lead's plan lights it.
      const rv = roadmapToVerify(readRoadmapFile(`gh#${e.issue.number}`));
      fill(pid, "project", head, MC.id, e.issue.title, `gh#${e.issue.number}`, readReport("pm", `gh#${e.issue.number}`), { epic, issue: { ...e.issue, ticket: null }, ...(rv ? { verify: rv } : {}) });
      for (const i of e.shown) lead(i, pid);
    }
    // "Issues with no epic", a department's "No project": always drawn, folded like any project.
    const none = projId(MC.id, null);
    fill(none, "project", head, MC.id, "Issues with no epic", "Issues with no epic", null,
      { project: { epic: null, url: null, planStart: null, planEnd: null, open: tree.loose.length, late: 0, blocked: 0, waiting: 0, lateDays: 0, owners: tree.loose.map((i) => i.assignee) } });
    for (const i of tree.loose) lead(i, none);
  }
  // Every leaf's open PR, from open to merge (#77): a task lead's by its Jira key, an issue's by gh#N.
  // A PR names the ticket or one of its sub-tasks in its title, and its branch is often the
  // ticket's own (agent/entapps-407 for [ENTAPPS-475], a 407 sub-task): any of those finds it.
  const prOf = new Map<string, Pr>();
  for (const p of allPrs) {
    if (p.state !== "open") continue;
    const branchKey = p.branch.match(/([a-z][a-z0-9]+-\d+)/i)?.[1]?.toUpperCase();
    for (const k of [p.ticket, branchKey]) if (k && !prOf.has(k)) prOf.set(k, p);
  }
  for (const s of seats.values()) {
    const p = s.issue ? prOf.get(`gh#${s.issue.number}`)
      : s.kind === "manager" ? [s.title, ...(s.subtasks ?? []).map((x) => x.key)].map((k) => prOf.get(k)).find(Boolean) : undefined;
    if (p) s.pr = { repo: p.repo, number: p.number, url: p.url, ci: p.ci, review: p.review, draft: p.draft, waits: p.waits, size: p.size };
  }
  for (const s of seats.values()) if (s.kind !== "manager" && !s.parked) { const pk = parkedOf(s, (id) => seats.get(id)); if (pk) s.parked = pk; }
  // Work built outside the floor (gh#399): a Jira task lead's PRs, by its key or a sub-task's, that no seat of its made.
  const leads = [...seats.values()].filter((s) => s.kind === "manager" && !s.issue);
  const outside = outsideByTicket(leads.map((s) => s.title), allPrs, (k) => (seats.get(mgrId(k))?.subtasks ?? []).map((x) => x.key), tickets);
  for (const s of leads) {
    const o = outside.get(s.title);
    if (o) s.outside = { word: outsideWord(o)!, list: outsideList(o), prs: o };
  }
  const floor = { leads: leads.filter((s) => s.live).length, outsideToday: [...outside.values()].filter((o) => movedToday(o, at)).length };
  return { at: new Date(at).toISOString(), since, seats: [...seats.values()], messages, inbox, gantts,
    depts: [...DEPTS.map((d) => ({ id: d.id, name: d.name, color: d.color })), ...(gh.issues.length ? [{ id: MC.id, name: MC.name, color: MC.color }] : [])],
    mc: { at: gh.at, error: gh.error }, floor };
}

export const deptName = (id: string | null) => (id ? nameOfDept(id) : "");

/** The master blueprint's version in this checkout (gh#261), read again only when the file changes; null when there's none. */
let bpSeen: { at: number; v: Seat["blueprint"] | null } | null = null;
function blueprintVersion(): Seat["blueprint"] | null {
  const f = path.join(MC_REPO, "docs", "blueprint", "blueprint.json");
  try {
    const at = fs.statSync(f).mtimeMs;
    if (bpSeen?.at !== at) { const b = JSON.parse(fs.readFileSync(f, "utf8")) as { version?: number; history?: { at?: string }[]; read_from?: { commit?: string } }; bpSeen = { at, v: typeof b.version === "number" ? { version: b.version, at: b.history?.at(-1)?.at ?? "", commit: b.read_from?.commit ?? "" } : null }; }
    return bpSeen.v;
  } catch { return null; }
}
