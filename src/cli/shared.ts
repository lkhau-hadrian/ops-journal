// What every ops command shares: arguments, out and die, tickets, Jira keys, departments, the board's rows.
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createTicket, getTicket, listProjects, listTickets, logEvent, newId, now, runningSegments, runningTickets, saveTicket } from "../lib/store.ts";
import { currentSessionId, currentTermId, findTranscript, gitInfo, isChildSession, newestTranscriptFor } from "../lib/harvest.ts";
import { currentSurface, currentTmuxSurface, sameSurface } from "../lib/surface.ts";
import type { Segment, Ticket } from "../lib/types.ts";
import { addChange, harvestRepo } from "../lib/repo.ts";
import { jiraConfig, jiraGet } from "../lib/jira.ts";
import { finalizeSegment } from "../lib/segment.ts";
import { DEPARTMENTS, deptOfProject } from "../lib/departments.ts";
import { homeIo, homeOf, jiraIssue } from "../lib/key-home.ts";
import { optionLabel, parseAsk, type Ask } from "../lib/ask.ts";
import { epicOfPlan } from "../lib/northstar-store.ts";
import { readBoardCache } from "../lib/board-cache.ts";
import { readCrew } from "../lib/crew.ts";

export type Args = { _: string[]; [k: string]: string | string[] | boolean };
export const arr = (v: unknown): string[] => (v === undefined || v === true ? [] : ([] as string[]).concat(v as string[]));
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
export const out = (o: unknown) => console.log(JSON.stringify(o, null, 2));
/** What this run was refused with, for ops.ts's defect line from a seat (gh#461). */
export const refused: { message: string | null } = { message: null };
export const die = (m: string): never => { refused.message = m; console.error("ops: " + m); process.exit(1); };

export function must(ref: string | undefined): Ticket {
  if (!ref) die("ticket id required");
  return getTicket(ref!) ?? die(`no ticket "${ref}"`);
}

// In WezTerm, the window wears the ticket it is working on: number, project and title on
// the background in the project colour (bin/ops-badge). Elsewhere, and on any failure, nothing.
export function badge(arg: string, env: NodeJS.ProcessEnv = process.env) {
  if (process.env.TERM_PROGRAM !== "WezTerm" && !env.OPS_BADGE_TTY) return;
  try { execFileSync(path.join(import.meta.dirname, "../../bin/ops-badge"), [arg], { stdio: "ignore", timeout: 60000, env }); } catch {}
}

// `ops start ENTAPPS-191`: a Jira key starts work on that Jira ticket. A sub-task's key
// starts work on its parent and records the sub-task on the session, so the tracker can
// say which piece it was for. With no MC ticket carrying the key yet, one is created
// (titled from Jira, filed under the project whose tracker shows it), so a session is
// always on a ticket. Returns the MC ticket plus what the session was for.
export const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/;
export function resolveJira(ref: string): { t: Ticket; jira_key: string; jira_subtask?: string; created: boolean } | null {
  const key = ref.toUpperCase();
  if (!JIRA_KEY.test(key) || !jiraConfig()) return null;
  const is = jiraGet<{ key: string; fields: { summary: string; labels?: string[]; issuetype: { subtask: boolean }; parent?: { key: string; fields?: { summary?: string } } } }>(`/issue/${key}`, { fields: "summary,labels,issuetype,parent" });
  const parent = is.fields.issuetype.subtask && is.fields.parent ? is.fields.parent : null;
  const jiraKey = parent?.key ?? is.key;
  const title = (parent?.fields?.summary ?? is.fields.summary).replace(/^\s*\[[^\]]+\]\s*-?\s*/, "").trim();
  const has = (x: Ticket) => x.aliases.some((a) => a.toUpperCase() === jiraKey);
  let t = listTickets().filter((x) => x.status === "open" && has(x)).sort((a, b) => b.id.localeCompare(a.id))[0];
  let created = false;
  if (!t) {
    // Its department's project (key-home.ts): the board row that holds it, up through Jira's parent, never its prefix.
    const { project } = homeOf(jiraKey, homeIo({ rows: allRows, known: parent ? {} : { [is.key.toUpperCase()]: { summary: is.fields.summary, labels: is.fields.labels ?? [], parent: null } } }));
    t = createTicket({ title, situation: `Work on Jira ${jiraKey}: ${title}`, project, aliases: [jiraKey] });
    created = true;
  }
  return { t, jira_key: jiraKey, jira_subtask: parent ? is.key : undefined, created };
}

