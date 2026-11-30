#!/usr/bin/env node
// ops — the terminal face of Mission Control. Runs on plain Node ≥ 22.6 (type
// stripping), no build step. Skills call this; the app reads the same files.
import path from "node:path";
import fs from "node:fs";
import { execFile, execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import {
  OPS_HOME, addArtifact, createProject, createTicket, findProject, getTicket, listProjects, listTickets,
  logEvent, newId, now, runningSegment, runningSegments, runningTickets, saveTicket, updateProject,
} from "../lib/store.ts";
import { currentSessionId, currentTermId, findTranscript, gitInfo, isChildSession, newestTranscriptFor, transcriptTurns } from "../lib/harvest.ts";
import { closeSurface, currentSurface, currentTmuxSurface, focusPane, isPaneSurface, isTmuxSurface, isWezSurface, openSurfaces, openViewer, openWindow, sameSurface, screenOf, supersededSegments, tmuxNameOf, tmuxSurface, typeIntoPane, wezPanes } from "../lib/surface.ts";
import { hasSession, labelSession, sessionName, startSession, tmuxBin, tmuxOn } from "../lib/tmux.ts";
import type { JournalEntry, Segment, Star, Ticket } from "../lib/types.ts";
import { addChange, harvestRepo, loopStep, openFlags, raiseFlag, resolveFlags } from "../lib/repo.ts";
import { pullAll } from "../lib/ingest.ts";
import { jiraConfig, jiraGet, jiraMyself, jiraPost } from "../lib/jira.ts";
import { summarizeTicket } from "../lib/summarize.ts";
import { applyMarks, hasMarks, markTexts, planMarks } from "../lib/marks.ts";
import { expireIdle, expireVanished, finalizeSegment } from "../lib/segment.ts";
import { readManager } from "../lib/manager.ts";
import { sessionsByJiraKey } from "../lib/pm/sessions.ts";
import { askClaude, extractJson } from "../lib/claude.ts";
import { addRule, readPlaybook, removeRule, renderPlaybook } from "../lib/playbook.ts";
import { publishReport, updateReport, validateReport, type ReportInput } from "../lib/report.ts";
import { addPing, markSeenWhere, updatePing } from "../lib/pings.ts";
import { deliver, went } from "../lib/undelivered.ts";
import { openUnsent, refreshUnsent } from "../lib/unsent.ts";
import { expectLife } from "../lib/life.ts";
import { keyOf, post, post as postInbox, render as renderInbox, seatAt, seatFromEnv, seatOf, take as takeInbox, tellSeat } from "../lib/inbox.ts";
import { windowScreens } from "../lib/windows.ts";
import { orderOf } from "../../v2/src/lib/order.ts";
import { DEPARTMENTS, deptIdOf, deptOf as departmentOf, deptOfProject } from "../lib/departments.ts";
import { hiddenBranches, shownBranches } from "../lib/branches.ts";
import { readReport, render as renderReport, validate as validateChain, writeReport, type Report } from "../lib/chain.ts";
import { MAX_WORKERS, addWorker, buildingOnTop, find, findWorker, handOnRefusal, holder, isActive, isDone, log, readCrew, resumeRefusal, saveCrew, set, type Crew, type Worker } from "../lib/crew.ts";
import { current as loopCurrent, find as loopFind, fromWorkers, loopOf, render as renderLoop, type Item, type Loop, type SeatRole } from "../lib/build-loop.ts";
import { historyNow } from "../lib/prs.ts";
import { FLAG_LABEL, hrs, line as scoreLine, n as num, scoreOf, sectionHtml } from "../lib/scoreboard.ts";
import { PARTS, isPart, partsOf, type PartData, type PartId } from "../lib/framework.ts";
import * as loop from "../lib/loop-cli.ts";
import { knownBlueprint } from "../lib/blueprint-read.ts";
import { listCriteria, parseContract, parseScore, sheetVerdict, type Contract } from "../lib/criteria.ts";
import { baseOnMain, checkWorktree, ensureWorktree, pushBranch, repoSlug, resetToMain } from "../lib/loop-git.ts";
import { autoMergeOn, createArgs, setAutoMerge, settings as labelSettings, unlabel } from "../lib/review-labels.ts";
import { IDLE_MINUTES, guessTickets, idleMinutes, inferTicket, lastActivityAt, ticketHome } from "../lib/bind.ts";
import { claimResume, releaseResume } from "../lib/resume-guard.ts";
import { appendSection, editPart, partText, sectionHtml as docSectionHtml, upsertWriteup, writeupPreview, deptIdFor, filePending, lineOf, listDocs, newDoc, readDoc, readLog, readSuggestions, refreshBoards, runningDoc, setStand, slugOf, snapshotDocs, standFromReport, standings, startDocs, suggestDoc, waitingAll } from "../lib/docs.ts";
import { CHAPTER_BLOCK, esc, isChapter, kitHelp, kitPage, outline } from "../lib/doc-kit.ts";
import { CHAPTERS, OUTLOOKS, type Outlook } from "../lib/docs-types.ts";
import { answerText, askBody, choiceOf, optionLabel, parseAsk, type Ask } from "../lib/ask.ts";
import { addDecision, decidedBefore, decidedLines, decideOf, decisionLine, readDecisions } from "../lib/decisions.ts";
import * as plan from "../lib/plan-cli.ts";
import * as checks from "../lib/plan-check.ts";
import { readEvidence, evidenceText, uiStep, type Evidence } from "../lib/check-evidence.ts";
import { defaultStart, shoot, shotEvidence } from "../lib/check-shot.ts";
import { gatePing } from "../lib/auto-held.ts";
import { BIG_AT, LOC_BUDGET, PART_KINDS, bigIssue, isIssueKey, issueOf, planKeyOf, subsOf, type Plan } from "../lib/plan.ts";
import { draftFile, readPlanFile, savePlan } from "../lib/plan-store.ts";
import { epicOfPlan, readNorthStar, readNorthStarFile, readNorthStarVersion, saveNorthStar } from "../lib/northstar-store.ts";
import { northSection, type NorthStar } from "../lib/northstar.ts";
import { propose as proposeNorthStar, type NorthStarIo } from "../lib/northstar-cli.ts";
import { readBoardCache } from "../lib/board-cache.ts";
import { contextAsk, contextBlock, contextRefusal } from "../lib/ticket-context.ts";
import { livePeers, peersText } from "../lib/peers.ts";
import { boardFiles, grant as grantHot, holdsOf, hotGate, inMc, mcPlans, readBoard } from "../lib/hot-files.ts";
import { startSteps, stepOf as planStepOf, stepView } from "../lib/plan-run.ts";
import { becomes, becomesTable, loopPart } from "../lib/kickoff-loop.ts";
import { noteMerges, Refused as IssueRefused, startStep as startIssueStep, stepBrief as issueStepBrief, stepDone, type BranchPr, type IssueIo } from "../lib/plan-issue.ts";
import { builderIdle, deskIo, drain, releaseDesk } from "../lib/plan-desk.ts";
import { originMain, restack, stackBase } from "../lib/plan-git.ts";
import { restackPlan, type Moved, type RestackGit } from "../lib/plan-restack.ts";
import { prHold, restackDue } from "../lib/plan-stack.ts";
import { APP_PATHS, APP_PORT, aheadOf, appRepo, buildRelease, listReleases, readState, readUpdate, updateApp } from "../lib/app-release.ts";

type Args = { _: string[]; [k: string]: string | string[] | boolean };
function parse(argv: string[]): Args {
  const a: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x.startsWith("--")) {
      const k = x.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      if (k in a) a[k] = ([] as string[]).concat(a[k] as string[], v as string);
      else a[k] = v;
    } else a._.push(x);
  }
  return a;
}
const arr = (v: unknown): string[] => (v === undefined || v === true ? [] : ([] as string[]).concat(v as string[]));
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const out = (o: unknown) => console.log(JSON.stringify(o, null, 2));
const die = (m: string): never => { console.error("ops: " + m); process.exit(1); };

function must(ref: string | undefined): Ticket {
  if (!ref) die("ticket id required");
  return getTicket(ref!) ?? die(`no ticket "${ref}"`);
}

// In WezTerm, the window wears the ticket it is working on: number, project and title on
// the background in the project colour (bin/ops-badge). Elsewhere, and on any failure, nothing.
function badge(arg: string, env: NodeJS.ProcessEnv = process.env) {
  if (process.env.TERM_PROGRAM !== "WezTerm" && !env.OPS_BADGE_TTY) return;
  try { execFileSync(path.join(import.meta.dirname, "../../bin/ops-badge"), [arg], { stdio: "ignore", timeout: 60000, env }); } catch {}
}
// Badge (or clear) another WezTerm window, by its pane's tty: the window a ticket moved away from.
function badgeAt(surface: string, arg: string) {
  const tty = wezPanes()?.find((p) => p.surface === surface)?.tty;
  if (tty) badge(arg, { ...process.env, OPS_BADGE_TTY: tty });
}

// `ops start ENTAPPS-191`: a Jira key starts work on that Jira ticket. A sub-task's key
// starts work on its parent and records the sub-task on the session, so the tracker can
// say which piece it was for. With no MC ticket carrying the key yet, one is created
// (titled from Jira, filed under the project whose tracker shows it), so a session is
// always on a ticket. Returns the MC ticket plus what the session was for.
const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/;
function resolveJira(ref: string): { t: Ticket; jira_key: string; jira_subtask?: string; created: boolean } | null {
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
    // Its department's project, from its title tag or a department label ([Finance] → finance);
    // a ticket that names no department is EntApps' own work.
    const did = deptIdOf(parent?.fields?.summary ?? is.fields.summary, (is.fields as { labels?: string[] }).labels ?? []);
    const project = did ? departmentOf(did).project : "entapps";
    t = createTicket({ title, situation: `Work on Jira ${jiraKey}: ${title}`, project, aliases: [jiraKey] });
    created = true;
  }
  return { t, jira_key: jiraKey, jira_subtask: parent ? is.key : undefined, created };
}

/**
 * The first message a launched session starts with: who this is for, what to do, what
 * has happened so far. Short on purpose: the agent can read the ticket for more.
 */
/** The sub-task a session belongs to: its own, else where the manager agent placed it. */
function subtaskOf(g: Segment, key: string | null): string | null {
  if (g.jira_subtask) return g.jira_subtask;
  if (!key) return null;
  const p = readManager(key).placements.find((x) => x.segmentId === g.id)?.home;
  return p && p !== "general" && !p.startsWith("proposal:") ? p : null;
}

/** One line for an earlier session: its journal if the heartbeat wrote one, else your first real ask. */
function sessionLine(x: Ticket, g: Segment): string {
  const said = x.journal.filter((e) => e.segment_id === g.id).map((e) => e.headline);
  if (said.length) return said.slice(-2).join("; ");
  if (g.session_ref && fs.existsSync(g.session_ref)) {
    const first = transcriptTurns(g.session_ref, g.started_at, g.ended_at).find((u) => u.role === "user" && u.text.trim() && !u.text.startsWith("You're starting a session from Mission Control") && !/^You're the (manager|task lead) for Jira ticket/.test(u.text));
    if (first) return `started with: "${first.text.replace(/\s+/g, " ").slice(0, 140)}"`;
    const reply = transcriptTurns(g.session_ref, g.started_at, g.ended_at).find((u) => u.role === "assistant" && u.text.trim());
    if (reply) return `Claude said: "${reply.text.replace(/\s+/g, " ").slice(0, 160)}…"`;
  }
  return "nothing said yet";
}

function sessionBrief(t: Ticket, key: string | null, sub: string | null, general: boolean): string {
  const L: string[] = [];
  const jira = (k: string) => { try { return jiraGet<{ fields: { summary: string; description?: string | null; status: { name: string }; subtasks?: { key: string; fields: { summary: string; status: { name: string } } }[] } }>(`/issue/${k}`, { fields: "summary,description,status,subtasks" }); } catch { return null; } };
  const parent = key ? jira(key) : null;
  const subIs = sub ? jira(sub) : null;
  L.push(`You're starting a session from Mission Control on ${key ?? `ticket ${t.id}`}${parent ? `: "${parent.fields.summary.replace(/^\s*\[[^\]]+\]\s*-?\s*/, "")}"` : ""}.`);
  if (general) L.push("This is a general session: no sub-task picked. Investigate what I ask; Mission Control's manager agent will place this session on the ticket once its purpose is clear.");
  else if (subIs) L.push("", `Focus: sub-task ${sub} "${subIs.fields.summary}" (${subIs.fields.status.name}).`);
  if (parent?.fields.description) L.push("", "The story, from Jira:", parent.fields.description.replace(/^[ \t]*Planned:.*$/m, "").trim().slice(0, 1200));
  const kids = parent?.fields.subtasks ?? [];
  if (kids.length) L.push("", "Sub-tasks:", ...kids.map((k) => `- ${k.key} ${k.fields.summary} · ${k.fields.status.name}${k.key === sub ? "  ← this session" : ""}`));
  // Every earlier session on this sub-task (or, for a general session, on the ticket):
  // when, how long, and what it did, from the journal the heartbeat wrote for it.
  const earlier = listTickets().flatMap((x) => x.segments.filter((g) => (g.jira_key ?? x.aliases.find((a) => a === key)) === key && (general ? true : subtaskOf(g, key) === sub)).map((g) => ({ x, g })))
    .sort((a, b) => a.g.started_at.localeCompare(b.g.started_at));
  if (earlier.length) {
    L.push("", general ? "Earlier sessions on this ticket:" : `Earlier sessions on ${sub}:`);
    for (const { x, g } of earlier) L.push(`- ${g.started_at.slice(0, 10)}${g.git_branch ? ` on ${g.git_branch}` : ""}: ${sessionLine(x, g)}`);
    L.push("(Each has its full conversation in Mission Control; ask me if you need detail from one.)");
  }
  const done = t.journal.slice(-5).map((e) => `- ${e.ts.slice(0, 10)} ${e.headline}`);
  if (done.length) L.push("", "Recent journal on this ticket:", ...done);
  if (t.where_we_are) L.push("", `Where we are: ${t.where_we_are}`);
  const rules = renderPlaybook(projectName(t));
  if (rules) L.push("", rules);
  L.push("", general ? "Start by asking me what I want to look into." : "Start by saying in two lines what you understand this sub-task needs, then ask whether to begin.");
  return L.join("\n");
}

function openSegment(t: Ticket, cwd: string, opts: { id?: string; inferred?: string; jira_key?: string; jira_subtask?: string; worker_id?: string; seat_id?: string; role?: Segment["role"]; chain_scope?: string; resumed_from?: string } = {}) {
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

/**
 * gh#152: a seat running in one of Mission Control's tmux sessions has its record and its
 * session agree. The segment holds the session (surface_id tmux:<name>, asked of tmux itself by
 * currentSurface), and the session holds the segment (@mc_ticket, @mc_segment), which the app
 * checks before it attaches. Written here, the one place a segment is opened in a session.
 */
function labelTmux(t: Ticket, sid: string) {
  const g = runningSegments(t).find((x) => x.session_id === sid && isTmuxSurface(x.surface_id));
  if (g) labelSession(tmuxNameOf(g.surface_id)!, t.id, g.id);
}

// Everything a terminal needs to pick a ticket back up, in one shape, so `bind` reads the
// same whether it just opened the segment or found one already running.
function brief(t: Ticket, why: string, confidence: string) {
  out({ ok: true, bound: t.id, title: t.title, confidence, why, loop_step: loopStep(t), context: t.context, star: t.star, where_we_are: t.where_we_are, waiting_on: t.waiting_on, open_flags: openFlags(t), prs: t.prs, recent_journal: t.journal.slice(-3), segment: runningSegment(t) });
}




/** The app in front right now (the browser showing Mission Control), to put back after a spawn. */
function frontApp(): string | null {
  try { return execFileSync("osascript", ["-e", 'tell application "System Events" to get name of first application process whose frontmost is true'], { encoding: "utf8", timeout: 3000 }).trim() || null; } catch { return null; }
}
function refocus(app: string) {
  if (/wezterm/i.test(app)) return;
  // WezTerm raises its new window a moment after spawn returns: wait for that, then put the app back.
  try { execFileSync("/bin/sh", ["-c", `sleep 0.6; osascript -e 'tell application "${app.replace(/"/g, "")}" to activate'`], { timeout: 5000, stdio: "ignore" }); } catch {}
}

// ── the manager window ──────────────────────────────────────────────────────
// One per Jira ticket. You talk to it about the whole ticket: where things stand, who did
// what, what's next. It reads everything and changes nothing; agents and Jira stay yours.

const MIN = 60_000;
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / MIN); return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };

/** Everything on a Jira ticket right now, in plain text: the manager's picture of the work. */
function ticketPicture(key: string): string {
  const L: string[] = [];
  type Sub = { key: string; fields: { summary: string; status: { name: string }; issuetype?: { name: string } } };
  let parent: { fields: { summary: string; status: { name: string }; duedate?: string | null; subtasks?: Sub[] } } | null = null;
  try { parent = jiraGet(`/issue/${key}`, { fields: "summary,status,duedate,subtasks" }); } catch {}
  L.push(`# ${key}${parent ? ` · ${parent.fields.summary.replace(/^\s*\[[^\]]+\]\s*-?\s*/, "")} · ${parent.fields.status.name}${parent.fields.duedate ? ` · due ${parent.fields.duedate}` : ""}` : " (Jira unreachable)"}`);
  L.push(`As of ${new Date().toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`);
  const kids = parent?.fields.subtasks ?? [];
  const m = readManager(key);
  // Every session on this ticket, in time order, with where it belongs.
  const segs = listTickets().flatMap((x) => x.segments.filter((g) => (g.jira_key ?? x.aliases.find((al) => al.toUpperCase() === key)) === key).map((g) => ({ x, g })))
    .sort((p, q) => p.g.started_at.localeCompare(q.g.started_at));
  const live = openSurfaces();
  const where = (g: Segment) => g.role === "manager" ? "manager" : subtaskOf(g, key) ?? (m.placements.find((p) => p.segmentId === g.id)?.home === "general" ? "general" : "not placed yet");
  // Each session by the name the map shows (ENTAPPS-99-B), with its id for `ops tell`.
  const names = new Map((sessionsByJiraKey(listTickets()).get(key) ?? []).flatMap((x) => {
    const same = listTickets().find((t) => t.id === x.ticketId)?.segments.filter((g) => x.conversation ? g.session_id === x.conversation : g.id === x.segmentId) ?? [];
    return [...same.map((g) => [g.id, x.label] as const), [x.segmentId, x.label] as const];
  }));
  const line = (x: Ticket, g: Segment) => `  - ${names.get(g.id) ?? "session"} [${g.id}] ${g.started_at.slice(0, 16).replace("T", " ")}${g.ended_at === null ? (g.surface_id && live.has(g.surface_id) ? " · LIVE now" : " · open") : ` · ended ${ago(g.ended_at)}`}${g.worker_id ? " · an agent" : ""}${g.git_branch ? ` · ${g.git_branch}` : ""}: ${sessionLine(x, g)}`;
  L.push("", "## Sub-tasks");
  const crew = readCrew(key);
  for (const k of kids) {
    const mine = segs.filter(({ g }) => where(g) === k.key);
    const h = holder(crew, k.key);
    L.push(`- ${k.key} [${k.fields.status.name}] ${k.fields.summary}${h ? ` · held by ${h.name} (${h.state})` : ""}${mine.length ? ` · ${mine.length} session${mine.length === 1 ? "" : "s"}` : ""}`);
    for (const { x, g } of mine.slice(-3)) L.push(line(x, g));
  }
  // One line per conversation: windows that reopened it are the same session.
  const latest = new Map<string, { x: Ticket; g: Segment }>();
  for (const e of segs.filter(({ g }) => ["general", "not placed yet"].includes(where(g)))) latest.set(e.g.session_id ?? e.g.id, e);
  const loose = [...latest.values()];
  if (loose.length) { L.push("", "## Sessions on the whole ticket (no one sub-task)"); for (const { x, g } of loose.slice(-6)) L.push(line(x, g).replace("  - ", `- [${where(g)}] `)); }
  const props = m.proposals.filter((p) => !m.dismissed.includes(p.id));
  if (props.length) { L.push("", "## Steps the manager proposed (not in Jira)"); for (const p of props) L.push(`- ${p.kind} "${p.title}": ${p.why}`); }
  if (crew.workers.length) {
    L.push("", "## Agents");
    for (const w of crew.workers) L.push(`- ${w.name} · ${w.role} · ${w.subtask} · ${w.state}${w.question ? ` · asks: "${w.question}"` : ""}${w.verdict ? ` · verdict: ${w.verdict.ready ? "ready" : "not ready"}, ${w.verdict.why}` : ""}`);
  }
  if (crew.log.length) { L.push("", "## Log (latest last)"); for (const e of crew.log.slice(-15)) L.push(`- ${e.ts.slice(0, 16).replace("T", " ")} ${e.text}`); }
  const tickets = [...new Set(segs.map(({ x }) => x))];
  const journal = tickets.flatMap((x) => x.journal).sort((p, q) => p.ts.localeCompare(q.ts)).slice(-6);
  if (journal.length) { L.push("", "## Journal (latest last)"); for (const j of journal) L.push(`- ${j.ts.slice(0, 16).replace("T", " ")} ${j.headline}`); }
  return L.join("\n");
}

/** The project a ticket belongs to, by name ("legal"), for its playbook rules. */
function projectName(t: Ticket | undefined): string | null {
  return t?.project_id ? listProjects().find((p) => p.id === t.project_id)?.name ?? null : null;
}

/** The repo's own guidance files, so the manager reads the rules before judging code. */
function repoGuides(t: Ticket | undefined): string[] {
  const repo = t?.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
  if (!repo || !fs.existsSync(repo)) return [];
  let top = repo; try { top = git(repo, "rev-parse", "--show-toplevel"); } catch {}
  const dirs = [...new Set([repo, top])];
  return dirs.flatMap((d) => ["CLAUDE.md", "AGENTS.md", "ARCHITECTURE.md", "README.md"].map((f) => path.join(d, f))).filter((f) => fs.existsSync(f));
}

// The task lead's standing instructions, the same for every ticket: agents/task-lead.md in this
// repo (it was manager.md). Edit that file (and review it like code) to change how every task lead works.
const MANAGER_MD = path.join(import.meta.dirname, "../../agents/task-lead.md");

function managerBrief(key: string): string {
  const ops = opsBinPath();
  const t = listTickets().filter((x) => x.status === "open" && x.aliases.some((a) => a.toUpperCase() === key)).sort((p, q) => q.id.localeCompare(p.id))[0];
  const project = projectName(t);
  const standing = fs.readFileSync(MANAGER_MD, "utf8").replaceAll("{ops}", ops).replaceAll("{key}", key).replaceAll("{project}", project ? JSON.stringify(project) : "all");
  const guides = repoGuides(t);
  const rules = renderPlaybook(project);
  return [
    `You're the task lead for Jira ticket ${key}${project ? ` (${project})` : ""}, opened from Mission Control. Your standing instructions follow; every task lead has the same ones.`,
    "",
    standing.trim(),
    "",
    "---",
    "",
    rules || "Lannon's playbook has no rules yet. Add them as he gives them (section 7).",
    ...decidedLines(key),
    "",
    INBOX_LINE(),
    ...((l) => (l ? ["", l] : []))(docLine(deptOfKey(key), epicOf(key))),
    "",
    guides.length ? `This repo's own guidance, read it before judging any code:\n${guides.map((g) => `- ${g}`).join("\n")}` : "This ticket's project has no repo on this machine, so judge only what you can read.",
    "",
    "The ticket now:",
    "",
    ticketPicture(key),
    "",
    "Start with three lines: where the ticket stands, what's happening right now, and the one thing you'd do next. Then wait for him.",
  ].join("\n");
}


/** The first message for a task lead reopened later: what changed while it was closed. */
function managerReturn(key: string, since: string): string {
  const crew = readCrew(key);
  const moved = crew.log.filter((e) => e.ts > since).map((e) => `- ${e.ts.slice(0, 16).replace("T", " ")} ${e.text}`);
  const segs = listTickets().flatMap((x) => x.segments.filter((g) => (g.jira_key ?? x.aliases.find((al) => al.toUpperCase() === key)) === key && g.role !== "manager" && (g.started_at > since || (g.ended_at ?? "") > since)).map((g) => ({ x, g })));
  const sess = segs.map(({ x, g }) => `- ${g.ended_at === null ? "live" : "ended"} · ${subtaskOf(g, key) ?? "general"}: ${sessionLine(x, g)}`);
  return [
    `Mission Control reopened you as the task lead for ${key} (it used to be called the manager; same seat, same commands). You were closed at ${since.slice(0, 16).replace("T", " ")} UTC.`,
    sess.length || moved.length ? "Since then:" : "Nothing recorded on the ticket has moved since then.",
    ...sess, ...moved,
    "",
    `Your standing instructions and Lannon's playbook may have changed too. Re-read them (${MANAGER_MD}, then \`${opsBinPath()} rule list\`) and refresh with \`${opsBinPath()} brief ${key}\` before you answer anything about the ticket.`,
    "Then say in one line that you're back and the one thing that changed most, and wait for him.",
  ].join("\n");
}


/**
 * Tell the ticket's live manager a sub-task just finished, and ask it for the next one.
 * The manager owns "is the ticket done": it reads the report, checks what's left, and
 * recommends the single best next sub-task (or says the ticket is complete). If no manager
 * window is open, the crew log keeps it, and the heartbeat tells the next manager to open.
 */
function nudgeManager(key: string, what: string, subtask?: string, from?: string) {
  const ask = `[From ${from ?? "Mission Control"}${subtask ? ` · ${subtask}` : ""} · not Lannon] ${what} Read the report, refresh with \`${opsBinPath()} brief ${key}\`, then tell Lannon what finished and what you'd do next, as a conversation with numbered options (your instructions, section 4b, step 3). Name sub-tasks by what they are, not by number. If he says to start one, hand it out yourself (section 6).${subtask ? ` Also put a one-line version on his ping, for the bell: \`${opsBinPath()} ping ${key} ${subtask} --summary "<one line>" --next <SUB-TASK or none>\`.` : ""}`;
  const open = openSurfaces();
  const mgr = listTickets().flatMap((t) => t.segments).find((s) => s.role === "manager" && s.ended_at === null && s.jira_key === key && s.surface_id && open.has(s.surface_id));
  if (mgr?.surface_id && tellSeat(typeIntoPane, mgr.surface_id, ask, { kind: "ask", key: `ask:${keyOf(ask)}`, seat: seatOf({ role: "manager", key }) }, { seat: seatName(mgr.surface_id), via: "ops" }, { ring: "try" })) return;
  // Couldn't reach it from here (no manager open, or this process can't see WezTerm, as
  // inside an agent's sandboxed command): leave it for the heartbeat, which delivers it.
  const c = readCrew(key);
  c.pendingAsk = [...(c.pendingAsk ?? []), ask];
  saveCrew(c);
}


/** The V2 department tab a ticket opens in, from its Mission Control project. */
function deptOf(ticketId: string): string | null {
  const name = projectName(getTicket(ticketId))?.toLowerCase();
  return deptOfProject(name)?.id ?? null;
}
/** The worker's own session, so a ping can open how it did the work. */
function workerSession(w: Worker): { ticketId: string; segmentId: string } | undefined {
  for (const t of listTickets()) { const s = [...t.segments].reverse().find((x) => x.worker_id === w.id); if (s) return { ticketId: t.id, segmentId: s.id }; }
  return undefined;
}
const reportUrl = (dir: string) => `/api/report/${path.basename(path.dirname(dir))}/${path.basename(dir)}/index.html`;


/**
 * Close an agent's window once it has nothing left to do. Called from inside that very
 * window (an agent running `ops agent done|review`), a direct kill would end this command
 * before it prints its answer. So it's detached: a small background job waits a few
 * seconds, then closes the pane, and survives this process exiting. The heartbeat's sweep
 * (lib/crew-beat.ts) closes anything this misses.
 */
function closeAgentWindow(surface: string | null | undefined, delaySec = 6) {
  if (surface && isTmuxSurface(surface)) {
    // A tmux seat: its session ends (its WezTerm window closes with it). From inside it, later.
    if (!hasSession(tmuxNameOf(surface)!)) return;
    if (currentTmuxSurface() !== surface) { closeSurface(surface); return; }
    try {
      const child = spawn("/bin/sh", ["-c", `sleep ${delaySec}; exec "$0" -L "$1" -f /dev/null kill-session -t "=$2"`, tmuxBin()!, process.env.OPS_TMUX_LABEL || "mc", tmuxNameOf(surface)!], { detached: true, stdio: "ignore" });
      child.unref();
    } catch {}
    return;
  }
  if (!surface || !isWezSurface(surface)) return;
  const pane = surface.split(":")[1];
  if (!openSurfaces().has(surface)) return;
  const here = process.env.WEZTERM_PANE === pane;
  if (!here) { try { execFileSync("wezterm", ["cli", "kill-pane", "--pane-id", pane], { stdio: "ignore", timeout: 4000 }); } catch {} return; }
  try {
    const child = spawn("/bin/sh", ["-c", `sleep ${delaySec}; /opt/homebrew/bin/wezterm cli kill-pane --pane-id ${pane}`], { detached: true, stdio: "ignore" });
    child.unref();
  } catch {}
}


// ── the reporting chain: project managers, directors and the VP ─────────────
// A project's manager (one per Jira epic, only when Lannon opens one), a department's
// director and the VP are sessions like a manager, each on a standing "office" ticket in
// Mission Control, so windows, chat and memory work the same way.

/** Every department on the Feature Request board (listed in lib/departments.ts, or found by a
 *  title tag), read from the app once per command; the listed ones when it can't be reached. */
const DEPT_NAMES: Record<string, { name: string; project: string }> = (() => {
  const out: Record<string, { name: string; project: string }> = Object.fromEntries(DEPARTMENTS.filter((d) => d.always).map((d) => [d.id, { name: d.name, project: d.project }]));
  if (process.env.OPS_BOARD_URL === "none") return out;
  try {
    const raw = execFileSync("curl", ["-sS", "-m", "20", `${process.env.OPS_BOARD_URL || "http://localhost:3010"}/api/pm/departments`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    for (const d of (JSON.parse(raw) as { departments: { id: string; name: string; project: string }[] }).departments) out[d.id] = { name: d.name, project: d.project };
  } catch { /* the app is down */ }
  return out;
})();
const DIRECTOR_MD = path.join(import.meta.dirname, "../../agents/director.md");
const VP_MD = path.join(import.meta.dirname, "../../agents/vp.md");
const PROJECT_MANAGER_MD = path.join(import.meta.dirname, "../../agents/project-manager.md");
const MC_MANAGER_MD = path.join(import.meta.dirname, "../../agents/mc-manager.md");
/** Mission Control's own branch (v2/src/lib/depts.ts MC): its lead sits in the director slot under the VP. */
const MC_SCOPE = "mc";
/** A Mission Control project (gh#248): an epic issue on this repo, scope "gh#N", like a Jira epic's key. */
const GH_EPIC = /^gh#\d+$/i;
/** The levels above a manager that open in their own office window. */
type Lead = "pm" | "director" | "vp";
const leadMd = (level: Lead, scope = "") => (level === "vp" ? VP_MD : level === "pm" ? PROJECT_MANAGER_MD : scope === MC_SCOPE ? MC_MANAGER_MD : DIRECTOR_MD);
const leadTitle = (level: Lead, scope: string) => (level === "vp" ? "VP" : level === "pm" ? `Project manager · ${scope}` : scope === MC_SCOPE ? "Director · Mission Control" : `Director · ${DEPT_NAMES[scope]?.name ?? scope}`);
/** A role as a sentence says it ("pm" is a project manager). */
const roleWord = (role: string | null | undefined) => (role === "pm" ? "project manager" : role ?? null);

/**
 * "manager" was the task lead's old name (Lannon, 28 Oct: "the Managers to be task leads").
 * The old spellings keep working (open sessions were briefed with them) and print this once
 * per process. They go once no open session says manager.
 */
let warnedOldName = false;
function oldName(was: string, now: string) {
  if (warnedOldName) return;
  warnedOldName = true;
  console.error(`ops: "${was}" is the old name for "${now}": it still works, and goes once no open session says manager.`);
}

/** The role of the session running this command, from the launch env (task lead/pm/director/vp). */
function currentSessionRole(): string | null {
  return process.env.OPS_ROLE || null;
}

/**
 * Where a lead (VP, director) or a manager opens: this repo's checkout, which Claude already
 * trusts, not $HOME. Started in $HOME, Claude stopped at "Is this a project you trust?" and
 * waited for a keypress nobody gave; the app saw no live session and opened another window
 * each time (three frozen EntApps directors, 2026-10-26). The brief is passed on the command
 * line, so the folder only has to be one Claude will run in.
 */
function leadHome(): string {
  return path.resolve(import.meta.dirname, "../..");
}

/**
 * A session on one of Mission Control's GitHub issues, started from its leaf on the flow map.
 * The ticket is the issue's (alias gh#N, the same join key `ops pull` writes), made here the
 * first time. The session runs in the issue's own worktree, ~/repos/<repo>-<N> on a branch
 * of its own made from origin/main, so several issues are worked at once without sharing a
 * branch. The SessionStart hook binds it to the ticket, as for any launched session.
 */
type GhIssue = { number: number; title: string; body: string; url: string; labels: { name: string }[]; state: string };
function readIssue(n: number): GhIssue {
  const raw = (() => { try { return execFileSync("gh", ["issue", "view", String(n), "--json", "number,title,body,url,labels,state"], { cwd: leadHome(), encoding: "utf8", timeout: 30_000 }); } catch { return die(`gh couldn't read issue #${n} here (run gh auth login?)`); } })();
  return JSON.parse(raw) as GhIssue;
}
/** The issue's own worktree, named the way bind.ts finds it again (a trailing issue number). */
const issueWorktreePath = (n: number) => path.join(process.env.HOME!, "repos", `${path.basename(leadHome())}-${String(n).padStart(3, "0")}`);
/** The segment a tmux seat runs as, from its surface (tmux:mc-<ticket>-<segment>), so the app can open its terminal. */
const segmentOfSurface = (surface: string | null) => surface?.match(/-(s_[a-z0-9]+)$/)?.[1] ?? null;

/**
 * Plan first (gh#220): with --plan, or for a big issue (a "Build in pieces" heading, the plan label)
 * that has no worktree and no open session yet, or one already on a plan being drawn, the issue's
 * Planner opens instead of a session: nothing is built until Lannon approves its plan. --no-plan
 * always launches as today. A big issue already under way launches as today, and says so.
 */