export function openSegment(t: Ticket, cwd: string, opts: { id?: string; inferred?: string; jira_key?: string; jira_subtask?: string; worker_id?: string; seat_id?: string; role?: Segment["role"]; chain_scope?: string; resumed_from?: string } = {}) {
  if (t.status === "closed") die(`ticket ${t.id} is closed — use "ops reopen ${t.id}" first`);
  // Many sessions per ticket, one per window. Starting a ticket again in a window that's
  // already on it (or in the same conversation) just puts the badge back; starting it in a
  // new window opens a second live session and leaves the others alone.
  const here = currentSurface(), hereSid = currentSessionId();
  const mine = runningSegments(t).find((s) => sameSurface({ surface: here, sid: hereSid }, s) || (hereSid && s.session_id === hereSid));
  if (mine) {
    if (opts.inferred) return; // bind is idempotent: this window is already on it
    if (opts.jira_subtask && mine.jira_subtask !== opts.jira_subtask) { mine.jira_subtask = opts.jira_subtask; mine.jira_key = opts.jira_key ?? mine.jira_key; saveTicket(t); }
    badge(t.id); out({ ok: true, ticket_id: t.id, already_here: true, segment: mine }); process.exit(0);
  }
  // One ticket per window. The window names itself: currentSurface marks this terminal's
  // title through its tty and asks Ghostty which surface carries the mark, so nothing is
  // inferred from focus, cwd or inherited ids (each of which put a ticket in the wrong
  // window at least once). Only a segment in this same surface gives up its ticket.
  const sid = currentSessionId();
  const term = currentTermId();
  const surface = currentSurface();
  for (const other of runningTickets()) for (const s of runningSegments(other)) {
    if (sameSurface({ surface, sid }, s)) { finalizeSegment(other, s, "command"); saveTicket(other); logEvent({ ts: now(), type: "ticket.stop", ticket_id: other.id, data: { auto: true, reason: `start ${t.id}` } }); }
  }
  const g = gitInfo(cwd);
  const seg: Segment = {
    id: opts.id ?? newId("s_"), started_at: now(), ended_at: null,
    session_id: sid, term_id: term, surface_id: surface, session_ref: sid ? findTranscript(sid) ?? newestTranscriptFor(cwd) : newestTranscriptFor(cwd),
    cwd, git_branch: g.branch, git_start_sha: g.sha, git_end_sha: null, commits: [], usage: null, stop_reason: null,
    no_transcript: isChildSession() || undefined,
    ...(opts.jira_key ? { jira_key: opts.jira_key } : null),
    ...(opts.jira_subtask ? { jira_subtask: opts.jira_subtask } : null),
    ...(opts.worker_id ? { worker_id: opts.worker_id } : null),
    ...(opts.seat_id ? { seat_id: opts.seat_id } : null),
    ...(opts.role ? { role: opts.role } : null),
    ...(opts.chain_scope ? { chain_scope: opts.chain_scope } : null),
  };
  t.segments.push(seg);
  // A window `ops resume` opened says so, and which session it continues (gh#39).
  const how = opts.resumed_from ? `resumed from the app (continues ${opts.resumed_from})` : opts.inferred ? "picked up" : "started";
  addChange(t, { ts: seg.started_at, kind: "start", text: `${how} on ${g.branch ?? "?"} in ${path.basename(cwd)}`, ref: `${seg.id}:start`, segment_id: seg.id });
  harvestRepo(t, null);
  saveTicket(t);
  logEvent({ ts: seg.started_at, type: "ticket.start", ticket_id: t.id, data: { segment_id: seg.id, cwd, session_id: sid, inferred: opts.inferred ?? null, resumed_from: opts.resumed_from ?? null } });
  badge(t.id);
}