function launchIssue(n: number, dry: boolean, o: { plan?: boolean } = {}) {
  const repo = leadHome();
  const is = readIssue(n);
  if (is.state !== "OPEN") die(`#${n} is ${is.state.toLowerCase()}`);
  const proj = listProjects().find((p) => p.repo && fs.existsSync(p.repo) && repoSlug(p.repo) === repoSlug(repo)) ?? null;
  const alias = `gh#${n}`;
  let t = listTickets().find((x) => x.status === "open" && x.aliases.some((y) => y.toLowerCase() === alias) && (x.context.resources.includes(is.url) || (!!proj && x.project_id === proj.id)));
  if (!t && !dry) t = createTicket({ title: is.title, situation: `GitHub issue #${n} on Mission Control itself, started from its leaf on the flow map.`, project: proj?.id, aliases: [alias], source: "github", resources: [is.url] });
  const worktree = issueWorktreePath(n);
  if (o.plan !== false) {
    const key = planKeyOf(alias), c = readCrew(key);
    // Approved (gh#221): its steps run one at a time, each its own Builder; launching brings the one at work back.
    if (plan.onPlan(c) && readPlanFile(key)?.status === "approved") {
      if (dry) return out({ ok: true, dry: true, issue: n, ticket_id: t?.id ?? null, key, would: "start the next step, or open the Builder of the one at work" });
      return out({ ok: true, issue: n, ticket_id: t!.id, key, ...scheduleIssue(t!, n, { rewake: true }) });
    }
    const drawing = plan.onPlan(c) && readPlanFile(key)?.status !== "approved";
    const big = bigIssue(is.body, is.labels.map((l) => l.name));
    const started = () => fs.existsSync(worktree) || (!!t && runningSegments(t).some((x) => isPaneSurface(x.surface_id) && openSurfaces().has(x.surface_id)));
    if (o.plan === true || drawing || (big && !started())) return launchPlanner(is, t, dry, o.plan === true ? `Lannon launched #${n} with Plan first` : drawing ? `#${n} is on a plan` : `#${n} is big: it plans first`);
    if (big) console.error(`ops: #${n} is big but already under way, so it launches as today: ops launch gh#${n} --plan to plan it first`);
  }
  const branch = `issue/${n}-${is.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}`;
  // The issue's step contract, the same two headings a Jira sub-task carries (#80): the session works to it.
  const contract = parseContract(is.body, `#${n}`, now());
  const criteria = contract.noCriteria
    ? ["", `#${n} has no "Acceptance criteria" heading: before building, propose the criteria (each one a command and the result expected) and ask Lannon to add them.`]
    : ["", `Its acceptance criteria and do-not-touch, as Mission Control read them (the project manager reviews the PR against each, pass, fail or n/a):`, ...listCriteria(contract.criteria), "When you stop, say for each one what shows it met."];
  const brief = [
    `You're starting a session from Mission Control on its own GitHub issue #${n}: "${is.title}".`,
    "", is.url, "", "The issue:", (is.body || "(no description)").trim().slice(0, 4000), ...criteria,
    "", `This worktree (${worktree}) and its branch (${branch}) are this issue's alone; other issues run in their own at the same time.`,
    "Never git commit unless Lannon says so: he reviews every diff in GitHub Desktop first.",
    "", "Start by saying in two lines what you understand the issue needs, then ask whether to begin.",
  ].join("\n");
  const file = path.join(OPS_HOME, "briefs", `${t?.id ?? "new"}-${Date.now()}.md`);
  const env = launchEnv(t?.id ?? "");
  const title = `${t?.id ?? ""} · #${n} · starting…`;
  // A new worktree gets its own packages before Claude starts: with none, a builder linked the
  // main checkout's node_modules from outside the worktree, and removing that link later raised
  // a permission prompt that froze #84's builder for two hours (gh#87).
  const install = fs.existsSync(worktree) ? needsInstall(worktree) : fs.existsSync(path.join(repo, "package-lock.json"));
  const npm = install ? `echo "Mission Control · installing this worktree's own packages (npm ci)…"; npm ci --no-audit --no-fund || echo "npm ci failed; carrying on without it"; ` : "";
  const script = `printf '\\033]0;${title}\\007'; echo "Mission Control · starting #${n}, loading context…"; cd ${sh(worktree)} && { ${npm}${envVars(env)} claude "$(cat ${sh(file)})"; }; exec $SHELL -l`;
  if (dry) return out({ ok: true, dry: true, issue: n, ticket_id: t?.id ?? null, cwd: worktree, branch, brief, env, npm_ci: install, command: script, criteria: contract.criteria });
  if (contract.noCriteria) console.error(`ops: warning: #${n} has no "Acceptance criteria" heading in its body`);
  if (!fs.existsSync(worktree)) {
    try { execFileSync("git", ["fetch", "--quiet", "origin", "main"], { cwd: repo, timeout: 60_000 }); } catch { /* offline: from local main */ }
    const base = (() => { try { execFileSync("git", ["rev-parse", "--verify", "--quiet", "origin/main"], { cwd: repo }); return "origin/main"; } catch { return "main"; } })();
    const has = (() => { try { execFileSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: repo }); return true; } catch { return false; } })();
    execFileSync("git", has ? ["worktree", "add", worktree, branch] : ["worktree", "add", "-b", branch, worktree, base], { cwd: repo, stdio: "ignore" });
  }
  const panes = openSurfaces();
  const run = runningSegments(t!).find((x) => isPaneSurface(x.surface_id) && panes.has(x.surface_id));
  if (run) { focusPane(run.surface_id!); return out({ ok: true, issue: n, ticket_id: t!.id, segment: run.id, cwd: run.cwd, focused: run.surface_id, already_open: true }); }
  // The worktree exists now: a link where its node_modules should be goes (the link only, by ops,
  // so no session is ever asked), and the window installs a folder of its own.
  if (install && fs.lstatSync(path.join(worktree, "node_modules"), { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(path.join(worktree, "node_modules"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, brief);
  const front = frontApp();
  const r = openTerminal(t!.id, worktree, script, title);
  if (front && r.pane) refocus(front); // only a WezTerm window comes forward
  out({ ok: true, issue: n, ticket_id: t!.id, segment: r.segment ?? null, cwd: worktree, branch, surface: r.surface, pane_id: r.pane, brief_file: file, background: !!front, npm_ci: install });
}

/** The issue's Planner (gh#220): plan.start, in its read-only worktree; no Builder worktree is made. */
function launchPlanner(is: GhIssue, t: Ticket | undefined, dry: boolean, because: string) {
  const n = is.number, key = `gh#${n}`;
  if (dry) return out({ ok: true, dry: true, issue: n, ticket_id: t?.id ?? null, key, planner: true, cwd: issuePlannerPath(n), because, brief: issuePlannerBrief(t, is, issuePlannerPath(n)) });
  const c = readCrew(key);
  const r = (() => { try { return plan.start(c, { lead: false, because }, planIo(t!, key, c)); } catch (e) { if (e instanceof plan.Refused) die(e.message); throw e; } })();
  saveCrew(c);
  out({ ok: true, issue: n, ticket_id: t!.id, key, planner: true, cwd: c.plan!.planner!.worktree, plan: r.plan.status, surface: r.surface, segment: segmentOfSurface(r.surface), note: `#${n}'s Planner is reading. Its plan shows on the map and in Needs you once it proposes it; nothing is built until you approve.` });
}

/** The office ticket a project manager, a director or the VP lives on; made the first time it's needed. */
function officeTicket(level: Lead, scope: string): Ticket {
  const alias = level === "vp" ? "chain:vp" : `chain:${level}:${scope}`;
  const found = listTickets().find((x) => x.aliases.includes(alias));
  if (found) return found;
  const dept = level === "director" ? scope : level === "pm" ? epicDept(scope) : null;
  const title = level === "vp" ? "VP · every department" : leadTitle(level, scope);
  const whose = level === "vp" ? "VP's" : level === "pm" ? `${scope} project manager's` : scope === MC_SCOPE ? "Mission Control director's" : `${DEPT_NAMES[scope]?.name} director's`;
  const project = scope === MC_SCOPE || dept === MC_SCOPE ? listProjects().find((p) => p.repo && fs.existsSync(p.repo) && repoSlug(p.repo) === repoSlug(leadHome()))?.id : dept ? DEPT_NAMES[dept]?.project : undefined;
  return createTicket({ title, situation: `The ${whose} office: its sessions, chat and memory live here.`, project, aliases: [alias] });
}

/** A department's board as the tracker serves it: its tickets and its projects (epics), each
 *  ticket with the epic Jira links it to (Epic Link, the field the Gantt groups by). Read once
 *  per command. Empty when the app on :3010 can't be reached. */
type BoardRow = { key: string; title: string; status: string; statusCategory: string; owner: string; epic: string; isEpic: boolean; planStart: string; planEnd: string; blockedBy: string[] };
const boardCache = new Map<string, BoardRow[]>();
const BOARD_URL = process.env.OPS_BOARD_URL || "http://localhost:3010"; // the app's tracker; tests point it at a closed port
/** Where a doc opens in the app: OPS_DOCS_URL when the docs are served elsewhere (a test build on another port), else the app. */
const DOCS_URL = process.env.OPS_DOCS_URL || BOARD_URL;
/**
 * The running doc a seat adds to (#125): a project's own when its epic has one, else its
 * department's. A line for its brief, naming the doc and the one command, or null when the
 * scope has no running doc.
 */
function docLine(dept: string | null, epic?: string | null): string | null {
  if (!dept) return null;
  const run = listDocs(dept).filter((d) => d.status === "running");
  const d = (epic ? run.find((r) => r.project?.toLowerCase() === epic.toLowerCase()) : undefined) ?? run.find((r) => lineOf(r) === dept && !r.project);
  if (!d) return null;
  const flag = lineOf(d) === dept ? "" : ` --doc ${lineOf(d)}`;
  return `Your running doc is "${d.title}" (${DOCS_URL}/docs/${d.dept}/${d.id}). When Lannon asks for an HTML report, a digest, a plan or a write-up, build it as you would, then add it there with \`${opsBinPath()} doc append ${dept}${flag} --chapter <stand|decisions|changes|notes|open> --title "…" --html <file>\` and reply with the link it prints. A new stand-alone file only when he says "new doc".`;
}
const toRow = (t: BoardRow): BoardRow => ({ key: t.key, title: t.title, status: t.status, statusCategory: t.statusCategory, owner: t.owner ?? "", epic: t.epic ?? "", isEpic: !!t.isEpic, blockedBy: t.blockedBy ?? [], planStart: t.planStart ?? "", planEnd: t.planEnd ?? "" });
const rowsOfBoard = (raw: string) => { const b = JSON.parse(raw) as { tasks: BoardRow[]; epics?: BoardRow[] }; return [...b.tasks, ...(b.epics ?? []).filter((e) => !b.tasks.some((t) => t.key === e.key))].map(toRow); };
/** A board from the heartbeat's cache (gh#320), when it's fresh and from this app. */
function cachedBoard(dept: string): boolean {
  const rows = readBoardCache<BoardRow>(dept, BOARD_URL);
  if (rows) boardCache.set(dept, rows.map(toRow));
  return !!rows;
}
function boardRows(dept: string): BoardRow[] {
  if (!boardCache.has(dept) && !cachedBoard(dept)) {
    try { boardCache.set(dept, rowsOfBoard(execFileSync("curl", ["-sS", "-m", "60", `${BOARD_URL}/api/pm/${dept}/board`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))); } catch { boardCache.set(dept, []); }
  }
  return boardCache.get(dept)!;
}
/** The board row for a key and its department (gh#320): cached boards first, the rest read at once, done as
 *  soon as the first department (in board order, as deptOfKey) that has it and every one before it have answered. */
async function boardRowOf(key: string): Promise<{ row: (BoardRow & { dept: string }) | null; answered: number }> {
  const depts = Object.keys(DEPT_NAMES);
  for (const d of depts) if (!boardCache.has(d)) cachedBoard(d);
  const stop = new AbortController();
  const found = () => { const i = depts.findIndex((d) => !boardCache.has(d) || boardCache.get(d)!.some((r) => r.key === key)); return i < 0 ? null : boardCache.has(depts[i]) ? depts[i] : undefined; };
  const reads = depts.filter((d) => !boardCache.has(d)).map((d) => new Promise<void>((done) => {
    execFile("curl", ["-sS", "-m", "60", `${BOARD_URL}/api/pm/${d}/board`], { encoding: "utf8", maxBuffer: 64 << 20, signal: stop.signal }, (e, out) => {
      if (!stop.signal.aborted) { try { boardCache.set(d, e ? [] : rowsOfBoard(out)); } catch { boardCache.set(d, []); } }
      done();
    });
  }));
  let dept = found();
  if (dept === undefined) await new Promise<void>((done) => { for (const r of reads) void r.then(() => { if (found() !== undefined) done(); }); });
  stop.abort();
  dept = found();
  const answered = depts.filter((d) => boardCache.get(d)?.length).length;
  const rows = dept ? boardCache.get(dept)!.filter((r) => r.key === key) : [];
  const row = rows.find((r) => !r.isEpic) ?? rows[0];
  return { row: row && dept ? { ...row, dept } : null, answered };
}
const allRows = () => Object.keys(DEPT_NAMES).flatMap((d) => boardRows(d).map((r) => ({ ...r, dept: d })));
/** A ticket's project: the epic Jira links it to, or null. */
function epicOf(key: string): string | null { return allRows().find((r) => r.key === key && !r.isEpic)?.epic || null; }
/** The department whose board holds a ticket, or null. */
function deptOfKey(key: string): string | null { return allRows().find((r) => r.key === key)?.dept ?? null; }
/** The epic itself, as its department's board knows it. */
function epicRow(epic: string) { return allRows().find((r) => r.key === epic && r.isEpic) ?? null; }
/** A project's tickets, in the board's order. */
function epicTickets(epic: string) { return allRows().filter((r) => r.epic === epic && !r.isEpic); }
/** The department a project belongs to: the board that knows it (Legal, until another department has epics). */
function epicDept(epic: string): string { return GH_EPIC.test(epic) ? MC_SCOPE : epicRow(epic)?.dept ?? epicTickets(epic)[0]?.dept ?? "legal"; }
/** Whether some board knows the epic. True when no board can be reached: the key is trusted then. */
function knownEpic(epic: string): boolean { return !allRows().length || !!epicRow(epic) || epicTickets(epic).length > 0; }
/** The scopes (departments, epics) whose project manager or director has a live window right now. */
function liveChainScopes(role: "pm" | "director"): Set<string> {
  const panes = openSurfaces();
  return new Set(listTickets().flatMap((t) => t.segments.filter((g) => g.role === role && g.chain_scope && g.ended_at === null && isPaneSurface(g.surface_id) && panes.has(g.surface_id)).map((g) => g.chain_scope!)));
}

/** What a project manager, a director or the VP reads: every report below it, then its own last one. */
function chainPicture(level: Lead, scope: string): string {
  const L: string[] = [`As of ${new Date().toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`, ""];
  const span = (r: { planStart: string; planEnd: string } | null) => (r && (r.planStart || r.planEnd) ? ` · ${r.planStart || "?"} → ${r.planEnd || "?"}` : "");
  if (level === "director" && scope === MC_SCOPE) {
    L.push(...mcPicture());
    return L.join("\n");
  }
  if (level === "director") {
    const rows = boardRows(scope).filter((r) => !r.isEpic);
    L.push(`## ${DEPT_NAMES[scope]?.name ?? scope}: ${rows.length} tickets on its Gantt`, "");
    if (!rows.length) L.push("(No tickets found: Mission Control's board on :3010 may be down. Try `ops chain` again in a minute.)");
    // By project: the project manager's report first (when it has a session it stands for its
    // tickets), then each ticket's own; tickets with no project last.
    const live = liveChainScopes("pm");
    const epics = [...new Set(rows.map((r) => r.epic).filter(Boolean))];
    for (const e of epics) {
      const er = epicRow(e);
      L.push(`### Project ${e}${er ? ` · ${er.title}` : ""}${span(er)}${live.has(e) ? " · project manager live" : " · no project manager open"}`);
      L.push(renderReport(readReport("pm", e), "  Its project manager"));
      for (const r of rows.filter((x) => x.epic === e)) L.push(renderReport(readReport("manager", r.key), `  ${r.key}`));
      L.push("");
    }
    const loose = rows.filter((r) => !r.epic);
    if (loose.length && epics.length) L.push("### No project");
    for (const r of loose) L.push(renderReport(readReport("manager", r.key), r.key));
    L.push("", renderReport(readReport("director", scope), "Your last report"));
  } else if (level === "pm" && GH_EPIC.test(scope)) {
    L.push(...ghEpicPicture(scope), "", renderReport(readReport("pm", scope), "Your last report"));
  } else if (level === "pm") {
    const er = epicRow(scope), rows = epicTickets(scope);
    L.push(`## ${scope}${er ? ` · ${er.title}` : ""}: ${rows.length} ticket${rows.length === 1 ? "" : "s"} in the project${span(er)}`, "");
    if (!rows.length) L.push("(No tickets found: either the epic has none linked in Jira yet, or Mission Control's board on :3010 is down. Try `ops chain pm` again in a minute.)");
    // In the project's order: Jira's Blocks links between its tickets, else planned dates.
    const ord = orderOf(rows.map((r) => ({ key: r.key, blockedBy: r.blockedBy, planStart: r.planStart || null, planEnd: r.planEnd || null, done: r.statusCategory === "done" })));
    L.push(ord.by === "links" ? "Order: from the tickets' Blocks links in Jira." : "Order: by planned date only; no Blocks links between these tickets in Jira yet (propose them to Lannon, then `ops jira order`).", "");
    if (ord.loops.length) L.push(`⚠ These links go in a circle, fix them in Jira: ${ord.loops.join(", ")}`, "");
    const stepOf = (k: string) => ord.steps.get(k);
    for (const r of [...rows].sort((x, y) => (stepOf(x.key)?.step ?? 99) - (stepOf(y.key)?.step ?? 99))) {
      const st = stepOf(r.key);
      const where = st ? `Step ${st.step}${st.waitsOn.length ? ` (after ${st.waitsOn.join(", ")})` : ord.by === "links" ? " (can start now)" : ""} · ` : r.statusCategory === "done" ? "Done · " : "";
      L.push(renderReport(readReport("manager", r.key), `${where}${r.key} · ${r.title} · ${r.status}${r.owner ? ` · ${r.owner}` : ""}${r.planEnd ? ` · due ${r.planEnd}` : ""}`));
    }
    L.push("", renderReport(readReport("pm", scope), "Your last report"));
    // The plans on either side of this one (gh#259): the other PMs' current steps, and who holds the hot files.
    const peers = livePeers(leadHome());
    L.push("", "## The other project managers' plans (`ops roadmap all`)", "", ...peersText(peers.plans, peers.holds, peers.waits, scope));
  } else {
    // Only the branches Lannon is showing (lib/branches.ts); the hidden ones are named so the VP doesn't guess.
    const hidden = hiddenBranches();
    for (const d of shownBranches(Object.keys(DEPT_NAMES), hidden)) L.push(renderReport(readReport("director", d), `Director · ${DEPT_NAMES[d].name}`), "");
    const off = hidden.filter((d) => DEPT_NAMES[d]);
    if (off.length) L.push(`(Hidden by Lannon today, leave out of your report: ${off.map((d) => DEPT_NAMES[d].name).join(", ")}.)`, "");
    L.push(renderReport(readReport("vp", "all"), "Your last report"));
  }
  return L.join("\n");
}

/**
 * Mission Control's backlog as its project manager reads it: every open GitHub issue on this
 * repo, and for each the session that worked on it (live or not, and its last journal line)
 * and the worktree it runs in. Facts from gh and ~/.ops only.
 */
function mcPicture(): string[] {
  const repo = leadHome();
  const raw = (() => { try { return execFileSync("gh", ["issue", "list", "--state", "open", "--limit", "100", "--json", "number,title,labels,assignees,url,parent"], { cwd: repo, encoding: "utf8", timeout: 30_000 }); } catch { return null; } })();
  if (!raw) return ["(gh couldn't list this repo's issues: offline, or run gh auth login.)"];
  const issues = (JSON.parse(raw) as GhRow[]).sort((a, b) => a.number - b.number);
  const L = [`## Mission Control: ${issues.length} open issue${issues.length === 1 ? "" : "s"} on ${repoSlug(repo)}`, ""];
  // A sub-issue reports through its epic's project manager while that PM is live, else to you (reportsTo, as for Jira).
  const live = liveChainScopes("pm");
  const lines = issueLines(repo);
  for (const i of issues) L.push(...lines(i, i.parent && live.has(`gh#${i.parent.number}`) ? `reports through gh#${i.parent.number}'s project manager (live)` : i.parent ? `in gh#${i.parent.number}` : ""));
  return L;
}

type GhRow = { number: number; title: string; url: string; labels?: { name: string }[]; assignees?: { login: string }[]; parent?: { number: number } | null; state?: string };
/** One issue's lines in a picture: its title, the session on it (live or not) and its PR, and its last journal line. */
function issueLines(repo: string) {
  const panes = openSurfaces();
  const prs = (() => { try { return JSON.parse(execFileSync("gh", ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,title,headRefName,url"], { cwd: repo, encoding: "utf8", timeout: 30_000 })) as { number: number; title: string; headRefName: string }[]; } catch { return []; } })();
  return (i: GhRow, note = ""): string[] => {
    const t = listTickets().find((x) => x.status === "open" && x.aliases.some((a) => a.toLowerCase() === `gh#${i.number}`) && (x.context.resources.includes(i.url) || x.context.resources.length === 0));
    const segs = (t?.segments ?? []).filter((g) => !g.role).sort((a, b) => b.started_at.localeCompare(a.started_at));
    const live = segs.find((g) => g.ended_at === null && isPaneSurface(g.surface_id) && panes.has(g.surface_id));
    const pr = prs.find((p) => new RegExp(`(^|[^0-9])${i.number}([^0-9]|$)`).test(p.headRefName));
    const labels = (i.labels ?? []).map((l) => l.name).join(", ");
    const L = [`- #${i.number} ${i.title}${labels ? ` [${labels}]` : ""}${i.assignees?.[0] ? ` · ${i.assignees[0].login}` : ""}${note ? ` · ${note}` : ""}`,
      `  ${live ? `session live (${live.id}) in ${live.cwd}` : segs.length ? `${segs.length} session${segs.length === 1 ? "" : "s"}, none open; last ${segs[0].started_at.slice(0, 10)}` : "no session yet"}${pr ? ` · PR #${pr.number} open (${pr.headRefName})` : ""}`];
    const j = t?.journal.at(-1);
    if (j) L.push(`  last: ${j.ts.slice(0, 10)} ${j.headline}`);
    return L;
  };
}

/** A Mission Control epic from GitHub: the issue, its body and every sub-issue, open and closed. Null when gh can't read it. */
function ghEpic(scope: string): { number: number; title: string; body: string; url: string; state: string; subs: GhRow[] } | null {
  const n = Number(scope.slice(3)), [owner, name] = repoSlug(leadHome()).split("/");
  const q = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){number title body url state subIssues(first:100){nodes{number title url state labels(first:5){nodes{name}} assignees(first:1){nodes{login}}}}}}}`;
  try {
    const raw = execFileSync("gh", ["api", "graphql", "-f", `query=${q}`, "-f", `o=${owner}`, "-f", `r=${name}`, "-F", `n=${n}`], { encoding: "utf8", timeout: 30_000 });
    const i = JSON.parse(raw).data?.repository?.issue;
    if (!i) return null;
    const subs = (i.subIssues.nodes as { number: number; title: string; url: string; state: string; labels: { nodes: { name: string }[] }; assignees: { nodes: { login: string }[] } }[])
      .map((x) => ({ number: x.number, title: x.title, url: x.url, state: x.state, labels: x.labels.nodes, assignees: x.assignees.nodes })).sort((a, b) => a.number - b.number);
    return { number: i.number, title: i.title, body: i.body ?? "", url: i.url, state: i.state, subs };
  } catch { return null; }
}

/** What a Mission Control epic's project manager reads: the epic on GitHub, then each sub-issue and the session on it. */
function ghEpicPicture(scope: string): string[] {
  const e = ghEpic(scope);
  if (!e) return [`(gh couldn't read ${scope}: offline, or run gh auth login.)`];
  const open = e.subs.filter((x) => x.state === "OPEN"), closed = e.subs.filter((x) => x.state !== "OPEN");
  const lines = issueLines(leadHome());
  return [`## ${scope} · ${e.title}: ${e.subs.length} sub-issue${e.subs.length === 1 ? "" : "s"}, ${closed.length} closed, ${open.length} open`, e.url, "",
    "### The epic, as written on GitHub", "", e.body.trim().slice(0, 6000) || "(no description)", "",
    `### Its open sub-issues (each is a task lead on the map; the session on it is that task lead's Builder)`, "",
    ...(open.length ? open.flatMap((i) => lines(i)) : ["(none open)"]),
    ...(closed.length ? ["", "### Closed", "", ...closed.map((i) => `- #${i.number} ${i.title}`)] : [])];
}

function chainBrief(level: Lead, scope: string): string {
  const ops = opsBinPath();
  if (level === "director" && scope === MC_SCOPE) {
    const standing = fs.readFileSync(MC_MANAGER_MD, "utf8").replaceAll("{ops}", ops);
    const rules = renderPlaybook(null);
    return ["You're Mission Control's project manager, opened from its branch on the flow map. Your standing instructions follow.", "", standing.trim(), "", "---", "",
      rules || "Lannon's playbook has no rules for this scope yet.", "", INBOX_LINE(), "", "The backlog now:", "", chainPicture(level, scope),
      "", "Start with three lines: where the backlog stands, what needs Lannon today, and the one issue you'd do next. Then wait for him."].join("\n");
  }
  const dept = level === "director" ? scope : level === "pm" ? epicDept(scope) : null;
  const standing = fs.readFileSync(leadMd(level, scope), "utf8").replaceAll("{ops}", ops).replaceAll("{dept}", dept ?? "").replaceAll("{epic}", scope);
  const rules = renderPlaybook(dept ? DEPT_NAMES[dept]?.project ?? null : null);
  const epic = level === "pm" ? epicRow(scope) : null;
  return [
    level === "vp" ? "You're the VP, opened from Mission Control. Your standing instructions follow."
      : level === "pm" && dept === MC_SCOPE ? `You're the project manager of ${scope} (${ghEpic(scope)?.title ?? "a GitHub epic"}), a Mission Control project: an epic issue on GitHub, its sub-issues its tickets (not Jira; read them with gh). Opened from Mission Control. Your standing instructions follow; every project manager has the same ones.`
      : level === "pm" ? `You're the project manager of ${scope}${epic ? ` (${epic.title})` : ""}, a ${DEPT_NAMES[dept!]?.name ?? dept} project, opened from Mission Control. Your standing instructions follow; every project manager has the same ones.`
      : `You're the director of ${DEPT_NAMES[scope]?.name}, opened from Mission Control. Your standing instructions follow; every director has the same ones.`,
    "", standing.trim(), "", "---", "",
    rules || "Lannon's playbook has no rules for this scope yet.",
    "", INBOX_LINE(),
    ...(level === "vp" ? [] : ((l) => (l ? ["", l] : []))(docLine(dept, level === "pm" ? scope : null))),
    "", level === "vp" ? "Every department now:" : level === "pm" ? "Your project now:" : "Your department now:", "",
    chainPicture(level, scope),
    "", "Start with three lines: where things stand, what needs Lannon today, and the one thing you'd do next. Then wait for him.",
  ].join("\n");
}

/** Open (or bring forward) a lead's window: the VP, a department's director or a project's manager. */
function openLead(level: Lead, scope: string, dry: boolean) {
  if (level === "pm" && GH_EPIC.test(scope)) { const e = ghEpic(scope) ?? die(`gh couldn't read ${scope} (offline, or run gh auth login)`); if (!e.subs.length) die(`${scope} has no sub-issues: a Mission Control project is an epic issue with sub-issues`); }
  else if (level === "pm" && !knownEpic(scope)) die(`${scope} isn't a project any department's board knows (a project is a Jira epic the Gantt shows)`);
  const t = officeTicket(level, scope);
  const panes = openSurfaces();
  const run = runningSegments(t).find((x) => x.role === level && isPaneSurface(x.surface_id) && panes.has(x.surface_id));
  if (run) return out({ ok: true, ticket_id: t.id, segment: run.id, already_open: true });
  const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, chainBrief(level, scope));
  const home = leadHome();
  const env = envVars(launchEnv(t.id, { OPS_ROLE: level, OPS_CHAIN_SCOPE: scope }));
  const title = leadTitle(level, scope);
  const script = `printf '\\033]0;${title}\\007'; echo "Mission Control · opening the ${title}…"; cd ${JSON.stringify(home)} && ${env} claude "$(cat ${JSON.stringify(file)})"; exec $SHELL -l`;
  if (dry) return out({ ok: true, dry: true, ticket_id: t.id, level, scope, brief_file: file, command: script });
  const front = frontApp();
  const r = openTerminal(t.id, home, script, title);
  if (front && r.pane) refocus(front); // only a WezTerm window comes forward
  return out({ ok: true, ticket_id: t.id, segment: r.segment ?? null, surface: r.surface, pane_id: r.pane, level, scope });
}

// ── the crew: worker and reviewer agents ────────────────────────────────────
// A worker is a launched window like any other, with three differences: it works in its
// own worktree on its own branch, its first message tells it to work on its own and report
// back through `ops agent`, and everything it does goes in the ticket's crew log.

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

function opsBinPath() { return path.join(import.meta.dirname, "../../bin/ops"); }

/**
 * The env every launched window starts Claude with, for the SessionStart hook (ops bind).
 * Role, scope and seat are always set, empty unless asked: a window opened from a lead's own
 * terminal otherwise inherits the lead's and binds as a second one (a worker as a second
 * manager, 2026-10-20; two gh# issue sessions as directors of mc, 2026-11-10, gh#87).
 */
function launchEnv(ticketId: string, env: Record<string, string> = {}): Record<string, string> {
  return { OPS_BIN: opsBinPath(), OPS_LAUNCH_TICKET: ticketId, OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_WORKER: "", OPS_SEAT: "", OPS_RESUMED_FROM: "", ...env };
}
const envVars = (env: Record<string, string>) => Object.entries(env).map(([k, v]) => `${k}=${sh(v)}`).join(" ");

/** A checkout with a lockfile and no node_modules folder of its own (none, or a link to another's). */
function needsInstall(dir: string): boolean {
  if (!fs.existsSync(path.join(dir, "package-lock.json"))) return false;
  const nm = fs.lstatSync(path.join(dir, "node_modules"), { throwIfNoEntry: false });
  return !nm || !nm.isDirectory();
}

/**
 * Start a seat's terminal running `script` (gh#152). With tmux on, the seat's own tmux session,
 * named mc-<ticket>-<segment> for the segment `ops bind` will open in it (OPS_SEGMENT_ID), seen in
 * the app's terminal pane; a WezTerm window attached to it only when `window` is true (gh#164:
 * "id rather it open in the app only"; `ops open` attaches one later). Closing that window only
 * detaches. With tmux off (OPS_TMUX=0, or not installed), a WezTerm window, as before. Returns the
 * surface Mission Control talks to, the segment it will be (tmux only) and the WezTerm pane, when one opened.
 */
function openTerminal(ticketId: string, cwd: string, script: string, title: string, o: { window?: boolean } = {}): { surface: string; pane: string | null; segment?: string } {
  if (!tmuxOn()) {
    const pane = execFileSync("wezterm", ["cli", "spawn", "--new-window", "--cwd", cwd, "--", "zsh", "-lic", script], { encoding: "utf8" }).trim();
    return { surface: `wezterm:${pane}`, pane };
  }
  const segment = newId("s_");
  const name = sessionName(ticketId, segment);
  startSession({ name, cwd, ticket: ticketId, segment, title: title.replace(/ · (starting|resuming)…$/, ""), command: ["zsh", "-lic", script], env: { OPS_SEGMENT_ID: segment, OPS_TMUX_SESSION: name } });
  return { surface: tmuxSurface(name), segment, pane: o.window === true ? openViewer(name, cwd) : null };
}

/** A builder's or reviewer's Claude flags: the commands it can never run (loop.SEAT_DENY), last, since the flag takes every word after it. */
const seatDeny = () => ` --disallowedTools ${loop.SEAT_DENY.map(sh).join(" ")}`;

/** The command a builder or reviewer window runs: Claude with its brief, or its own conversation again, behind the seat's denies. */
function seatScript(cwd: string, title: string, env: Record<string, string>, start: { brief: string } | { session: string }): string {
  const what = "brief" in start ? `"$(cat ${sh(start.brief)})"` : `--resume ${sh(start.session)}`;
  return `printf '\\033]0;${title.replace(/'/g, "")}\\007'; cd ${sh(cwd)} && ${envVars(env)} claude ${what}${seatDeny()}; exec $SHELL -l`;
}

/** Open a badged window running Claude with a first message; returns its surface. Every caller is a builder or reviewer seat. */
function spawnClaude(t: Ticket, cwd: string, firstMessage: string, title: string, env: Record<string, string>): string {
  const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, firstMessage);
  return openTerminal(t.id, cwd, seatScript(cwd, title, launchEnv(t.id, env), { brief: file }), title).surface;
}

/**
 * Reopens a seat's own Claude conversation (claude --resume <session>) in a new window, the
 * way `ops resume` does for a session: same cwd, same env, so the SessionStart hook binds it
 * to the same seat. Null when that conversation has no transcript any more.
 */
function resumeClaude(t: Ticket, cwd: string, session: string, title: string, env: Record<string, string>): string | null {
  if (!findTranscript(session)) return null;
  return openTerminal(t.id, cwd, seatScript(cwd, title, launchEnv(t.id, env), { session }), title).surface;
}

/** The window a surface is, in words, for a receipt: its seat's name, else its pane. */
function seatName(surface: string): string {
  for (const t of listTickets()) for (const g of t.segments) if (g.surface_id === surface && g.ended_at === null) {
    const key = g.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x));
    if (g.role === "manager" && key) return `${key} task lead`;
    if (g.role === "pm") return `${g.chain_scope} project manager`;
    if (g.role === "director") return `${DEPT_NAMES[g.chain_scope ?? ""]?.name ?? g.chain_scope} director`;
    if (g.role === "vp") return "VP";
    if (g.worker_id && key) return readCrew(key).workers.find((w) => w.id === g.worker_id)?.name ?? `an agent on ${key}`;
    return `${key ?? t.id} session`;
  }
  return surface;
}
/** Type into a window with a receipt (undelivered.ts deliver): true only when it went. */
const typeInto = (surface: string, text: string, via = "ops") => went(deliver(typeIntoPane, surface, text, { seat: seatName(surface), via }));
/** What a failed typeInto means, for the one who ran the command. */
/** `ops agent ask`'s flags as a question (ask.ts), or the one-line reason it's refused. */
function askOf(a: Args, question: string, from: string, usage: string): Ask {
  if (!question.trim()) die(`usage: ${usage} "<question>" --options "<a> | <b>" --recommend <letter> --because "<one line>" --default <letter> [--by 2h|3:40pm] [--must-ask]`);
  const q = parseAsk({ question, options: str(a.options), recommend: str(a.recommend), because: str(a.because), default: str(a.default), by: str(a.by), mustAsk: a["must-ask"] === true, changes: str(a.changes), from }, newId("q_"), now());
  return typeof q === "string" ? die(q) : q;
}
/** What the seat is told once its question is in: when the default applies, or that it waits. */
const askNote = (q: Ask) => q.mustAsk ? "Lannon sees this on Needs you, with your options. It's a must-ask: wait here for his answer, however long." : `Lannon sees this on Needs you, with your options. If he hasn't answered by ${q.by!.slice(0, 16).replace("T", " ")} UTC, you'll be told to go with ${optionLabel(q, q.default!)}. Wait for his answer, or that, in this window.`;

/** How a seat asks Lannon, the same in every brief (Trailboss TP-4/5/6, gh#171). */
function askLines(me: string, ref: string, key: string): string[] {
  return [
    "Asking Lannon (only what reading can't answer):",
    `- First read the repo, the issue or sub-task, the decision log (${opsBinPath()} decisions ${key}) and your own conversation. Never ask what a file would tell you, or anything already decided.`,
    "- One question at a time, with two to four options, the one you recommend and why, and the default you'll go with if he doesn't answer. He answers in one word.",
    `- ${me} ask ${ref} "<the question, one line>" --options "<a> | <b> | <c>" --recommend b --because "<one line>" --default b [--by 2h|3:40pm] [--changes "<what it decides>"]`,
    "  The default applies by itself at --by (4 hours unless you say, never before 9am Pacific on a working day): you're told \"going with …\" and carry on.",
    "  Add --must-ask instead of a default only when it spends money, touches production or a person's data, or can't be undone: then it waits for him.",
  ];
}

/** One line every seat's brief carries: what the doorbell means and how to read the inbox. */
const INBOX_LINE = () => `Mission Control's heartbeat writes what it has for you (updates, review notes, nudges, report asks) to your inbox, and rings with one line in this window: "[Mission Control · not Lannon] N new in your inbox". When it rings, run ${opsBinPath()} inbox and act on what the files say, never on the doorbell's line alone. Reading marks them read; an unread inbox rings again.`;
const notDelivered = (surface: string) => `it was typed into ${seatName(surface)}'s window but its input box still holds it, so it didn't go; it's in Lannon's inbox with a Send button`;

function workerBrief(t: Ticket, key: string, w: Worker): string {
  const base = sessionBrief(t, key, w.subtask, false).split("\n");
  base.pop(); // drop "Start by saying in two lines…": a worker doesn't wait to be told
  const me = `${opsBinPath()} agent`;
  return [
    ...base,
    "",
    `You are ${w.name}, a worker agent. Lannon handed you sub-task ${w.subtask} from Mission Control. Work on it on your own; he is doing other work and checks in through the app.`,
    `- You are in your own worktree, ${w.worktree}, on branch ${w.branch}. Work only here. Never touch other checkouts.`,
    "- Commit to this branch as you go. Never push, never open a PR, never merge, never write to Jira or post anywhere: Lannon reviews and merges.",
    "- Follow the repo's CLAUDE.md. Run its tests and checks before you say you're done.",
    "- Never delete outside your worktree, and avoid `rm -rf` even inside it: a new folder name is safer than clearing an old one.",
    ...(() => { const r = renderPlaybook(projectName(t)); return r ? ["", r] : []; })(),
    "",
    "Report through Mission Control with these commands (run them with Bash):",
    `- Stuck, or need a decision only Lannon can make: ask him (below), then wait for his answer here.`,
    ...askLines(me, w.id, key),
    ...decidedLines(key),
    "",
    "Your report: done means a delivery report, the page Lannon and the manager read to know the sub-task is finished. Write it as JSON in a folder outside the repo, e.g. ~/.ops/drafts/" + w.id + "/report.json, with your screenshots beside it:",
    '  { "title": "<plain words: what is now true>", "outcome": "shipped" | "already-done" | "partial" | "blocked",',
    '    "summary": "<2-3 sentences a non-engineer understands>", "why": "<the problem it solves>",',
    '    "changes": [{ "what": "<plain words>", "where": "<file or area>" }],',
    '    "checks": [{ "name": "Unit tests", "result": "295 passed", "passed": true }],',
    '    "before_after": [{ "before": { "file": "before.png", "caption": "…" }, "after": { "file": "after.png", "caption": "…" } }],',
    '    "shots": [{ "file": "result.png", "caption": "…" }], "notes": ["<limits, follow-ups>"], "next": "<what you think comes next>" }',
    "- Screenshots are required on every report, like a well-made PR. Mission Control refuses a report without them.",
    "  - Shipped a change: before_after pairs. Capture the page on main first (before), then on your branch (after), the same page at the same size, showing exactly what changed. One pair per thing a reviewer should see.",
    "  - Nothing to change (already-done, blocked, partial): shots of the current state that prove it, e.g. the feature working on main.",
    "  - Real pages only: run the app locally (the repo's dev server) and capture with Playwright, `npx playwright screenshot --viewport-size=1280,800 <url> after.png`, or a short script that clicks to the right state first. No mock-ups, no placeholders: files must be real PNG or JPEG captures.",
    "  - A caption on each: one line saying what the reader is looking at.",
    "  - If the page needs a backend, sign-in or data you can't reach, capture what you can (the component in its test harness, or the closest real state), and say in notes what you couldn't show and why.",
    "- Checks: every check you ran, with its real result and counts. Don't claim one you didn't run.",
    "- Already done or blocked: outcome \"already-done\" or \"blocked\", the evidence in summary and notes, no commit needed.",
    `- Finished, tested and committed:  ${me} done ${w.id} --report ~/.ops/drafts/${w.id}/report.json`,
    "  Mission Control renders your report into the page, then a reviewer agent checks your work. If it comes back with notes, fix them, commit, update the report, and run done again.",
    "",
    "Start now: say in two lines what you'll do, then do it.",
  ].join("\n");
}

function reviewerBrief(key: string, worker: Worker, r: Worker): string {
  const me = `${opsBinPath()} agent`;
  return [
    `You are ${r.name}, a reviewer agent in Mission Control on ${key}. ${worker.name} says it finished sub-task ${worker.subtask} and asks for a review.`,
    "",
    `${worker.name}'s report (read it; it's what Lannon will read): ${worker.report ? `${worker.report}/index.html` : "(none)"}`,
    `${worker.name}'s summary: ${worker.summary ?? "(none)"}`,
    `What it says it tested: ${worker.tests ?? "(none)"}`,
    "",
    `Its work is on branch ${worker.branch} in ${worker.worktree}, starting from ${worker.base.slice(0, 10)}.`,
    `See it with: git -C ${worker.worktree} log --oneline ${worker.base}..HEAD   and   git -C ${worker.worktree} diff ${worker.base}...HEAD`,
    "",
    "Your job is to find problems, not to approve. Read the repo's CLAUDE.md and any docs it points to, so you judge the change the way this codebase expects. Check that:",
    "- it does what the sub-task asks, and nothing it doesn't;",
    "- it fits how the code around it works;",
    "- the tests it claims really pass: run them yourself;",
    "- its report is true: every claim, check and screenshot matches what the branch actually does. Open the screenshots in the report; if they don't show the change, or the before isn't from main, send it back.",
    "Read only. Don't edit, commit, push or post anything.",
    ...(() => { const r = renderPlaybook(projectName(getTicket(worker.ticketId))); return r ? ["", r] : []; })(),
    ...decidedLines(key).map((l, n) => (n === 1 ? l.replace("Don't ask any of these again:", "Judge the work by these, and don't send it back for one of them:") : l)),
    "",
    "Give your verdict with one of:",
    `- ${me} review ${r.id} approve --notes "<what you checked, and the evidence: tests you ran with counts>"`,
    `- ${me} review ${r.id} changes --notes "<each problem, specific: file, what's wrong, what to do>"`,
    "",
    "Start now.",
  ].join("\n");
}

/** The manager's verdict on approved work: ready to merge or not, and the evidence. */
function managerVerdict(key: string, w: Worker, r: Worker): Worker["verdict"] {
  let commits = "", stat = "";
  try { commits = git(w.worktree, "log", "--oneline", `${w.base}..HEAD`); stat = git(w.worktree, "diff", "--stat", `${w.base}...HEAD`); } catch {}
  const prompt = [
    `You are the manager agent for Jira ticket ${key}. A worker finished sub-task ${w.subtask} and a reviewer approved it. Decide whether it's ready for Lannon to merge.`,
    `Worker's summary: ${w.summary ?? ""}`, `Worker's tests: ${w.tests ?? ""}`, `Reviewer's notes: ${r.notes ?? ""}`,
    `Commits:\n${commits || "(none)"}`, `Files changed:\n${stat || "(none)"}`,
    `Answer with JSON only: {"ready": true|false, "why": "<one plain sentence>", "evidence": ["<short fact>", ...]}`,
    "Ready only if there are commits, tests were actually run with a result, and the reviewer checked them. Evidence = facts from above, not opinions.",
  ].join("\n");
  const ans = extractJson(askClaude(prompt, 120_000) ?? "");
  if (!ans) return { ready: !!commits, why: "The task lead couldn't be reached; this is the reviewer's approval alone.", evidence: [commits ? `${commits.split("\n").length} commit(s)` : "no commits", r.notes ?? ""].filter(Boolean) };
  return { ready: ans.ready === true, why: String(ans.why ?? "").slice(0, 300), evidence: (Array.isArray(ans.evidence) ? ans.evidence : []).map(String).slice(0, 6) };
}

function mustCrew(ref: string): { key: string; crew: Crew; w: Worker } {
  const byId = findWorker(ref);
  if (byId) return { key: byId.crew.key, crew: byId.crew, w: byId.worker };
  die(`no agent ${ref}`);
  throw 0;
}

/**
 * A worker by name or id on one ticket's crew. Names repeat across tickets (every crew has
 * an Agent 1), so resume and hand --on look in one crew: --key, else the ticket this
 * window was launched on, else the only crew with that name.
 */
function crewWorker(ref: string, key?: string): { key: string; crew: Crew; w: Worker } {
  const byId = findWorker(ref);
  if (byId && (!key || byId.crew.key === key)) return { key: byId.crew.key, crew: byId.crew, w: byId.worker };
  const dir = path.join(OPS_HOME, "crew");
  const keys = key ? [key] : fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : [];
  const hits = keys.map((k) => readCrew(k)).flatMap((c) => { const w = c.workers.find((x) => x.id === ref || x.name.toLowerCase() === ref.trim().toLowerCase()); return w ? [{ key: c.key, crew: c, w }] : []; });
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) die(`${ref} is on ${hits.map((h) => h.key).join(", ")}: say which with --key <JIRA-KEY>`);
  die(`no agent ${ref}${key ? ` on ${key}` : ""}`);
  throw 0;
}

/** Where a worker's window opens: its worktree, or the project's folder inside it. */
function workerCwd(t: Ticket, w: Worker): string {
  const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
  const sub = projRepo && fs.existsSync(projRepo) ? path.relative(git(projRepo, "rev-parse", "--show-toplevel"), projRepo) : "";
  return sub && !sub.startsWith("..") && fs.existsSync(path.join(w.worktree, sub)) ? path.join(w.worktree, sub) : w.worktree;
}

/** The worktree must still be there and on the worker's branch; returns its HEAD. */
function worktreeHead(w: Worker): string {
  if (!fs.existsSync(w.worktree)) die(`${w.name}'s worktree ${w.worktree} is gone. Recreate it with: git -C ${w.repo} worktree add ${w.worktree} ${w.branch}`);
  let on = "";
  try { on = git(w.worktree, "rev-parse", "--abbrev-ref", "HEAD"); } catch {}
  if (on !== w.branch) die(`${w.worktree} is on ${on || "no branch"}, not ${w.name}'s ${w.branch}. Check it out there first: git -C ${w.worktree} switch ${w.branch}`);
  return git(w.worktree, "rev-parse", "HEAD");
}

/** What a reopened worker already did, then its new instructions. Goes after its usual brief. */
function resumeNote(w: Worker, instructions: string, who: string): string {
  let commits = "";
  try { commits = git(w.worktree, "log", "--oneline", `${w.base}..HEAD`); } catch {}
  const me = `${opsBinPath()} agent`;
  return [
    "",
    `You're back on ${w.subtask}, reopened by ${who}. Same worktree, same branch: your earlier work is all there.`,
    `What you said you did last time: ${w.summary ?? "(no summary)"}`,
    `Your commits so far (git log ${w.base.slice(0, 10)}..HEAD):`,
    commits || "(none)",
    "",
    "Your new instructions, as given:",
    instructions,
    "",
    `New work means a new review. When it's done, tested and committed, write a fresh report and run the same done command: ${me} done ${w.id} --report ~/.ops/drafts/${w.id}/report.json`,
  ].join("\n");
}

// ── the two-seat loop: briefs and the outside world for loop-cli ────────────
// A ticket is on the loop once its crew file has one (`ops agent loop <KEY>` makes it, or the
// first hand on a ticket with no old agents in flight). Tickets with old agents still holding
// work (ENTAPPS-221's Agent 14) stay on the per-agent path above until those finish.

function builderBrief(t: Ticket, key: string, l: Loop, item: Item, note?: string, step?: string[]): string {
  const base = sessionBrief(t, key, item.key, false).split("\n");
  base.pop();
  const me = `${opsBinPath()} agent`;
  const round = item.rounds.length;
  return [
    ...base,
    "",
    // A planned ticket's step (gh#174) says what it is in its own words; the ticket-wide Builder keeps its own.
    ...(step ?? [
      `You are the Builder for ${key}: the one seat that writes code on this ticket. Lannon queued sub-task ${item.key} for you${item.because ? ` (his words: "${item.because}")` : ""}. Work on it on your own; he checks in through Mission Control.`,
      `- Your worktree is ${l.worktree}, on branch ${l.branch}: the ticket's one branch, which you keep from sub-task to sub-task. Work only here. Never touch other checkouts.`,
    ]),
    "- Commit as you go. Never push, never open a PR, never merge, never write to Jira or post anywhere: the task lead opens the PR on Lannon's word, and he merges.",
    "- Follow the repo's CLAUDE.md. Run its tests and checks before you say you're done.",
    "- Never delete outside your worktree, and avoid `rm -rf` even inside it.",
    ...contractLines(item.contract, "builder"),
    ...(loop.gitHubSentBack(item) ? ["", `GitHub sent PR #${item.pr!.number} back (${loop.gitHubSentBack(item)!.text}). What it says is in your inbox: fix exactly that, on this branch, then report again. Once the Reviewer approves, Mission Control pushes it to the same PR; you never push.`]
      : round ? ["", `This is round ${round + 1}: the reviewer sent it back. Its notes: ${item.rounds.at(-1)?.notes ?? "(none)"}. Fix exactly those, on this branch, then report again.`] : []),
    ...(() => { const r = renderPlaybook(projectName(t)); return r ? ["", r] : []; })(),
    "",
    "Report through Mission Control with these commands (run them with Bash):",
    `- Stuck, or need a decision only Lannon can make: ask him (below), then wait for his answer here.`,
    ...askLines(me, item.key, key),
    ...decidedLines(key),
    `- Finished, tested and committed:  ${me} done ${item.key} --report ~/.ops/drafts/${key}/${item.key}/report.json`,
    "  The report is the same JSON every builder writes (title, outcome, summary, why, changes, checks, before_after screenshots, shots, notes, next); Mission Control refuses one without real screenshots. Then the Reviewer checks your work. If it comes back with notes, they arrive in your inbox and the doorbell rings here: fix them, commit, update the report, run done again.",
    INBOX_LINE(),
    ...(note ? ["", note] : []),
    "",
    "Start now: say in two lines what you'll do, then do it.",
  ].join("\n");
}

/** The sub-task's step contract in a seat's brief: the Builder works to it, the Reviewer scores against it (criteria.ts). */
function contractLines(c: Contract | undefined, role: SeatRole): string[] {
  if (!c) return [];
  if (!c.criteria.length) return ["", `${c.from}'s description has no "Acceptance criteria" heading: ${role === "builder" ? "work to its words, and say in your report what you took them to mean" : "judge it on its words, and say so in your notes"}.`];
  const ac = c.criteria.filter((x) => x.kind === "ac"), dnt = c.criteria.filter((x) => x.kind === "dnt");
  const L = ["", `Acceptance criteria, from ${c.from}'s description:`, ...listCriteria(ac)];
  if (dnt.length) L.push("Do not touch:", ...listCriteria(dnt));
  if (role === "builder") L.push("Meet every criterion and stay out of every do-not-touch; the Reviewer scores your work against each one, and the item can't be approved while one fails. In your report's checks, name the command that shows each criterion met.");
  else L.push(
    "Score the work against every criterion, one --criterion line each: pass, fail or n/a, with a note naming the diff hunk, file or test run that decides it. Never pass a criterion without reading the evidence for it yourself.",
    "A criterion only Lannon can check (his eyes on a screen, his judgment) is n/a, with what he should check. Approve is refused while any criterion fails, or one isn't scored.",
    "Do-not-touch is checked against the diff's files as a fact: a pass on one the diff touches names the file and why it's still allowed.",
    "The sheet adds to your notes, it doesn't replace them: still check that the work does what the sub-task means, not only what the lines say.");
  return L;
}

function reviewerBriefLoop(key: string, l: Loop, item: Item, note?: string): string {
  const me = `${opsBinPath()} agent`;
  // A plan step whose why names a risk (gh#357): this review is strict on exactly that.
  const s = /-s\d+$/.test(l.branch) ? readPlanFile(key)?.steps.find((x) => subsOf(x).includes(item.key)) : null, risk = riskOf(s?.why);
  return [
    `You are the Reviewer for ${key}: the one seat that checks the Builder's work on this ticket, and never writes code. The Builder says it finished sub-task ${item.key}${item.rounds.length ? ` (round ${item.rounds.length + 1}: you sent it back before)` : ""} and asks for a review.`,
    "",
    `Its report (read it; it's what Lannon will read): ${item.report ? `${item.report}/index.html` : "(none)"}`,
    `Its summary: ${item.summary ?? "(none)"}`, `What it says it tested: ${item.tests ?? "(none)"}`,
    "",
    `Its work is on branch ${l.branch} in ${l.worktree}, starting from ${l.base.slice(0, 10)}.`,
    `See it with: git -C ${l.worktree} log --oneline ${l.base}..HEAD   and   git -C ${l.worktree} diff ${l.base}...HEAD`,
    "",
    "Your job is to find problems, not to approve. Read the repo's CLAUDE.md and any docs it points to. Check that it does what the sub-task asks and nothing it doesn't; that it fits the code around it; that the tests it claims really pass (run them yourself); and that its report is true, screenshots included.",
    "Read only. Don't edit, commit, push or post anything.",
    ...(risk ? ["", `This step is risky: ${risk}. Review that risk strictly: read every line of the diff that touches it, and send the work back unless it's plainly safe.`] : []),
    ...contractLines(item.contract, "reviewer"),
    ...decidedLines(key).map((l, n) => (n === 1 ? l.replace("Don't ask any of these again:", "Judge the work by these, and don't send it back for one of them:") : l)),
    INBOX_LINE(),
    ...(note ? ["", note] : []),
    "",
    "Give your verdict with one of:",
    `- ${me} review ${item.key} approve --notes "<what you checked, and the evidence: tests you ran with counts>"${item.contract?.criteria.length ? ` --criterion "AC-1 pass: <evidence>" …` : ""}`,
    `- ${me} review ${item.key} changes --notes "<each problem, specific: file, what's wrong, what to do>"${item.contract?.criteria.length ? ` --criterion "AC-2 fail: <evidence>" …` : ""}`,
    "",
    "Start now.",
  ].join("\n");
}

/** The real world for loop-cli on one ticket: the seats' terminals, GitHub, the inbox, the task lead. */
/** Where a loop seat's window opens: the project's folder inside the loop's worktree, else the worktree. */
function loopCwd(t: Ticket, l: Loop): string {
  const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
  const sub = projRepo && fs.existsSync(projRepo) ? path.relative(git(projRepo, "rev-parse", "--show-toplevel"), projRepo) : "";
  return sub && !sub.startsWith("..") && fs.existsSync(path.join(l.worktree, sub)) ? path.join(l.worktree, sub) : l.worktree;
}
const seatEnv = (key: string, l: Loop, role: SeatRole) => ({ OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: loopCurrent(l)?.key ?? "", OPS_SEAT: l.seats[role].id });

function loopIo(t: Ticket, key: string, l: Loop): loop.Io {
  const cwd = loopCwd(t, l);
  return {
    spawn: (role, brief, title) => spawnClaude(t, cwd, brief, `${t.id} · ${title}`, seatEnv(key, l, role)),
    // The Builder comes back to its own conversation (it knows the branch and the earlier items);
    // the Reviewer's session is dropped after each item (freeBranch), so it always starts fresh.
    resume: (role, session, title) => resumeClaude(t, cwd, session, `${t.id} · ${title}`, seatEnv(key, l, role)),
    // Review notes and resubmits go to the seat's inbox and ring at once (inbox.ts); the file is
    // there even if the doorbell couldn't be typed, and the heartbeat rings again. Lannon's own
    // words (ops agent tell, no Msg) are typed.
    tell: (surface, text, msg) => (msg ? tellSeat(typeIntoPane, surface, text, msg, { seat: seatName(surface), via: "ops" }, { ring: "try" }) : typeInto(surface, text)),
    alive: (surface) => !!surface && openSurfaces().has(surface),
    close: (surface) => closeAgentWindow(surface),
    brief: (role, item, note) => (role === "builder" ? (/-s\d+$/.test(l.branch) ? stepBrief(t, key, l, item, note) : builderBrief(t, key, l, item, note)) : reviewerBriefLoop(key, l, item, note)),
    openPr: (title, body) => {
      const slug = repoSlug(l.worktree) || die(`can't tell which GitHub repo ${l.worktree} pushes to`);
      try { pushBranch(l.worktree, l.branch); } catch (e) { die(`couldn't push ${l.branch}: ${(e as Error).message}`); }
      const bodyFile = path.join(OPS_HOME, "briefs", `pr-${key}-${Date.now().toString(36)}.md`);
      fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
      fs.writeFileSync(bodyFile, body);
      let url = "";
      try { url = execFileSync("gh", ["pr", "create", "--repo", slug, "--base", "main", "--head", l.branch, "--title", title, "--body-file", bodyFile], { encoding: "utf8", timeout: 120_000 }).trim().split("\n").at(-1)!; }
      catch (e) { die(`pushed ${l.branch}, but gh pr create failed: ${((e as { stderr?: string }).stderr ?? String(e)).slice(-300)}`); }
      return { number: Number(url.match(/\/pull\/(\d+)/)?.[1] ?? 0), url };
    },
    // A fix to a PR GitHub sent back: pushed to the same PR without a new word (Lannon, #79, 10 Nov).
    // His changes-requested label comes off: that round is answered, and the next application is the next round.
    pushFix: () => {
      const slug = repoSlug(l.worktree) || die(`can't tell which GitHub repo ${l.worktree} pushes to`);
      try { pushBranch(l.worktree, l.branch); } catch (e) { die(`couldn't push ${l.branch}: ${(e as Error).message}`); }
      const pr = loopCurrent(l)?.pr;
      if (pr) unlabel(slug, pr.number, "changes-requested");
      return git(l.worktree, "rev-parse", "HEAD");
    },
    baseOnMain: () => baseOnMain(l.worktree, l.base),
    // Through auto mode's gate (gh#193 193-7): with it on, what §8.1 holds goes to the Workshop's list.
    ping: (p) => { gatePing(key, p, (q) => addPing({ kind: q.kind, key, dept: deptOf(t.id), subtask: q.subtask, title: q.title, body: q.body }), { mustAsk: !!l.items.find((i) => i.key === p.subtask)?.ask?.mustAsk }); },
    nudge: (what, subtask) => nudgeManager(key, what, subtask, "the build loop"),
    contract: (sub) => { try { const j = jiraGet<{ fields: { description?: string | null } }>(`/issue/${sub}`, { fields: "description" }); return j ? parseContract(j.fields.description, sub, now()) : null; } catch { return null; } },
    head: () => { try { return git(l.worktree, "rev-parse", "HEAD"); } catch { return null; } },
    changedFiles: () => { try { return git(l.worktree, "diff", "--name-only", `${l.base}...HEAD`).split("\n").filter(Boolean); } catch { return []; } },
    decide: (d) => { addDecision({ ...d, key }); },
    // Triage (gh#172): to the task lead's inbox; its doorbell rings on the heartbeat's last step.
    toLead: (text, k) => { const lead = seatOf({ role: "manager", key }); return !!lead && (post(lead, { kind: "triage", key: k, text, from: "Mission Control, not Lannon" }), true); },
    screen: (s) => screenOf(s, 30),
    lastCommit: () => { try { return git(l.worktree, "log", "-1", "--format=%h %s (%cr)", `${l.base}..HEAD`) || null; } catch { return null; } },
    dirty: () => { try { return git(l.worktree, "status", "--porcelain").split("\n").filter(Boolean).map((x) => x.slice(3)); } catch { return []; } },
    decided: (q) => decidedBefore(key, q),
    ops: opsBinPath(),
    woke: (surface, role) => expectLife(surface, now(), `${key} ${role === "builder" ? "Builder" : "Reviewer"}`),
  };
}

// ── a big ticket's Planner (gh#174, docs/plans-on-the-map.md §6) ─────────────

/** The ticket's sub-tasks from Jira, open or done; null when Jira can't say. */
function subtasksOfKey(key: string): { key: string; open: boolean; title: string; status: string }[] | null {
  try {
    const j = jiraGet<{ fields: { subtasks?: { key: string; fields: { summary: string; status: { name: string; statusCategory?: { key: string } } } }[] } }>(`/issue/${key}`, { fields: "subtasks" });
    return (j.fields.subtasks ?? []).map((x) => ({ key: x.key, title: x.fields.summary, status: x.fields.status.name, open: (x.fields.status.statusCategory?.key ?? "") !== "done" && !/^(done|closed|resolved)$/i.test(x.fields.status.name) }));
  } catch { return null; }
}

/** The Planner's read-only worktree: ~/repos/<repo>-<key>-plan, detached at origin/main, no packages (it reads, never builds). */
function plannerWorktree(t: Ticket, key: string): string {
  const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
  const repo = projRepo && fs.existsSync(projRepo) ? projRepo : die(`ticket ${t.id}'s project has no repo for the Planner to read`);
  const top = git(repo, "rev-parse", "--show-toplevel");
  const wt = path.join(process.env.HOME!, "repos", `${path.basename(top)}-${key.toLowerCase()}-plan`);
  if (fs.existsSync(wt)) return wt;
  let base = "HEAD";
  try { git(top, "fetch", "--quiet", "origin", "main"); base = "origin/main"; } catch { /* offline: local HEAD */ }
  git(top, "worktree", "add", "--detach", wt, base);
  return wt;
}

/** How a risky step names its risk at the end of its why (gh#357): the shared Reviewer's brief reads it back. */
const RISK_MARK = "Risk:";
/** The risk a step's why names after RISK_MARK, or null. */
const riskOf = (why: string | undefined): string | null => why?.match(/\brisk:\s*(.+?)\s*$/i)?.[1] || null;

/** The plan's shape, how to draw it and what the check refuses: the Jira Planner's, and an issue Planner's (no sub-tasks, steps one at a time). */
function planShape(draft: string, issue: boolean): string[] {
  return [
    `The plan: write it as JSON to ${draft}, in this shape:`,
    '  { "summary": "<two or three sentences: what it builds and why; then one line: the order the steps build in, and why that order is the reliable one>",',
    `    "steps": [ { "id": "S1", "title": "<what it delivers, in words Lannon uses>", ${issue ? '"subtask": null, "why": "<one line: why this is one PR>",' : '"subtasks": ["<each Jira sub-task its one PR carries, in order; [] for one made on approve>"], "why": "<one line: why these belong together>",'}`,
    '                 "changes": ["<file or area it changes>"], "depends_on": ["<step ids it waits on>"],',
    '                 "criteria": ["<a command or check, and the result expected>"], "do_not_touch": ["<path>"], "size": { "est": "S" | "M" | "L", "loc": <lines> } } ],',
    `    "design": { "parts": [ { "id": "api", "label": "GET /api/requests", "kind": "${PART_KINDS.join(" | ")}", "steps": ["S1"], "builds_on": ["<the north-star part ids it builds on>"]${issue ? "" : ', "propose": <only for a part the north star has none for: { "id", "label", "kind", "what", "links": [ { "from", "to", "label" } ], "why" }>'} } ],`,
    '                "links": [ { "from": "list", "to": "api", "label": "reads" } ],',
    `                "machines": [ { "of": "a request", "start": "new", "states": ["new", "open", "done"], "moves": [ { "from": "new", "to": "open", "on": "submit" } ] } ] },`,
    ...(issue ? [
      '    "blueprint": { "why": "<one line>", "files": { "<each new file under src/lib, src/cli or v2/src>": "<its part in docs/blueprint/blueprint.json>" },',
      '                   "parts": [ <only for a new part: { "id", "label", "kind", "layer": "runs" | "screens" | "work" | "keeps", "what", "rules": [], "owns": [] }> ],',
      '                   "links": { "add": [ { "from", "to", "label", "why", "via": ["<the file that does it>"] } ], "drop": [ { "from", "to" } ] }, "moves": { "<file>": "<new part>" } } }',
    ] : [
      '    "agents": { "runner": "steps", "cap": 2, "why": "<one line: why this many Builders at once>" } }',
    ]),
    "",
    "How to draw it:",
    "- The plan's job is the order: the change sets in the sequence that builds most reliably. Foundations first (the types, the store, the pure helpers), then what builds on them (the routes and the CLI, then the screens), with main working after every PR. Say that order in one line in the summary.",
    ...(issue ? [
      "- A step is one piece of the issue Lannon can review on its own: built by its own Builder on its own branch from main, one PR. An issue has no Jira sub-tasks, so every step's subtask is null.",
      "- depends_on is the truth the map draws: say what really has to land first. The steps are built one at a time, each once the step before it has merged.",
      `- Cut the steps by the master blueprint's parts (docs/blueprint/blueprint.md): a step changes one part, or parts whose interface only makes sense changed together, with tests that ship with it. Keep main working, and each PR revertable on its own, after every step, and each under ${LOC_BUDGET} lines. Its why says in one line which part or interface it is.`,
    ] : [
      "- A step is a change set: one PR, built by one Builder on its own branch and reviewed on its own, carrying one sub-task or several. Name each sub-task in exactly one step; a step with none gets one made on approve. Old plans' \"subtask\": \"<key>\" still reads as one.",
      `- Group sub-tasks by the design, not by the list: put sub-tasks in one step when they change the same part or interface in your design's parts, or when their tests only make sense together. Keep main working, and each PR revertable on its own, after every step. Keep a step with several sub-tasks under ${LOC_BUDGET} lines, and give it a why in one line (the part, the interface or the tests they share). A group with no why, or over the bar, is a warning (P-GROUP).`,
      "- depends_on is the truth the map draws: say only what really has to land first. Steps that don't wait on each other build at the same time, up to three; keep them out of each other's files, or make one wait on the other.",
    ]),
    `- Every step has criteria, each a command or a check with the result expected; the Reviewer scores the step against them. Keep each step under ${LOC_BUDGET} lines.`,
    "- The design: the parts the work touches and how they connect (a verb on each link), and a machine for anything that moves through states. About twenty parts at most.",
    ...(issue ? ["- The blueprint change (gh#261): Mission Control's master blueprint (docs/blueprint/blueprint.md) puts every file in one part. Say which part each new file goes in; add a part or a link only when the work really adds one. It's checked against the blueprint when you propose, and folded in once the PRs merge."] : []),
    `- A risky step (it touches CUI, needs privileged access, or writes outside the app: Jira, GitHub, a cloud service, production) says so at the end of its why, as "${RISK_MARK} <the risk, in a few words>". ${issue ? "Its review then looks hard at exactly that risk." : "The shared Reviewer's brief for that step then asks for a strict review of exactly that risk."} A step with no such risk says nothing of risk.`,
    ...(issue ? [] : ["- The agents (who runs it): cap is how many Builders build at once, 1 to 3: no more than the steps that can really run side by side; leave agents out and it runs at cap 3. Never propose agents.checks: the plan adds no checks, and every step goes through the shared Reviewer. Lannon adds a check in Edit when he wants one."]),
    "",
    issue ? "It's refused, with every reason, if the steps go round in a circle, a depends_on isn't a step, a step has no criteria or names a sub-task, two steps share an id, the design names a part or state it doesn't draw, or a part builds on no part of the blueprint (P-NORTH). Overlapping files and steps over budget are warnings: you see them, Lannon sees them, nothing is refused."
      : "It's refused, with every reason, if the steps go round in a circle, a depends_on isn't a step, a step has no criteria, two steps share an id or a sub-task, a sub-task isn't this ticket's, the design names a part or state it doesn't draw, a part builds on no part of the north star and proposes none (P-NORTH), or the cap isn't 1 to 3. Overlapping files, steps over budget, a change set with no why, sub-tasks in no step, a part that proposes a north-star part and a cap that can never fill are warnings: you see them, Lannon sees them, nothing is refused.",
    "",
  ];
}

/** The Planner's first message: the ticket, its sub-tasks with their criteria, what's decided, every Change, the plan's shape and the check's rules. */
function plannerBrief(t: Ticket, key: string, note?: string): string {
  const me = opsBinPath();
  const c = readCrew(key), p = readPlanFile(key);
  const subs = subtasksOfKey(key) ?? [];
  const contract = (k: string) => { try { const j = jiraGet<{ fields: { description?: string | null } }>(`/issue/${k}`, { fields: "description" }); return parseContract(j.fields.description, k, now()); } catch { return null; } };
  const guides = repoGuides(t);
  const L = [
    `You're the Planner for Jira ticket ${key}, opened from Mission Control. The ticket is big, so nothing is built until Lannon has seen and approved a plan: the steps, what each waits on, and a picture of the design. You draw that plan. You never write code.`,
    "",
    `- Your worktree is ${c.plan?.planner?.worktree ?? "(made on start)"}, a read-only checkout of main. Read the code there; never edit, commit or push. The one place you write is ~/.ops/drafts/${key}/.`,
    "- Read the repo's CLAUDE.md and the docs it names, every sub-task below, and the decision log, before you draw anything.",
    "",
    "The ticket now:",
    "",
    ticketPicture(key),
  ];
  if (subs.length) {
    L.push("", "Its sub-tasks, with their acceptance criteria as Mission Control read them:");
    for (const s of subs) {
      const k = s.open ? contract(s.key) : null;
      L.push(`- ${s.key} ${s.title} [${s.status}]${s.open ? "" : " (done: no step needed)"}`, ...(k?.criteria.length ? listCriteria(k.criteria).map((x) => `    ${x}`) : s.open ? ["    (no Acceptance criteria heading: write the step's criteria yourself)"] : []));
    }
  }
  if (guides.length) L.push("", "This repo's own guidance:", ...guides.map((g) => `- ${g}`));
  const rules = renderPlaybook(projectName(t));
  if (rules) L.push("", rules);
  L.push(...decidedLines(key));
  if (p?.changes.length) L.push("", "Lannon's changes to earlier revisions, oldest first: the plan you propose has to answer every one:", ...p.changes.map((x) => `- r${x.revision}: "${x.note}"`));
  if (p?.refused) L.push("", "Your last draft was refused:", ...p.refused.findings.map((f) => `- ${f.text}`));
  const epic = planEpic(key);
  L.push("", ...(epic ? northSection(epic, readNorthStar(epic, leadHome())) : [`The north star: ${key} is in no epic, so the plan isn't checked against one. Leave builds_on out.`]));
  L.push(
    "",
    ...planShape(`~/.ops/drafts/${key}/plan.json`, false),
    ...contextAsk(key),
    "Through Mission Control (run these with Bash):",
    `- Check it in:  ${me} plan propose ${key} --file ~/.ops/drafts/${key}/plan.json   (refused: read the reasons, fix the draft, run it again)`,
    ...askLines(`${me} plan`, key, key),
    INBOX_LINE(),
    "",
    `Once it's proposed, end your turn with one line: "Plan r<n> is on the map: <steps>, <how many> can start at once. Approve it, or tell me what to change." Lannon approves it or sends a change; a change comes to your inbox, and you redraw and propose again.`,
    ...(note ? ["", note] : []),
    "",
    "Start by saying in two lines what you understand the ticket needs, then read, then draw.",
  );
  return L.join("\n");
}

// ── a GitHub issue's Planner (gh#220): the same plan, its own worktree and brief ─

/** The issue Planner's read-only worktree: the issue's own folder name with -plan, ~/repos/<repo>-<NNN>-plan. */
const issuePlannerPath = (n: number) => `${issueWorktreePath(n)}-plan`;
/** The issue Planner's worktree, made the first time: detached at origin/main, no packages (it reads, never builds). */
function issuePlannerWorktree(n: number): string {
  const wt = issuePlannerPath(n);
  if (fs.existsSync(wt)) return wt;
  const top = git(leadHome(), "rev-parse", "--show-toplevel");
  let base = "HEAD";
  try { git(top, "fetch", "--quiet", "origin", "main"); base = "origin/main"; } catch { /* offline: local HEAD */ }
  git(top, "worktree", "add", "--detach", wt, base);
  return wt;
}

/** The issue Planner's first message: the issue and its criteria, the repo's guidance, any doc naming the issue as its starting draft, what's decided, every Change, the plan's shape. */
function issuePlannerBrief(t: Ticket | undefined, is: GhIssue, wt: string, note?: string): string {
  const n = is.number, key = `gh#${n}`, me = opsBinPath(), p = readPlanFile(key);
  const draft = draftFile(key).replace(process.env.HOME!, "~");
  // A doc in the repo that already names this issue is where its plan starts.
  const docsDir = path.join(leadHome(), "docs"), names = new RegExp(`gh#${n}(?!\\d)`, "i");
  const docs = (fs.existsSync(docsDir) ? fs.readdirSync(docsDir) : []).filter((f) => f.endsWith(".md") && names.test(fs.readFileSync(path.join(docsDir, f), "utf8"))).sort();
  const L = [
    `You're the Planner for Mission Control's GitHub issue #${n}: "${is.title}", opened from Mission Control. Nothing is built until Lannon has seen and approved a plan: the steps, what each waits on, and a picture of the design. You draw that plan. You never write code.`,
    "",
    `- Your worktree is ${wt}, a read-only checkout of main. Read the code there; never edit, commit or push. The one place you write is ${path.dirname(draft)}/.`,
    `- Read ${path.join(wt, "CLAUDE.md")} and the docs it names, the issue below, and the decision log, before you draw anything.`,
    ...(docs.length ? [`- ${docs.map((f) => path.join(wt, "docs", f)).join(", ")} already ${docs.length === 1 ? "names" : "name"} gh#${n}: start your draft from ${docs.length === 1 ? "it" : "them"}.`] : []),
    "", is.url, "", "The issue:", (is.body || "(no description)").trim().slice(0, 6000),
  ];
  const contract = parseContract(is.body, `#${n}`, now());
  L.push(...(contract.noCriteria ? ["", `#${n} has no "Acceptance criteria" heading: write each step's criteria yourself, and say so in the plan's summary.`]
    : ["", "Its acceptance criteria and do-not-touch, as Mission Control read them: the steps together have to meet every one.", ...listCriteria(contract.criteria)]));
  const rules = renderPlaybook(t ? projectName(t) : null);
  if (rules) L.push("", rules);
  L.push(...decidedLines(key));
  if (p?.changes.length) L.push("", "Lannon's changes to earlier revisions, oldest first: the plan you propose has to answer every one:", ...p.changes.map((x) => `- r${x.revision}: "${x.note}"`));
  if (p?.refused) L.push("", "Your last draft was refused:", ...p.refused.findings.map((f) => `- ${f.text}`));
  L.push("", ...northSection(key, readNorthStar(key, leadHome()), true));
  L.push(
    "",
    ...planShape(draft, true),
    ...contextAsk(key),
    "Through Mission Control (run these with Bash):",
    `- Check it in:  ${me} plan propose ${key} --file ${draft}   (refused: read the reasons, fix the draft, run it again)`,
    ...askLines(`${me} plan`, key, key),
    INBOX_LINE(),
    "",
    `Once it's proposed, end your turn with one line: "Plan r<n> is on the map: <steps>, one at a time. Approve it, or tell me what to change." Lannon approves it or sends a change; a change comes to your inbox, and you redraw and propose again.`,
    ...(note ? ["", note] : []),
    "",
    "Start by saying in two lines what you understand the issue needs, then read, then draw.",
  );
  return L.join("\n");
}

// ── a GitHub issue's steps (gh#221): one Builder at a time, a branch and a PR each ─

/** A step's PR, from gh by its branch: open, merged or closed; null when it has none yet. */
function prOfBranch(branch: string): BranchPr | null {
  try {
    const r = JSON.parse(execFileSync("gh", ["pr", "list", "--head", branch, "--state", "all", "--limit", "1", "--json", "number,url,state,mergedAt"], { cwd: leadHome(), encoding: "utf8", timeout: 30_000 })) as { number: number; url: string; state: string; mergedAt: string | null }[];
    return r[0] ? { number: r[0].number, url: r[0].url, state: r[0].state === "MERGED" ? "merged" : r[0].state === "CLOSED" ? "closed" : "open", merged: r[0].mergedAt } : null;
  } catch { return null; } // gh unreachable: nothing merged as far as we know
}

/** Where an issue's steps run: each on its own branch from origin/main in the issue's worktree (launchIssue's), its Builder in a seat window. */
function issueStepIo(t: Ticket, n: number, p: Plan): IssueIo {
  const key = `gh#${n}`, wt = issueWorktreePath(n);
  // Git through the issue's ticket's repo (Mission Control's own), else the checkout this ops runs from.
  const projRepo = t.project_id ? listProjects().find((x) => x.id === t.project_id)?.repo : null;
  const top = git(projRepo && fs.existsSync(projRepo) ? projRepo : leadHome(), "rev-parse", "--show-toplevel");
  return {
    branch: (_s, branch) => {
      try { git(top, "fetch", "--quiet", "origin", "main"); } catch { /* offline: from what's here */ }
      const base = (() => { try { git(top, "rev-parse", "--verify", "--quiet", "origin/main"); return "origin/main"; } catch { return "main"; } })();
      const has = (() => { try { git(top, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`); return true; } catch { return false; } })();
      if (!fs.existsSync(wt)) git(top, "worktree", "add", ...(has ? [wt, branch] : ["-b", branch, wt, base]));
      else {
        if (git(wt, "status", "--porcelain")) throw new Error(`${wt} has uncommitted changes: commit or set them aside, then ops plan next ${key}`);
        git(wt, "switch", ...(has ? [branch] : ["-c", branch, base]));
      }
      return { worktree: wt, base: git(wt, "rev-parse", "HEAD") };
    },
    wake: (s, r) => {
      // gh unreachable: the brief still goes, with the issue's number for its title.
      const is = (() => { try { return JSON.parse(execFileSync("gh", ["issue", "view", String(n), "--json", "title,url"], { cwd: top, encoding: "utf8", timeout: 30_000 })) as { title: string; url: string }; } catch { return { title: `#${n}`, url: `https://github.com/${repoSlug(top)}/issues/${n}` }; } })();
      const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}.md`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, issueStepBrief({ n, title: is.title, url: is.url, p, s, r, ops: opsBinPath(), context: contextBlock(key) }));
      const title = `${t.id} · #${n} · ${s.id} builder`;
      const env = launchEnv(t.id, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: "", OPS_SEAT: `seat:${key}:${s.id}:builder` });
      // A new worktree gets its own packages before Claude starts (gh#87), as launchIssue's does.
      const npm = needsInstall(r.worktree) ? `echo "Mission Control · installing this worktree's own packages (npm ci)…"; npm ci --no-audit --no-fund || echo "npm ci failed; carrying on without it"; ` : "";
      const script = `printf '\\033]0;${title}\\007'; cd ${sh(r.worktree)} && { ${npm}${envVars(env)} claude "$(cat ${sh(file)})"${seatDeny()}; }; exec $SHELL -l`;
      return openTerminal(t.id, r.worktree, script, title).surface;
    },
    close: (surface) => closeAgentWindow(surface),
    hot: hotFor(key),
    context: () => contextRefusal(key), // no Builder without the ticket's context file (gh#291)
  };
}

/** An issue's runner, once: each step's PR from gh, then the next step if everything before it merged; with rewake, the Builder at work reopens if its window closed. */
function scheduleIssue(t: Ticket, n: number, o: { rewake?: boolean } = {}): { started: string | null; branch?: string; woke?: string; why?: string } {
  const key = `gh#${n}`, c = readCrew(key), p = readPlanFile(key);
  if (!plan.onPlan(c) || !p || p.status !== "approved") return { started: null, why: `${key}'s plan isn't approved` };
  noteMerges(c, prOfBranch);
  const io = issueStepIo(t, n, p);
  const started = startIssueStep(c, p, io);
  let woke: string | undefined;
  const at = Object.entries(c.plan.issue ?? {}).find(([, r]) => r.pr?.merged === undefined && !r.pr?.closed);
  if (!started && o.rewake && at && !(at[1].surface && openSurfaces().has(at[1].surface))) {
    const s = p.steps.find((x) => x.id === at[0]);
    if (s) { at[1].surface = io.wake(s, at[1]); woke = at[0]; log(c, `${at[0]}'s Builder window opened again, in its own worktree.`); }
  }
  saveCrew(c);
  // Why nothing started: the step at work hasn't merged, one is stuck, or they all have.
  const why = started || woke ? undefined
    : at ? `${at[0]} is ${at[1].done ? "ready for Lannon's review" : "being built"}: the next step starts once it merges`
    : Object.values(c.plan.stuck ?? {})[0] ?? "every step has merged";
  return { started, ...(started ? { branch: c.plan.issue![started].branch } : {}), ...(woke ? { woke } : {}), ...(why ? { why } : {}) };
}

/** A Jira plan's epic (gh#327): the board's, else its kick-off's or the roadmap that places it. */
const planEpic = (key: string): string | null => epicOf(key) ?? epicOfPlan(key);

/** The north-star world for a plan's asks (northstar-cli.ts), read and written in this process: liveNorthStarIo's, without its lazy imports. */
function northIo(epic: string): NorthStarIo {
  return {
    now, read: () => readNorthStarFile(epic), version: (n) => readNorthStarVersion(epic, n), save: (ns: NorthStar) => saveNorthStar(ns),
    decide: (d) => { addDecision(d); },
    tellPm: (text, k) => { const seat = seatOf({ role: "pm", scope: epic }); if (seat) postInbox(seat, { kind: "roadmap", key: k, from: "Mission Control", text }); },
  };
}

/** The real world for plan-cli on one ticket: the Planner's window, Jira, the plan file, Lannon's bell and the task lead. An issue (gh#N) has no Jira and no task lead. */
function planIo(t: Ticket, key: string, c: Crew): plan.PlanIo {
  const issue = isIssueKey(key), n = issueOf(key)!;
  const env = () => ({ OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: "", OPS_SEAT: c.plan?.planner?.id ?? `seat:${key}:planner` });
  // An issue's Planner (gh#220): its own read-only worktree beside the issue's, and its own brief.
  const worktree = () => (issue ? issuePlannerWorktree(n) : plannerWorktree(t, key));
  const cwd = () => c.plan?.planner?.worktree ?? worktree();
  const title = `${t.id} · ${issue ? `#${n}` : key} · planner`;
  return {
    read: () => readPlanFile(key),
    save: (p) => savePlan(p),
    blueprint: () => knownBlueprint(),
    north: () => { const e = issue ? key : planEpic(key); if (!e) return null; const cur = issue ? null : readNorthStarFile(e); return { epic: e, star: readNorthStar(e, leadHome()), proposed: cur?.status === "proposed" ? cur : null }; },
    proposeNorth: (e, draft, from) => {
      const ns = proposeNorthStar(e, draft, northIo(e), from).northStar, added = ns.design.parts.filter((x) => x.planned && !x.files.length).map((x) => x.label);
      const pm = seatOf({ role: "pm", scope: e });
      if (pm) postInbox(pm, { kind: "roadmap", key: `northstar-asked:${e}:v${ns.version}:${from}`, from: `${key}'s Planner`, text: `[From ${key}'s Planner · via Mission Control, not Lannon] ${from} needs a north-star part ${e} hasn't got: v${ns.version} is proposed with it (${added.join(", ")}) and waits on Lannon's word (${opsBinPath()} northstar show ${e}). The steps on it wait; the rest of the plan runs. Tell him in one line.` });
      return ns;
    },
    subtasks: () => (issue ? null : subtasksOfKey(key)?.map((x) => ({ key: x.key, open: x.open })) ?? null),
    worktree,
    spawn: (brief) => spawnClaude(t, cwd(), brief, title, env()),
    resume: (session) => resumeClaude(t, cwd(), session, title, env()),
    brief: (note) => (issue ? issuePlannerBrief(t, readIssue(n), cwd(), note) : plannerBrief(t, key, note)),
    tell: (surface, text, msg) => (msg ? tellSeat(typeIntoPane, surface, text, msg, { seat: seatName(surface), via: "ops" }, { ring: "try" }) : typeInto(surface, text)),
    alive: (surface) => !!surface && openSurfaces().has(surface),
    close: (surface) => closeAgentWindow(surface),
    dropWorktree: (wt) => { try { const top = git(wt, "rev-parse", "--path-format=absolute", "--git-common-dir").replace(/\/\.git$/, ""); git(top, "worktree", "remove", "--force", wt); } catch { /* already gone */ } },
    ping: (p) => { gatePing(key, p, (q) => addPing({ kind: q.kind, key, dept: issue ? "mc" : deptOf(t.id), subtask: "plan", title: q.title, body: q.body }), { mustAsk: !!c.plan?.ask?.mustAsk }); },
    answered: (kind) => { markSeenWhere({ key, subtask: "plan", kind }); },
    lead: (text, k) => { if (issue) return; const lead = seatOf({ role: "manager", key }); if (lead) postInbox(lead, { kind: "plan", key: k, text }); },
    decide: (d) => { addDecision({ ...d, key }); },
    ...(issue ? {} : { makeSubtask: (title: string, body: string) => makeSubtask(key, title, body) }),
  };
}

/** Approve's Jira step (gh#328, plan-cli writeDates): each open sub-task's Target dates from its change set, never Due date. An issue's plan has none. */
async function writePlanDates(key: string): Promise<plan.DatesWritten | { error: string }> {
  if (isIssueKey(key)) return { wrote: [], skipped: [], failed: [] };
  const { deckForWrite, setSubtaskDates } = await import("../lib/plan-deck-read.ts");
  const c = readCrew(key);
  let dept = "";
  try {
    const w = await plan.writeDates(c, { read: () => readPlanFile(key), save: savePlan, now,
      deck: async (p) => { const d = await deckForWrite(key, p, now()); if (d) dept = d.dept; return d; },
      setDates: (sub, p) => setSubtaskDates(dept, sub, p) });
    saveCrew(c);
    return w;
  } catch (e) { if (e instanceof plan.Refused) return { error: e.message }; throw e; }
}
/** What the Jira step did, in one line for the answer. */
const datesWords = (key: string, w: plan.DatesWritten | { error: string }) => "error" in w ? `Jira's sub-task dates weren't written: ${w.error}`
  : !w.wrote.length && !w.failed.length ? "Jira's sub-tasks already have these Target dates; nothing written."
  : `Jira: ${w.wrote.length} of ${w.wrote.length + w.failed.length} sub-task${w.wrote.length + w.failed.length === 1 ? "" : "s"} given their change set's Target start and end${w.failed.length ? `; ops plan write ${key} writes the rest` : ""}. Due dates left alone.`;

// ── the kick-off (gh#193 193-4; an epic's, gh#347) ───────────────────────────

/** Why one kick-off refused: `ops kickoff <KEY>` dies with it, an epic's kick-off lists it and goes on. */
class KickRefused extends Error {}
const no = (m: string): never => { throw new KickRefused(m); };

/** `ops kickoff <KEY>`'s whole act on one ticket: its result, or a KickRefused with why. */
async function kickoffKey(key: string, because: string, a: Args): Promise<Record<string, unknown>> {
  if (!JIRA_KEY.test(key)) no(isIssueKey(key) ? `${key} is an issue: it plans with ops launch ${key} --plan` : `${key} isn't a Jira key`);
  if (process.env.OPS_SEAT || process.env.OPS_WORKER) no("a seat can't kick off a plan: the project manager, the task lead, or Lannon from the Workshop");
  const sender = currentSessionRole();
  if (sender === "manager" && process.env.OPS_LAUNCH_JIRA && planKeyOf(process.env.OPS_LAUNCH_JIRA) !== key) no(`you're ${process.env.OPS_LAUNCH_JIRA}'s task lead: a task lead only kicks off its own ticket`);
  const by = a.by === "pm" || a.by === "task-lead" || a.by === "workshop" ? a.by : sender === "pm" ? "pm" : sender === "manager" ? "task-lead" : "workshop";
  const [{ readKickoffParts, SOURCES, SlowSource }, { assemble }, store] = await Promise.all([import("../lib/kickoff-read.ts"), import("../lib/kickoff.ts"), import("../lib/plan-store.ts")]);
  // Where it sits, read beside Jira and gh (gh#320); --timings says each source's time, --progress the same as JSON lines for the Workshop.
  const board = boardRowOf(key);
  const where = async () => { const { row } = await board; return { dept: row?.dept ?? null, epic: row && !row.isEpic ? row.epic || null : null }; };
  if (a.progress === true) console.error(JSON.stringify({ sources: SOURCES }));
  const onTime = (t: { label: string; ms: number; late?: true }) => console.error(a.progress === true ? JSON.stringify({ progress: t }) : `${t.label.padEnd(30)} ${String(t.ms).padStart(6)} ms${t.late ? "  (too slow)" : ""}`);
  const parts = await readKickoffParts(key, where, undefined, { onTime: a.timings === true || a.progress === true ? onTime : undefined, slow: process.env.OPS_KICKOFF_SLOW || undefined })
    .catch((e: unknown) => no(e instanceof SlowSource ? `${e.message}: the kick-off can't be read without it` : String(e)));
  const { epic } = await where(), { answered } = await board;
  if (sender === "pm" && epic !== process.env.OPS_CHAIN_SCOPE) no(!answered ? `can't check which project ${key} is in: Mission Control's board on :3010 isn't answering` : `${key} is ${epic ? `in ${epic}` : "in no project"}, not in ${process.env.OPS_CHAIN_SCOPE}: a project manager only kicks off its own project's tickets`);
  // A ticket on the build loop (gh#331): the loop's part, always in the preview; kicked off only with --from-loop.
  const c0 = readCrew(key), fromLoop = a["from-loop"] === true, dry = a.dry === true || a["dry-run"] === true;
  if (fromLoop && !c0.loop) no(`${key} isn't on the build loop: kick it off without --from-loop`);
  if (!dry && c0.loop && !fromLoop && !c0.plan?.fromLoop) no(`${key} is on the build loop (${c0.loop.branch}): it keeps running as it is. To move it onto a plan, kick it off from the loop: ops kickoff ${key} --from-loop --because "<his words>"`);
  if (fromLoop && c0.workers.some(isActive)) no(`${key} still has agents working on the old path: finish or stop them first`);
  const loopOf = c0.loop && (dry || fromLoop) ? loopPart(c0.loop, c0.log, parts.subtasks) : undefined;
  const k = assemble({ key, at: now(), by, words: because, ...parts, ...(loopOf ? { loop: loopOf } : {}) });
  const rows = loopOf ? becomes(loopOf, parts.subtasks) : undefined;
  if (dry) {
    if (rows && a.progress !== true) console.error(`What each of ${key}'s sub-tasks becomes on a plan${fromLoop ? "" : " (kick off with --from-loop)"}:\n${becomesTable(rows)}`);
    return { ok: true, dry: true, key, file: store.kickoffFile(key), payload: k, ...(rows ? { becomes: rows, fromLoop: true } : {}), open: c0.plan?.planner ? "the Planner already drawing hears it" : c0.loop ? "a Planner opens beside the loop, which keeps running" : "a Planner opens" };
  }
  const t = listTickets().filter((x) => x.status === "open" && x.aliases.some((y) => planKeyOf(y) === key)).sort((p, q) => q.id.localeCompare(p.id))[0] ?? resolveJira(key)?.t ?? no(`no Mission Control ticket for ${key}`);
  const c = readCrew(key);
  const io: plan.KickoffIo = { ...planIo(t, key, c), readKickoff: () => store.readKickoffFile(key), saveKickoff: store.saveKickoffFile, file: store.kickoffFile(key) };
  const r = (() => { try { return plan.kickoff(c, { lead: by !== "workshop", because }, k, io); } catch (e) { if (e instanceof plan.Refused) no(e.message); throw e; } })();
  saveCrew(c);
  return { ok: true, key, hash: k.hash, file: store.kickoffFile(key), ...r, note: r.started ? "The Planner is reading, with the project manager's context. Its plan shows on the map once it proposes; nothing is built until Lannon approves." : "A Planner is already drawing this ticket: it has his words now. No second Planner opened." };
}

/** `ops kickoff --epic <EPIC> --because "<his words>" [--dry]` (gh#347): the PM's seat or Lannon's terminal; never a task lead's or a seat's. */
async function kickoffEpicCmd(a: Args) {
  const epic = planKeyOf(str(a.epic) ?? die('usage: ops kickoff --epic <EPIC> --because "<his words>" [--dry]'));
  if (isIssueKey(epic)) die(`${epic} is a Mission Control epic: its issues plan with ops launch gh#N --plan, not a kick-off`);
  if (!JIRA_KEY.test(epic)) die(`${epic} isn't a Jira key`);
  const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
  if (process.env.OPS_SEAT || process.env.OPS_WORKER) die("a seat can't kick off a plan: the project manager, or Lannon from his terminal");
  const sender = currentSessionRole();
  if (sender === "manager") die("a task lead only kicks off its own ticket: ops kickoff <its KEY>");
  if (sender === "pm" && epic !== process.env.OPS_CHAIN_SCOPE) die(`you're ${process.env.OPS_CHAIN_SCOPE}'s project manager: a project manager only kicks off its own project's tickets`);
  const [{ kickoffEpic }, { readRoadmapFile }] = await Promise.all([import("../lib/kickoff-epic.ts"), import("../lib/roadmap-store.ts")]);
  const map = readRoadmapFile(epic);
  const rows = (map?.dept && DEPT_NAMES[map.dept] ? boardRows(map.dept) : allRows()).filter((r) => r.epic === epic && !r.isEpic);
  if (!rows.length) die(!allRows().length ? `can't read ${epic}'s tickets: Mission Control's board on :3010 isn't answering` : `${epic} has no tickets on any department's board`);
  const leads = new Set(listTickets().flatMap((t) => t.segments).filter((g) => g.role === "manager" && g.jira_key).map((g) => planKeyOf(g.jira_key!)));
  const r = await kickoffEpic(epic, { dry: a.dry === true }, {
    rows: () => rows, roadmap: () => map, crew: readCrew, plan: readPlanFile, hasLead: (k) => leads.has(k),
    kick: (k) => kickoffKey(k, because, a),
  });
  out({ ok: true, ...r, note: r.dry ? "Nothing started: these would." : r.started.length ? "Each started ticket has a Planner drawing; nothing is built until Lannon approves its plan." : "Nothing started." });
}

// ── a planned ticket's steps (gh#174 piece 4, plan-run.ts) ───────────────────

/** Makes a Jira sub-task under the ticket, its key or null; the parent's project and the Sub-task type, read from Jira. */
function makeSubtask(key: string, title: string, body: string): string | null {
  try {
    const p = jiraGet<{ fields?: { project?: { key: string } } }>(`/issue/${key}`, { fields: "project" });
    const project = p.fields?.project?.key ?? key.split("-")[0]; // a Jira key's prefix is its project
    const types = jiraGet<{ id: string; name: string; subtask: boolean }[]>("/issuetype");
    const type = types.find((x) => x.subtask && /sub-?task/i.test(x.name)) ?? types.find((x) => x.subtask);
    if (!type) return null;
    const r = jiraPost<{ key?: string }>("/issue", { fields: { project: { key: project }, parent: { key }, issuetype: { id: type.id }, summary: title, description: body } });
    return r?.key ?? null;
  } catch (e) { console.error(`ops: Jira refused the sub-task: ${(e as Error).message.slice(0, 300)}`); return null; }
}

/** The Builder's brief on a step: the loop's own, then what the step is, what it waits on and who waits on it. */
function stepBrief(t: Ticket, key: string, l: Loop, item: Item, note?: string): string {
  const p = readPlanFile(key), s = p ? planStepOf(p, item.key) : null;
  const after = p && s ? p.steps.filter((x) => x.depends_on.includes(s.id)) : [];
  // A change set holding a sub-task closed on the loop without a merge (gh#331): its branch starts from that work's tag.
  const tags = readCrew(key).plan?.fromLoop?.tags ?? {}, tagged = s ? subsOf(s).find((k) => tags[k.toUpperCase()]) : undefined;
  const lines = s && p ? [
    `You are the Builder for step ${s.id} of ${key}'s plan r${p.revision}, which Lannon approved: "${s.title}" (${subsOf(s).length > 1 ? `sub-tasks ${subsOf(s).join(", ")}, one PR` : `sub-task ${item.key}`}). Build this step and nothing else; each step has a Builder of its own. Work on it on your own; he checks in through Mission Control.`,
    ...(s.why ? [`- Why it's one PR: ${s.why}`] : []),
    `- Your worktree is ${l.worktree}, on branch ${l.branch}: this step's alone. Work only here. Never touch other checkouts.`,
    ...(s.changes.length ? [`- It changes: ${s.changes.join(", ")}.`] : []),
    tagged ? `- Your branch starts from ${tags[tagged.toUpperCase()]}, not main: the commits ${tagged} made on the loop before it was closed without a merge. Read them first (git log origin/main..HEAD) and build on them; the PR carries them.`
      : s.depends_on.length ? `- It builds on ${s.depends_on.join(", ")}, already merged into main, which your branch starts from.` : "- It waits on nothing: your branch starts from main.",
    ...(after.length ? [`- ${after.map((x) => `${x.id} ("${x.title}")`).join(", ")} wait${after.length === 1 ? "s" : ""} on it: keep its interfaces to what the plan says, so ${after.length === 1 ? "that step builds" : "they build"} on it cleanly.`] : []),
    ...contextBlock(key), // the Planner's context file, whole (gh#291); a brief without it is never sent
  ] : undefined;
  return builderBrief(t, key, l, item, note, lines);
}

// The hot-file board (gh#259): a due step in Mission Control's repo that would build on a hot file
// another of its plans holds waits, and the Director is told why.
const hotFor = (key: string) => (inMc(key, leadHome()) ? hotGate(key, () => mcPlans(leadHome()), (w, why) => {
  postInbox(seatOf({ role: "director", scope: MC_SCOPE })!, { kind: "hot-file", key: `hot:${w.key}:${w.step}:${w.file}`, from: "the hot-file board", text: `[Mission Control · the hot-file board · not Lannon] ${w.key} ${w.step} is due to start, but it ${why}. Let it through only if both can safely build on it at once; else it starts by itself when ${w.heldBy.key} ${w.heldBy.step} merges. \`${opsBinPath()} hot\` shows the board.` });
}) : undefined);

/** Lannon refused a north-star version (gh#327): each plan that asked for it (its `from`, "<KEY> r<n>, S<n>") has its asks marked refused and its Planner told. */
function northRefusedPlans(epic: string, version: number, words: string, from: string[]): string[] {
  const told: string[] = [];
  for (const k of new Set(from.map((f) => planKeyOf(f.split(/[\s,]/)[0])))) {
    const t = listTickets().find((x) => x.status === "open" && x.aliases.some((y) => planKeyOf(y) === k)), c = readCrew(k);
    if (!t || !plan.onPlan(c)) continue;
    try { if (plan.northRefused(c, epic, version, words, planIo(t, k, c)).length) told.push(k); }
    catch (e) { log(c, `${k}'s Planner couldn't be told the north star was refused: ${(e as Error).message.slice(0, 200)}`); }
    saveCrew(c);
  }
  return told;
}

/** Runs the scheduler for a planned ticket and saves what it started (ops plan next, after approve and after a step frees). */
function scheduleSteps(t: Ticket, key: string): { started: string[]; ready: string[] } {
  const c = readCrew(key);
  const p = readPlanFile(key);
  if (!plan.onPlan(c) || !p || p.status !== "approved") return { started: [], ready: [] };
  if (c.plan.north) plan.liftHeld(c, readNorthStar(c.plan.north.epic, leadHome())); // an approved north-star part frees its steps (gh#327)
  const projRepo = t.project_id ? listProjects().find((x) => x.id === t.project_id)?.repo : null;
  const r = startSteps(c, p, {
    worktree: (id, from, o) => {
      if (!projRepo || !fs.existsSync(projRepo)) throw new Error(`ticket ${t.id}'s project has no repo to make a worktree from`);
      const top = git(projRepo, "rev-parse", "--show-toplevel");
      const wt = ensureWorktree(top, key, id, from);
      // From a tag (gh#331): the review diff starts where that work left main, so the Reviewer sees the kept commits too.
      const base = o?.tag && from ? (() => { try { return git(top, "merge-base", "origin/main", from); } catch { return wt.base; } })() : wt.base;
      // A new step worktree gets its own packages (gh#87), installed in the window before Claude starts.
      return { repo: top, worktree: wt.worktree, base };
    },
    // A step on approved work not merged yet starts on it (plan-git.ts): one head, or several merged by Mission Control.
    stackBase: (on) => { if (!projRepo || !fs.existsSync(projRepo)) throw new Error(`ticket ${t.id}'s project has no repo`); return stackBase(git(projRepo, "rev-parse", "--show-toplevel"), on); },
    wakeBuilder: () => { /* after the save below: the wake reads the step from the saved crew */ },
    hot: hotFor(key),
    context: () => contextRefusal(key), // no Builder without the ticket's context file (gh#291)
  });
  saveCrew(c);
  for (const id of r.started) {
    const c2 = readCrew(key) as plan.Planned;
    const v = stepView(c2, id);
    try { loop.wake(v, "builder", v.loop.items[0], loopIo(t, key, v.loop)); saveCrew(c2); }
    catch (e) { log(c2, `${id}'s Builder couldn't be woken: ${(e as Error).message.slice(0, 200)}. ops plan next ${key} tries again.`, null, v.loop.items[0].key); saveCrew(c2); }
  }
  // The checks he added (gh#193 193-6): each starts once its step is approved, in its own window on that approved head.
  const c3 = readCrew(key) as plan.Planned;
  if (projRepo && fs.existsSync(projRepo) && checks.dueChecks(p, c3.plan).length) {
    const top = git(projRepo, "rev-parse", "--show-toplevel");
    checks.startChecks(c3, p, {
      worktree: (id, head) => checkWorktree(top, key, id, head),
      spawn: (brief, wt, seat) => spawnClaude(t, wt, brief, `${t.id} · ${key} · ${seat.split(":")[2]} check`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: "", OPS_SEAT: seat }),
      // The ticket's context file too, when it's there (gh#291): a check on a plan from before it runs without one.
      brief: (ch, head, wt) => [checks.checkBrief(key, ch, p.steps.find((s) => s.id === ch.after)!, head, wt, opsBinPath(), uiStep(p, ch.after)), ...(contextRefusal(key) ? [] : contextBlock(key))].join("\n"),
    });
    saveCrew(c3);
  }
  return r;
}

/**
 * A check's evidence file (gh#290): its entries, screenshots resolved from the file's folder and kept
 * under ~/.ops/drafts/<KEY>/checks/<C1>/ (the check's worktree moves on); none when --evidence wasn't given.
 */
function checkEvidence(key: string, id: string, flag: unknown): Evidence[] {
  if (flag === undefined) return [];
  const file = path.resolve(str(flag) ?? die("--evidence needs its file: --evidence evidence.json"));
  const raw = (() => { try { return JSON.parse(fs.readFileSync(file, "utf8")) as unknown; } catch (e) { return die(`can't read ${file}: ${(e as Error).message}`); } })();
  const dir = path.dirname(file), keep = path.join(OPS_HOME, "drafts", key, "checks", id);
  const abs = (s: unknown) => (typeof s === "string" ? path.resolve(dir, s) : s);
  const list = (Array.isArray(raw) ? raw : (raw as { evidence?: unknown })?.evidence) as unknown;
  const entries = Array.isArray(list) ? list.map((e) => (e && typeof e === "object" ? { ...e, screenshot: abs((e as Evidence).screenshot), shots: Array.isArray((e as Evidence).shots) ? (e as Evidence).shots!.map(abs) : (e as Evidence).shots } : e)) : raw;
  const r = readEvidence(entries, (f) => fs.existsSync(f));
  if (r.problems.length) die(`the evidence in ${file} isn't ready:\n- ${r.problems.join("\n- ")}`);
  const kept = (f: string) => {
    if (f.startsWith(keep + path.sep)) return f;
    fs.mkdirSync(keep, { recursive: true });
    const to = path.join(keep, `${Date.now().toString(36)}-${path.basename(f)}`);
    fs.copyFileSync(f, to);
    return to;
  };
  return r.evidence.map((e) => ({ ...e, ...(e.screenshot ? { screenshot: kept(e.screenshot) } : {}), ...(e.shots ? { shots: e.shots.map(kept) } : {}) }));
}

/** The git a planned ticket's restacks run on (plan-restack.ts): its repo's origin/main, stacked bases, a move in the step's own worktree. */
function restackGit(t: Ticket, key: string): RestackGit | null {
  const projRepo = t.project_id ? listProjects().find((x) => x.id === t.project_id)?.repo : null;
  if (!projRepo || !fs.existsSync(projRepo)) return null;
  const top = git(projRepo, "rev-parse", "--show-toplevel");
  return { main: () => originMain(top), base: (on) => stackBase(top, on), move: (l, id, oldBase, newBase) => restack(l.worktree, l.branch, key, id, oldBase, newBase) };
}

/** Restacks what can move now, saves, and returns what happened (ops plan next, the heartbeat, and a step's done). */
function restackSteps(t: Ticket, key: string, only?: string): Moved[] {
  const c = readCrew(key) as plan.Planned, p = readPlanFile(key), g = restackGit(t, key);
  if (!plan.onPlan(c) || !p || p.status !== "approved" || !g) return [];
  const r = restackPlan(c, p, g, only);
  if (r.length) saveCrew(c);
  return r;
}

/** After a step's command (plan-desk.ts): a held Reviewer wake is noted; an approved step's Builder window closes; the desk lets go of a step no longer in review. */
function settleStep(t: Ticket, key: string, c: plan.Planned, step: string, held: boolean) {
  const l = c.plan.steps![step], i = l.items[0];
  if (held) log(c, `${i.key} waits in line for the Reviewer, which is on ${c.plan.desk?.on}.`, null, i.key);
  if (builderIdle(l) && l.seats.builder.surface) {
    closeAgentWindow(l.seats.builder.surface);
    l.seats.builder.surface = null;
    log(c, `${step}'s Builder window closed: the Reviewer approved ${i.key}, so its slot is free. Its conversation is kept for a send-back.`, null, i.key);
  }
  // The desk's step had its verdict here: its Reviewer window closes; drainDesk (after the save) wakes the next.
  if (c.plan.desk?.on === step && !(i.state === "in review" && i.rounds.at(-1)?.verdict !== "approved")) releaseDesk(c, step, { close: (s) => closeAgentWindow(s) });
}

/** The next step in line gets the Reviewer, through the same wake the loop uses (its own conversation, resumed for a later round). */
function drainDesk(t: Ticket, key: string) {
  const c = readCrew(key) as plan.Planned;
  if (!plan.onPlan(c) || c.plan.desk?.on) return;
  let woke: string | null = null;
  drain(c, (next, note) => {
    const v = stepView(c, next), l = v.loop;
    const d = deskIo(c, next, loopIo(t, key, l));
    try { loop.wake(v, "reviewer", l.items[0], d.io, note ?? `${l.items[0].key} is next for review: the Builder finished it and it waited its turn. Its report: ${l.items[0].report ? `${l.items[0].report}/index.html` : "(none)"}.`, { kind: "resubmitted", key: `desk:${next}:round-${l.items[0].rounds.length + 1}`, seat: l.seats.reviewer.id }); woke = next; }
    catch (e) { log(c, `The Reviewer couldn't be woken on ${next}: ${(e as Error).message.slice(0, 200)}. The heartbeat tries again.`, null, l.items[0].key); c.plan.desk!.on = null; c.plan.desk!.line.unshift({ step: next, at: now(), ...(note ? { note } : {}) }); }
  });
  if (woke !== null || c.plan.desk) saveCrew(c);
}

/** The branch reset for the CLI's own ways of freeing the branch (a closed item): the same rule the watcher runs. */
const loopReset = (l: Loop, key: string) => (sub: string, merged: boolean) => resetToMain(l.worktree, key, sub, merged, loopCurrent(l)?.key ?? null);

/** The PR's title and body from the item's delivery report, the same shape the old path wrote. */
function loopPrText(l: Loop, item: Item): { title: string; body: string } {
  const input = item.report && fs.existsSync(path.join(item.report, "report.json")) ? (JSON.parse(fs.readFileSync(path.join(item.report, "report.json"), "utf8")) as { input: ReportInput }).input : null;
  const slug = repoSlug(l.worktree);
  const sha = (() => { try { return git(l.worktree, "rev-parse", "HEAD"); } catch { return ""; } })();
  const img = (f: string) => `![](https://github.com/${slug}/blob/${sha}/docs/pr-assets/${item.key.toLowerCase()}/${path.basename(f)}?raw=true)`;
  const pairs = (input?.before_after ?? []).map((p) => `| ${img(p.before.file)} | ${img(p.after.file)} |\n| ${p.before.caption} | ${p.after.caption} |`).join("\n");
  const body = [
    "## What", "", input?.summary ?? item.summary ?? "", "",
    ...(input?.why ? [input.why, ""] : []),
    ...(input?.changes?.length ? ["## Changes", "", ...input.changes.map((c) => `- ${c.where ? `\`${c.where}\`: ` : ""}${c.what}`), ""] : []),
    ...(pairs ? ["## Before and after", "", "| Before | After |", "|---|---|", pairs, ""] : []),
    ...((input?.shots ?? []).length ? ["## Screenshots", "", ...input!.shots!.map((x) => `${img(x.file)}\n${x.caption}\n`)] : []),
    ...(input?.checks?.length ? ["## Tests", "", ...input.checks.map((c) => `- ${c.passed ? "✓" : "✗"} ${c.name}: ${c.result}`), "", `Reviewed by the ticket's Reviewer seat (${item.rounds.length} round${item.rounds.length === 1 ? "" : "s"})${item.verdict ? `; task lead's verdict: ${item.verdict.ready ? "ready" : "not ready"}, ${item.verdict.why}` : ""}.`, ""] : []),
    ...(input?.notes?.length ? ["## Not in this PR / notes", "", ...input.notes.map((n) => `- ${n}`), ""] : []),
    "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
  ].join("\n");
  return { title: `[${item.key}] ${(input?.title ?? item.summary ?? item.key).replace(/\s+/g, " ").slice(0, 90)}`, body };
}

/** The screenshots from the item's report go on the branch, so the PR body can show them. */
function commitPrAssets(l: Loop, item: Item) {
  if (!item.report || !fs.existsSync(path.join(item.report, "report.json")) || !fs.existsSync(l.worktree)) return;
  const input = (JSON.parse(fs.readFileSync(path.join(item.report, "report.json"), "utf8")) as { input: ReportInput }).input;
  const shots = [...(input.before_after ?? []).flatMap((p) => [p.before, p.after]), ...(input.shots ?? [])];
  if (!shots.length) return;
  const assets = path.join(l.worktree, "docs", "pr-assets", item.key.toLowerCase());
  fs.mkdirSync(assets, { recursive: true });
  for (const x of shots) { const src = path.join(item.report, path.basename(x.file)); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(assets, path.basename(x.file))); }
  try { git(l.worktree, "add", assets); git(l.worktree, "commit", "-q", "-m", `[${item.key}] docs: before/after screenshots for the PR\n\nCo-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`); } catch {}
}

/** The ticket's loop, made on first use from the project's repo: one branch and one worktree for the ticket. */
function loopFor(t: Ticket, key: string, crew: Crew, dry: boolean): Loop {
  if (crew.loop) return crew.loop;
  const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
  const repo = projRepo && fs.existsSync(projRepo) ? projRepo : die(`ticket ${t.id}'s project has no repo to make a worktree from`);
  const top = git(repo, "rev-parse", "--show-toplevel");
  if (dry) return fromWorkers(key, crew.workers, { repo: top, worktree: `${process.env.HOME}/repos/${path.basename(top)}-${key.toLowerCase()}`, base: "(made on first hand)" });
  const wt = (() => { try { return ensureWorktree(top, key); } catch (e) { return die((e as Error).message); } })();
  const l = fromWorkers(key, crew.workers, { repo: top, worktree: wt.worktree, base: wt.base });
  crew.loop = l;
  log(crew, `The ticket's build loop started: branch ${l.branch}, worktree ${l.worktree}${crew.workers.length ? `; ${crew.workers.length} earlier agent record${crew.workers.length === 1 ? "" : "s"} read as the seats' history` : ""}.`);
  return l;
}

/** Why a ticket can't move to the loop yet: an old agent still holds work on its own branch. */
function oldPathHolds(crew: Crew): string | null {
  const live = crew.workers.filter((w) => w.role === "worker" && ["working", "needs-you", "review", "changes", "approved"].includes(w.state));
  return live.length ? `${live.map((w) => `${w.name} (${w.subtask}, ${w.state})`).join(", ")} still ${live.length === 1 ? "holds" : "hold"} work on the old per-agent path; finish or stop ${live.length === 1 ? "it" : "them"} first` : null;
}

const cmds: Record<string, (a: Args) => void> = {
  create(a) {
    const title = a._[0] ?? die("usage: ops create \"<title>\" [--situation ..] [--project ..] [--alias ..] [--priority P1] [--urgency today] [--resource ..] [--note ..] [--file ..]");
    const t = createTicket({
      title: title!, situation: str(a.situation), project: str(a.project), aliases: arr(a.alias),
      priority: str(a.priority) as Ticket["priority"], urgency: str(a.urgency) as Ticket["urgency"],
      resources: arr(a.resource), notes: arr(a.note), source: (str(a.source) as Ticket["source"]) ?? "self",
    });
    for (const f of arr(a.file)) addArtifact(t, { kind: /\.(png|jpe?g|gif|webp)$/i.test(f) ? "screenshot" : "file", copyFrom: path.resolve(f), label: path.basename(f) });
    out({ ok: true, ticket: getTicket(t.id) });
  },
  // Open a segment on `t` in `cwd`. Shared by `start` (explicit) and `bind` (inferred).
  start(a) {
    // A Jira key (ENTAPPS-191) resolves through Jira: sub-task → its parent, recorded on the session.
    const viaJira = a._[0] && JIRA_KEY.test(a._[0].toUpperCase()) ? resolveJira(a._[0]) : null;
    const t = viaJira?.t ?? must(a._[0]);
    // Start from anywhere: record the segment in the ticket's own worktree, resolved from
    // its history, so no `cd` is needed. `--here` forces the current directory instead.
    const repoOf = (id: string) => listProjects().find((p) => p.id === id)?.repo ?? null;
    const home = a.here === true ? process.cwd() : (ticketHome(t, repoOf) ?? process.cwd());
    openSegment(t, home, viaJira ? { jira_key: viaJira.jira_key, jira_subtask: viaJira.jira_subtask } : {});
    out({ ok: true, ticket_id: t.id, ...(viaJira ? { jira: { key: viaJira.jira_key, subtask: viaJira.jira_subtask ?? null, created_ticket: viaJira.created } } : null), title: t.title, loop_step: loopStep(t), segment: runningSegment(t), context: t.context, star: t.star, where_we_are: t.where_we_are, waiting_on: t.waiting_on, open_flags: openFlags(t), prs: t.prs, recent_journal: t.journal.slice(-3), recent_changelog: t.changelog.slice(-8) });
  },
  // ops launch <KEY> [--general] — the app's "Branch a session from here" / "New session".
  // Opens a new WezTerm window in the ticket's worktree, badged, already on the ticket,
  // with Claude started on a brief: the ticket story, the sub-task and what it waits on,
  // and what earlier sessions on it did. Sessions start here so they always have a home.
  // --dry prints what it would open without opening anything.
  launch(a) {
    const ref = a._[0] ?? die("usage: ops launch <JIRA-KEY|ticket|gh#N> [--general|--task-lead|--pm] [--plan|--no-plan] [--dry]");
    // ops launch <EPIC> --pm: a project manager for a Jira epic, in its own office window.
    if (a.pm === true) { if (!JIRA_KEY.test(ref.toUpperCase())) die("a project is a Jira epic: ops launch <EPIC-KEY> --pm"); return openLead("pm", ref.toUpperCase(), a.dry === true); }
    // ops launch gh#73: one of Mission Control's own GitHub issues (a leaf on the flow map).
    // Its ticket is made the first time, and its session gets the issue's own worktree.
    if (/^gh#\d+$/i.test(ref)) return launchIssue(Number(ref.slice(3)), a.dry === true, a.plan === true ? { plan: true } : a["no-plan"] === true ? { plan: false } : {});
    const viaJira = JIRA_KEY.test(ref.toUpperCase()) ? resolveJira(ref) : null;
    const t = viaJira?.t ?? must(ref);
    const repoOf = (id: string) => listProjects().find((p) => p.id === id)?.repo ?? null;
    // Home: the project's repo first (that's where the work for this ticket lives), else the
    // ticket's last worktree. A session started from the app never lands in the wrong repo
    // just because an earlier session ran somewhere else.
    const projRepo = t.project_id ? repoOf(t.project_id) : null;
    const home = (projRepo && fs.existsSync(projRepo) ? projRepo : null) ?? ticketHome(t, repoOf) ?? leadHome(); // never $HOME: Claude stops at the trust question there
    const key = viaJira?.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x)) ?? null;
    if (a.manager === true) oldName("--manager", "--task-lead");
    const asManager = a["task-lead"] === true || a.manager === true;
    if (asManager && !key) die("the task lead works on a Jira ticket: ops launch <JIRA-KEY> --task-lead");
    const sub = a.general === true || asManager ? null : viaJira?.jira_subtask ?? null;
    const brief = asManager ? managerBrief(key!) : sessionBrief(t, key, sub, a.general === true);
    const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, brief);
    // The window starts Claude straight away, with the brief as its first message, and tells
    // Claude's SessionStart hook (ops bind) which ticket and sub-task this is. The hook then
    // opens the segment from inside Claude, so the segment knows Claude's own session id and
    // transcript, which is what the conversation view reads. Starting the segment from the
    // shell first left it with no transcript at all.
    // OPS_BIN: the SessionStart hook runs this same ops (this branch's), not whatever is on PATH.
    const env = envVars(launchEnv(t.id, { OPS_LAUNCH_JIRA: key ?? "", OPS_LAUNCH_SUB: sub ?? "", OPS_ROLE: asManager ? "manager" : "" }));
    const title = `${t.id} · ${asManager ? `${key} task lead` : sub ?? key ?? ""} · starting…`.replace(/'/g, "");
    const script = `printf '\\033]0;${title}\\007'; echo "Mission Control · ${asManager ? `opening the ${key} task lead` : `starting ${sub ?? key ?? t.id}`}, loading context…"; cd ${JSON.stringify(home)} && ${env} claude "$(cat ${JSON.stringify(file)})"; exec $SHELL -l`;
    if (a.dry === true) return out({ ok: true, dry: true, ticket_id: t.id, jira: key, subtask: sub, cwd: home, brief_file: file, brief, command: script });
    const panes = openSurfaces();
    // One window per sub-task, and one task lead per ticket: a second click brings it forward.
    const run = sub || asManager ? runningSegments(t).find((x) => (asManager ? x.role === "manager" && x.jira_key === key : x.jira_subtask === sub && x.role !== "manager") && isPaneSurface(x.surface_id) && panes.has(x.surface_id)) : undefined;
    if (run) {
      focusPane(run.surface_id!); // activates WezTerm and switches desktop, not just the pane
      fs.rmSync(file, { force: true });
      return out({ ok: true, ticket_id: t.id, jira: key, subtask: sub, segment: run.id, cwd: run.cwd, focused: run.surface_id, already_open: true });
    }
    // A task lead is talked to in the app, not its terminal: start its window behind whatever
    // is in front (WezTerm brings new windows forward; put the app back on top right after).
    const front = asManager ? frontApp() : null;
    const r = openTerminal(t.id, home, script, title);
    if (front && r.pane) refocus(front); // only a WezTerm window comes forward
    out({ ok: true, ticket_id: t.id, jira: key, subtask: sub, task_lead: asManager, manager: asManager, segment: r.segment ?? null, cwd: home, surface: r.surface, pane_id: r.pane, brief_file: file, background: !!front });
  },
  // ops writeup <KEY|EPIC|gh#N|dept> [--part stands|risks --html <file>]… [--outlook <word>] [--line "…"] [--ticket|--project] [--dry]
  // (gh#227): the subject's one living write-up in chapter stand, its facts read fresh, the seat's
  // words for stands and risks. The same section every time; a part Lannon wrote keeps his words.
  writeup(a) {
    const word = a._[0] ?? die("usage: ops writeup <KEY|EPIC|gh#N|dept> [--part stands|risks --html <file>]… [--outlook on track|at risk|blocked|done] [--line \"…\"] [--dry]");
    const ids = arr(a.part), files = arr(a.html), words: Record<string, { status?: string; line?: string; html?: string }> = {};
    if (ids.length !== files.length) die("each --part needs its --html <file>, in pairs");
    return import("../lib/framework-facts.ts").then(async (ff) => {
      ids.forEach((id, i) => { if (!ff.WORD_PARTS.includes(id as never)) die(`--part ${id}: only ${ff.WORD_PARTS.join(" and ")} are words. The others are read from git, gh, Jira and the plan; change one on Lannon's word in the doc.`); words[id] = { html: fs.existsSync(files[i]) ? fs.readFileSync(files[i], "utf8") : die(`no file ${files[i]}`) }; });
      if (str(a.outlook) || str(a.line)) words.stands = { ...words.stands, ...(str(a.outlook) ? { status: str(a.outlook) } : {}), ...(str(a.line) ? { line: str(a.line) } : {}) };
      const gh = (n: number) => new Promise<string | null>((ok) => execFile("gh", ["issue", "view", String(n), "--json", "title", "-q", ".title"], { timeout: 20_000 }, (e, o) => ok(e ? null : o.trim() || null)));
      const w = await ff.writeupOf(word, await ff.liveFactReaders(), { by: process.env.OPS_SEAT || process.env.OPS_ROLE || "you", words, kind: a.ticket === true ? "ticket" : a.project === true ? "project" : undefined, issueTitle: gh });
      for (const m of w.missing) console.error(`left out ${m.part}: ${m.why}`);
      // --dry: the page the section would become (writeupPreview: the write the real one makes, his parts kept), nothing written (gh#232).
      if (a.dry === true) { const { partsOf } = await import("../lib/framework.ts"); const pv = writeupPreview(w.dept, w); return out({ ok: true, dry: true, subject: w.subject, dept: w.dept, doc: pv.doc, section: pv.section, title: w.title, parts: Object.keys(partsOf(pv.html)), kept: pv.kept, suggested: pv.suggested, changed: pv.changed, html: pv.html }); }
      const r = upsertWriteup(w.dept, w);
      if (r.warning) console.error(r.warning);
      out({ ok: true, subject: w.subject, doc: `${r.doc.dept}/${r.doc.id}`, section: r.section.id, made: r.made, wrote: r.wrote, version: r.section.versions.at(-1)!.n, kept: r.kept, open: `${DOCS_URL}/docs/${r.doc.dept}/${r.doc.id}#s=${r.section.id}` });
    }).catch((e) => die((e as Error).message));
  },
  // ops score <JIRA-KEY> [--html] — the ticket's retro scoreboard (lib/scoreboard.ts): every
  // item's review rounds, CI cycles, lines against budget and hours, from the loop and gh.
  // --html prints the Scoreboard section for the completion report, ready to paste.
  score(a) {
    const key = (a._[0] ?? die("usage: ops score <JIRA-KEY> [--html]")).toUpperCase();
    if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
    const c = readCrew(key);
    const s = scoreOf(key, loopOf(c), c.log, historyNow);
    if (!s.rows.length) die(`${key} has no items through the build loop yet`);
    if (a.html === true) return console.log(sectionHtml(s));
    console.log(`${key} · ${scoreLine(s)}`);
    for (const r of s.rows) console.log(`  ${r.key}${r.pr ? ` #${r.pr.number}` : ""} · ${r.state} · rounds ${r.sentBack}/${num(r.yours)} · CI ${num(r.ci)} · ${r.size ? `+${r.size.add} −${r.size.del}` : "lines –"} · ready ${hrs(r.hours.ready)} · merge ${hrs(r.hours.merge)}${r.flags.length ? ` · ${r.flags.map((f) => FLAG_LABEL[f]).join(", ")}` : ""}`);
  },
  // ops brief <JIRA-KEY> — the whole ticket as it stands now, for the manager window (and
  // anyone else). Read-only: Jira, every session on it and what each did, the crew and its log.
  brief(a) {
    const key = (a._[0] ?? die("usage: ops brief <JIRA-KEY>")).toUpperCase();
    if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
    console.log(ticketPicture(key));
  },
  // ops kickoff <KEY> --because "<his words>" [--by pm|task-lead|workshop] [--dry] (gh#193 193-4): the one
  // trigger. The PM runs it when Lannon says "let's work on <KEY>"; the Workshop's Kick off runs it
  // with --by workshop. The payload is read from the PM's own records (kickoff-read.ts), saved as
  // ~/.ops/plans/<KEY>.kickoff.json, and one Planner opens with it; a second kick-off reaches the
  // Planner already drawing. A project manager only its own epic's tickets, as ops tell; a task lead
  // only its own; never a seat. --dry prints the payload and opens nothing (the Workshop's preview).
  // --timings prints each source's time on stderr, --progress the same as JSON lines (gh#320).
  // --epic <EPIC> (gh#347): the epic's ready tickets, each kicked off as above, at most 3 plans at once (kickoff-epic.ts).
  // --from-loop (gh#331): a ticket on the build loop, onto a plan of its open sub-tasks; without it, one on the loop is refused.
  // Its --dry (or --dry-run) prints what each sub-task becomes (kickoff-loop.ts) and writes nothing.
  async kickoff(a) {
    if (a.epic !== undefined) return kickoffEpicCmd(a);
    const key = planKeyOf(a._[0] ?? die('usage: ops kickoff <JIRA-KEY> --because "<his words>" [--by pm|task-lead|workshop] [--from-loop] [--dry] [--timings|--progress], or ops kickoff --epic <EPIC> --because "<his words>" [--dry]'));
    const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
    return kickoffKey(key, because, a).then(out, (e: unknown) => die(e instanceof KickRefused ? e.message : String(e)));
  },
  // ops auto <KEY> on|off --because "<his words>" (gh#193 193-7): auto mode's switch, per ticket. On, a
  // proposed plan with no error is approved for him at once (gh#345, plan-cli.ts autoApprove), and
  // an approved plan runs without stopping for him: what §8.1 holds goes to the Workshop's list instead of
  // Needs you. It never merges, never holds a must-ask, a PR to merge or a seat only he can unstick;
  // never on a Mission Control issue. Each switch is a line in the decision log.
  async auto(a) {
    const usage = 'usage: ops auto <JIRA-KEY> on|off --because "<his words>"';
    const key = planKeyOf(a._[0] ?? die(usage)), v = a._[1];
    if (v !== "on" && v !== "off") die(usage);
    const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
    if (process.env.OPS_SEAT || process.env.OPS_WORKER) die("a seat can't switch auto mode: Lannon from the Workshop, or the task lead or project manager on his word");
    const { autoAllowed } = await import("../lib/auto.ts");
    if (!autoAllowed(key)) die(`${key} is a Mission Control issue: auto mode is never on for one (Lannon reviews every one of their diffs himself)`);
    if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
    const sender = currentSessionRole(), at = now(), on = v === "on";
    const by = sender ? `${roleWord(sender) ?? sender}, on Lannon's word` : "Lannon";
    const c = readCrew(key);
    c.auto = { on, at, by, words: because.slice(0, 400) };
    log(c, `${by} switched auto mode ${v} for ${key}: "${because.slice(0, 160)}". ${on ? "A plan proposed with no error is approved for him at once, its warnings said in his bell, and it runs without stopping for him; a plan with an error or a sub-task left out, a must-ask, a PR to merge and a seat only he can unstick still reach him, and merging stays his." : "Every ping reaches him again, as before."}`);
    saveCrew(c);
    addDecision({ key, id: `auto:${at}`, question: `Auto mode on ${key}`, options: ["on", "off"], recommend: null, because, choice: on ? 0 : 1, answer: on ? "(a) on" : "(b) off", by: "Lannon", from: by, changes: on ? "a proposed plan with no error and no sub-task left out is approved for him; pings §8.1 holds go to the Workshop, not Needs you" : "plans wait on his approval, and every ping reaches Needs you again" });
    return out({ ok: true, key, auto: c.auto, note: on ? "Auto mode is on: the next plan proposed with no error and no sub-task left out is approved for you (any warnings come to your bell as an FYI), and it runs to PRs ready without stopping for you, except a must-ask question, a PR to merge, or a seat only you can unstick. Merging stays yours." : "Auto mode is off: plans wait on your approval, and every ping reaches you again." });
  },
  // ops plan — a big ticket's plan (gh#174, docs/plans-on-the-map.md). Lannon's commands take --because
  // (from the app, or the task lead with --by task-lead quoting him); the Planner's are propose and ask.
  //   ops plan start <KEY> --because "…"           a Planner opens; nothing is built until he approves
  //   ops plan show <KEY> [--json]                   the plan, its status, and what the check said
  //   ops plan propose <KEY> --file <draft.json>     the Planner: checked, refused with every reason, or saved as r+1
  //   ops plan ask <KEY> "<question>" --options …    the Planner: one question for Lannon, with a default (#171)
  //   ops plan tell <KEY> "<words>" [--question id]  Lannon's answer or words, typed into the Planner's window
  //   ops plan change <KEY> "<note>"                 Lannon: back to the Planner with his note; r+1 replaces it
  //   ops plan approve <KEY> --revision <n> --because "…"   Lannon: that revision, exactly; nothing builds yet
  //   ops plan skip <KEY> --because "…"              Lannon: no plan, today's loop
  //   ops plan wake <KEY>                            the Planner's window again (its own conversation)
  //   ops plan next <KEY>                            the scheduler: start the steps that may start now (the heartbeat runs it too)
  //   ops plan write <KEY>                           Jira's sub-tasks: the Target dates an approved revision still owes, never Due date
  plan(a) {
    const sub = a._.shift();
    const usage = "usage: ops plan start|show|propose|ask|tell|change|approve|skip|wake|next|write <JIRA-KEY|gh#N> …";
    const key = planKeyOf(a._[0] ?? process.env.OPS_LAUNCH_JIRA ?? die(usage));
    // One of Mission Control's own GitHub issues (gh#191): its ticket is found by its gh#N alias, never in Jira.
    const issue = isIssueKey(key);
    if (!JIRA_KEY.test(key) && !issue) die(`${key} isn't a Jira key or gh#<issue>`);
    const found = listTickets().filter((x) => x.status === "open" && x.aliases.some((y) => planKeyOf(y) === key)).sort((p, q) => q.id.localeCompare(p.id))[0];
    const t = found ?? (issue ? null : resolveJira(key)?.t ?? die(`no Mission Control ticket for ${key}`));
    const c = readCrew(key);
    // The plan's world, made when a command needs it: an issue with no ticket can still be shown.
    let made: plan.PlanIo | null = null;
    const io = () => (made ??= planIo(t ?? die(`${key} has no Mission Control ticket yet: start it from its leaf on the map`), key, c));
    const b = { lead: a.by === "manager" || a.by === "task-lead", because: str(a.because)?.trim() };
    const run = <T,>(fn: () => T): T => { try { return fn(); } catch (e) { if (e instanceof plan.Refused) die((e as Error).message); throw e; } };
    const planned = () => (plan.onPlan(c) ? c : die(`${key} isn't on a plan${c.plan?.skipped ? " (it was skipped: it runs on the build loop)" : `: ops plan start ${key}`}`));
    // Lannon's switches: no Builder, Reviewer or Planner window may approve, change or skip its own plan.
    const lannons = () => { if (process.env.OPS_SEAT || process.env.OPS_WORKER) die(`only Lannon (from the app, or the task lead on his word) can ${sub} a plan; a seat can't`); };
    switch (sub) {
      case "start": {
        lannons();
        const subs = issue ? null : subtasksOfKey(key);
        if (a.dry === true) return out({ ok: true, dry: true, key, open_subtasks: subs?.filter((x) => x.open).length ?? null, big: (subs?.filter((x) => x.open).length ?? 0) >= BIG_AT, would: c.plan && !c.plan.skipped ? "wake the Planner" : "start a Planner" });
        const r = run(() => plan.start(c, b, io())); saveCrew(c);
        return out({ ok: true, key, plan: r.plan.status, revision: r.plan.revision, planner: r.surface, worktree: c.plan!.planner!.worktree, note: "The Planner is reading. Its plan shows on the map once it proposes it; nothing is built until you approve." });
      }
      case "show": {
        const p = readPlanFile(key);
        if (a.json === true) return out({ key, plan: p, crew: c.plan ?? null });
        console.log(plan.render(p, c));
        return;
      }
      case "propose": {
        const file = str(a.file) ?? draftFile(key);
        const raw = (() => { try { return JSON.parse(fs.readFileSync(path.resolve(file.replace(/^~(?=\/)/, process.env.HOME!)), "utf8")) as unknown; } catch (e) { return die(`can't read the draft ${file}: ${(e as Error).message}`); } })();
        const p = planned();
        const r = run(() => plan.propose(p, raw, io())); saveCrew(c);
        // Proposed without its context file (gh#291): said now, since no step's Builder starts until it's there.
        const noContext = contextRefusal(key);
        // Auto mode approved it on his switch (gh#345): its steps start as on his own approve. Merging stays his.
        if (r.auto && "approved" in r.auto) {
          process.on("SIGHUP", () => {}); // this is the Planner's window, closed below: finish first
          const s = scheduleSteps(t!, key);
          const after = readCrew(key);
          if (plan.onPlan(after)) { plan.retirePlanner(after, r.plan.revision, io()); saveCrew(after); }
          return void writePlanDates(key).then((w) => out({ ok: true, key, revision: r.plan.revision, status: r.plan.status, approved_by: "auto", steps: r.plan.steps.length, started: s.started, jira: w, warnings: noContext ? [noContext] : [], note: `Auto mode approved r${r.plan.revision} on Lannon's switch${s.started.length ? `: ${s.started.join(", ")} started` : ""}. ${datesWords(key, w)} End your turn with one line saying so; each step's PR still merges only on his word.` }));
        }
        return out({ ok: true, key, revision: r.plan.revision, status: r.plan.status, steps: r.plan.steps.length, warnings: [...r.warnings.map((w) => w.text), ...(noContext ? [noContext] : [])], ...(r.auto && "waits" in r.auto ? { auto_waits: r.auto.waits } : {}), note: `r${r.plan.revision} is on the map and in Lannon's Needs you. End your turn with one line saying so; nothing is built until he approves.` });
      }
      case "ask": {
        const p = planned();
        const q = askOf(a, a._.slice(1).join(" "), "the Planner", `ops plan ask ${key}`);
        run(() => plan.ask(p, q, io())); saveCrew(c);
        return out({ ok: true, waiting: true, question: q.id, note: askNote(q) });
      }
      case "tell": {
        const p = planned();
        const text = a._.slice(1).join(" ").trim() || die(`usage: ops plan tell ${key} "<words>" [--question <id>]`);
        const r = run(() => plan.tell(p, text, io(), str(a.question))); saveCrew(c);
        return out({ ok: true, sent: r.typed });
      }
      case "change": {
        lannons();
        const p = planned();
        const note = a._.slice(1).join(" ").trim() || str(a.note) || die(`usage: ops plan change ${key} "<what to change>"`);
        const r = run(() => plan.change(p, note, b, io())); saveCrew(c);
        return out({ ok: true, key, status: r.status, revision: r.revision, note: "The Planner has your note and redraws; the next revision replaces this one on the map." });
      }
      // ops plan edit <KEY> --revision <n> --edits '<json>' [--note "…"] --because "…" (gh#193 193-5): his own
      // edits to the proposed revision (checks, the cap, dependencies), through the check, saved as r+1.
      case "edit": {
        lannons();
        const p = planned();
        const raw = str(a.edits) ?? die(`usage: ops plan edit ${key} --revision <n> --edits '[{"op":"cap","cap":2}]' [--note "…"] --because "…"`);
        const edits = (() => { try { const j = JSON.parse(raw.startsWith("[") ? raw : fs.readFileSync(raw, "utf8")) as unknown; return Array.isArray(j) ? (j as plan.EditList) : die("--edits is a JSON list of edits"); } catch (e) { return die(`can't read --edits: ${(e as Error).message}`); } })();
        const n = Number(a.revision);
        if (!Number.isInteger(n) || n < 1) die("--revision <n>: the revision on the map he edited");
        const r = run(() => plan.edit(p, n, edits, str(a.note) ?? "", b, io())); saveCrew(c);
        return out({ ok: true, key, revision: r.plan.revision, status: r.plan.status, warnings: r.warnings.map((w) => w.text), note: `r${r.plan.revision} is on the map with his edits; it waits on his approval.` });
      }
      case "approve": {
        lannons();
        if (b.lead || process.env.OPS_ROLE) die("approving a plan is Lannon's button on the map; the task lead never approves one");
        const p = planned();
        const n = Number(str(a.revision) ?? NaN);
        if (!Number.isInteger(n) || n < 1) die(`say which revision you approve: --revision <n> (the one on the map; ops plan show ${key})`);
        const r = run(() => plan.approve(p, n, b, io())); saveCrew(c);
        // An issue's steps aren't started by the Jira scheduler (gh#191): the issue's own runner takes them.
        if (issue) { const s = scheduleIssue(t!, issueOf(key)!); return out({ ok: true, key, approved: r.revision, steps: r.steps.length, ...s, note: s.started ? `Approved. ${s.started}'s Builder starts on ${s.branch}, from origin/main; the steps after it start one at a time, each once the one before has merged.` : `Approved, but no step could start: ${s.why ?? "see ops plan show"}` }); }
        const s = scheduleSteps(t!, key);
        // Then the deck's dates on Jira (gh#328): each open sub-task's Target start and end, never Due date.
        return void writePlanDates(key).then((w) => out({ ok: true, key, approved: r.revision, steps: r.steps.length, started: s.started, jira: w, note: `${s.started.length ? `Approved. ${s.started.join(", ")} started; the rest start one at a time as what they wait on merges. Each step's PR opens and merges on your word.` : "Approved. Nothing could start yet: ops plan show for why."} ${datesWords(key, w)}` }));
      }
      // ops plan write <KEY> (gh#328): what the approved revision still owes Jira's sub-tasks, as ops roadmap write does.
      case "write": {
        if (issue) die(`${key} is a Mission Control issue: its steps have no Jira sub-tasks to write`);
        return void writePlanDates(key).then((w) => { if ("error" in w) die(w.error); out({ ok: true, key, jira: w, note: datesWords(key, w) }); });
      }
      case "next": {
        if (issue) return out({ ok: true, key, ...scheduleIssue(t!, issueOf(key)!) }); // its own runner, one step at a time (gh#221)
        // By hand or from the heartbeat: stacked steps whose base moved are restacked, the Reviewer moves on, then what may start starts.
        const moved = restackSteps(t!, key);
        drainDesk(t!, key);
        const r = scheduleSteps(t!, key);
        return out({ ok: true, key, restacked: moved, started: r.started, ready: r.ready });
      }
      case "step": {
        // ops plan step gh#N S1 done --summary "…": an issue's step Builder says its step is built (gh#221).
        const id = (a._[1] ?? "").toUpperCase(), verb = a._[2];
        if (!issue || verb !== "done" || !/^S[1-9]\d*$/.test(id)) die(`usage: ops plan step gh#<N> <S1> done --summary "<what you built>"`);
        const p = planned();
        run(() => { try { return stepDone(p, id, str(a.summary) ?? ""); } catch (e) { if (e instanceof IssueRefused) die(e.message); throw e; } });
        saveCrew(c);
        addPing({ kind: "complete", key, dept: "mc", subtask: id, title: `${key} ${id} is ready for your review`, body: str(a.summary) });
        return out({ ok: true, key, step: id, note: `${id} is ready for Lannon's review on the map. Tell him in a few lines, with each criterion and what shows it met; the next step starts once its PR merges.` });
      }
      case "skip": {
        lannons();
        run(() => plan.skip(c, b, io())); saveCrew(c);
        return out({ ok: true, key, skipped: true, note: `${key} runs on the build loop as today: ops agent hand <SUB-TASK>.` });
      }
      case "wake": {
        const p = planned();
        const s = run(() => plan.wakePlanner(p, io(), a._.slice(1).join(" ").trim() || undefined)); saveCrew(c);
        return out({ ok: true, key, planner: s });
      }
      default: die(usage);
    }
  },
  // ops roadmap propose|change|approve|write|show <EPIC> (gh#195, docs/pm-workshop.md §4): an epic's roadmap.
  // The PM proposes it and changes it on his words; only Lannon approves, and Approve writes each open
  // ticket's target dates to Jira once, leaving Due date alone (roadmap-cli.ts). A gh#N epic (gh#317)
  // reads GitHub and is never written: its dates stay in ~/.ops.
  // ops hot [grant <file> <KEY> <step> --because "<the Director's words>"] (gh#259): the hot-file board.
  // Which ticket holds flow-map.tsx, ops.ts and docs-reader.tsx now, which steps wait on them and why,
  // and the Director's word letting one through anyway (a PM's, a task lead's or a Builder's isn't).
  hot(a) {
    if (a._[0] === "grant") {
      const [, file, rawKey, step] = a._;
      if (!file || !rawKey || !step) die('usage: ops hot grant <file> <KEY> <step> --because "<why both may build on it at once>"');
      const role = process.env.OPS_ROLE, seat = process.env.OPS_SEAT || process.env.OPS_WORKER;
      if (seat || (role && role !== "director" && role !== "vp")) die("letting a step build on a held hot file is the Director's word (or Lannon's): a project manager, task lead or Builder asks the Director");
      const key = planKeyOf(rawKey);
      try {
        const g = grantHot({ file, key, step: step.toUpperCase(), because: str(a.because) ?? "", by: role ? `${role}.${process.env.OPS_CHAIN_SCOPE || MC_SCOPE}` : "lannon" });
        return out({ ok: true, ...g, note: `${key} ${g.step} may start on ${path.basename(g.file)} now: it does on the next beat, or ops plan next ${key}` });
      } catch (e) { return die((e as Error).message); }
    }
    const holds = holdsOf(mcPlans(leadHome())), b = readBoard();
    return out({ files: boardFiles().map((f) => ({ file: f, heldBy: holds.filter((h) => h.file === f).map((h) => ({ key: h.key, step: h.step, since: h.since })) })), waits: b.waits, grants: b.grants });
  },
  async roadmap(a) {
    const sub = a._.shift(), usage = "usage: ops roadmap propose|change|approve|write|show <EPIC> | all [--file <draft>] [--because \"<his words>\"] [--revision <n>]";
    // ops roadmap all (gh#259): every live roadmap, each row as it stands today, and the hot files.
    if (sub === "all") { const x = livePeers(leadHome()); return a.json === true ? out(x) : console.log(peersText(x.plans, x.holds, x.waits).join("\n")); }
    if (sub === "approve" && (process.env.OPS_SEAT || process.env.OPS_WORKER || process.env.OPS_ROLE)) die("approving a roadmap is Lannon's word, from the app or his own terminal: the PM proposes it and never approves its own");
    const epic = planKeyOf(a._[0] ?? die(usage));
    if (!JIRA_KEY.test(epic) && !GH_EPIC.test(epic)) die(`${epic} isn't a Jira key or a Mission Control epic (gh#N)`);
    const r = await import("../lib/roadmap-cli.ts"), store = await import("../lib/roadmap-store.ts");
    try {
      const io = await r.liveRoadmapIo(epic, { repo: leadHome() }), gh = GH_EPIC.test(epic);
      const said = (x: { wrote: string[]; skipped: unknown[]; failed: { key: string; why: string }[] }) => gh ? "The dates stay in Mission Control (~/.ops); GitHub isn't written." : `Jira: ${x.wrote.length} written, ${x.skipped.length} skipped${x.failed.length ? `, ${x.failed.length} failed (${x.failed.map((f) => `${f.key}: ${f.why}`).join("; ")}): ops roadmap write ${epic} writes the rest` : ""}. Due dates are left alone.`;
      switch (sub) {
        case "propose": {
          const file = str(a.file) ?? store.roadmapDraftFile(epic);
          let raw: unknown;
          try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return die(`can't read the draft ${file}: ${(e as Error).message}`); }
          const x = await r.propose(epic, raw, io);
          return out({ ok: true, epic, revision: x.roadmap.revision, status: x.roadmap.status, rows: x.roadmap.rows.length, warnings: x.warnings.map((w) => w.text), note: `r${x.roadmap.revision} is proposed and waits on Lannon's approval; ${gh ? "GitHub is never written" : "nothing is written to Jira until he approves"}. Tell him in one line.` });
        }
        case "change": {
          const x = r.change(epic, str(a.because), io, a.by === "lannon" ? "lannon" : "pm");
          return out({ ok: true, epic, revision: x.revision, status: x.status, note: `His words are in the decision log. Redraw the draft, then ops roadmap propose; ${gh ? "GitHub is never written" : "nothing is written to Jira until he approves"}.` });
        }
        case "approve": {
          const n = Number(str(a.revision) ?? NaN);
          if (!Number.isInteger(n) || n < 1) die(`say which revision you approve: --revision <n> (ops roadmap show ${epic})`);
          const x = await r.approve(epic, n, str(a.because)?.trim() || `Lannon approved r${n}`, io);
          return out({ ok: x.failed.length === 0, epic, approved: x.roadmap.approved?.revision, wrote: x.wrote, skipped: x.skipped, failed: x.failed, note: said(x) });
        }
        case "write": {
          const x = await r.write(epic, io);
          return out({ ok: x.failed.length === 0, epic, revision: x.roadmap.revision, wrote: x.wrote, skipped: x.skipped, failed: x.failed, note: said(x) });
        }
        case "show": {
          const x = await r.show(epic, io);
          if (a.json === true || !("text" in x)) return out(x);
          return console.log(x.text);
        }
        default: die(usage);
      }
    } catch (e) { if (e instanceof r.Refused) die(e.message); throw e; }
  },
  // ops northstar propose|approve|refuse|show <EPIC> (gh#326, docs/task-lead-workshop.md §1.3): an epic's
  // system design, kept beside its roadmap. The PM proposes it; only Lannon approves, pinned to the version
  // he saw. A gh#N epic's north star is the master blueprint: shown here, changed by a fold.
  async northstar(a) {
    const sub = a._.shift(), usage = "usage: ops northstar propose|approve|refuse|show <EPIC> [--file <draft>] [--from \"<KEY> r<n>, S<n>\"] [--version <n>] [--because \"<his words>\"]";
    if (sub === "approve" && (process.env.OPS_SEAT || process.env.OPS_WORKER || process.env.OPS_ROLE)) die("approving a north star is Lannon's word, from the app or his own terminal: the PM proposes it and never approves its own");
    const epic = planKeyOf(a._[0] ?? die(usage));
    if (!JIRA_KEY.test(epic) && !GH_EPIC.test(epic)) die(`${epic} isn't a Jira key or a Mission Control epic (gh#N)`);
    if (GH_EPIC.test(epic) && sub !== "show") die((await import("../lib/northstar.ts")).MC_POINTER);
    const n = await import("../lib/northstar-cli.ts"), store = await import("../lib/roadmap-store.ts");
    const version = () => { const v = Number(str(a.version) ?? NaN); return Number.isInteger(v) && v > 0 ? v : die(`say which version: --version <n> (ops northstar show ${epic})`); };
    try {
      const io = await n.liveNorthStarIo(epic, { repo: leadHome() });
      switch (sub) {
        case "propose": {
          const file = str(a.file) ?? store.northStarDraftFile(epic);
          let raw: unknown;
          try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return die(`can't read the draft ${file}: ${(e as Error).message}`); }
          const x = n.propose(epic, raw, io, str(a.from));
          return out({ ok: true, epic, version: x.northStar.version, status: x.northStar.status, parts: x.northStar.design.parts.length, warnings: x.warnings.map((w) => w.text), note: `v${x.northStar.version} is proposed and waits on Lannon's word; plans keep ${x.base ? `v${x.base.version}` : "no north star"} until he approves. Tell him in one line.` });
        }
        case "approve": {
          const v = version(), x = n.approve(epic, v, str(a.because)?.trim() || `Lannon approved north star v${v}`, io);
          return out({ ok: true, epic, approved: x.northStar.version, ...(x.already ? { note: `v${v} was already approved` } : { note: "One line is in the decision log; the version before stays on disk." }) });
        }
        case "refuse": {
          const v = version(), asked = io.read()?.from ?? [];
          const x = n.refuseVersion(epic, v, str(a.because), io, a.by === "lannon" ? "lannon" : "pm");
          // The plans that asked for it (gh#327): their asks are marked refused and each Planner is told to redraw.
          const told = northRefusedPlans(epic, v, str(a.because)!.trim(), asked);
          return out({ ok: true, epic, version: x.version, status: x.status, ...(told.length ? { planners: told } : {}), note: `The proposal is dropped and its line kept in the history; ${x.status === "approved" ? `v${x.version} stays the north star` : "there is no approved north star yet"}.${told.length ? ` ${told.join(", ")}'s Planner${told.length === 1 ? " was" : "s were"} told to redraw.` : ""}` });
        }
        case "show": {
          const x = n.show(epic, io);
          return a.json === true ? out(x) : console.log(x.text);
        }
        default: die(usage);
      }
    } catch (e) { if (e instanceof n.Refused) die(e.message); throw e; }
  },
  // ops architecture <KEY|gh#N> [--send] [--epic <EPIC>] [--json] (gh#358): what a finished plan's code did to
  // the architecture, from git and gh. --send saves it for the completion report, tells the epic's PM and drafts
  // the north star's next version where a part changed shape; the north star itself waits on Lannon's approve.
  async architecture(a) {
    const key = planKeyOf(a._[0] ?? die("usage: ops architecture <JIRA-KEY|gh#N> [--send] [--epic <EPIC>] [--json]"));
    if (!JIRA_KEY.test(key) && !isIssueKey(key)) die(`${key} isn't a Jira key or gh#<issue>`);
    const ar = await import("../lib/architecture-read.ts"), { archLine, archText } = await import("../lib/architecture.ts");
    try {
      const r = ar.runArchitecture(key, await ar.liveArchIo(leadHome()), { send: a.send === true, ...(str(a.epic) ? { epic: planKeyOf(str(a.epic)!) } : {}) });
      if (a.json === true) return out({ ok: true, ...r });
      if (a.send !== true) return console.log(archText(r.report, { draft: r.draft, blueprint: r.blueprint }));
      out({ ok: true, key, line: archLine(r.report), pm: r.pm, told: r.told, draft: r.draft?.path ?? null, report: ar.architectureFile(key) });
    } catch (e) { if (e instanceof ar.Failed && a.send === true) die(`${e.message}. Recorded as failed: the heartbeat won't ask again`); if (e instanceof ar.Refused) die(e.message); throw e; }
  },
  // ops decisions <JIRA-KEY> [--json]: the ticket's decision log, oldest first (decisions.ts).
  decisions(a) {
    const key = planKeyOf(a._[0] ?? process.env.OPS_LAUNCH_JIRA ?? die("usage: ops decisions <JIRA-KEY|gh#N> [--json]"));
    if (!JIRA_KEY.test(key) && !isIssueKey(key)) die(`${key} isn't a Jira key or gh#<issue>`);
    const all = readDecisions(key);
    if (a.json === true) return out({ key, decisions: all });
    console.log(all.length ? [`${all.length} decision${all.length === 1 ? "" : "s"} on ${key}:`, ...all.map(decisionLine)].join("\n") : `Nothing decided on ${key} yet.`);
  },
  // ops decide <JIRA-KEY> "<question>" --options "<a> | <b>" --recommend <letter> --because "<one line>" --answer <letter or his words>
  //   [--defaulted] [--sub <SUB-TASK>] [--changes "<what it decides>"] [--from "<who asked>"]
  // A question asked in a seat's own chat (the task lead's) and how it was settled: one line in the
  // ticket's decision log, the same log `ops agent ask` answers land in (decisions.ts).
  decide(a) {
    const usage = 'usage: ops decide <JIRA-KEY> "<question>" --options "<a> | <b>" --recommend <letter> --because "<one line>" --answer <letter or his words> [--defaulted] [--sub <SUB-TASK>] [--changes "…"]';
    const key = (a._[0] ?? die(usage)).toUpperCase();
    if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
    const question = a._.slice(1).join(" ").trim() || die(usage);
    const sub = str(a.sub)?.toUpperCase();
    if (sub && !JIRA_KEY.test(sub)) die(`${sub} isn't a Jira key`);
    const from = str(a.from) ?? (process.env.OPS_ROLE === "manager" || process.env.OPS_ROLE === "task-lead" ? "the task lead" : process.env.OPS_ROLE || "a session");
    const earlier = decidedBefore(key, question);
    const d = decideOf(key, { question, options: str(a.options), recommend: str(a.recommend), because: str(a.because), answer: str(a.answer), defaulted: a.defaulted === true, subtask: sub, changes: str(a.changes), from }, newId("q_"), now());
    const line = addDecision(typeof d === "string" ? die(d) : d);
    return out({ ok: true, key, decision: line, logged: decisionLine(line), ...(earlier ? { note: `This was decided before, on ${earlier.ts.slice(0, 10)}: ${earlier.answer}. Both lines stay; the newest is what holds.` } : {}) });
  },
  // ops report <task-lead|pm|director|vp> <KEY|epic|dept|all> --json '<report>' — write a status report.
  // A task lead's reports keep their folder (reports-chain/manager/), so old and new read as one.
  // ops report <dept|EPIC|"person"> [--since <YYYY-MM-DD>]   "Report on…" (#126 d): a draft to preview, no doc changes
  // ops report add <draft-id>                                 Add: the draft into its docs (a dept's or project's write-up, a new version; a person's under Meetings and notes)
  report(a) {
    const levels = ["task-lead", "manager", "pm", "director", "vp"];
    if (a._[0] === "add") {
      const id = a._[1] ?? die("usage: ops report add <draft-id> (the id ops report printed)");
      return import("../lib/report-on.ts").then((r) => { const x = r.addReport(id); out({ ok: true, ...x, open: x.added.map((s) => `${DOCS_URL}/docs/${s.dept}/${s.doc}#s=${s.section}`) }); }).catch((e) => die((e as Error).message));
    }
    if (a._[0] && !levels.includes(a._[0]) && a.json === undefined) { // a status report always carries --json
      return import("../lib/report-on.ts").then(async (r) => {
        const { askClaudeAsync } = await import("../lib/claude.ts");
        const d = await r.buildReport(a._.join(" "), { since: str(a.since), ask: (p) => askClaudeAsync(p, 240000) });
        out({ ok: true, draft: d.id, title: d.title, since: d.since, preview: path.join(r.draftsRoot(), `${d.id}.html`), goesTo: d.targets.map((t) => `${t.dept}/${t.doc}`), projects: d.groups, missing: d.missing, warnings: d.warnings,
          ...(d.into ? { into: d.into } : {}),
          note: d.targets.length ? `nothing added yet: ops report add ${d.id} puts it in ${d.into ? `the write-up in ${d.targets[0].title} (${d.into === "new" ? "its first version" : "a new version"})` : d.targets.map((t) => t.title).join(", ")}` : "nothing added: no running doc to add it to" });
      }).catch((e) => die((e as Error).message));
    }
    if (a._[0] === "manager") oldName("ops report manager", "ops report task-lead");
    const level = (a._[0] === "task-lead" ? "manager" : a._[0]) as Report["level"];
    if (!["manager", "pm", "director", "vp"].includes(level)) die("usage: ops report <task-lead|pm|director|vp> <scope> --json '<report>'");
    const scope = level === "vp" ? "all" : (a._[1] ?? die("which ticket, project or department?"));
    const input = (() => { try { return JSON.parse(str(a.json) ?? "{}"); } catch (e) { return die(`not JSON: ${(e as Error).message}`); } })() as Partial<Report>;
    const problems = validateChain(input);
    if (problems.length) die(`the report isn't ready:\n- ${problems.join("\n- ")}`);
    const r: Report = { level, scope: level === "pm" && GH_EPIC.test(scope) ? scope.toLowerCase() : level === "manager" || level === "pm" ? scope.toUpperCase() : scope, at: now(), by: "agent", health: input.health!, headline: input.headline!.trim(), moved: input.moved ?? [], next: input.next ?? [], blocked: input.blocked ?? [], needsLannon: input.needsLannon ?? [], due: input.due ?? null };
    writeReport(r);
    // A director's or a project manager's report is also its running doc's "where things stand": written once, here.
    let doc: string | null = null;
    try { const m = level === "pm" || level === "director" ? standFromReport(r, leadTitle(level, r.scope)) : null; doc = m ? `${m.dept}/${m.id}` : null; } catch (e) { console.error(`ops: the report is saved, but its doc wasn't updated: ${(e as Error).message}`); }
    return out({ ok: true, saved: `${level === "manager" ? "task-lead" : level} ${r.scope}`, at: r.at, ...(doc ? { doc, open: `${DOCS_URL}/docs/${doc}` } : {}) });
  },
  // ops chain <director dept|pm EPIC|vp> — what that level sees right now. Read-only.
  chain(a) {
    const level = a._[0];
    if (level === "vp") return console.log(chainPicture("vp", "all"));
    if (level === MC_SCOPE || (level === "director" && a._[1] === MC_SCOPE)) return console.log(chainPicture("director", MC_SCOPE));
    if (level === "director" && a._[1] && DEPT_NAMES[a._[1]]) return console.log(chainPicture("director", a._[1]));
    if (level === "pm" && a._[1] && GH_EPIC.test(a._[1])) return console.log(chainPicture("pm", a._[1].toLowerCase()));
    if (level === "pm" && a._[1] && JIRA_KEY.test(a._[1].toUpperCase())) return console.log(chainPicture("pm", a._[1].toUpperCase()));
    die(`usage: ops chain director <${Object.keys(DEPT_NAMES).join("|")}> | ops chain pm <EPIC|gh#N> | ops chain mc | ops chain vp`);
  },
  // ops lead <director dept|pm EPIC|pm gh#N|vp> [--dry] — open (or bring forward) a director's, a
  // project manager's or the VP's window. `ops launch <EPIC> --pm` is the same for a project.
  lead(a) {
    const level = a._[0], scope = a._[1];
    if (level === "vp") return openLead("vp", "all", a.dry === true);
    if (level === MC_SCOPE || (level === "director" && scope === MC_SCOPE)) return openLead("director", MC_SCOPE, a.dry === true);
    if (level === "director" && scope && DEPT_NAMES[scope]) return openLead("director", scope, a.dry === true);
    if (level === "pm" && scope && GH_EPIC.test(scope)) return openLead("pm", scope.toLowerCase(), a.dry === true); // a Mission Control epic (gh#248)
    if (level === "pm" && scope && JIRA_KEY.test(scope.toUpperCase())) return openLead("pm", scope.toUpperCase(), a.dry === true);
    die(`usage: ops lead director <${Object.keys(DEPT_NAMES).join("|")}> | ops lead pm <EPIC|gh#N> | ops lead mc | ops lead vp`);
  },
  // ops tell <session> "<message>" --because "<Lannon's words>"
  // The manager passing Lannon's answer on to one of the ticket's own sessions (his, not an
  // agent's: agents have `ops agent tell`). Only on his word in the manager's chat, which
  // is recorded, and only into a session that's live in a window.
  tell(a) {
    const id = a._.shift() ?? die('usage: ops tell <session id> "<message>" --because "<Lannon\'s words>"');
    const text = a._.join(" ").trim() || die("what should it say?");
    const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
    const t = listTickets().find((x) => x.segments.some((g) => g.id === id)) ?? die(`no session ${id}`);
    const g = t.segments.find((x) => x.id === id)!;
    if (g.role === "manager" || g.role === "pm" || g.role === "director") {
      // On Lannon's word, a level may message the ones below it: the VP anyone, a director its
      // project managers and managers, a project manager only the managers of its own epic's tickets.
      const sender = currentSessionRole();
      const tkey = g.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x)) ?? null;
      const ok = sender === "vp" || (sender === "director" && g.role !== "director")
        || (sender === "pm" && g.role === "manager" && !!tkey && epicOf(tkey) === process.env.OPS_CHAIN_SCOPE);
      if (!ok) {
        if (sender === "pm" && g.role === "manager" && !allRows().length) die(`can't check which project ${tkey ?? "that ticket"} is in: Mission Control's board on :3010 isn't answering`);
        if (sender === "pm" && g.role === "manager") die(`${tkey ?? "that ticket"} is ${tkey && epicOf(tkey) ? `in ${epicOf(tkey)}` : "in no project"}, not in ${process.env.OPS_CHAIN_SCOPE}; a project manager only speaks to the task leads of its own project`);
        die(`that's a ${g.role === "manager" ? "task lead" : roleWord(g.role)}; talk to it in its own chat`);
      }
    }
    if (g.role === "vp") die("that's the VP; talk to it in its own chat");
    if (g.worker_id) die("that's an agent; use `ops agent tell`");
    const same = g.session_id ? t.segments.filter((x) => x.session_id === g.session_id) : [g];
    const win = same.filter((x) => x.ended_at === null && isPaneSurface(x.surface_id)).sort((p, q) => q.started_at.localeCompare(p.started_at))[0]?.surface_id;
    if (!win) die(`session ${id} isn't open in a window; Lannon can reopen it with "Continue this conversation"`);
    if (!typeInto(win!, text, "ops tell")) die(`not delivered to session ${id}: ${notDelivered(win!)}`);
    const key = g.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x));
    // A director's message to a manager is logged on the manager's crew but never followed:
    // following the manager's own window fed every reply it wrote back to it as a "session
    // update", an echo loop on every manager a director had spoken to (2026-10-25).
    if (key && !g.role) {
      const c = readCrew(key);
      log(c, `The task lead told ${subtaskOf(g, key) ?? "the"} session ${id}: "${text.slice(0, 160)}", on Lannon's word ("${because.slice(0, 80)}")`, null, subtaskOf(g, key) ?? undefined);
      // Follow it: the heartbeat brings its replies back to the manager.
      c.following = [...(c.following ?? []).filter((f) => f.segmentId !== id), { segmentId: id, ticketId: t.id, since: now() }];
      saveCrew(c);
    } else if (key) {
      const c = readCrew(key);
      log(c, `The ${roleWord(currentSessionRole()) ?? "director"} told the task lead: "${text.slice(0, 160)}", on Lannon's word ("${because.slice(0, 80)}")`);
      saveCrew(c);
    }
    logEvent({ ts: now(), type: "session.message", ticket_id: t.id, data: { segment_id: id, by: "manager", because } });
    return out({ ok: true, sent: text, to: id, window: win });
  },
  // ops ping <KEY> <SUB-TASK> --summary "<three lines>" [--next <SUB-TASK|none>]
  // The manager's summary on Lannon's "sub-task complete" ping in the app, with the
  // sub-task it would hand out next (the ping's "Start next" button).
  ping(a) {
    const key = (a._[0] ?? die("usage: ops ping <KEY> <SUB-TASK> --summary \"…\" [--next <SUB-TASK|none>]")).toUpperCase();
    const sub = (a._[1] ?? die("which sub-task?")).toUpperCase();
    const summary = str(a.summary) ?? die("--summary is required");
    const next = str(a.next)?.toUpperCase();
    const patch = { body: summary.slice(0, 800), ...(next && next !== "NONE" && JIRA_KEY.test(next) ? { next } : {}) };
    const p = updatePing({ key, subtask: sub, kind: "complete" }, patch) ?? updatePing({ key, subtask: sub, kind: "stuck" }, patch);
    return p ? out({ ok: true, ping: p.id }) : die(`no open ping for ${sub}; Lannon may have seen it already`);
  },
  // ops rule — Lannon's playbook: standing rules every agent's brief carries.
  //   ops rule add "<rule>" [--why "<what happened>"] [--scope all|<project>] [--from <key>]
  //   ops rule list [--scope <project>]
  //   ops rule rm <id>
  rule(a) {
    const sub = a._.shift();
    if (sub === "add") {
      const text = a._.join(" ").trim() || die('usage: ops rule add "<rule>" [--why …] [--scope all|<project>]');
      const scope = str(a.scope) ?? "all";
      if (scope !== "all" && !listProjects().some((p) => p.name.toLowerCase() === scope.toLowerCase())) die(`no project "${scope}"; use --scope all or one of: ${listProjects().map((p) => p.name).join(", ")}`);
      return out({ ok: true, rule: addRule({ rule: text, why: str(a.why), scope, from: str(a.from) }) });
    }
    if (sub === "list" || sub === undefined) {
      const scope = str(a.scope)?.toLowerCase();
      return out(readPlaybook().filter((r) => !scope || r.scope === scope || r.scope === "all"));
    }
    if (sub === "rm") {
      const r = removeRule(a._[0] ?? die("usage: ops rule rm <id>"));
      return r ? out({ ok: true, removed: r }) : die(`no rule ${a._[0]}`);
    }
    die("usage: ops rule add|list|rm");
  },
  // ops doc — running docs (#108): one living HTML doc per department that agents add to.
  //   ops doc append <dept> --chapter stand|decisions|changes|notes|open [--doc <name>] --title "…" --html <file> [--living] [--key <JIRA>] [--project "…"] [--line "…"]
  //   ops doc append <dept> --chapter … --body <file> [--eyebrow "…"] [--lede "…"] [--fact "When=18 Nov"…] [--foot "…"…]   the chapter's own blocks, put in the running-doc look
  //   ops doc stand <dept> [--doc <name>] --text "…" | --html <file> [--outlook "on track"|"at risk"|blocked [--why "…"]]
  //                                                                      where things stand, on the doc's summary: its owner's words, and how it's going
  //   ops doc log [<dept>] [--limit 50]                                  who started, archived, renamed or added to which doc, newest first
  //   ops doc snapshot [--keep 14]                                       a dated copy of the whole docs folder in ~/.ops/backups/docs (the heartbeat takes one a day)
  //   ops doc waiting [<dept>]                                           everything waiting across the running docs: on Lannon first, then blocked on someone else
  //   ops doc standing [<dept>] [--fill [--dry]]                         which docs' standing is not written or has fallen behind its entries;
  //                                                                      --fill writes each from its director's or project manager's latest report
  //   ops doc pdf <dept> <doc> [--section <id>…]                         Save as PDF, ink drawn in, into ~/Documents/remarkable
  //   ops doc kit [<chapter>]                                            each chapter's block, for a --body page
  //   Every doc has the same five chapters, and every section goes in one: append refuses without --chapter.
  //   ops doc start-all [--dry] [--word "…"]                             a doc for every department (its director's) and every project on the board (its PM's) that has none; the Start cards' notes go in
  //   ops doc board [<dept>]                                             read Jira's board again into each running doc's "Where things stand"
  //   ops doc list [<dept>]
  //   ops doc new <dept> [--doc <name>] [--title "…"] [--project "…"]   Lannon only: archives the running one
  //   ops doc suggest <dept> --title "…" --why "…" [--project "…"]       an agent's ask; Lannon answers in the app
  doc(a) {
    const sub = a._.shift();
    const dept = () => deptIdFor(a._[0] ?? die("which department? e.g. legal"));
    const agent = () => !!(process.env.OPS_ROLE || process.env.OPS_SEAT || process.env.OPS_WORKER);
    if (sub === "append") {
      const five = CHAPTERS.map((c) => `${c.id} (${c.title})`).join(", ");
      const chapter = isChapter(a.chapter) ? a.chapter : die(`${a.chapter === undefined ? "which chapter?" : `no chapter "${String(a.chapter)}".`} Every section goes in one of the five: --chapter ${five}. Nothing was added.`);
      const file = str(a.html) ?? str(a.body) ?? die('usage: ops doc append <dept> --chapter <chapter> [--doc <name>] --title "…" --html <file> | --body <file> [--living]');
      const raw = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : die(`no file ${file}`);
      const needs = str(a.body) ? CHAPTER_BLOCK[chapter].needs : null;
      if (needs && !raw.includes(needs)) die(`a ${chapter} page is ${CHAPTER_BLOCK[chapter].block.split("\n")[0]} It needs ${needs}; see ops doc kit ${chapter}. Nothing was added.`);
      const title = str(a.title) ?? (/<title>([^<]*)<\/title>/i.exec(raw)?.[1].trim() || die("pass --title"));
      const facts = arr(a.fact).map((f) => [f.slice(0, f.indexOf("=")), f.slice(f.indexOf("=") + 1)] as [string, string]);
      const html = str(a.body) ? kitPage({ title, eyebrow: str(a.eyebrow), lede: str(a.lede), facts, foot: arr(a.foot), body: raw }) : raw;
      const r = appendSection(dept(), { title, html, chapter, project: str(a.project), doc: str(a.doc), living: a.living === true, key: str(a.key), line: str(a.line) ?? str(a.lede), by: process.env.OPS_SEAT || process.env.OPS_ROLE || "you" });
      const live = r.doc.sections.filter((s) => !s.deleted).length;
      return out({ ok: true, doc: `${r.doc.dept}/${r.doc.id}`, chapter, section: r.section.id, title: r.section.title, updated: r.updated, version: r.section.versions.at(-1)!.n, sections: live, open: `${DOCS_URL}/docs/${r.doc.dept}/${r.doc.id}#s=${r.section.id}` });
    }
    if (sub === "list" || sub === undefined) {
      const d = a._[0] ? dept() : undefined;
      return out(listDocs(d).map((r) => ({ doc: `${r.dept}/${r.id}`, title: r.title, status: r.status, sections: r.count, updated: r.updated, ...(r.project ? { project: r.project } : {}) })));
    }
    if (sub === "new") {
      if (agent()) die("only Lannon starts a new doc: suggest one instead with ops doc suggest <dept> --title \"…\" --why \"…\"");
      const r = newDoc(dept(), { name: str(a.doc), title: str(a.title), project: str(a.project), by: "lannon" });
      return out({ ok: true, doc: `${r.doc.dept}/${r.doc.id}`, archived: r.archived ? `${r.archived.dept}/${r.archived.id}` : null, chapters: outline(r.doc).map((c) => `${c.n}. ${c.title}`) });
    }
    if (sub === "suggest") {
      const s = suggestDoc({ dept: dept(), title: str(a.title) ?? die('pass --title "…"'), why: str(a.why) ?? die('pass --why "…"'), project: str(a.project), by: process.env.OPS_SEAT || process.env.OPS_ROLE || "you" });
      return out({ ok: true, suggestion: s, note: "Lannon sees a Start / No card in the Docs tab; keep appending to the running doc until he starts it" });
    }
    if (sub === "suggestions") return out(readSuggestions());
    if (sub === "pdf") {
      const d = dept(), name = a._[1] ?? die("usage: ops doc pdf <dept> <doc> [--section <id>…] [--no-ink]");
      return import("../lib/doc-pdf.ts").then(({ docPdf }) => docPdf(d, slugOf(name), { sections: arr(a.section), ink: a["no-ink"] !== true }))
        .then((r) => out({ ok: true, ...r })).catch((e) => die((e as Error).message));
    }
    // What the board says about each department and its projects, into their running docs. Facts only; a doc whose facts didn't change isn't written.
    const readBoards = (depts: string[]) => depts.flatMap((d) => refreshBoards(d, boardRows(d)));
    if (sub === "board") {
      if (!allRows().length) die(`can't reach the board at ${BOARD_URL}: nothing changed`);
      return out({ ok: true, changed: readBoards(a._[0] ? [dept()] : Object.keys(DEPT_NAMES)) });
    }
    if (sub === "start-all") {
      const dry = a.dry === true;
      if (!dry && agent() && !str(a.word)) die('starting docs is Lannon\'s to ask for: pass --word "<where he said it>", or --dry to see what it would start');
      if (!allRows().length) die(`can't reach the board at ${BOARD_URL}: nothing started`);
      const scopes = [...new Set([...Object.keys(DEPT_NAMES), MC_SCOPE])].map((d) => ({ dept: d, name: DEPT_NAMES[d]?.name, epics: boardRows(d).filter((r) => r.isEpic && r.statusCategory !== "done").map((r) => ({ key: r.key, title: r.title })) }));
      const started = startDocs(scopes, dry);
      const notes = filePending(dry, dry ? started : []);
      const read = dry ? [] : readBoards(Object.keys(DEPT_NAMES));
      return out({ ok: true, dry, ...(str(a.word) ? { word: str(a.word) } : {}), started, notes, boardRead: read.length, running: listDocs().filter((r) => r.status === "running").length + (dry ? started.length : 0) });
    }
    if (sub === "kit") return console.log(kitHelp(a._[0] === undefined ? undefined : isChapter(a._[0]) ? a._[0] : die(`no chapter "${a._[0]}": ${CHAPTERS.map((c) => c.id).join(" | ")}`)));
    if (sub === "stand") {
      const file = str(a.html), text = str(a.text) ?? (file ? "" : die('usage: ops doc stand <dept> [--doc <name>] --text "…" | --html <file>'));
      const html = file ? (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : die(`no file ${file}`)) : text.split(/\n\s*\n/).map((p) => `<p>${esc(p.trim())}</p>`).join("");
      const look = str(a.outlook)?.toLowerCase().replace(/[-_]/g, " ");
      if (look && !(OUTLOOKS as readonly string[]).includes(look)) die(`--outlook is one of: ${OUTLOOKS.map((o) => `"${o}"`).join(", ")}`);
      try {
        const m = setStand(dept(), { html, doc: str(a.doc), outlook: look as Outlook | undefined, why: str(a.why), by: process.env.OPS_SEAT || process.env.OPS_ROLE || "you" });
        return out({ ok: true, doc: `${m.dept}/${m.id}`, standing: m.standing, version: m.summary?.versions.at(-1)?.n, open: `${DOCS_URL}/docs/${m.dept}/${m.id}` });
      } catch (e) { die((e as Error).message); }
    }
    if (sub === "log") return out(readLog(a._[0] ? dept() : undefined, Number(str(a.limit)) || 50));
    if (sub === "snapshot") { try { return out({ ok: true, ...snapshotDocs(Number(str(a.keep)) || 14) }); } catch (e) { die((e as Error).message); } }
    if (sub === "waiting") {
      const rows = waitingAll(a._[0] ? dept() : undefined);
      const line = (r: (typeof rows)[number]) => ({ what: r.what, ...(r.lannon ? {} : { on: r.on }), doc: `${r.dept}/${r.doc}`, by: r.by, at: r.at, open: `${DOCS_URL}/docs/${r.dept}/${r.doc}#open` });
      return out({ onLannon: rows.filter((r) => r.lannon).map(line), blockedOnOthers: rows.filter((r) => !r.lannon).map(line), notSaid: standings(a._[0] ? dept() : undefined).filter((x) => x.state !== "current").map((x) => `${x.doc} (${x.state})`) });
    }
    if (sub === "standing") {
      // --fill: a doc whose owner has already reported gets that report as its standing. Their words, nothing written by this command.
      if (a.fill === true) {
        const only = a._[0] ? dept() : undefined, filled: { doc: string; from: string; outlook?: string }[] = [], skipped: { doc: string; why: string }[] = [];
        for (const d of standings(only)) {
          const m = readDoc(d.doc.split("/")[0], d.doc.split("/")[1])!;
          const r = m.project ? readReport("pm", m.project.toUpperCase()) : readReport("director", m.dept);
          const why = !r ? `no ${d.owner}'s report yet` : r.by !== "agent" ? `only the heartbeat's roll-up, not the ${d.owner}'s own report` : m.standing && m.standing.at >= r.at ? "its standing is newer than the report" : "";
          if (why) { skipped.push({ doc: d.doc, why }); continue; }
          const who = leadTitle(m.project ? "pm" : "director", m.project ? m.project.toUpperCase() : m.dept);
          const done = a.dry === true ? m : standFromReport(r!, who);
          if (done) filled.push({ doc: d.doc, from: `${who}, ${r!.at.slice(0, 16)}Z`, outlook: r!.health });
        }
        return out({ ok: true, dry: a.dry === true, filled, skipped });
      }
      const all = standings(a._[0] ? dept() : undefined), owe = all.filter((x) => x.state !== "current");
      return out({ running: all.length, current: all.length - owe.length, notWritten: owe.filter((x) => x.state === "not written").length, behind: owe.filter((x) => x.state === "behind").length, docs: all });
    }
    // ops doc show <dept> <doc> <section> [--part <id>] (gh#230): one section, or one part of a write-up, as it reads now.
    if (sub === "show" && a._[2]) {
      const d = dept(), doc = slugOf(a._[1]), sid = a._[2], m = readDoc(d, doc) ?? die(`no doc ${d}/${doc}`);
      const s = m.sections.find((x) => x.id === sid) ?? die(`no section ${sid} in ${d}/${doc}: ops doc show ${d} ${doc} lists them`);
      const html = docSectionHtml(d, doc, sid) ?? die(`${sid} has no text`), last = s.versions.at(-1)!, parts = partsOf(html);
      const one = (id: PartId) => ({ part: id, owner: last.parts?.[id]?.by ?? null, ...parts[id], text: partText(parts[id]) });
      if (str(a.part)) { const id = isPart(a.part) ? a.part : die(`no part "${String(a.part)}": ${PARTS.map((p) => p.id).join(", ")}`); return out(id in parts ? { ok: true, section: sid, version: last.n, ...one(id) } : { ok: true, section: sid, version: last.n, part: id, absent: true }); }
      return out({ ok: true, section: sid, title: s.title, version: last.n, ...(s.subject ? { subject: s.subject, parts: PARTS.filter((p) => p.id in parts).map((p) => one(p.id)) } : { html }) });
    }
    // ops doc edit <dept> <doc> <section> --part <id> (--html <file> | --line "…" | --outlook <word> | --remove) --because "<his words>" (gh#230):
    // one part of a write-up, as Lannon asked. From a seat it needs his words; the part is his from then on.
    if (sub === "edit") {
      const usage = 'usage: ops doc edit <dept> <doc> <section> --part <id> (--html <file> | --line "…" | --outlook <word> | --remove) --because "<his words>"';
      const d = dept(), doc = slugOf(a._[1] ?? die(usage)), sid = a._[2] ?? die(usage);
      const id = isPart(a.part) ? a.part : die(a.part === undefined ? `which part? --part ${PARTS.map((p) => p.id).join("|")}` : `no part "${String(a.part)}": ${PARTS.map((p) => p.id).join(", ")}`);
      const seat = process.env.OPS_SEAT || process.env.OPS_ROLE || process.env.OPS_WORKER, because = str(a.because)?.trim();
      if (seat && !because) die(`on Lannon's word only: pass --because "<his words>", quoting what he asked. Nothing was changed.`);
      const file = str(a.html), given: PartData = { ...(file ? { html: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : die(`no file ${file}`) } : {}), ...(str(a.line) ? { line: str(a.line) } : {}), ...(str(a.outlook) ? { status: str(a.outlook) } : {}) };
      if (a.remove !== true && !Object.keys(given).length) die(`what's the new text? --html <file>, --line "…", --outlook <word>, or --remove. ${usage}`);
      const by = seat ? `${seat} on Lannon's word` : "lannon";
      try {
        const r = editPart(d, doc, sid, id, a.remove === true ? null : given, by, because);
        return out({ ok: true, doc: `${d}/${doc}`, section: sid, part: id, wrote: r.wrote, version: r.section.versions.at(-1)!.n, by, ...(because ? { because } : {}), open: `${DOCS_URL}/docs/${d}/${doc}#s=${sid}` });
      } catch (e) { die(`${(e as Error).message}. Nothing was changed.`); }
    }
    if (sub === "show") {
      const d = dept(), m = a._[1] ? readDoc(d, slugOf(a._[1])) : runningDoc(d, slugOf(str(a.doc) ?? d));
      // The doc as it reads: its five chapters, each with its entries.
      return m ? out({ ...m, summary: undefined, sections: undefined, chapters: outline(m).map((c) => ({ n: c.n, chapter: c.id, title: c.title, entries: c.sections.map((s) => ({ id: s.id, title: s.title, kind: s.kind, added: s.added, by: s.by, versions: s.versions.length, ...(s.project ? { project: s.project } : {}) })) })) }) : die("no such doc");
    }
    die("usage: ops doc append|stand|standing|waiting|log|snapshot|kit|list|new|start-all|board|suggest|show|edit|pdf");
  },
  // ops agent — the crew. Every step writes a line to the ticket's crew log.
  //   ops agent hand <SUB-TASK>                       you: give a sub-task to a worker agent
  //   ops agent hand <SUB-TASK> --on <agent>          you: …on that worker's unmerged branch and worktree
  //   ops agent resume <agent> "<instructions>"       you: reopen a worker on its own branch for a follow-on
  //   ops agent tell <agent|SUB-TASK> "<message>"     you: type a message into its window (to an open question,
  //                                                   one word picks its option; --question <id> answers only that one)
  //   ops agent stop <agent>                          you: stop it (its branch stays)
  //   ops agent merge <agent>                         you: merge its branch into the ticket's branch
  //   ops agent ask  <agent> "<question>" --options "a | b" --recommend a --because "…" --default a [--by 2h|3:40pm] [--must-ask] [--changes "…"]
  //                                                   a worker: stopped to ask you (ask.ts: refused without options or a default)
  //   ops agent done <agent> --summary … --tests …    a worker: finished; a reviewer is assigned
  //   ops agent review <agent> approve|changes --notes …   a reviewer: its verdict
  //   ops agent list <JIRA-KEY>                       the crew and its log
  //   ops agent triage <SUB-TASK> <rewrite|rerun|split|false-alarm|escalate> --cause <cause> --why "…"
  //                                                   the task lead: its call on a stuck, blocked or twice-sent-back item
  agent(a) {
    const sub = a._.shift();
    // ── the two-seat loop ──────────────────────────────────────────────────────
    // A ticket on the loop (its crew file has one) takes every command here; the per-agent
    // path below is untouched for tickets whose old agents still hold work.
    {
      const sel = (ref: string | undefined): { t: Ticket; key: string; crew: Crew; subtask: string | null } | null => {
        if (!ref) return null;
        const up = ref.toUpperCase();
        if (!JIRA_KEY.test(up)) return null;
        const j = resolveJira(up);
        if (!j) return null;
        return { t: j.t, key: j.jira_key, crew: readCrew(j.jira_key), subtask: j.jira_subtask ?? null };
      };
      const byLead = { lead: a.by === "manager" || a.by === "task-lead", because: str(a.because)?.trim() };
      const run = <T,>(fn: () => T): T => { try { return fn(); } catch (e) { if (e instanceof loop.Refused || (e as Error).constructor?.name === "Refused") die((e as Error).message); throw e; } };
      // ops agent loop <KEY> [--dry]: put the ticket on the loop (its one branch and worktree), or show it.
      if (sub === "loop") {
        const x = sel(a._[0]) ?? die("usage: ops agent loop <JIRA-KEY> [--dry]");
        if (plan.onPlan(x.crew)) die(`${x.key} is on a plan: its steps run as loops of their own once Lannon approves it (ops plan show ${x.key})`);
        const hold = x.crew.loop ? null : oldPathHolds(x.crew);
        if (hold) die(hold);
        const l = loopFor(x.t, x.key, x.crew, a.dry === true);
        if (a.dry !== true) saveCrew(x.crew);
        console.error(renderLoop(l));
        return out({ ok: true, dry: a.dry === true, key: x.key, loop: l });
      }
      // ops agent shoot <KEY> <C1> --criterion <n> --url <path> [--start "<cmd {port}>"] [--into evidence.json] (gh#290):
      // a check starts the app from its worktree, screenshots the page, and keeps the console as that criterion's evidence.
      if (sub === "shoot") {
        const x = sel(a._[0]) ?? die('usage: ops agent shoot <JIRA-KEY> <C1> --criterion <n> --url <path> [--start "<command with {port}>"] [--into evidence.json]');
        const id = (a._[1] ?? die("which check? C1, C2, …")).toUpperCase();
        const n = Number(str(a.criterion) ?? die("which criterion does it show? --criterion 1"));
        if (!Number.isInteger(n) || n < 1) die("--criterion is a number, 1 for the first");
        const route = str(a.url) ?? die("which page? --url /path");
        const cwd = (readCrew(x.key) as Partial<plan.Planned>).plan?.checks?.[id]?.seat.worktree ?? process.cwd();
        const start = str(a.start) ?? defaultStart(cwd) ?? die(`say how the app starts: --start "<command>", with {port} where its port goes (${cwd} isn't a Next app)`);
        if (!str(a.start) && !fs.existsSync(path.join(cwd, "node_modules", ".bin", "next"))) die(`${cwd} has no packages: run npm ci there first`);
        const into = str(a.into) ? path.resolve(str(a.into)!) : null;
        const shots = path.join(OPS_HOME, "drafts", x.key, "checks", id);
        const command = `ops agent shoot ${x.key} ${id} --criterion ${n} --url ${route}${str(a.start) ? ` --start "${str(a.start)}"` : ""}`;
        void shoot({ cwd, start, route, out: shots, name: `c${n}-${route.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "root"}-${Date.now().toString(36)}` }).then((r) => {
          const ev = shotEvidence(n, command, r);
          if (into) {
            let list: unknown[] = []; try { const raw = JSON.parse(fs.readFileSync(into, "utf8")); if (Array.isArray(raw)) list = raw; } catch {}
            fs.writeFileSync(into, JSON.stringify([...list, ev], null, 2) + "\n");
          }
          if (r.console.length) console.error(`ops: the console shows ${r.console.length} error${r.console.length === 1 ? "" : "s"} on ${ev.url}: that's a fail for criterion ${n}\n${r.console.map((l) => `  ${l}`).join("\n")}`);
          out({ ok: true, key: x.key, check: id, ...(into ? { into } : {}), evidence: ev });
        }, (e: Error) => die(`couldn't shoot ${route}: ${e.message.slice(0, 300)}`));
        return;
      }
      // ops agent check <KEY> <C1> pass|fail|rerun|false-alarm --notes "…" --evidence <evidence.json> (gh#193 193-6): a check's word on its
      // step's approved head, from its own window; or the task lead's triage of a stuck one (rerun, false-alarm). A pass or a
      // fail carries evidence per criterion, the command and its output or a screenshot, or it's refused (gh#290).
      if (sub === "check") {
        const x = sel(a._[0]) ?? die('usage: ops agent check <JIRA-KEY> <C1> pass|fail|rerun|false-alarm --notes "…" --evidence <evidence.json>');
        const id = (a._[1] ?? die("which check? C1, C2, …")).toUpperCase(), v = a._[2] as checks.Verdict;
        if (!["pass", "fail", "rerun", "false-alarm"].includes(v)) die("say pass, fail, rerun or false-alarm");
        const seat = process.env.OPS_SEAT ?? "";
        if ((v === "pass" || v === "fail") && seat && seat !== checks.checkSeatId(x.key, id)) die(`only ${id}'s own window says pass or fail on it`);
        if ((v === "rerun" || v === "false-alarm") && seat) die("only the task lead (or Lannon) triages a check");
        const p = readPlanFile(x.key) ?? die(`${x.key} has no plan`);
        if (!plan.onPlan(x.crew)) die(`${x.key} isn't on a plan`);
        const evidence = v === "pass" || v === "fail" ? checkEvidence(x.key, id, a.evidence) : [];
        const r = run(() => checks.checkVerdict(x.crew as plan.Planned, p, id, v, str(a.notes) ?? "", { close: (s) => closeAgentWindow(s) }, evidence));
        saveCrew(x.crew);
        // A fail: the step's Builder hears it now, with the check's notes, in its own window (the loop's wake).
        if (v === "fail") {
          const ch = checks.checkOf(p, id)!, after = ch.after && ch.after !== "end" ? ch.after : null, c2 = readCrew(x.key) as plan.Planned;
          if (after && c2.plan.steps?.[after]) { const sv = stepView(c2, after); try { loop.wake(sv, "builder", sv.loop.items[0], loopIo(x.t, x.key, sv.loop), `${id}, the ${ch.word} after ${after}, failed your step: ${str(a.notes) ?? ""}\nIts evidence:\n${evidenceText(evidence)}\nFix it and run done again; ${id} looks again at your next approved head.`); saveCrew(c2); } catch (e) { console.error(`ops: ${after}'s Builder couldn't be woken: ${(e as Error).message.slice(0, 160)}; the heartbeat tries again`); } }
        }
        // A pass may start what waits on the step; a rerun starts the check again: the scheduler, at once.
        if (v === "pass" || v === "rerun") { try { scheduleSteps(x.t, x.key); } catch (e) { console.error(`ops: the scheduler couldn't run: ${(e as Error).message.slice(0, 200)}; the heartbeat tries again`); } }
        return out({ ok: true, key: x.key, check: id, state: r.state, head: r.head.slice(0, 7), note: v === "pass" ? "Passed: what waits on its step may start." : v === "fail" ? "Failed: the step went back to its Builder; this check runs again on its next approved head." : v === "rerun" ? "It starts again on the step's approved head." : "Its quiet clock restarts." });
      }
      const x = sel(a._[0]);
      // The bar (gh#174): a big ticket that hasn't started begins with a Planner; a planned one is handed nothing by hand.
      if (x && sub === "hand" && x.subtask) {
        const why = plan.handGate(x.crew, x.subtask, readPlanFile(x.key), x.crew.loop || x.crew.plan ? null : subtasksOfKey(x.key));
        if (why) die(why);
      }
      // A planned ticket's sub-task (gh#174): the same commands, on that step's own loop (plan-run.ts stepView).
      const planStep = x && x.subtask && plan.onPlan(x.crew) && !x.crew.loop ? (() => {
        const st = planStepOf(readPlanFile(x.key), x.subtask!);
        return st && x.crew.plan?.steps?.[st.id] ? st.id : null;
      })() : null;
      if (x && x.subtask && plan.onPlan(x.crew) && !x.crew.loop && !planStep && sub !== "hand") die(`${x.subtask} isn't a step that has started on ${x.key}'s plan: ops plan show ${x.key}`);
      if (x && (x.crew.loop || planStep || (sub === "hand" && !str(a.on) && !oldPathHolds(x.crew)))) {
        const dry = a.dry === true;
        const view = planStep ? stepView(x.crew as plan.Planned, planStep) : null;
        const l = view ? view.loop : loopFor(x.t, x.key, x.crew, dry);
        const c = (view ?? x.crew) as Crew & { loop: Loop };
        // A step's Reviewer goes through the desk (plan-desk.ts): one Reviewer window for the whole plan, the rest in line.
        const desk = planStep ? deskIo(x.crew as plan.Planned, planStep, loopIo(x.t, x.key, l)) : null;
        const io = desk ? desk.io : loopIo(x.t, x.key, l);
        const subtask = x.subtask ?? die(`${x.key} is a ticket, not a sub-task: name the sub-task`);
        // After a step's command: a wake held in line is put back; a verdict (or the item leaving review)
        // frees the desk for the next in line; an approved step's Builder window closes (its slot frees,
        // its conversation kept); then the scheduler looks, since that may let another step start.
        const save = () => {
          if (dry) return;
          if (planStep) settleStep(x.t, x.key, x.crew as plan.Planned, planStep, desk!.queued());
          saveCrew(x.crew);
          if (planStep) { drainDesk(x.t, x.key); scheduleSteps(x.t, x.key); }
        };
        switch (sub) {
          case "hand": {
            if (dry) return out({ ok: true, dry: true, key: x.key, subtask, loop: renderLoop(l), would: loopCurrent(l) ? `queue behind ${loopCurrent(l)!.key}` : "start the builder now" });
            const r = run(() => loop.hand(c, subtask, byLead, io));
            save();
            if (r.warning) console.error(`ops: warning: ${r.warning}`);
            return out({ ok: true, key: x.key, item: r.item, started: r.started, builder: l.seats.builder.surface, ...(r.warning ? { warning: r.warning } : {}) });
          }
          case "ask": {
            const q = askOf(a, a._.slice(1).join(" "), "the Builder", `ops agent ask ${subtask}`);
            run(() => loop.ask(c, subtask, q, io)); save();
            return out({ ok: true, waiting: true, question: q.id, note: askNote(q) });
          }
          case "done": {
            const file = str(a.report) ?? die('done needs your report: --report <path to report.json> (see "Your report" in your brief)');
            // A stacked step whose base moved (§4.4): moved onto the new base first, while the worktree is clean; a conflict is the Builder's to resolve.
            if (planStep && !dry && restackDue((x.crew as plan.Planned).plan.stacks?.[planStep], (x.crew as plan.Planned).plan.steps ?? {})) {
              let dirtyNow = ""; try { dirtyNow = git(l.worktree, "status", "--porcelain", "--untracked-files=all"); } catch {}
              if (dirtyNow) die(`uncommitted changes in the worktree:\n${dirtyNow}\ncommit them (or drop them), then run done again`);
              const mv = restackSteps(x.t, x.key, planStep)[0];
              const st = (readCrew(x.key) as plan.Planned).plan.stacks?.[planStep];
              if (mv && mv.did !== "moved" && mv.did !== "carried") die(`${planStep} has to be moved onto what it's built on first, and that didn't go through: ${mv.why}. Rebase it yourself, then run done again:  git -C ${l.worktree} rebase --onto ${st?.base ?? "<new base>"} ${l.base} ${l.branch}  (resolve, git rebase --continue)`);
              // Moved and saved: done runs again from the top on the new base (once: the stack is current now).
              if (mv && process.env.OPS_RESTACKED !== "1") {
                const again = spawnSync("node", ["--no-warnings", path.join(import.meta.dirname, "ops.ts"), "agent", ...process.argv.slice(3)], { stdio: "inherit", env: { ...process.env, OPS_RESTACKED: "1" } });
                process.exit(again.status ?? 1);
              }
            }
            const input = (() => { try { return JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as ReportInput; } catch (e) { return die(`can't read ${file}: ${(e as Error).message}`); } })();
            const problems = validateReport(input, path.dirname(path.resolve(file)));
            if (problems.length) die(`your report isn't ready:\n- ${problems.join("\n- ")}`);
            const nothingToDo = input.outcome === "already-done" || input.outcome === "blocked";
            let commitList: { sha: string; subject: string }[] = [], diffstat = "";
            try {
              const raw = git(l.worktree, "log", "--format=%H%x09%s", `${l.base}..HEAD`);
              commitList = raw ? raw.split("\n").map((ln) => { const [sha, ...rest] = ln.split("\t"); return { sha, subject: rest.join("\t") }; }) : [];
              diffstat = git(l.worktree, "diff", "--shortstat", `${l.base}...HEAD`);
            } catch {}
            if (!nothingToDo && !commitList.length) die("nothing committed on the branch yet: commit your work, then run done again (if the sub-task was already done, say outcome \"already-done\")");
            let dirty = ""; try { dirty = git(l.worktree, "status", "--porcelain"); } catch {}
            if (dirty) die(`uncommitted changes in the worktree:\n${dirty}\ncommit them (or drop them), then run done again`);
            const sj = jiraGet<{ fields: { summary: string } }>(`/issue/${subtask}`, { fields: "summary" });
            const dir = publishReport(input, { key: x.key, subtask, subtaskTitle: sj?.fields.summary ?? subtask, agent: "Builder", branch: l.branch, commits: commitList, diffstat, at: now() }, path.dirname(path.resolve(file)), `${subtask.toLowerCase()}-${Date.now().toString(36)}`);
            const checks = (input.checks ?? []).map((ch) => `${ch.name}: ${ch.result}`).join("; ");
            const r = run(() => loop.done(c, subtask, { summary: input.summary, tests: checks, report: dir, outcome: input.outcome }, io, loopReset(l, x.key)));
            save();
            return out(r.closed
              ? { ok: true, closed: true, report: `${dir}/index.html`, note: "Thanks. Your report is on the sub-task." }
              : input.outcome === "blocked" ? { ok: true, blocked: true, report: `${dir}/index.html`, note: "The task lead triages it first. Wait here: its call (a rerun, a rewrite, or Lannon's answer) arrives in this window." }
              : { ok: true, in_review: true, report: `${dir}/index.html`, note: "The Reviewer is looking. Wait here: if it sends notes, they arrive in this window." });
          }
          case "review": {
            const verdict = a._[1] === "approve" ? "approve" : a._[1] === "changes" ? "changes" : die("say approve or changes");
            const notes = (str(a.notes) ?? "").slice(0, 1200);
            // One --criterion per line of the sheet: "AC-1 pass: <evidence>".
            const scores = arr(a.criterion).map((ln) => parseScore(ln) ?? die(`can't read --criterion "${ln}": write it as "AC-1 pass: <evidence>" (pass, fail or n/a)`));
            const i = run(() => loop.review(c, subtask, verdict, notes, io, scores));
            const sheet = scores.length ? `\n\nCriteria (${sheetVerdict(scores)}): ${scores.map((x) => `${x.id} ${x.verdict}: ${x.note}`).join("; ")}` : "";
            if (i.report) updateReport(i.report, { review: { by: "Reviewer", verdict, notes: `${notes}${sheet}` } });
            save();
            return out(verdict === "approve"
              ? { ok: true, approved: true, note: i.state === "pr-open" ? `Approved, and the fix is pushed to PR #${i.pr?.number}. Lannon merges. This window stays for the next round or item.` : "Approved. The task lead opens the PR on Lannon's word. This window stays for the next round or item." }
              : { ok: true, sent_back: true, note: "Sent back. Stay here: when the Builder resubmits, the next round comes to you." });
          }
          case "merge": {
            if (a.local === true) die("the loop opens pull requests only; a local merge isn't on this path");
            const i = loopFind(l, subtask) ?? die(`${subtask} isn't in the loop`);
            if (dry) { const b = baseOnMain(l.worktree, l.base); return out({ ok: true, dry: true, pr: true, branch: l.branch, repo: repoSlug(l.worktree), base_on_main: b.ok, state: i.state }); }
            // A stacked step's PR opens against main once what it's built on has merged (§4.4; prBaseRefusal still checks the branch itself).
            if (planStep) { const ps = planStepOf(readPlanFile(x.key), subtask); const hold = ps ? prHold(ps, (x.crew as plan.Planned).plan.steps ?? {}) : null; if (hold) die(hold); }
            commitPrAssets(l, i);
            const r = run(() => loop.merge(c, subtask, byLead, loopPrText(l, i), io));
            save();
            return out({ ok: true, already: r.already ?? false, pr: r.pr, branch: l.branch, note: "The branch and worktree stay until GitHub reports the merge; fixes land on the same PR." });
          }
          case "close": {
            const r = run(() => loop.close(c, subtask, byLead, io, loopReset(l, x.key))); save();
            return out({ ok: true, closed: r.item.key, next: r.next?.key ?? null });
          }
          case "tell": {
            const role = (a._[1] === "reviewer" ? "reviewer" : "builder") as SeatRole;
            const text = a._.slice(2).join(" ").trim() || die(`usage: ops agent tell ${subtask} <builder|reviewer> "<message>"`);
            // --question <id>: an answer to that question only (the app's option buttons); refused once it's settled.
            if (str(a.question) && loopCurrent(l)?.ask?.id !== str(a.question)) die("that question is already settled (answered, or it went with its default): see ops decisions " + x.key);
            const r = run(() => loop.tell(c, role, text, io)); save();
            return out({ ok: true, seat: role, sent: r.typed });
          }
          case "wake": {
            const role = (a._[1] === "reviewer" ? "reviewer" : "builder") as SeatRole;
            const i = loopFind(l, subtask) ?? die(`${subtask} isn't in the loop`);
            const note = a._.slice(2).join(" ").trim() || undefined;
            if (dry) {
              // What wake would do, without a window: the open one is told, else its conversation resumes, else a fresh one starts with the brief.
              const seat = l.seats[role], cwd = loopCwd(x.t, l), title = `${x.t.id} · ${x.key} · ${role} · ${i.key}`;
              const open = io.alive(seat.surface), back = !open && !!seat.session && !!findTranscript(seat.session);
              const command = open ? null : seatScript(cwd, title, launchEnv(x.t.id, seatEnv(x.key, l, role)), back ? { session: seat.session! } : { brief: "<its brief, written on wake>" });
              return out({ ok: true, dry: true, seat: role, item: i.key, would: open ? `tell its open window (${seat.surface})` : back ? "resume its conversation" : "open a new window with its brief", cwd, disallowed_tools: loop.SEAT_DENY, command });
            }
            const surface = run(() => loop.wake(c, role, i, io, note)); save();
            return out({ ok: true, seat: role, surface });
          }
          case "triage": {
            // ops agent triage <SUB-TASK> <rewrite|rerun|split|false-alarm|escalate> --cause <cause> --why "<one line>" (triage.ts, gh#172)
            const outcome = a._[1] ?? die(`usage: ops agent triage ${subtask} <rewrite|rerun|split|false-alarm|escalate> --cause <budget|environment|sub-task|research|model|outside> --why "<one line>"`);
            const input = { outcome, cause: str(a.cause), why: str(a.why), note: str(a.note), wording: str(a.wording), criteria: arr(a.criterion), into: arr(a.into), ok: str(a.ok) };
            const q = outcome === "escalate" && str(a.question) ? askOf(a, str(a.question)!, "the task lead", `ops agent triage ${subtask} escalate --question`) : undefined;
            const r = run(() => loop.triage(c, subtask, input, io, { ask: q, reset: loopReset(l, x.key) })); save();
            return out(r.held
              ? { ok: true, held: true, files: r.held, note: `Held: ${r.held.length} uncommitted file${r.held.length === 1 ? "" : "s"} would go. Lannon has the question on Needs you; once he says yes, run this again with --ok "<his words>".` }
              : { ok: true, outcome: r.outcome, item: r.item.key, state: r.item.state, ...(r.next !== undefined ? { next: r.next?.key ?? null } : {}), ...(q ? { question: q.id } : {}) });
          }
          case "list": return out({ key: x.key, loop: l, picture: renderLoop(l) });
          default: die(`unknown: ops agent ${sub} on the loop. commands: loop, hand, ask, done, review, merge, close, tell, wake, triage, list`);
        }
      }
    }
    if (sub === "hand") {
      const ref = (a._[0] ?? die("usage: ops agent hand <SUB-TASK> [--on <agent>] [--by task-lead --because \"<Lannon's words>\"] [--dry]")).toUpperCase();
      // Who asked: Lannon from the map, or the task lead on his word in its chat (quoted).
      const byManager = a.by === "task-lead" || a.by === "manager";
      const because = str(a.because)?.trim();
      if (byManager && !because) die('the task lead hands out work only on Lannon\'s word: pass --because "<what he said>"');

      const j = resolveJira(ref) ?? die(`${ref} isn't a Jira sub-task`);
      if (!j.jira_subtask) die(`${ref} is a ticket, not a sub-task: hand an agent one sub-task`);
      const t = j.t, key = j.jira_key, subtask = j.jira_subtask!;
      const crew = readCrew(key);
      const busy = holder(crew, subtask);
      if (busy) die(`${busy.name} already holds ${subtask} (${busy.state})`);
      const working = crew.workers.filter((w) => w.role === "worker" && ["working", "needs-you", "changes"].includes(w.state));
      if (working.length >= MAX_WORKERS) die(`${working.length} agents are already working on ${key}; the limit is ${MAX_WORKERS}. Wait for one to finish or stop one.`);
      if (str(a.on)) {
        // --on <agent>: the next sub-task builds on that worker's unmerged branch, in its
        // worktree. A new worker takes it, starting the review diff at the branch's HEAD;
        // the old worker keeps its state, and its merge waits for this one (onTopOf).
        const on = crewWorker(str(a.on)!, key);
        const alive = !!on.w.surface && openSurfaces().has(on.w.surface);
        const why = handOnRefusal(crew, on.w, on.key, key, alive);
        if (why) die(why);
        const head = worktreeHead(on.w);
        if (a.dry === true) return out({ ok: true, dry: true, key, subtask, on: on.w.name, repo: on.w.repo, branch: on.w.branch, worktree: on.w.worktree, base: head });
        // Two Claudes in one checkout would fight: an approved worker's idle window goes.
        if (alive) closeAgentWindow(on.w.surface);
        const w = addWorker(crew, { role: "worker", subtask, ticketId: t.id, state: "working", branch: on.w.branch, worktree: on.w.worktree, repo: on.w.repo, base: head, surface: null, onTopOf: on.w.id });
        log(crew, `${byManager ? `The task lead handed ${subtask} to ${w.name}, on Lannon's word ("${because!.slice(0, 120)}")` : `Lannon handed ${subtask} to ${w.name}`} on ${on.w.name}'s branch ${on.w.branch}, building on its ${on.w.subtask} work. ${on.w.name}'s merge waits for ${w.name}.`, w);
        saveCrew(crew);
        const surface = spawnClaude(t, workerCwd(t, w), workerBrief(t, key, w) + `\n\nYou build on ${on.w.name}'s ${on.w.subtask} work, already on this branch and not merged yet. Leave it as it is unless your sub-task needs it changed.`, `${t.id} · ${w.name} · ${subtask}`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: subtask, OPS_WORKER: w.id });
        const c2 = readCrew(key); const w2 = c2.workers.find((x) => x.id === w.id)!;
        set(w2, { surface }); saveCrew(c2);
        return out({ ok: true, key, worker: w2 });
      }
      const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
      const repo = projRepo && fs.existsSync(projRepo) ? projRepo : die(`ticket ${t.id}'s project has no repo to make a worktree from`);
      const top = git(repo, "rev-parse", "--show-toplevel");
      // Start from the latest main on GitHub, not whatever this checkout has: a worker on a
      // stale base reviews and merges badly. Falls back to local HEAD when offline.
      let baseBranch = "origin/main", base = "";
      try { git(top, "fetch", "--quiet", "origin", "main"); base = git(top, "rev-parse", "origin/main"); }
      catch { baseBranch = git(top, "rev-parse", "--abbrev-ref", "HEAD"); base = git(top, "rev-parse", "HEAD"); }
      const n = crew.workers.length + 1;
      const branch = `agent/${subtask.toLowerCase()}-${slug(t.title).slice(0, 24)}-${n}`;
      // Next to the repo's other worktrees (~/repos/<repo>-…), named for the sub-task and agent.
      const worktree = path.join(process.env.HOME!, "repos", `${path.basename(top)}-${subtask.toLowerCase()}-agent${n}`);
      if (fs.existsSync(worktree)) die(`${worktree} already exists; remove it or stop the agent that made it`);
      const sub_ = path.relative(top, repo); // the project may be a folder inside the repo
      if (a.dry === true) return out({ ok: true, dry: true, key, subtask, repo: top, base_branch: baseBranch, base, branch, worktree });
      git(top, "worktree", "add", "-b", branch, worktree, base);
      const w = addWorker(crew, { role: "worker", subtask, ticketId: t.id, state: "working", branch, worktree, repo: top, base, surface: null });
      log(crew, `${byManager ? `The task lead handed ${subtask} to ${w.name}, on Lannon's word ("${because!.slice(0, 120)}")` : `Lannon handed ${subtask} to ${w.name}`}. It works on its own copy of the code, branch ${branch}, from ${baseBranch}.`, w);
      saveCrew(crew);
      const cwd = sub_ ? path.join(worktree, sub_) : worktree;
      const surface = spawnClaude(t, cwd, workerBrief(t, key, w), `${t.id} · ${w.name} · ${subtask}`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: subtask, OPS_WORKER: w.id });
      const c2 = readCrew(key); const w2 = c2.workers.find((x) => x.id === w.id)!;
      set(w2, { surface }); saveCrew(c2);
      return out({ ok: true, key, worker: w2 });
    }
    if (sub === "resume") {
      // Reopen a worker on its own branch and worktree with new instructions: a follow-on to
      // the same sub-task (a rename, a rebase). Same id, name, history and report.
      const usage = 'usage: ops agent resume <agent> "<instructions>" [--key <JIRA-KEY>] [--by task-lead --because "<Lannon\'s words>"] [--dry]';
      const ref = a._.shift() ?? die(usage);
      const instructions = a._.join(" ").trim() || die(usage);
      const byManager = a.by === "task-lead" || a.by === "manager";
      const because = str(a.because)?.trim();
      if (byManager && !because) die('the task lead reopens an agent only on Lannon\'s word: pass --because "<what he said>"');
      const { key, crew, w } = crewWorker(ref, (str(a.key) ?? process.env.OPS_LAUNCH_JIRA)?.toUpperCase() || undefined);
      const why = resumeRefusal(crew, w);
      if (why) die(why);
      const head = worktreeHead(w);
      const alive = !!w.surface && openSurfaces().has(w.surface);
      const t = getTicket(w.ticketId) ?? die(`ticket ${w.ticketId} is gone`);
      if (a.dry === true) return out({ ok: true, dry: true, key, agent: w.name, subtask: w.subtask, state: w.state, branch: w.branch, worktree: w.worktree, base: w.base, head, window: alive ? `open (${w.surface}): the instructions are typed into it` : "closed: a new one opens" });
      const who = byManager ? `the task lead, on Lannon's word ("${because!.slice(0, 120)}")` : "Lannon";
      const note = resumeNote(w, instructions, byManager ? "the task lead, on Lannon's word" : "Lannon");
      // Its window still open (an approved worker idles in it): type into that conversation.
      // Otherwise a new window with its brief and what it did. State changes only once it's in.
      let surface = w.surface;
      if (alive) { if (!typeInto(w.surface!, note.trim(), "ops agent resume")) die(`not delivered to ${w.name}: ${notDelivered(w.surface!)}`); }
      else surface = spawnClaude(t, workerCwd(t, w), workerBrief(t, key, w) + "\n" + note, `${t.id} · ${w.name} · ${w.subtask}`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: w.subtask, OPS_WORKER: w.id });
      const c2 = readCrew(key); const w2 = c2.workers.find((x) => x.id === w.id)!;
      // New work means a new review: the old verdict and any open reviewer go.
      for (const x of c2.workers.filter((x) => x.role === "reviewer" && x.for === w2.id && !isDone(x))) { set(x, { state: "finished" }); closeAgentWindow(x.surface); }
      if (w2.state === "needs-you") markSeenWhere({ key, subtask: w2.subtask, kind: "question" });
      set(w2, { state: "working", verdict: undefined, question: undefined, surface });
      log(c2, `${who[0].toUpperCase()}${who.slice(1)} reopened ${w2.name} on ${w2.subtask}, on its branch ${w2.branch}: "${instructions.slice(0, 120)}"`, w2);
      saveCrew(c2);
      return out({ ok: true, key, worker: w2, typed_into_open_window: alive });
    }
    if (sub === "list") {
      const key = (a._[0] ?? die("usage: ops agent list <JIRA-KEY>")).toUpperCase();
      return out(readCrew(key));
    }
    const ref = a._.shift() ?? die(`usage: ops agent ${sub ?? "<command>"} <agent> …`);
    const { key, crew, w } = (() => {
      const hit = findWorker(ref);
      if (hit) return { key: hit.crew.key, crew: hit.crew, w: hit.worker };
      // by name or sub-task: look through every crew
      for (const f of fs.existsSync(path.join(OPS_HOME, "crew")) ? fs.readdirSync(path.join(OPS_HOME, "crew")) : []) {
        const c = readCrew(f.replace(/\.json$/, "")); const x = find(c, ref);
        if (x) return { key: c.key, crew: c, w: x };
      }
      return mustCrew(ref);
    })();
    const text = a._.join(" ").trim();
    switch (sub) {
      case "tell": {
        if (!text) die("usage: ops agent tell <agent> \"<message>\"");
        if (str(a.question) && (w.state !== "needs-you" || w.ask?.id !== str(a.question))) die(`that question is already settled (answered, or it went with its default): see ops decisions ${key}`);
        if (!w.surface || !openSurfaces().has(w.surface)) die(`${w.name}'s window is closed`);
        // An answer to its open question: one word picks the option and is typed in full (ask.ts).
        const q = w.state === "needs-you" ? w.ask : undefined;
        const choice = q ? choiceOf(text, q.options) : null;
        const typed = q && choice !== null ? answerText(q, choice) : text;
        if (!typeInto(w.surface!, typed, "ops agent tell")) die(`not delivered to ${w.name}: ${notDelivered(w.surface!)}`);
        if (q) addDecision({ key, subtask: w.subtask, id: q.id, question: q.question, options: q.options, recommend: q.recommend, because: q.because, choice, answer: choice !== null ? optionLabel(q, choice) : text.slice(0, 400), by: "Lannon", from: q.from, ...(q.changes ? { changes: q.changes } : {}) });
        if (w.state === "needs-you") {
          set(w, { state: "working", question: undefined, ask: undefined });
          markSeenWhere({ key, subtask: w.subtask, kind: "question" }); // answered: the bell stops counting it
        }
        log(crew, `Lannon told ${w.name}: "${typed.slice(0, 200)}"`, w);
        saveCrew(crew);
        return out({ ok: true, worker: w.name, sent: typed });
      }
      case "ask": {
        const q = askOf(a, text, w.name, `ops agent ask ${w.id}`);
        set(w, { state: "needs-you", question: q.question, ask: q });
        log(crew, `${w.name} needs you: "${q.question.slice(0, 200)}"`, w);
        saveCrew(crew);
        addPing({ kind: "question", key, dept: deptOf(w.ticketId), subtask: w.subtask, title: `${w.name} needs you on ${w.subtask}`, body: askBody(q).slice(0, 900), conversation: workerSession(w) });
        return out({ ok: true, waiting: true, question: q.id, note: askNote(q) });
      }
      case "done": {
        if (w.role !== "worker") die("only a worker says done; a reviewer uses review");
        // Done means a delivery report: what changed, why, how it was proved, screenshots.
        const file = str(a.report) ?? die('done needs your report: --report <path to report.json> (see "Your report" in your brief)');
        const input = (() => { try { return JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as ReportInput; } catch (e) { return die(`can't read ${file}: ${(e as Error).message}`); } })();
        const problems = validateReport(input, path.dirname(path.resolve(file)));
        if (problems.length) die(`your report isn't ready:\n- ${problems.join("\n- ")}`);
        let commitList: { sha: string; subject: string }[] = [], diffstat = "";
        try {
          const raw = git(w.worktree, "log", "--format=%H%x09%s", `${w.base}..HEAD`);
          commitList = raw ? raw.split("\n").map((l) => { const [sha, ...rest] = l.split("\t"); return { sha, subject: rest.join("\t") }; }) : [];
          diffstat = git(w.worktree, "diff", "--shortstat", `${w.base}...HEAD`);
        } catch {}
        const nothingToDo = input.outcome === "already-done" || input.outcome === "blocked";
        if (!nothingToDo && !commitList.length) die("nothing committed on your branch yet: commit your work, then run done again (if the sub-task was already done, say outcome \"already-done\")");
        let dirty = "";
        try { dirty = git(w.worktree, "status", "--porcelain"); } catch {}
        if (dirty) die(`uncommitted changes in your worktree:\n${dirty}\ncommit them (or drop them), then run done again`);
        const sub = jiraGet<{ fields: { summary: string } }>(`/issue/${w.subtask}`, { fields: "summary" });
        // The worker's own conversation goes in the report: how it got there, not just where.
        const sess = workerSession(w);
        const segOf = sess ? getTicket(sess.ticketId)?.segments.find((g) => g.id === sess.segmentId) : undefined;
        const ref = segOf?.session_ref ?? (segOf?.session_id ? findTranscript(segOf.session_id) : null);
        const turns = ref && fs.existsSync(ref) ? transcriptTurns(ref, segOf!.started_at, null).filter((u) => u.text.trim() && !u.text.startsWith("You're starting a session from Mission Control") && !u.text.startsWith("Mission Control was updated")).map((u) => ({ role: u.role === "user" ? "you" as const : "agent" as const, text: u.text.replace(/\s+\n/g, "\n").slice(0, 1500), ts: u.ts })) : [];
        const dept = deptOf(w.ticketId);
        const dir = publishReport(input, { key, subtask: w.subtask, subtaskTitle: sub?.fields.summary ?? w.subtask, agent: w.name, branch: w.branch, commits: commitList, diffstat, at: now(),
          ...(turns.length ? { conversation: { turns: turns.slice(-30), link: dept && sess ? `/t/${dept}/${key}?sub=${w.subtask}` : undefined } } : {}) }, path.dirname(path.resolve(file)), `${w.id}-${Date.now().toString(36)}`);
        const checks = (input.checks ?? []).map((c) => `${c.name}: ${c.result}`).join("; ");
        set(w, { summary: input.summary.slice(0, 600), tests: checks.slice(0, 400), question: undefined, report: dir });
        if (nothingToDo) {
          // Nothing to review or merge: the report is the record, and the agent is free.
          set(w, { state: "closed" });
          log(crew, `${w.name} closed ${w.subtask}: ${input.outcome === "already-done" ? "it was already done" : "it's blocked"}. ${input.summary.slice(0, 200)} Report is on the sub-task.`, w);
          saveCrew(crew);
          closeAgentWindow(w.surface);
          // --force: the agent's own checks leave ignored build output (node_modules, dist),
          // which a plain remove refuses. Its branch held nothing beyond main, so it goes too.
          try { git(w.repo, "worktree", "remove", "--force", w.worktree); } catch {}
          try { git(w.repo, "branch", "-D", w.branch); } catch {}
          addPing({ kind: input.outcome === "blocked" ? "stuck" : "complete", key, dept: deptOf(w.ticketId), subtask: w.subtask, title: `${w.subtask} ${input.outcome === "blocked" ? "is blocked" : "complete"} · report ready`, body: input.summary.slice(0, 400), report: reportUrl(dir), conversation: workerSession(w) });
          nudgeManager(key, `${w.name} closed ${w.subtask} (${input.outcome}). Its report: ${dir}/index.html.`, w.subtask, `${w.name} · worker`);
          return out({ ok: true, closed: true, report: `${dir}/index.html`, note: "Thanks. Your report is on the sub-task. This window will close." });
        }
        set(w, { state: "review" });
        log(crew, `${w.name} finished ${w.subtask}: ${input.summary.slice(0, 200)}${checks ? ` · checks: ${checks.slice(0, 160)}` : ""} · ${commitList.length} commit${commitList.length === 1 ? "" : "s"} · report ready`, w);
        // The manager assigns a reviewer. A second round goes back to the same reviewer when its
        // window is still open (it knows what it asked for); otherwise a fresh one starts. Either
        // way there's one reviewer per sub-task at a time.
        const t = getTicket(w.ticketId) ?? die(`ticket ${w.ticketId} is gone`);
        const open = openSurfaces();
        const prior = [...crew.workers].reverse().find((x) => x.role === "reviewer" && x.for === w.id && x.surface && open.has(x.surface));
        if (prior) {
          set(prior, { state: "working", notes: undefined });
          log(crew, `${w.name} resubmitted ${w.subtask}; back to ${prior.name} for a second look.`, prior);
          saveCrew(crew);
          typeInto(prior.surface!, `${w.name} fixed your notes and resubmitted. Its report: ${dir}/index.html. Check the new commits (git -C ${w.worktree} log --oneline ${w.base}..HEAD) against what you asked for, re-run the checks, then give your verdict again with the same review command.`);
          return out({ ok: true, review_by: prior.name, report: `${dir}/index.html`, note: "Back with the same reviewer. Wait here: if it sends notes, they arrive in this window." });
        }
        for (const x of crew.workers.filter((x) => x.role === "reviewer" && x.for === w.id && !isDone(x))) set(x, { state: "finished" }); // one reviewer at a time
        const r = addWorker(crew, { role: "reviewer", subtask: w.subtask, ticketId: w.ticketId, for: w.id, state: "working", branch: w.branch, worktree: w.worktree, repo: w.repo, base: w.base, surface: null });
        log(crew, `The task lead assigned ${r.name} to review ${w.name}'s work on ${w.subtask}.`, r);
        saveCrew(crew);
        // The reviewer opens where the worker works (the project folder inside its worktree).
        const cwd = process.cwd().startsWith(w.worktree) ? process.cwd() : w.worktree;
        const surface = spawnClaude(t, cwd, reviewerBrief(key, w, r), `${t.id} · ${r.name} · reviews ${w.subtask}`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: w.subtask, OPS_WORKER: r.id });
        const c2 = readCrew(key); set(c2.workers.find((x) => x.id === r.id)!, { surface }); saveCrew(c2);
        return out({ ok: true, review_by: r.name, report: `${dir}/index.html`, note: "A reviewer agent is looking. Wait here: if it sends notes, they arrive in this window." });
      }
      case "review": {
        if (w.role !== "reviewer") die("only a reviewer gives a review verdict");
        const verdict = a._[0] === "approve" || text.startsWith("approve") ? "approve" : a._[0] === "changes" || text.startsWith("changes") ? "changes" : die("say approve or changes");
        const notes = (str(a.notes) ?? "").slice(0, 1200);
        if (!notes) die("give your reasons: --notes \"…\"");
        const worker = crew.workers.find((x) => x.id === w.for) ?? die("the worker you review is gone");
        set(w, { state: "finished", notes });
        if (verdict === "changes") {
          set(worker, { state: "changes" });
          if (worker.report) updateReport(worker.report, { review: { by: w.name, verdict: "changes", notes } });
          const backs = crew.log.filter((e) => e.worker === worker.id && / sent .* work back/.test(e.text)).length + 1;
          if (backs >= 2) addPing({ kind: "stuck", key, dept: deptOf(worker.ticketId), subtask: worker.subtask, title: `${worker.subtask} sent back ${backs} times`, body: notes.slice(0, 400), conversation: workerSession(worker) });
          log(crew, `${w.name} sent ${worker.name}'s work back: ${notes.slice(0, 240)}`, worker);
          saveCrew(crew);
          if (worker.surface) typeInto(worker.surface, `Review from ${w.name}: changes needed. ${notes} — Fix these, commit, then run the done command again.`);
          // This reviewer waits, window open, for the second round; the sweep closes it if none comes.
          return out({ ok: true, sent_back: true, note: "Sent back. Stay here: when it resubmits, the second round comes to you." });
        }
        log(crew, `${w.name} approved ${worker.name}'s work: ${notes.slice(0, 240)}`, worker);
        saveCrew(crew);
        const v = managerVerdict(key, worker, w);
        const c2 = readCrew(key); const wk = c2.workers.find((x) => x.id === worker.id)!;
        set(wk, { state: "approved", verdict: v });
        if (wk.report) updateReport(wk.report, { review: { by: w.name, verdict: "approve", notes }, manager: v });
        log(c2, `Task lead's verdict on ${wk.subtask}: ${v!.ready ? "ready to merge" : "not ready"}. ${v!.why}${v!.evidence.length ? ` Evidence: ${v!.evidence.join("; ")}.` : ""}`, wk);
        saveCrew(c2);
        closeAgentWindow(w.surface); // approved: this reviewer is done
        return out({ ok: true, approved: true, verdict: v, note: "Approved. Thanks: this window closes in a few seconds." });
      }
      case "stop": {
        if (!isActive(w)) die(`${w.name} is already ${w.state}`);
        closeAgentWindow(w.surface);
        for (const x of crew.workers.filter((x) => x.for === w.id && !isDone(x))) { set(x, { state: "finished" }); closeAgentWindow(x.surface); } // its reviewer too
        set(w, { state: "stopped" });
        log(crew, `Lannon stopped ${w.name}. Its branch ${w.branch} stays, with whatever it committed.`, w);
        saveCrew(crew);
        return out({ ok: true, stopped: w.name, branch: w.branch });
      }
      case "merge": {
        // Finish an approved worker. Two ways, Lannon picks:
        //   --pr (default): push the agent's branch and open a pull request, its report's
        //        screenshots committed for the description. Nothing local changes.
        //   --local: merge into the repo's checked-out branch, if nothing else works there.
        // The task lead runs it only on his word (--by task-lead --because "<his words>").
        if (w.role !== "worker") die("merge a worker's branch, not a reviewer's");
        if (w.state !== "approved") die(`${w.name} is ${w.state}; merge after the review approves it`);
        const later = buildingOnTop(crew, w);
        if (later) die(`${later.name} is building ${later.subtask} on ${w.name}'s branch (${later.state}); merging now would ship its unfinished work. Merge ${later.name} when it's approved: that carries ${w.name}'s work too.`);
        const byManager = a.by === "task-lead" || a.by === "manager";
        const because = str(a.because)?.trim();
        if (byManager && !because) die('the task lead merges only on Lannon\'s word: pass --because "<what he said>"');
        const who = byManager ? `The task lead, on Lannon's word ("${because!.slice(0, 80)}"),` : "Lannon";
        const finish = (how: string, extra: Record<string, unknown>) => {
          for (const x of crew.workers.filter((x) => x.id === w.id || x.for === w.id)) { if (x.role === "reviewer" && !isDone(x)) set(x, { state: "finished" }); closeAgentWindow(x.surface); }
          set(w, { state: "merged" });
          log(crew, `${who} ${how}. ${w.name} is free for the next sub-task.`, w);
          // Work it was handed on top of (hand --on) ships in the same branch.
          for (let x = crew.workers.find((y) => y.id === w.onTopOf); x; x = crew.workers.find((y) => y.id === x!.onTopOf)) {
            if (x.state !== "approved") continue;
            set(x, { state: "merged", ...(w.pr ? { pr: w.pr } : {}) });
            log(crew, `${x.name}'s ${x.subtask} went in with it, on the same branch.`, x);
          }
          addPing({ kind: "complete", key, dept: deptOf(w.ticketId), subtask: w.subtask, title: `${w.subtask} complete · ${extra.pr ? `PR #${(extra.pr as { number: number }).number} open` : "merged"}`, body: w.summary?.slice(0, 400), report: w.report ? reportUrl(w.report) : undefined, conversation: workerSession(w) });
          nudgeManager(key, `${w.name}'s ${w.subtask}: ${how}${w.report ? `; its report: ${w.report}/index.html` : ""}.`, w.subtask, `${w.name} · worker`);
          saveCrew(crew);
          return out({ ok: true, ...extra });
        };
        if (a.local !== true) {
          // A pull request. The screenshots go on the branch so the description can show them.
          if (w.pr) return out({ ok: true, already: true, pr: w.pr });
          const repoSlug = (() => { try { return git(w.repo, "remote", "get-url", "origin").replace(/^.*github\.com[:/]/, "").replace(/\.git$/, ""); } catch { return ""; } })();
          if (!repoSlug) die(`can't tell which GitHub repo ${w.repo} pushes to`);
          if (a.dry === true) return out({ ok: true, dry: true, pr: true, branch: w.branch, repo: repoSlug });
          const input = w.report ? (JSON.parse(fs.readFileSync(path.join(w.report, "report.json"), "utf8")) as { input: ReportInput }).input : null;
          const assets = path.join(w.worktree, "docs", "pr-assets", w.subtask.toLowerCase());
          const shots = input ? [...(input.before_after ?? []).flatMap((p) => [{ ...p.before, kind: "before" }, { ...p.after, kind: "after" }]), ...(input.shots ?? []).map((x) => ({ ...x, kind: "shot" }))] : [];
          if (shots.length && fs.existsSync(w.worktree)) {
            fs.mkdirSync(assets, { recursive: true });
            for (const x of shots) { const src = path.join(w.report!, path.basename(x.file)); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(assets, path.basename(x.file))); }
            try { git(w.worktree, "add", assets); git(w.worktree, "commit", "-q", "-m", `[${w.subtask}] docs: before/after screenshots for the PR\n\nCo-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`); } catch {}
          }
          try { execFileSync("git", ["-C", w.worktree, "push", "-u", "origin", w.branch], { stdio: "ignore", timeout: 120_000 }); } catch (e) { die(`couldn't push ${w.branch}: ${(e as Error).message}`); }
          const sha = git(w.worktree, "rev-parse", "HEAD");
          const img = (f: string) => `![](https://github.com/${repoSlug}/blob/${sha}/docs/pr-assets/${w.subtask.toLowerCase()}/${path.basename(f)}?raw=true)`;
          const pairs = (input?.before_after ?? []).map((p) => `| ${img(p.before.file)} | ${img(p.after.file)} |\n| ${p.before.caption} | ${p.after.caption} |`).join("\n");
          const body = [
            "## What", "", input?.summary ?? w.summary ?? "", "",
            ...(input?.why ? [input.why, ""] : []),
            ...(input?.changes?.length ? ["## Changes", "", ...input.changes.map((c) => `- ${c.where ? `\`${c.where}\`: ` : ""}${c.what}`), ""] : []),
            ...(pairs ? ["## Before and after", "", "| Before | After |", "|---|---|", pairs, ""] : []),
            ...((input?.shots ?? []).length ? ["## Screenshots", "", ...input!.shots!.map((x) => `${img(x.file)}\n${x.caption}\n`)] : []),
            ...(input?.checks?.length ? ["## Tests", "", ...input.checks.map((c) => `- ${c.passed ? "✓" : "✗"} ${c.name}: ${c.result}`), "", `Reviewed by a second agent${w.verdict ? `; manager's verdict: ${w.verdict.ready ? "ready" : "not ready"}, ${w.verdict.why}` : ""}.`, ""] : []),
            ...(input?.notes?.length ? ["## Not in this PR / notes", "", ...input.notes.map((n) => `- ${n}`), ""] : []),
            "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
          ].join("\n");
          const bodyFile = path.join(OPS_HOME, "briefs", `pr-${w.id}.md`);
          fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
          fs.writeFileSync(bodyFile, body);
          const title = `[${w.subtask}] ${(input?.title ?? w.summary ?? w.subtask).replace(/\s+/g, " ").slice(0, 90)}`;
          let url = "";
          try { url = execFileSync("gh", ["pr", "create", "--repo", repoSlug, "--base", "main", "--head", w.branch, "--title", title, "--body-file", bodyFile], { encoding: "utf8", timeout: 120_000 }).trim().split("\n").at(-1)!; }
          catch (e) { die(`pushed ${w.branch}, but gh pr create failed: ${((e as { stderr?: string }).stderr ?? String(e)).slice(-300)}`); }
          const number = Number(url.match(/\/pull\/(\d+)/)?.[1] ?? 0);
          set(w, { pr: { number, url } });
          try { git(w.repo, "worktree", "remove", "--force", w.worktree); } catch {} // the branch is on GitHub now
          return finish(`opened PR #${number} for ${w.subtask} (${url})`, { pr: { number, url }, branch: w.branch });
        }
        // Local merge into the checked-out branch. Refuse if anything else is working there.
        const into = git(w.repo, "rev-parse", "--abbrev-ref", "HEAD");
        const dirty = git(w.repo, "status", "--porcelain", "--untracked-files=no");
        if (dirty) die(`${w.repo} has uncommitted changes (another session's work, maybe): open a PR instead, or commit them first`);
        const busy = runningTickets().flatMap((t) => runningSegments(t)).filter((g) => g.cwd?.startsWith(w.repo) && !g.worker_id && g.role !== "manager");
        if (busy.length) die(`a session is working in ${w.repo} (${busy.map((g) => g.id).join(", ")}): open a PR instead, or wait for it`);
        if (a.dry === true) return out({ ok: true, dry: true, merge: w.branch, into, repo: w.repo });
        try { git(w.repo, "merge", "--no-ff", "--no-edit", w.branch); } catch (e) {
          try { git(w.repo, "merge", "--abort"); } catch {}
          die(`merge conflict merging ${w.branch} into ${into}: nothing changed. ${(e as { stderr?: string }).stderr ?? ""}`);
        }
        try { git(w.repo, "worktree", "remove", "--force", w.worktree); } catch {} // merged, so only build output is lost
        return finish(`merged ${w.name}'s ${w.subtask} work into ${into}, not pushed`, { merged: w.branch, into, pushed: false });
      }
    }
    die(`unknown: ops agent ${sub}. commands: hand, resume, tell, stop, merge, ask, done, review, list (and on the loop: loop, close, wake)`);
  },
  // ops open <ticket> [segment] — a WezTerm window on that ticket's live tmux session (gh#164):
  // sessions open in the app only, and this is the way to get a window when he wants one. Its
  // newest live session unless a segment is named; closing the window only detaches.
  open(a) {
    const t = must(a._[0]);
    const live = openSurfaces();
    const segs = t.segments.filter((x) => isPaneSurface(x.surface_id) && live.has(x.surface_id!) && (!a._[1] || x.id === a._[1]));
    const g = segs.filter((x) => x.ended_at === null).sort((p, q) => q.started_at.localeCompare(p.started_at))[0]
      ?? segs.sort((p, q) => q.started_at.localeCompare(p.started_at))[0]
      ?? die(a._[1] ? `session ${a._[1]} on ticket ${t.id} isn't running` : `ticket ${t.id} has no session running`);
    const r = openWindow(g.surface_id!, g.cwd ?? undefined);
    if (r === "closed") die(`its terminal (${g.surface_id}) has ended`);
    if (r === "no-wezterm") die("WezTerm didn't open a window");
    out({ ok: true, ticket_id: t.id, segment: g.id, surface: g.surface_id, window: r });
  },
  // ops resume <ticket> <segment> [--dry] — the app's "Continue this conversation".
  // Reopens that exact Claude conversation (claude --resume <session id>) in a new badged
  // window, in the folder it ran in, as a fresh session on the same ticket and sub-task.
  resume(a) {
    const t = must(a._[0]);
    const g = t.segments.find((x) => x.id === a._[1]) ?? die(`no session ${a._[1]} on ticket ${t.id}`);
    if (!g.session_id) die("that session has no saved conversation to continue");
    // Its terminal may outlive its segment (idle expiry ends a segment, not a tmux session): a
    // conversation still running in its session is brought forward, never started a second time.
    const open = openSurfaces();
    const run = runningSegments(t).find((x) => x.session_id === g.session_id && isPaneSurface(x.surface_id) && open.has(x.surface_id))
      ?? t.segments.filter((x) => x.session_id === g.session_id && isTmuxSurface(x.surface_id) && open.has(x.surface_id!)).sort((p, q) => q.started_at.localeCompare(p.started_at))[0];
    if (run) {
      focusPane(run.surface_id!); // activates WezTerm and switches desktop, not just the pane
      return out({ ok: true, ticket_id: t.id, segment: run.id, focused: run.surface_id, already_open: true });
    }
    // A lead or manager resumes where it opened; a session that ran in $HOME moves to the
    // trusted checkout (see leadHome), so it never stops at the trust question again.
    const home = g.cwd && fs.existsSync(g.cwd) && g.cwd !== process.env.HOME ? g.cwd : leadHome();
    const jkey = g.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x)) ?? null;
    const gsub = subtaskOf(g, jkey);
    // A task lead comes back as the task lead: same conversation, same role, and a first message
    // with what moved on while it was closed, so it doesn't answer from a stale picture.
    const asManager = g.role === "manager" && !!jkey;
    // A project manager, a director or the VP comes back in its role too, with the chain as it stands now.
    const asLead = (g.role === "director" || g.role === "vp" || g.role === "pm") && !!g.chain_scope;
    const label = asManager ? `${jkey} task lead` : asLead ? leadTitle(g.role as Lead, g.chain_scope!) : gsub ?? jkey ?? t.id;
    const env = envVars(launchEnv(t.id, { OPS_LAUNCH_JIRA: asLead ? "" : jkey ?? "", OPS_LAUNCH_SUB: asManager || asLead ? "" : gsub ?? "", OPS_ROLE: asManager ? "manager" : asLead ? g.role! : "", OPS_CHAIN_SCOPE: asLead ? g.chain_scope! : "", OPS_RESUMED_FROM: g.id }));
    // The folder may have moved to another branch since: say so on the first line, switch nothing.
    const was = g.git_branch && g.git_branch !== "HEAD" ? g.git_branch : null;
    const nowOn = was ? gitInfo(home).branch : null;
    const moved = was && nowOn && nowOn !== was ? { was, now: nowOn } : null;
    let first = "";
    if (asLead && a.dry !== true) {
      const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}-back.md`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, [`Mission Control reopened you as the ${label}. Your standing instructions may have changed: re-read ${leadMd(g.role as Lead)}. Here's the chain now:`, "", chainPicture(g.role as Lead, g.chain_scope!), "", "Say in one line that you're back and the one thing that changed most, then wait for him."].join("\n"));
      first = ` "$(cat ${JSON.stringify(file)})"`;
    }
    if (asManager && a.dry !== true) {
      // since: when this conversation's last window closed
      const since = t.segments.filter((x) => x.session_id === g.session_id && x.ended_at).map((x) => x.ended_at!).sort().at(-1) ?? g.started_at;
      const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}-back.md`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, managerReturn(jkey!, since));
      first = ` "$(cat ${JSON.stringify(file)})"`;
    }
    const hello = `Mission Control · reopening ${asManager ? "the task lead" : `your conversation on ${label}`}…${moved ? ` This folder is on ${moved.now} now; the session was on ${moved.was}. Nothing was checked out.` : ""}`;
    // A builder's or reviewer's conversation comes back behind the same denies it started with.
    const seat = !!(g.seat_id || g.worker_id);
    const script = `printf '\\033]0;${t.id} · ${label} · resuming…\\007'; echo ${sh(hello)}; cd ${JSON.stringify(home)} && ${env} claude --resume ${g.session_id}${first}${seat ? seatDeny() : ""}; exec $SHELL -l`;
    if (a.dry === true) return out({ ok: true, dry: true, ticket_id: t.id, session: g.id, cwd: home, branch: moved, command: script });
    // A second click while the first window is still starting (not bound yet, so not found above): open nothing.
    const at = Date.now();
    const sid = g.session_id!; // checked at the top: a session with no saved conversation is refused
    if (!claimResume(sid, at)) return out({ ok: true, ticket_id: t.id, session: g.id, already_open: true, opening: true });
    const front = asManager || asLead ? frontApp() : null;
    let term: ReturnType<typeof openTerminal>;
    try { term = openTerminal(t.id, home, script, `${t.id} · ${label}`); }
    catch (e) { releaseResume(sid, at); throw e; }
    if (front && term.pane) refocus(front); // only a WezTerm window comes forward
    out({ ok: true, ticket_id: t.id, session: g.id, segment: term.segment ?? null, cwd: home, surface: term.surface, pane_id: term.pane, branch: moved });
  },
  // ops bind — infer the ticket for this terminal and open a segment, silently.
  // Called by the SessionStart hook, so it must never fail loudly and never guess
  // when the evidence is thin: no binding is always better than the wrong one.
  bind(a) {
    // Headless claude -p runs (summaries, journal, manager) must never bind or close anything.
    if (process.env.OPS_NO_BIND === "1") { out({ ok: true, bound: null, reason: "headless run" }); return; }
    const cwd = str(a.cwd) ?? process.cwd();
    // Started from the app (ops launch): bind to exactly that ticket and sub-task. No guessing.
    const launched = process.env.OPS_LAUNCH_TICKET ? getTicket(process.env.OPS_LAUNCH_TICKET) : undefined;
    if (launched) {
      const sid = currentSessionId();
      if (!sid) { out({ ok: true, bound: null, reason: "no Claude session id yet" }); return; }
      // A loop seat's window: the seat remembers this conversation, so the next wake resumes it
      // (newest segment with its seat_id, written here so wake needn't search).
      const seatId = process.env.OPS_SEAT;
      if (seatId && process.env.OPS_LAUNCH_JIRA) {
        const c = readCrew(process.env.OPS_LAUNCH_JIRA.toUpperCase());
        // The loop's seats, the Planner's, or (a planned ticket, gh#174) a step's Builder or Reviewer.
        const seat = (c.loop && Object.values(c.loop.seats).find((s) => s.id === seatId)) || (c.plan?.planner?.id === seatId ? c.plan.planner : null)
          || Object.values(c.plan?.steps ?? {}).flatMap((l) => Object.values(l.seats)).find((s) => s.id === seatId) || null;
        if (seat && seat.session !== sid) { seat.session = sid; saveCrew(c); }
      }
      // Reopened after its window died (a WezTerm crash): the old segment still says this
      // conversation runs there, which would read as "already bound" and leave this window
      // with no segment, so the app finds no terminal for it. Close those first.
      const here = currentSurface();
      const gone = supersededSegments(runningSegments(launched), sid, here, openSurfaces());
      for (const g of gone) {
        const at = lastActivityAt(g);
        finalizeSegment(launched, g, "idle", at, { previews: false });
        logEvent({ ts: at, type: "ticket.stop", ticket_id: launched.id, data: { segment_id: g.id, reason: "window-closed", surface_id: g.surface_id, superseded_by: here } });
      }
      if (gone.length) saveTicket(launched);
      if (!runningSegments(launched).some((x) => x.session_id === sid)) {
        // In a tmux seat the segment takes the id its session was named for, unless that id is
        // already a segment (a second claude started in the same shell): then a new one.
        const want = process.env.OPS_SEGMENT_ID;
        const id = want && /^s_[a-z0-9]+$/.test(want) && !listTickets().some((x) => x.segments.some((g) => g.id === want)) ? want : undefined;
        openSegment(launched, cwd, { id, jira_key: process.env.OPS_LAUNCH_JIRA || undefined, jira_subtask: process.env.OPS_LAUNCH_SUB || undefined, worker_id: process.env.OPS_WORKER || undefined, seat_id: process.env.OPS_SEAT || undefined,
          role: !process.env.OPS_WORKER && ["manager", "pm", "director", "vp"].includes(process.env.OPS_ROLE ?? "") ? process.env.OPS_ROLE as Segment["role"] : undefined,
          chain_scope: process.env.OPS_CHAIN_SCOPE || undefined, resumed_from: process.env.OPS_RESUMED_FROM || undefined });
      }
      labelTmux(getTicket(launched.id)!, sid);
      brief(getTicket(launched.id)!, "started from Mission Control", "exact");
      return;
    }
    // Resuming a terminal that is already bound is the common case (reopening a session in
    // a worktree that never stopped), so it gets the same brief as a fresh binding — the
    // whole point is to be handed the ticket's memory, not a bare id.
    const surface = currentSurface();
    const already = runningTickets().find((t) => runningSegments(t).some((s) => (surface && s.surface_id ? s.surface_id === surface : s.cwd === cwd)));
    if (already) { brief(already, "already running here", "exact"); return; }
    // A window that can name itself (a WezTerm pane, a Ghostty surface) and runs no ticket
    // is a new terminal: it starts plain. Guessing from the folder bound every new window
    // opened in a repo to whatever ticket ran there in another window (084's terminal came
    // up as 080), so it is left to windows that cannot say which they are.
    if (surface) { out({ ok: true, bound: null, reason: "new window; start a ticket to bind it" }); return; }
    const guess = inferTicket(cwd);
    if (!guess) {
      out({ ok: true, bound: null, reason: "no confident match", candidates: guessTickets(cwd).map((g) => ({ id: g.ticket.id, title: g.ticket.title, confidence: g.confidence, why: g.why })) });
      return;
    }
    if (guess.ticket.status === "closed") { out({ ok: true, bound: null, reason: `ticket ${guess.ticket.id} is closed` }); return; }
    openSegment(guess.ticket, cwd, { inferred: guess.why });
    brief(getTicket(guess.ticket.id)!, guess.why, guess.confidence);
  },
  // ops inbox [--seat <seat>] [--json] — this seat's unread inbox files, printed and marked read
  // in one step (inbox.ts). The seat is the window's own, from its launch env or its segment.
  inbox(a) {
    const here = currentSurface();
    const seat = str(a.seat) ?? seatFromEnv() ?? (here ? seatAt(here) : null) ?? die("this window isn't a seat Mission Control knows (no OPS_SEAT or OPS_ROLE): pass --seat <seat>, e.g. ENTAPPS-221.builder");
    const msgs = takeInbox(seat);
    if (a.json === true) return out({ ok: true, seat, messages: msgs });
    console.log(renderInbox(seat, msgs));
  },
  // ops labels — review by label (#79): Lannon's changes-requested / approved on a PR.
  //   ops labels                          which repos have auto-merge on (off unless he turns it on)
  //   ops labels create <owner/repo> [--dry]   put the two labels on a repo (a write to GitHub: ask Lannon first)
  //   ops labels automerge <owner/repo> on|off   Lannon's switch: squash-merge on his approved label, that repo only
  labels(a) {
    const what = a._[0], slug = a._[1];
    if (!what) return out({ ok: true, automerge: labelSettings().automerge, note: "Auto-merge is off on every repo not listed." });
    if (!slug || !/^[\w.-]+\/[\w.-]+$/.test(slug)) die(`usage: ops labels ${what === "automerge" ? "automerge <owner/repo> on|off" : "create <owner/repo> [--dry]"}`);
    if (what === "create") {
      const calls = createArgs(slug);
      if (a.dry === true) return out({ ok: true, dry: true, would: calls.map((c) => `gh ${c.map((x) => (/\s/.test(x) ? sh(x) : x)).join(" ")}`) });
      const made = calls.map((c) => { try { execFileSync("gh", c, { stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 }); return { label: c[2], made: true }; } catch (e) { return { label: c[2], made: false, why: String((e as { stderr?: Buffer }).stderr ?? e).trim().slice(-200) }; } });
      return out({ ok: made.every((m) => m.made), repo: slug, labels: made });
    }
    if (what === "automerge") {
      const on = a._[2] === "on" ? true : a._[2] === "off" ? false : die(`usage: ops labels automerge ${slug} on|off`);
      // Lannon's switch alone: no agent session (a loop seat, a worker, a task lead or any lead) may turn it on.
      if (on && (process.env.OPS_SEAT || process.env.OPS_WORKER || process.env.OPS_ROLE)) die("auto-merge is Lannon's switch: run this in your own terminal, not from an agent's session");
      setAutoMerge(slug, on);
      return out({ ok: true, repo: slug, automerge: autoMergeOn(slug), note: on ? "On his approved label at the PR's head, with checks green and no open review threads, the heartbeat squash-merges. Only this repo." : "Off: Lannon merges every PR on this repo himself." });
    }
    die("usage: ops labels [create <owner/repo> [--dry] | automerge <owner/repo> on|off]");
  },
  // ops whoami — what would bind in this directory, and why. Read-only.
  // ops unsent [--json] — every window whose input box holds text that never went, read now.
  unsent(a) {
    const list = openUnsent(refreshUnsent(windowScreens()));
    if (a.json === true) return out({ ok: true, unsent: list });
    if (!list.length) return console.log("Nothing sitting unsent in any window.");
    for (const u of list) console.log(`${u.surface.padEnd(13)} ${u.title.slice(0, 40).padEnd(40)}  since ${u.since.slice(11, 16)}  "${u.text.slice(0, 100)}"`);
  },
  whoami(a) {
    const cwd = str(a.cwd) ?? process.cwd();
    const g = inferTicket(cwd);
    out({
      cwd, branch: gitInfo(cwd).branch,
      would_bind: g ? { id: g.ticket.id, title: g.ticket.title, confidence: g.confidence, why: g.why } : null,
      candidates: guessTickets(cwd).map((x) => ({ id: x.ticket.id, title: x.ticket.title, confidence: x.confidence, why: x.why })),
      running: runningTickets().map((t) => ({ id: t.id, cwd: runningSegment(t)!.cwd, idle_minutes: Math.round(idleMinutes(runningSegment(t)!, now())) })),
      idle_cutoff_minutes: IDLE_MINUTES,
    });
  },
  // ops sweep — expire idle segments now (the heartbeat does this on its own cadence).
  sweep(a) {
    const mins = a.minutes ? Number(a.minutes) : IDLE_MINUTES;
    out({ ok: true, window_closed: expireVanished(runningTickets()), idle: expireIdle(runningTickets(), mins) });
  },
  stop(a) {
    let t: Ticket | undefined;
    // Which session: the one in this window or conversation, else (with a ticket named) its
    // newest. A ticket can have several open; stopping one leaves the rest running.
    const sid = currentSessionId(), surface = currentSurface();
    const here = (x: Ticket) => runningSegments(x).find((g) => (sid && g.session_id === sid) || sameSurface({ surface, sid }, g));
    if (a._[0]) t = must(a._[0]);
    else {
      t = runningTickets().find((x) => here(x)) ?? runningTickets()[0];
      if (!t) die("nothing is running");
    }
    const seg = here(t!) ?? runningSegment(t!) ?? die(`ticket ${t!.id} is not running`);
    finalizeSegment(t!, seg!, (str(a.reason) as Segment["stop_reason"]) ?? "command");
    saveTicket(t!);
    logEvent({ ts: seg!.ended_at!, type: "ticket.stop", ticket_id: t!.id, data: { segment_id: seg!.id, usage: seg!.usage } });
    badge("--clear");
    out({ ok: true, ticket_id: t!.id, segment: seg });
  },
  close(a) {
    const t = must(a._[0]);
    const live = runningSegments(t);
    for (const seg of live) { finalizeSegment(t, seg, "close"); if (isWezSurface(seg.surface_id)) badgeAt(seg.surface_id!, "--clear"); } // closing ends every session on it
    t.status = "closed";
    t.closed_at = now();
    saveTicket(t);
    logEvent({ ts: t.closed_at, type: "ticket.close", ticket_id: t.id });
    if (live.length) badge("--clear");
    out({ ok: true, ticket: t });
  },
  reopen(a) {
    const t = must(a._[0]);
    t.status = "open"; t.closed_at = null; saveTicket(t);
    logEvent({ ts: now(), type: "ticket.reopen", ticket_id: t.id });
    out({ ok: true, ticket_id: t.id });
  },
  move(a) {
    const t = must(a._[0]);
    const p = findProject(a._[1] ?? "") ?? createProject(a._[1] ?? die("project required"));
    t.project_id = p.id; saveTicket(t);
    logEvent({ ts: now(), type: "ticket.move", ticket_id: t.id, project_id: p.id });
    out({ ok: true, ticket_id: t.id, project: p });
  },
  project(a) {
    // ops project create <name> [--repo path] [--jira KEY [--board 160] [--jql ..]] | ops project agree <name> "<rule>" | ops project term <name> "<term>" "<definition>" | ops project show <name>
    const sub = a._[0];
    if (sub === "create") {
      const jira = str(a.jira) ? { project: str(a.jira)!.toUpperCase(), ...(str(a.board) ? { board: Number(a.board) } : {}), ...(str(a.jql) ? { jql: str(a.jql)! } : {}) } : undefined;
      return out(createProject(a._[1] ?? die("name required"), { repo: str(a.repo), color: str(a.color), jira }));
    }
    if (sub === "agree" || sub === "term" || sub === "show" || sub === "unagree" || sub === "unterm") {
      const p = findProject(a._[1] ?? "") ?? die(`no project "${a._[1]}"`);
      if (sub === "agree") updateProject(p!.id, (x) => { if (!x.agreements.includes(a._[2])) x.agreements.push(a._[2] ?? die("rule text required")); });
      if (sub === "unagree") updateProject(p!.id, (x) => { x.agreements = x.agreements.filter((r, i) => r !== a._[2] && String(i + 1) !== a._[2]); });
      if (sub === "term") updateProject(p!.id, (x) => { const term = a._[2] ?? die("term required"); x.glossary = x.glossary.filter((g) => g.term.toLowerCase() !== term!.toLowerCase()); x.glossary.push({ term: term!, def: a._.slice(3).join(" ") || die("definition required"), added_by: "user" }); });
      if (sub === "unterm") updateProject(p!.id, (x) => { x.glossary = x.glossary.filter((g) => g.term.toLowerCase() !== (a._[2] ?? "").toLowerCase()); });
      return out(findProject(p!.id));
    }
    out(listProjects());
  },
  summarize(a) {
    // ops summarize <id>  — write bubble previews for every long turn on this ticket that has none yet
    const t = must(a._[0]);
    out({ ok: true, ticket_id: t.id, previews_written: summarizeTicket(t, { max: Number(str(a.max) ?? 200) }) });
  },
  pull(a) {
    // ops pull [<project>]  — GitHub issues (alias gh#N) and Jira issues (alias KEY-N) assigned to me → tickets. Idempotent; the heartbeat runs this too.
    const results = pullAll(a._[0]);
    if (results.length === 0) die(a._[0] ? `no project "${a._[0]}" (or it has neither --repo nor --jira)` : "no projects with a repo path or jira binding; run ops project create <name> --repo <path> | --jira KEY --board N");
    out(results);
  },
  artifact(a) {
    const t = must(a._[0]);
    const f = str(a.file), url = str(a.link), text = str(a.note);
    if (f) out(addArtifact(t, { kind: /\.(png|jpe?g|gif|webp)$/i.test(f) ? "screenshot" : "file", copyFrom: path.resolve(f), label: str(a.label) ?? path.basename(f) }));
    else if (url) out(addArtifact(t, { kind: "link", url, label: str(a.label) }));
    else if (text) out(addArtifact(t, { kind: "note", text, label: str(a.label) }));
    else die("--file | --link | --note required");
  },
  note(a) {
    const t = must(a._[0]);
    const text = a._.slice(1).join(" ") || die("note text required");
    t.context.notes.push(text!); saveTicket(t); out({ ok: true });
  },
  journal(a) {
    // ops journal <id> --json '<entry>'   (heartbeat + skills)
    const t = must(a._[0]);
    const raw = str(a.json) ?? die("--json required");
    const e = JSON.parse(raw!) as Partial<JournalEntry>;
    const entry: JournalEntry = {
      id: newId("j_"), ts: e.ts ?? now(), segment_id: e.segment_id ?? runningSegment(t)?.id ?? null,
      headline: e.headline ?? "(untitled)", body: e.body ?? "", loop_step: e.loop_step ?? null, lessons: e.lessons ?? [],
      watch_for: e.watch_for ?? null, waiting_on: e.waiting_on ?? null, resolved: e.resolved ?? null,
      code_notes: Array.isArray(e.code_notes) ? e.code_notes.filter((n) => n && n.path && n.why).map((n) => ({ path: String(n.path), added: Number(n.added) || 0, removed: Number(n.removed) || 0, why: String(n.why).slice(0, 400) })) : undefined,
      files_touched: Array.isArray(e.files_touched) ? e.files_touched.map(String) : undefined,
      provenance: e.provenance ?? "model", usage_delta: e.usage_delta ?? null,
    };
    t.journal.push(entry);
    if (entry.waiting_on) t.waiting_on = [entry.waiting_on.slice(0, 160)]; // the one thing; replaces, never piles up
    if (entry.watch_for) raiseFlag(t, entry.watch_for, entry.id);
    if (Array.isArray((e as { resolves?: string[] }).resolves)) resolveFlags(t, (e as { resolves: string[] }).resolves, entry.id);
    addChange(t, { ts: entry.ts, kind: "entry", text: entry.headline, ref: entry.id, segment_id: entry.segment_id });
    saveTicket(t);
    logEvent({ ts: entry.ts, type: "journal.append", ticket_id: t.id, data: { headline: entry.headline } });
    out({ ok: true, entry });
  },
  where(a) {
    const t = must(a._[0]);
    const text = a._.slice(1).join(" ");
    if (text) { t.where_we_are = (a.plain !== true && !hasMarks(text) ? markTexts({ where: text }).where : null) ?? text; }
    saveTicket(t); out({ ok: true, where_we_are: t.where_we_are });
  },
  marks(a) {
    // ops marks <id> | --all   backfill **marks** on every flat story field and where-we-are
    const list = a.all === true ? listTickets() : [must(a._[0])];
    const res: { id: string; marked: string[] }[] = [];
    for (const t of list) {
      const got = planMarks(t); // the slow part; the ticket may be saved by a heartbeat meanwhile
      const fresh = getTicket(t.id) ?? t; const marked = applyMarks(fresh, got);
      if (marked.length) saveTicket(fresh); res.push({ id: t.id, marked });
    }
    out({ ok: true, tickets: res.filter((r) => a.all !== true || r.marked.length) });
  },
  star(a) {
    // ops star <id> --json '{"situation":..,"task":..,"action":..,"result":..,"status":"draft|final"}'
    // ops star <id>            prints the current STAR (or null)
    // ops star <id> --clear    removes it
    const t = must(a._[0]);
    if (a.clear === true) { t.star = null; saveTicket(t); return out({ ok: true, star: null }); }
    const raw = str(a.json);
    if (!raw) return out({ ok: true, star: t.star });
    const j = JSON.parse(raw) as Partial<Star>;
    const field = (k: keyof Star, max: number) => { const v = j[k]; return typeof v === "string" ? v.trim().slice(0, max) : ""; };
    const star: Star = {
      situation: field("situation", 600) || t.star?.situation || "",
      task: field("task", 300) || t.star?.task || "",
      action: field("action", 900) || t.star?.action || "",
      result: field("result", 600) || t.star?.result || "",
      status: j.status === "final" ? "final" : "draft",
      updated_at: now(),
    };
    if (!star.situation && !star.task && !star.action && !star.result) die("at least one of situation/task/action/result required");
    // Marks are the store's job, not the writer's: any field that arrived flat gets its violet phrases now. --plain skips.
    if (a.plain !== true) { const flat = Object.fromEntries((["situation", "task", "action", "result"] as const).filter((k) => star[k] && !hasMarks(star[k])).map((k) => [k, star[k]])); for (const [k, v] of Object.entries(markTexts(flat))) star[k as "situation" | "task" | "action" | "result"] = v; }
    t.star = star; saveTicket(t);
    out({ ok: true, star });
  },
  show(a) { const t = must(a._[0]); out({ ...t, loop_step: loopStep(t), open_flags: openFlags(t) }); },
  sync(a) {
    // re-harvest git + gh for one ticket (or all running)
    const list = a._[0] ? [must(a._[0])] : runningTickets();
    for (const t of list) { harvestRepo(t, runningSegment(t)); saveTicket(t); }
    out({ ok: true, synced: list.map((t) => ({ id: t.id, prs: t.prs.length, changelog: t.changelog.length, loop_step: loopStep(t) })) });
  },
  flags(a) {
    const t = must(a._[0]);
    if (a._[1] === "resolve") { resolveFlags(t, a._.slice(2), "manual"); saveTicket(t); }
    out(t.flags);
  },
  list() {
    const ps = Object.fromEntries(listProjects().map((p) => [p.id, p.name]));
    out(listTickets().map((t) => ({ id: t.id, title: t.title, status: t.status, loop_step: loopStep(t), running: !!runningSegment(t), project: t.project_id ? ps[t.project_id] : null, segments: t.segments.length, entries: t.journal.length, aliases: t.aliases })));
  },
  running() { out(runningTickets().map((t) => ({ id: t.id, title: t.title, segment: runningSegment(t) }))); },
  home() { console.log(OPS_HOME); },
  jira(a) {
    // ops jira whoami  — prove the PAT works before pulling
    if (a._[0] === "whoami") { try { return out({ ok: true, ...jiraMyself(), url: jiraConfig()?.url }); } catch (e) { return die((e as Error).message); } }
    // ops jira move <SUB-TASK> <todo|inprogress|done> --because "<Lannon's words>"
    // The manager moving one of its own ticket's sub-tasks, on Lannon's word. Goes through
    // the V2 app's tracker route, so the same request moves it in Jira and clears the Gantt's
    // cache: the map and the Gantt show it on their next look.
    if (a._[0] === "move") {
      const sub = (a._[1] ?? die('usage: ops jira move <SUB-TASK> <todo|inprogress|done> --because "<Lannon\'s words>"')).toUpperCase();
      const to = (a._[2] ?? die("to what: todo, inprogress or done?")).toLowerCase().replace(/[\s-]/g, "");
      if (!["todo", "inprogress", "done"].includes(to)) die("status must be todo, inprogress or done");
      const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
      type Is = { key: string; fields: { summary: string; status: { name: string; statusCategory: { key: string } }; parent?: { key: string } } };
      const is = jiraGet<Is>(`/issue/${sub}`, { fields: "summary,status,parent" });
      const parent = is.fields.parent?.key ?? die(`${sub} isn't a sub-task; the manager moves sub-tasks only`);
      // Only its own ticket: a manager for this parent must exist.
      const mgr = listTickets().some((t) => t.segments.some((g) => g.role === "manager" && g.jira_key === parent));
      if (!mgr) die(`${sub} belongs to ${parent}, which has no manager here`);
      // Done needs a report: the delivery report a worker files is "done" in this system.
      // A commit naming the sub-task isn't enough (ENTAPPS-125 had commits and wasn't done;
      // it was moved to Done on that alone on 2026-10-20, and moved back).
      if (to === "done") {
        const dir = path.join(OPS_HOME, "reports", sub);
        const reports = fs.existsSync(dir) ? fs.readdirSync(dir).filter((id) => fs.existsSync(path.join(dir, id, "report.json"))) : [];
        const good = reports.filter((id) => { try { return ["shipped", "already-done"].includes(JSON.parse(fs.readFileSync(path.join(dir, id, "report.json"), "utf8")).input.outcome); } catch { return false; } });
        if (!good.length) die(`${sub} has no report saying it's done${reports.length ? " (its report says partial or blocked)" : ""}. Tell Lannon what's missing instead of moving it; he can move it in Jira himself if he knows better.`);
      }
      const dept = deptOf(listTickets().find((x) => x.aliases.includes(parent))?.id ?? "") ?? "legal";
      const res = execFileSync("curl", ["-sS", "-m", "60", "-X", "PATCH", "-H", "Content-Type: application/json", "-w", "\n%{http_code}", "--data", JSON.stringify({ status: to }), `http://localhost:3010/api/pm/${dept}/tasks/${sub}`], { encoding: "utf8" });
      const nl = res.lastIndexOf("\n"), code = Number(res.slice(nl + 1)), body = res.slice(0, nl);
      if (code !== 200) die(`Jira didn't move ${sub} (${code}): ${body.slice(0, 200)}`);
      const was = is.fields.status.name;
      const c = readCrew(parent); log(c, `The task lead moved ${sub} from ${was} to ${to === "done" ? "Done" : to === "inprogress" ? "In Progress" : "To Do"} in Jira, on Lannon's word ("${because.slice(0, 80)}")`, null, sub); saveCrew(c);
      return out({ ok: true, moved: sub, from: was, to, parent });
    }
    // ops jira order <FIRST> <THEN> --because "<Lannon's words>"
    // "then" waits on "first": a Jira Blocks link between two tickets of one project. A project
    // manager orders its own epic's tickets only, and only on Lannon's word (its plan, approved).
    if (a._[0] === "order") {
      const first = (a._[1] ?? die('usage: ops jira order <FIRST-KEY> <THEN-KEY> --because "<Lannon\'s words>"')).toUpperCase();
      const then = (a._[2] ?? die("which ticket waits on it?")).toUpperCase();
      const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
      const e1 = epicOf(first), e2 = epicOf(then);
      if (!e1 || e1 !== e2) die(`${first} and ${then} aren't in the same project${e1 || e2 ? ` (${first} is in ${e1 ?? "none"}, ${then} in ${e2 ?? "none"})` : ""}`);
      if (currentSessionRole() === "pm" && process.env.OPS_CHAIN_SCOPE !== e1) die(`${first} and ${then} are in ${e1}, not your project ${process.env.OPS_CHAIN_SCOPE}`);
      const dept = epicDept(e1!);
      const res = execFileSync("curl", ["-sS", "-m", "60", "-X", "POST", "-H", "Content-Type: application/json", "-w", "\n%{http_code}", "--data", JSON.stringify({ first, then }), `${BOARD_URL}/api/pm/${dept}/order`], { encoding: "utf8" });
      const nl = res.lastIndexOf("\n"), code = Number(res.slice(nl + 1)), body = res.slice(0, nl);
      if (code !== 200) die(`Jira didn't link them (${code}): ${body.slice(0, 200)}`);
      const r = JSON.parse(body) as { linked: boolean };
      logEvent({ ts: now(), type: "session.message", data: { order: { first, then }, by: currentSessionRole() ?? "lannon", because } });
      return out({ ok: true, linked: r.linked, order: `${then} waits on ${first}`, project: e1, note: r.linked ? "linked in Jira; the map shows the new order within a minute" : "already linked" });
    }
    die("usage: ops jira whoami | ops jira move <SUB-TASK> <todo|inprogress|done> --because \"…\" | ops jira order <FIRST> <THEN> --because \"…\"");
  },
  // ops digest week [--week <thu YYYY-MM-DD>] [--content <file>] [--force] [--no-doc]
  //   The ENTAPPS Weekly Cadence Update card from the running docs and Jira: card, post payload and
  //   preview into ~/.ops/digests/teams/, the draft into Mission Control's doc. Never posts.
  // ops digest post --to entapps|test [--week <thu>] --go "<Lannon's words>"
  //   Posts that week's payload to the channel's webhook. Only on Lannon's go; the webhook is never printed.
  // ops imports <repo|project> [--sha <ref>] [--top <n>] [--json] (gh#363): the import graph at a commit,
  // TypeScript and Go, read from git's objects (never the work tree) and cached per sha.
  imports(a) {
    const ref = a._[0] ?? die("usage: ops imports <repo|project> [--sha <ref>] [--top <n>] [--json]");
    const repo = fs.existsSync(ref) ? path.resolve(ref) : findProject(ref)?.repo ?? die(`${ref} isn't a folder or a project with a repo`);
    return import("../lib/imports.ts").then((m) => {
      const t = Date.now();
      let g: ReturnType<typeof m.importGraph>;
      try { g = m.importGraph(repo, str(a.sha) ?? "HEAD"); } catch (e) { return die(`can't read ${repo} at ${str(a.sha) ?? "HEAD"}: ${((e as { stderr?: string }).stderr || (e as Error).message).trim()}`); }
      const ms = Date.now() - t, cross = m.crossFolder(g.edges), top = Number(str(a.top) ?? 15);
      if (a.json === true) return out({ repo, ...g, ms, cross: cross.slice(0, top) });
      const go = g.files.filter((f) => f.endsWith(".go")).length, nCross = cross.reduce((s, c) => s + c.n, 0);
      console.log(`${repo} at ${g.sha.slice(0, 12)}: ${g.files.length} files (${g.files.length - go} TypeScript/JS, ${go} Go), ${g.edges.length} edges, ${nCross} across folders; ${g.cached ? "cached" : "read"} in ${ms} ms`);
      if (cross.length) console.log(`top ${Math.min(top, cross.length)} of ${cross.length} cross-folder edges:\n${cross.slice(0, top).map((c) => `${String(c.n).padStart(6)}  ${c.from} → ${c.to}`).join("\n")}`);
    });
  },
  blueprint(a) {
    // The master blueprint (gh#261): check it against the code, fold a change in, show what changed.
    return import("../lib/blueprint-cli.ts").then((b) => {
      try { out(b.run(a._.shift(), { repo: str(a.repo), by: arr(a.by), what: str(a.what), prs: arr(a.pr).map(Number), assign: arr(a.assign), change: arr(a.change), offline: a.offline === true, dry: a.dry === true, since: str(a.since) }, leadHome())); }
      catch (e) { if (e instanceof b.Refused) die(e.message); throw e; }
    });
  },
  pr(a) {
    // ops pr gate <n> [--repo .] [--post] [--json] (gh#364): the PR's net-value block; only --post writes it to the PR body.
    if (a._.shift() !== "gate") die("usage: ops pr gate <n> [--repo <checkout>] [--post] [--json]");
    return import("../lib/pr-gate-cli.ts").then((g) => {
      try { const r = g.gate(Number(a._[0]), { repo: path.resolve(str(a.repo) ?? "."), post: a.post === true, json: a.json === true }); if (a.json === true) out(r.json); else console.log(r.text); }
      catch (e) { if (e instanceof g.Refused) die(e.message); throw e; }
    });
  },
  digest(a) {
    const sub = a._.shift();
    if (sub === "week") {
      const content = str(a.content);
      return import("../lib/digest.ts").then(async (d) => {
        const { askClaudeAsync } = await import("../lib/claude.ts");
        const r = await d.digestWeek({
          week: str(a.week), force: a.force === true, doc: a["no-doc"] !== true,
          content: content ? (fs.existsSync(content) ? JSON.parse(fs.readFileSync(content, "utf8")) : die(`no file ${content}`)) : undefined,
          ask: (p) => askClaudeAsync(p, 240000),
        });
        console.error(`teams size: ${r.size} of ${r.limit} | room: ${r.room}`);
        out({ ok: true, ...r, note: "not posted: ops digest post --to entapps on Lannon's go" });
      }).catch((e) => die((e as Error).message));
    }
    if (sub === "post") {
      const to = str(a.to) ?? die("usage: ops digest post --to entapps|test [--week <thu>] --go \"<Lannon's words>\"");
      if (!/^[a-z0-9-]+$/.test(to)) die(`no channel "${to}"`);
      const go = str(a.go)?.trim() || die('posting is Lannon\'s go: pass --go "<what he said>". Nothing was sent.');
      return import("../lib/digest.ts").then((d) => {
        const w = d.weekOf(str(a.week)), dir = d.digestsRoot();
        const post = path.join(dir, `post-${w.key}.json`), hook = path.join(dir, `webhook-${to}.url`);
        if (!fs.existsSync(post)) die(`no card for ${w.label}: run ops digest week first. Nothing was sent.`);
        if (!fs.existsSync(hook)) die(`no webhook for "${to}". Nothing was sent.`);
        // The webhook goes to curl through a config file, never argv or output, so it shows in no log or `ps`.
        const cfg = path.join(OPS_HOME, `.curl-${process.pid}`);
        fs.writeFileSync(cfg, `url = "${fs.readFileSync(hook, "utf8").trim()}"\n`, { mode: 0o600 });
        let code = 0;
        try {
          const raw = execFileSync("curl", ["-sS", "-m", "60", "-K", cfg, "-o", "/dev/null", "-w", "%{http_code}", "-X", "POST", "-H", "Content-Type: application/json", "--data-binary", `@${post}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
          code = Number(raw.trim());
        } catch { code = 0; } finally { try { fs.unlinkSync(cfg); } catch { /* gone */ } }
        if (code < 200 || code >= 300) die(`Teams didn't take it (${code || "no answer"}). Check the channel before trying again.`);
        logEvent({ ts: now(), type: "session.message", data: { digest: { week: w.key, to }, by: "lannon", go } });
        out({ ok: true, posted: w.label, to, status: code });
      }).catch((e) => die((e as Error).message));
    }
    die("usage: ops digest week [--week <thu>] [--content <file>] [--force] [--no-doc] | ops digest post --to entapps|test --go \"…\"");
  },
  // Mission Control's app as a production build (gh#189): the page on :3010 changes only when he updates.
  //   ops app update      build what main holds beside the running version, then swap it in
  //   ops app status      which version serves, and how far main is ahead of it
  //   ops app build       build a version without swapping (the first start then serves it at once)
  app(a) {
    const sub = a._.shift() ?? "status";
    const repo = appRepo(path.join(import.meta.dirname, "../.."));
    if (sub === "status") {
      const s = readState(), cur = s?.current ?? null;
      return out({ serving: cur, main_ahead: cur ? aheadOf(repo, cur.sha)?.ahead ?? null : null, counts: APP_PATHS, last_update: readUpdate(), built: listReleases(repo).map((r) => r.id) });
    }
    if (sub === "build") {
      void buildRelease(repo, { onLine: a.quiet === true ? undefined : (l) => process.stderr.write(l) }).then((b) => {
        if (!b.ok) { console.error(`\nops: the build failed.\n${b.why}${b.log ? `\nfull log: ${b.log}` : ""}`); process.exitCode = 1; return; }
        out({ ok: true, built: b.id, built_in_s: Math.round(b.ms / 1000), note: "not serving yet: the app's next start serves it, or `ops app update` builds again and swaps" });
      });
      return;
    }
    if (sub !== "update") die("usage: ops app update|status|build");
    // Only Lannon's word updates the app (gh#211): a seat carries his words; the header's POST runs as him.
    const seat = process.env.OPS_SEAT || process.env.OPS_ROLE || process.env.OPS_WORKER, because = str(a.because)?.trim();
    if (seat && !because) die('only on Lannon\'s word: pass --because "<his words>". The app updates when he asks, never after a merge (restart the heartbeat instead)');
    const quiet = a.quiet === true;
    console.error(`ops: building Mission Control from ${repo} beside the running version…`);
    void updateApp(repo, { from: because ? `${seat ?? "you"}, on Lannon's word: "${because}"` : str(a.from) ?? "ops app update", onLine: quiet ? undefined : (l) => process.stderr.write(l) }).then((r) => {
      if (!r.ok) { console.error(`\nops: not updated, the running version keeps serving.\n${r.why}${r.log ? `\nfull log: ${r.log}` : ""}`); process.exitCode = 1; return; }
      out({ ok: true, serving: r.id, sha: r.sha, built_in_s: Math.round(r.ms / 1000), ...(r.dirty.length ? { note: `built with uncommitted changes in: ${r.dirty.join(", ")}` } : {}) });
    });
  },
  async doctor() {
    // everything a fresh machine needs, checked in one place
    const has = (cmd: string) => { try { execSync(cmd, { stdio: "ignore" }); return true; } catch { return false; } };
    const [maj, min] = process.versions.node.split(".").map(Number);
    const rows: [string, boolean, string][] = [
      ["node ≥ 22.6", maj > 22 || (maj === 22 && min >= 6), process.versions.node],
      ["git", has("git --version"), ""],
      ["gh (GitHub CLI)", has("gh --version"), ""],
      ["gh auth", has("gh auth status"), "run: gh auth login"],
      ["jira token", !!jiraConfig(), "optional: write ~/.ops/jira.url and ~/.ops/jira.token (a Jira PAT), or export JIRA_URL/JIRA_TOKEN"],
      ["claude CLI", has("claude --version"), "needed by the heartbeat (claude -p)"],
      ["ops on PATH", has("command -v ops") || has("test -x \"$HOME/.local/bin/ops\""), "run ./install.sh; add ~/.local/bin to PATH"],
      ["skills installed", ["ticket-create", "ticket-start", "ticket-stop", "ticket-close"].every((s) => fs.existsSync(path.join(process.env.HOME ?? "", ".claude", "skills", s))), "run ./install.sh"],
      ["store " + OPS_HOME, fs.existsSync(OPS_HOME), "created by install.sh"],
      ["claude transcripts dir", fs.existsSync(path.join(process.env.HOME ?? "", ".claude", "projects")), "appears after the first Claude Code session"],
    ];
    let ok = true;
    for (const [name, pass, note] of rows) { if (!pass) ok = false; console.log(`${pass ? "✓" : "✗"} ${name}${!pass && note ? "  → " + note : ""}`); }
    // what the app port serves (gh#211); information only, never fails doctor
    const live = await fetch(`http://127.0.0.1:${APP_PORT}/api/app`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json() as Promise<{ mode?: string; release?: string; ahead?: number }>).catch(() => null);
    console.log(live?.release ? `✓ :${APP_PORT} is release ${live.release}, main ${live.ahead ?? "?"} ahead${live.ahead ? "  → Lannon updates from the header when he chooses" : ""}` : `· :${APP_PORT} is not a release  → ${live ? "a dev server" : "nothing answers"}`);
    if (!ok) process.exitCode = 1;
  },
};

const a = parse(process.argv.slice(2));
const cmd = a._.shift() ?? "list";
(cmds[cmd] ?? (() => die(`unknown command "${cmd}". commands: ${Object.keys(cmds).join(", ")}`)))(a);