/** The project a ticket belongs to, by name ("legal"), for its playbook rules. */
export function projectName(t: Ticket | undefined): string | null {
  return t?.project_id ? listProjects().find((p) => p.id === t.project_id)?.name ?? null : null;
}


/** The V2 department tab a ticket opens in, from its Mission Control project. */
export function deptOf(ticketId: string): string | null {
  const name = projectName(getTicket(ticketId))?.toLowerCase();
  return deptOfProject(name)?.id ?? null;
}


// ── the reporting chain: project managers, directors and the VP ─────────────
// A project's manager (one per Jira epic, only when Lannon opens one), a department's
// director and the VP are sessions like a manager, each on a standing "office" ticket in
// Mission Control, so windows, chat and memory work the same way.

/** Every department on the Feature Request board (listed in lib/departments.ts, or found by a
 *  title tag), read from the app once per command; the listed ones when it can't be reached. */
export const DEPT_NAMES: Record<string, { name: string; project: string }> = (() => {
  const out: Record<string, { name: string; project: string }> = Object.fromEntries(DEPARTMENTS.filter((d) => d.always).map((d) => [d.id, { name: d.name, project: d.project }]));
  if (process.env.OPS_BOARD_URL === "none") return out;
  try {
    const raw = execFileSync("curl", ["-sS", "-m", "20", `${process.env.OPS_BOARD_URL || "http://localhost:3010"}/api/pm/departments`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    for (const d of (JSON.parse(raw) as { departments: { id: string; name: string; project: string }[] }).departments) out[d.id] = { name: d.name, project: d.project };
  } catch { /* the app is down */ }
  return out;
})();
/** Mission Control's own branch (v2/src/lib/depts.ts MC): its lead sits in the director slot under the VP. */
export const MC_SCOPE = "mc";
/** A Mission Control project (gh#248): an epic issue on this repo, scope "gh#N", like a Jira epic's key. */
export const GH_EPIC = /^gh#\d+$/i;
/** The levels above a manager that open in their own office window. */
export type Lead = "pm" | "director" | "vp";
export const leadTitle = (level: Lead, scope: string) => (level === "vp" ? "VP" : level === "pm" ? `Project manager · ${scope}` : scope === MC_SCOPE ? "Director · Mission Control" : `Director · ${DEPT_NAMES[scope]?.name ?? scope}`);
/** A role as a sentence says it ("pm" is a project manager). */
export const roleWord = (role: string | null | undefined) => (role === "pm" ? "project manager" : role ?? null);

/**
 * "manager" was the task lead's old name (Lannon, 28 Oct: "the Managers to be task leads").
 * The old spellings keep working (open sessions were briefed with them) and print this once
 * per process. They go once no open session says manager.
 */
let warnedOldName = false;
export function oldName(was: string, now: string) {
  if (warnedOldName) return;
  warnedOldName = true;
  console.error(`ops: "${was}" is the old name for "${now}": it still works, and goes once no open session says manager.`);
}

/** A seat's role and scope from its own record (gh#419): its office ticket's alias (chain:pm:ENTAPPS-292), else the segment's role. */
export function chainOfRecord(t: Pick<Ticket, "aliases">, g?: Pick<Segment, "role" | "chain_scope" | "jira_key"> | null): { role: string; scope: string } | null {
  for (const a of t.aliases) {
    if (a === "chain:vp") return { role: "vp", scope: "all" };
    const m = a.match(/^chain:(pm|director):(.+)$/);
    if (m) return { role: m[1], scope: m[2] };
  }
  if (g?.role === "manager" && g.jira_key) return { role: "manager", scope: g.jira_key };
  if ((g?.role === "pm" || g?.role === "director") && g.chain_scope) return { role: g.role, scope: g.chain_scope };
  if (g?.role === "vp") return { role: "vp", scope: "all" };
  return null;
}

/** The ticket and segment this session is bound to, from what launched it or the session itself; never from the command's flags. */
function boundRecord(env: NodeJS.ProcessEnv): { t: Ticket; g: Segment | null } | null {
  const tickets = listTickets(), sid = currentSessionId();
  const seg = env.OPS_SEGMENT_ID ? tickets.flatMap((t) => t.segments.filter((g) => g.id === env.OPS_SEGMENT_ID).map((g) => ({ t, g })))[0] : undefined;
  if (seg) return seg;
  const mine = (t: Ticket) => runningSegments(t).find((g) => !!sid && g.session_id === sid) ?? null;
  const launched = env.OPS_LAUNCH_TICKET ? tickets.find((t) => t.id === env.OPS_LAUNCH_TICKET) : undefined;
  if (launched) return { t: launched, g: mine(launched) };
  for (const t of tickets) { const g = mine(t); if (g) return { t, g }; }
  const tmux = currentTmuxSurface(env);
  if (tmux) for (const t of tickets) { const g = runningSegments(t).find((x) => x.surface_id === tmux); if (g) return { t, g }; }
  return null;
}

let chainSeen: { role: string; scope: string | null; from: "env" | "seat" } | null | undefined;
/**
 * The role and scope of the session running this command: the launch env (OPS_ROLE, OPS_CHAIN_SCOPE), or, for a
 * seat started before roles were in it (ticket 211's PM, 30 Nov), the seat record bound to its ticket. Only an
 * unset OPS_ROLE falls back: launchEnv sets it on every window, empty when it's no lead, as the app's buttons do.
 * A Builder, Reviewer or worker seat never falls back to a lead's role.
 */
export function currentChain(env: NodeJS.ProcessEnv = process.env): { role: string; scope: string | null; from: "env" | "seat" } | null {
  if (env.OPS_ROLE) return { role: env.OPS_ROLE, scope: env.OPS_CHAIN_SCOPE || null, from: "env" };
  if (env.OPS_ROLE !== undefined || env.OPS_SEAT || env.OPS_WORKER) return null;
  if (env !== process.env) { const b = boundRecord(env), r = b && chainOfRecord(b.t, b.g); return r ? { ...r, from: "seat" } : null; }
  if (chainSeen === undefined) { const b = boundRecord(env), r = b && chainOfRecord(b.t, b.g); chainSeen = r ? { ...r, from: "seat" } : null; }
  return chainSeen;
}

/** The role of the session running this command (task lead/pm/director/vp): currentChain's. */
export function currentSessionRole(): string | null {
  return currentChain()?.role ?? null;
}
/** The scope that role is for (its epic, department, or "all"): currentChain's. */
export const currentChainScope = (): string | null => currentChain()?.scope ?? null;

/**
 * Where a lead (VP, director) or a manager opens: this repo's checkout, which Claude already
 * trusts, not $HOME. Started in $HOME, Claude stopped at "Is this a project you trust?" and
 * waited for a keypress nobody gave; the app saw no live session and opened another window
 * each time (three frozen EntApps directors, 2026-10-26). The brief is passed on the command
 * line, so the folder only has to be one Claude will run in.
 */
export function leadHome(): string {
  return path.resolve(import.meta.dirname, "../..");
}

/**
 * A session on one of Mission Control's GitHub issues, started from its leaf on the flow map.
 * The ticket is the issue's (alias gh#N, the same join key `ops pull` writes), made here the
 * first time. The session runs in the issue's own worktree, ~/repos/<repo>-<N> on a branch
 * of its own made from origin/main, so several issues are worked at once without sharing a
 * branch. The SessionStart hook binds it to the ticket, as for any launched session.
 */
export type GhIssue = { number: number; title: string; body: string; url: string; labels: { name: string }[]; state: string };
export function readIssue(n: number): GhIssue {
  const raw = (() => { try { return execFileSync("gh", ["issue", "view", String(n), "--json", "number,title,body,url,labels,state"], { cwd: leadHome(), encoding: "utf8", timeout: 30_000 }); } catch { return die(`gh couldn't read issue #${n} here (run gh auth login?)`); } })();
  return JSON.parse(raw) as GhIssue;
}
/** The issue's own worktree, named the way bind.ts finds it again (a trailing issue number). */
export const issueWorktreePath = (n: number) => path.join(process.env.HOME!, "repos", `${path.basename(leadHome())}-${String(n).padStart(3, "0")}`);

/** A department's board as the tracker serves it: its tickets and its projects (epics), each
 *  ticket with the epic Jira links it to (Epic Link, the field the Gantt groups by). Read once
 *  per command. Empty when the app on :3010 can't be reached. */
export type BoardRow = { key: string; title: string; status: string; statusCategory: string; owner: string; epic: string; isEpic: boolean; planStart: string; planEnd: string; blockedBy: string[] };
export const boardCache = new Map<string, BoardRow[]>();
export const BOARD_URL = process.env.OPS_BOARD_URL || "http://localhost:3010"; // the app's tracker; tests point it at a closed port
/** Where a doc opens in the app: OPS_DOCS_URL when the docs are served elsewhere (a test build on another port), else the app. */
export const DOCS_URL = process.env.OPS_DOCS_URL || BOARD_URL;
const toRow = (t: BoardRow): BoardRow => ({ key: t.key, title: t.title, status: t.status, statusCategory: t.statusCategory, owner: t.owner ?? "", epic: t.epic ?? "", isEpic: !!t.isEpic, blockedBy: t.blockedBy ?? [], planStart: t.planStart ?? "", planEnd: t.planEnd ?? "" });
export const rowsOfBoard = (raw: string) => { const b = JSON.parse(raw) as { tasks: BoardRow[]; epics?: BoardRow[] }; return [...b.tasks, ...(b.epics ?? []).filter((e) => !b.tasks.some((t) => t.key === e.key))].map(toRow); };
/** A board from the heartbeat's cache (gh#320), when it's fresh and from this app. */
export function cachedBoard(dept: string): boolean {
  const rows = readBoardCache<BoardRow>(dept, BOARD_URL);
  if (rows) boardCache.set(dept, rows.map(toRow));
  return !!rows;
}
export function boardRows(dept: string): BoardRow[] {
  if (!boardCache.has(dept) && !cachedBoard(dept)) {
    try { boardCache.set(dept, rowsOfBoard(execFileSync("curl", ["-sS", "-m", "60", `${BOARD_URL}/api/pm/${dept}/board`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))); } catch { boardCache.set(dept, []); }
  }
  return boardCache.get(dept)!;
}
export const allRows = () => Object.keys(DEPT_NAMES).flatMap((d) => boardRows(d).map((r) => ({ ...r, dept: d })));
/** The first row that matches: boards already read or fresh on disk first, then the rest one by one (gh#426: a stale cache made every lookup fetch all 15). */
export function findRow(pred: (r: BoardRow) => boolean): (BoardRow & { dept: string }) | null {
  const ds = Object.keys(DEPT_NAMES), cheap = ds.filter((d) => boardCache.has(d) || cachedBoard(d));
  for (const d of [...cheap, ...ds.filter((d) => !cheap.includes(d))]) { const r = boardRows(d).find(pred); if (r) return { ...r, dept: d }; }
  return null;
}
/** Whether any department's board answers: stops at the first that has rows. */
export const boardUp = () => findRow(() => true) !== null;
/** A ticket's project: the epic Jira links it to, or null. */
export function epicOf(key: string): string | null { return findRow((r) => r.key === key && !r.isEpic)?.epic || null; }
/** The epic itself, as its department's board knows it. */
export function epicRow(epic: string) { return findRow((r) => r.key === epic && r.isEpic); }
/** A project's tickets, in the board's order: from the epic's own board, or every board when no board has the epic. */
export function epicTickets(epic: string) {
  const er = epicRow(epic), rows = er ? boardRows(er.dept).map((r) => ({ ...r, dept: er.dept })) : allRows();
  return rows.filter((r) => r.epic === epic && !r.isEpic);
}
/** The department a project belongs to: the board that knows it (Legal, until another department has epics). */
export function epicDept(epic: string): string { return GH_EPIC.test(epic) ? MC_SCOPE : epicRow(epic)?.dept ?? epicTickets(epic)[0]?.dept ?? "legal"; }

// ── the crew: worker and reviewer agents ────────────────────────────────────
// A worker is a launched window like any other, with three differences: it works in its
// own worktree on its own branch, its first message tells it to work on its own and report
// back through `ops agent`, and everything it does goes in the ticket's crew log.

export const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
export const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function opsBinPath() { return path.join(import.meta.dirname, "../../bin/ops"); }
/** What a failed typeInto means, for the one who ran the command. */
/** `ops agent ask`'s flags as a question (ask.ts), or the one-line reason it's refused. */
export function askOf(a: Args, question: string, from: string, usage: string): Ask {
  if (!question.trim()) die(`usage: ${usage} "<question>" --options "<a> | <b>" --recommend <letter> --because "<one line>" --default <letter> [--by 2h|3:40pm] [--must-ask]`);
  const q = parseAsk({ question, options: str(a.options), recommend: str(a.recommend), because: str(a.because), default: str(a.default), by: str(a.by), mustAsk: a["must-ask"] === true, changes: str(a.changes), from }, newId("q_"), now());
  return typeof q === "string" ? die(q) : q;
}
/** What the seat is told once its question is in: when the default applies, or that it waits. */
export const askNote = (q: Ask) => q.mustAsk ? "Lannon sees this on Needs you, with your options. It's a must-ask: wait here for his answer, however long." : `Lannon sees this on Needs you, with your options. If he hasn't answered by ${q.by!.slice(0, 16).replace("T", " ")} UTC, you'll be told to go with ${optionLabel(q, q.default!)}. Wait for his answer, or that, in this window.`;

// ── a big ticket's Planner (gh#174, docs/plans-on-the-map.md §6) ─────────────

/** The ticket's sub-tasks from Jira, open or done; null when Jira can't say. A master plan's key (gh#460): its phases' tickets' sub-tasks, each with its parent,
 *  as its kick-off read them, less the ones finishing on their own ticket's plan. */
export function subtasksOfKey(key: string): { key: string; open: boolean; title: string; status: string; parent?: string }[] | null {
  const m = readCrew(key).master;
  if (m) return m.subtasks.filter((x) => !x.on);
  try {
    const j = jiraGet<{ fields: { subtasks?: { key: string; fields: { summary: string; status: { name: string; statusCategory?: { key: string } } } }[] } }>(`/issue/${key}`, { fields: "subtasks" });
    return (j.fields.subtasks ?? []).map((x) => ({ key: x.key, title: x.fields.summary, status: x.fields.status.name, open: (x.fields.status.statusCategory?.key ?? "") !== "done" && !/^(done|closed|resolved)$/i.test(x.fields.status.name) }));
  } catch { return null; }
}

/** A Jira plan's epic (gh#327): the board's, else its kick-off's or the roadmap that places it. */
/** A key's project: its board row, its plan's kick-off or roadmap, else its Jira parent's (a sub-task with its own plan, ENTAPPS-831 under 744). */
export const planEpic = (key: string): string | null => epicOf(key) ?? epicOfPlan(key) ?? ((p) => (p ? epicOf(p) : null))(jiraIssue(key)?.parent ?? null);
