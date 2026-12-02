// The first messages seats start with (session, task lead, chain, worker, reviewer, builder, planner, step) and the pictures in them.
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { getTicket, listProjects, listTickets, now } from "../lib/store.ts";
import { transcriptTurns } from "../lib/harvest.ts";
import { isPaneSurface, openSurfaces } from "../lib/surface.ts";
import type { Segment, Ticket } from "../lib/types.ts";
import { jiraGet } from "../lib/jira.ts";
import { readManager } from "../lib/manager.ts";
import { sessionsByJiraKey } from "../lib/pm/sessions.ts";
import { renderPlaybook } from "../lib/playbook.ts";
import { defectsSection, readDefects } from "../lib/defects.ts";
import { moves, stopMs, ticketOverhead } from "../lib/lean-read.ts";
import { shareDetail } from "../lib/lean.ts";
import { orderOf } from "../../v2/src/lib/order.ts";
import { hiddenBranches, shownBranches } from "../lib/branches.ts";
import { readReport, render as renderReport } from "../lib/chain.ts";
import { freshnessOf } from "../lib/chain-view.ts";
import { worldOf } from "../lib/chain-world.ts";
import { holder, readCrew, type Worker } from "../lib/crew.ts";
import type { Item, Loop, SeatRole } from "../lib/build-loop.ts";
import * as loop from "../lib/loop-cli.ts";
import { listCriteria, parseContract, type Contract } from "../lib/criteria.ts";
import { repoSlug } from "../lib/loop-git.ts";
import { checklistLines, DIR as CR_DIR, readChecklist, slugFile, type Stamp } from "../lib/coderabbit.ts";
import { lineOf, listDocs } from "../lib/docs.ts";
import { decidedLines } from "../lib/decisions.ts";
import { LOC_BUDGET, PART_KINDS, subsOf } from "../lib/plan.ts";
import { MASTER_CAP } from "../lib/plan-agents.ts";
import { finishingWord, masterTitle } from "../lib/kickoff-epic.ts";
import { draftFile, readPlanFile } from "../lib/plan-store.ts";
import { readNorthStar } from "../lib/northstar-store.ts";
import { northSection } from "../lib/northstar.ts";
import { contextAsk, contextBlock } from "../lib/ticket-context.ts";
import { livePeers, peersText } from "../lib/peers.ts";
import { stepOf as planStepOf } from "../lib/plan-run.ts";
import { leadsOn, LEAD_WHO, type LeadStart } from "../lib/lead-start.ts";
import { claimLine, held, readClaims } from "../lib/claims.ts";
import { readRoadmapFile } from "../lib/roadmap-store.ts";
import { nowText } from "../lib/now-line.ts";
import { readNow } from "../lib/now-read.ts";
import { unpushedLine } from "../lib/unpushed.ts";
import type { Kickoff } from "../lib/kickoff.ts";
import { appPrs, outsideLines } from "../lib/outside-read.ts";
import { progressWord, sumProgress, ticketProgress, type Progress } from "../lib/built.ts";
import { crewPlanOf, floorMerged } from "../lib/built-read.ts";
import type { PrFact } from "../lib/outside.ts";
import { PM_RULE, tellLines } from "../lib/pm-tell.ts";
import { BOARD_URL, projectName, DEPT_NAMES, MC_SCOPE, GH_EPIC, type Lead, leadHome, type GhIssue, DOCS_URL, boardRows, findRow, epicOf, epicRow, epicTickets, epicDept, git, opsBinPath, subtasksOfKey, planEpic } from "./shared.ts";

/**
 * The first message a launched session starts with: who this is for, what to do, what
 * has happened so far. Short on purpose: the agent can read the ticket for more.
 */
/** The sub-task a session belongs to: its own, else where the manager agent placed it. */
export function subtaskOf(g: Segment, key: string | null): string | null {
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

export function sessionBrief(t: Ticket, key: string | null, sub: string | null, general: boolean): string {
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

// ── the manager window ──────────────────────────────────────────────────────
// One per Jira ticket. You talk to it about the whole ticket: where things stand, who did
// what, what's next. It reads everything and changes nothing; agents and Jira stay yours.

const MIN = 60_000;
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / MIN); return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };

/** Everything on a Jira ticket right now, in plain text: the manager's picture of the work. */
export function ticketPicture(key: string): string {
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

export function managerBrief(key: string): string {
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
export function managerReturn(key: string, since: string): string {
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
const DIRECTOR_MD = path.join(import.meta.dirname, "../../agents/director.md");
const VP_MD = path.join(import.meta.dirname, "../../agents/vp.md");
const PROJECT_MANAGER_MD = path.join(import.meta.dirname, "../../agents/project-manager.md");
const MC_MANAGER_MD = path.join(import.meta.dirname, "../../agents/mc-manager.md");
export const leadMd = (level: Lead, scope = "") => (level === "vp" ? VP_MD : level === "pm" ? PROJECT_MANAGER_MD : scope === MC_SCOPE ? MC_MANAGER_MD : DIRECTOR_MD);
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
/** The department whose board holds a ticket, or null. */
function deptOfKey(key: string): string | null { return findRow((r) => r.key === key)?.dept ?? null; }
/** The scopes (departments, epics) whose project manager or director has a live window right now. */
function liveChainScopes(role: "pm" | "director"): Set<string> {
  const panes = openSurfaces();
  return new Set(listTickets().flatMap((t) => t.segments.filter((g) => g.role === role && g.chain_scope && g.ended_at === null && isPaneSurface(g.surface_id) && panes.has(g.surface_id)).map((g) => g.chain_scope!)));
}

// ── work built outside the floor (gh#399) ────────────────────────────────────
let prsRead: PrFact[] | null | undefined;
/** The app's PR list, once per command; null when it doesn't answer. */
const floorPrs = () => (prsRead === undefined ? (prsRead = appPrs(BOARD_URL)) : prsRead);
/** These tickets' lines built outside the floor (PRs with no task lead seat when they opened), from gh via the app; null when the app doesn't answer. */
export function outsideOf(keys: string[]): string[] | null { const prs = floorPrs(); return prs ? outsideLines(keys, prs) : null; }
function outsideSection(keys: string[], scope: string): string[] {
  const L = outsideOf(keys);
  return ["## Built outside the floor (a PR on the ticket, no task lead seat when it opened; facts from gh)", "",
    ...(L === null ? ["(The app on :3010 didn't answer, so no PR facts to check. Try `ops chain` again in a minute.)"]
      : L.length ? [...L.map((l) => `- ${l}`), "", `Name these in your report: they're the floor's capacity spent where it can't count it. Mission Control adds this list to every report on ${scope}.`]
      : ["(None: every PR on these tickets came from a seat on the floor.)"])];
}

/** Each ticket's bar (gh#491, built.ts): its Jira sub-tasks in one search, and what's merged on the floor and GitHub; empty when Jira doesn't answer. */
function progressOfKeys(keys: string[], epic: string): Map<string, Progress | null> {
  if (!keys.length) return new Map();
  let subs: { key: string; parent: string; done: boolean }[];
  try {
    type Hit = { key: string; fields: { parent?: { key: string }; labels?: string[]; status: { statusCategory?: { key: string } } } };
    subs = jiraGet<{ issues: Hit[] }>("/search", { jql: `parent in (${keys.join(",")}) ORDER BY Rank ASC`, fields: "parent,labels,status", maxResults: 500 }).issues
      .filter((x) => !(x.fields.labels ?? []).includes("requirement")).map((x) => ({ key: x.key, parent: x.fields.parent?.key ?? "", done: x.fields.status.statusCategory?.key === "done" }));
  } catch { return new Map(); }
  const built = floorMerged(keys, floorPrs() ?? [], [epic]);
  return new Map(keys.map((k) => [k, ticketProgress(subs.filter((s) => s.parent === k), built, crewPlanOf(k))]));
}

/** What a project manager, a director or the VP reads: every report below it, then its own last one. */
/** The chain's tree on these boards (chain-view.ts): what says a level is stale against the ones below it (gh#427). */
const chainWorld = (depts = Object.keys(DEPT_NAMES)) => worldOf(depts.filter((d) => DEPT_NAMES[d]).map((d) => ({ id: d, name: DEPT_NAMES[d].name })), boardRows);

export function chainPicture(level: Lead, scope: string): string {
  const L: string[] = [`As of ${new Date().toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`, ""];
  const span = (r: { planStart: string; planEnd: string } | null) => (r && (r.planStart || r.planEnd) ? ` · ${r.planStart || "?"} → ${r.planEnd || "?"}` : "");
  if (level === "director" && scope === MC_SCOPE) {
    // The week's defects first (gh#461): every stop for Lannon that wasn't a real decision, by kind and count.
    const by = moves(), at = new Date().toISOString();
    L.push(...defectsSection(readDefects(), at, (d) => stopMs(d, by, at)), "", ...mcPicture());
    return L.join("\n");
  }
  if (level === "director") {
    const rows = boardRows(scope).filter((r) => !r.isEpic), w = chainWorld();
    L.push(`## ${DEPT_NAMES[scope]?.name ?? scope}: ${rows.length} tickets on its Gantt`, "");
    if (!rows.length) L.push("(No tickets found: Mission Control's board on :3010 may be down. Try `ops chain` again in a minute.)");
    // By project: the project manager's report first (when it has a session it stands for its
    // tickets), then each ticket's own; tickets with no project last.
    const live = liveChainScopes("pm");
    const epics = [...new Set(rows.map((r) => r.epic).filter(Boolean))];
    for (const e of epics) {
      const er = epicRow(e);
      L.push(`### Project ${e}${er ? ` · ${er.title}` : ""}${span(er)}${live.has(e) ? " · project manager live" : " · no project manager open"}`);
      L.push(renderReport(readReport("pm", e), "  Its project manager", freshnessOf("pm", e, w)));
      for (const r of rows.filter((x) => x.epic === e)) L.push(renderReport(readReport("manager", r.key), `  ${r.key}`));
      L.push("");
    }
    const loose = rows.filter((r) => !r.epic);
    if (loose.length && epics.length) L.push("### No project");
    for (const r of loose) L.push(renderReport(readReport("manager", r.key), r.key));
    L.push("", ...outsideSection(rows.map((r) => r.key), scope));
    const tells = tellLines(scope);
    L.push("", `## Project managers building themselves (flagged, never blocked: playbook rule ${PM_RULE}, the last 7 days)`, "", ...(tells.length ? tells : ["(None seen.)"]));
    L.push("", renderReport(readReport("director", scope), "Your last report", freshnessOf("director", scope, w)));
  } else if (level === "pm" && GH_EPIC.test(scope)) {
    L.push(...ghEpicPicture(scope), "", renderReport(readReport("pm", scope), "Your last report"));
  } else if (level === "pm") {
    const er = epicRow(scope), rows = epicTickets(scope);
    // The Now line (gh#451): which ticket is working right now, from the floor, the same words as V2's pages.
    if (rows.length) L.push(...nowText(readNow(scope, rows, (k) => `/t/${epicDept(scope)}/${k}`)), "");
    // Built first (gh#491): merged on GitHub or the floor, Jira's Done after it when the two differ.
    const bars = progressOfKeys(rows.filter((r) => r.statusCategory !== "done").map((r) => r.key), scope), all = sumProgress([...bars.values()]);
    const bar = (k: string) => { const p = bars.get(k); return p ? ` · sub-tasks ${progressWord(p)}` : ""; };
    L.push(`## ${scope}${er ? ` · ${er.title}` : ""}: ${rows.length} ticket${rows.length === 1 ? "" : "s"} in the project${span(er)}${all.total ? ` · open tickets' sub-tasks ${progressWord(all)}` : ""}`, "");
    if (!rows.length) L.push("(No tickets found: either the epic has none linked in Jira yet, or Mission Control's board on :3010 is down. Try `ops chain pm` again in a minute.)");
    // In the project's order: Jira's Blocks links between its tickets, else planned dates.
    const ord = orderOf(rows.map((r) => ({ key: r.key, blockedBy: r.blockedBy, planStart: r.planStart || null, planEnd: r.planEnd || null, done: r.statusCategory === "done" })));
    L.push(ord.by === "links" ? "Order: from the tickets' Blocks links in Jira." : "Order: by planned date only; no Blocks links between these tickets in Jira yet (propose them to Lannon, then `ops jira order`).", "");
    if (ord.loops.length) L.push(`⚠ These links go in a circle, fix them in Jira: ${ord.loops.join(", ")}`, "");
    const stepOf = (k: string) => ord.steps.get(k);
    const stops = readDefects(), at = new Date().toISOString();
    for (const r of [...rows].sort((x, y) => (stepOf(x.key)?.step ?? 99) - (stepOf(y.key)?.step ?? 99))) {
      const st = stepOf(r.key);
      const where = st ? `Step ${st.step}${st.waitsOn.length ? ` (after ${st.waitsOn.join(", ")})` : ord.by === "links" ? " (can start now)" : ""} · ` : r.statusCategory === "done" ? "Done · " : "";
      L.push(renderReport(readReport("manager", r.key), `${where}${r.key} · ${r.title} · ${r.status}${bar(r.key)}${r.owner ? ` · ${r.owner}` : ""}${r.planEnd ? ` · due ${r.planEnd}` : ""}`));
      // Where its time went (gh#509): from the crew log, GitHub's word on its PRs, and the MC stops on record.
      const time = shareDetail(ticketOverhead(r.key, scope, stops, at));
      if (time) L.push(`  time: ${time}`);
    }
    L.push("", ...outsideSection(rows.map((r) => r.key), scope));
    L.push("", "## Not pushed (as of the last beat)", "", ...notPushed(rows.map((r) => r.key)));
    L.push("", renderReport(readReport("pm", scope), "Your last report", freshnessOf("pm", scope, chainWorld())));
    // The plans on either side of this one (gh#259): the other PMs' current steps, and who holds the hot files.
    const peers = livePeers(leadHome());
    L.push("", "## The other project managers' plans (`ops roadmap all`)", "", ...peersText(peers.plans, peers.holds, peers.waits, scope));
  } else {
    // Only the branches Lannon is showing (lib/branches.ts); the hidden ones are named so the VP doesn't guess.
    const hidden = hiddenBranches(), shown = shownBranches(Object.keys(DEPT_NAMES), hidden), w = chainWorld(shown);
    for (const d of shown) {
      L.push(renderReport(readReport("director", d), `Director · ${DEPT_NAMES[d].name}`, freshnessOf("director", d, w)));
      // Built outside the floor, and PMs building themselves (gh#399): named per department, so capacity counts stay honest.
      const o = outsideOf(boardRows(d).filter((r) => !r.isEpic).map((r) => r.key)), t = tellLines(d);
      if (o?.length) L.push(`  built outside the floor: ${o.length} ticket${o.length === 1 ? "" : "s"} (${o.map((x) => x.split(" · ")[0]).join(", ")})`);
      if (t.length) L.push(`  project managers building themselves (flag, rule ${PM_RULE}): ${t.length} in the last 7 days`);
      L.push("");
    }
    L.push("Name both in your report; `ops chain director <dept>` has the PRs and the tells.", "");
    const off = hidden.filter((d) => DEPT_NAMES[d]);
    if (off.length) L.push(`(Hidden by Lannon today, leave out of your report: ${off.map((d) => DEPT_NAMES[d].name).join(", ")}.)`, "");
    L.push(renderReport(readReport("vp", "all"), "Your last report", freshnessOf("vp", "all", w)));
  }
  return L.join("\n");
}

/** The morning list (gh#414): every open PR whose worktree holds commits or files it doesn't have, or that GitHub sent back with no push since. */
export function notPushed(keys: string[], at = new Date().toISOString()): string[] {
  const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const L = keys.flatMap((key) => {
    const c = readCrew(key);
    const loops: [string | null, Loop][] = [...(c.loop ? [[null, c.loop] as [null, Loop]] : []), ...Object.entries(c.plan?.steps ?? {})];
    return loops.flatMap(([step, l]) => l.items.filter((i) => i.unpushed && i.pr && !i.pr.merged).map((i) =>
      `- ${key}${step ? ` ${step}` : ""} · ${i.key} · PR #${i.pr!.number} (${i.state}): ${unpushedLine(i.unpushed, at)}${i.unpushed!.flagged ? ` · task lead told at ${hm(i.unpushed!.flagged.at)}` : ""}`));
  });
  return L.length ? L : ["(None: every open PR has its commits pushed.)"];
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
export function ghEpic(scope: string): { number: number; title: string; body: string; url: string; state: string; subs: GhRow[] } | null {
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

export function chainBrief(level: Lead, scope: string): string {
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

/** How a seat asks Lannon, the same in every brief (Trailboss TP-4/5/6, gh#171). */
/** A worker's or a Builder's playbook, then how it reports and asks. */
const reportLines = (t: Ticket, me: string, ref: string, key: string): string[] => [
  ...(() => { const r = renderPlaybook(projectName(t)); return r ? ["", r] : []; })(),
  "",
  "Report through Mission Control with these commands (run them with Bash):",
  `- Stuck, or need a decision only Lannon can make: ask him (below), then wait for his answer here.`,
  ...askLines(me, ref, key),
  ...decidedLines(key),
];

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

export function workerBrief(t: Ticket, key: string, w: Worker): string {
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
    ...reportLines(t, me, w.id, key),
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

export function reviewerBrief(key: string, worker: Worker, r: Worker): string {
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

// ── the two-seat loop: briefs and the outside world for loop-cli ────────────
// A ticket is on the loop once its crew file has one (`ops agent loop <KEY>` makes it, or the
// first hand on a ticket with no old agents in flight). Tickets with old agents still holding
// work (ENTAPPS-221's Agent 14) stay on the per-agent path above until those finish.

export function builderBrief(t: Ticket, key: string, l: Loop, item: Item, note?: string, step?: string[]): string {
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
    "- Commit as you go. Never push, never open a PR, never merge, never write to Jira or post anywhere: once the Reviewer approves, Mission Control opens the PR (where the PM merges the repo) or the task lead does on Lannon's word.",
    "- Follow the repo's CLAUDE.md. Run its tests and checks before you say you're done.",
    "- Never delete outside your worktree, and avoid `rm -rf` even inside it.",
    ...contractLines(item.contract, "builder"),
    ...checklistBlock(l, "builder"),
    ...(loop.gitHubSentBack(item) ? ["", `GitHub sent PR #${item.pr!.number} back (${loop.gitHubSentBack(item)!.text}). What it says is in your inbox: fix exactly that, on this branch, then report again. Once the Reviewer approves, Mission Control pushes it to the same PR; you never push.`]
      : round ? ["", `This is round ${round + 1}: the reviewer sent it back. Its notes: ${item.rounds.at(-1)?.notes ?? "(none)"}. Fix exactly those, on this branch, then report again.`] : []),
    ...reportLines(t, me, item.key, key),
    `- Finished, tested and committed:  ${me} done ${item.key} --report ~/.ops/drafts/${key}/${item.key}/report.json`,
    "  The report is the same JSON every builder writes (title, outcome, summary, why, changes, checks, before_after screenshots, shots, notes, next); Mission Control refuses one without real screenshots. Then the Reviewer checks your work. If it comes back with notes, they arrive in your inbox and the doorbell rings here: fix them, commit, update the report, run done again.",
    `- If Mission Control refuses one of your ops commands and the work is committed and tested, don't wait on it:  ${me} push ${item.key}  pushes your branch and opens its PR, and the heartbeat takes it from there (gh#509).`,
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

/** The GitHub repo a loop's branch pushes to. */
export const loopRepo = (l: Loop) => repoSlug(l.worktree) || repoSlug(l.repo);

/** The repo's CodeRabbit checklist in a seat's brief (gh#398): the Builder works to it, the Reviewer marks every line. */
export function checklistBlock(l: Loop | string, role: SeatRole, stamp?: Stamp): string[] {
  const c = readChecklist(typeof l === "string" ? l : loopRepo(l));
  // A Reviewer's lines are the ones stamped on its item: relearned since, the stamp's own lines, without counts.
  const lines = stamp && c?.at !== stamp.version ? stamp.criteria.map((k) => `- ${k.id}: ${k.text}`) : c?.rules.length ? checklistLines(c) : [];
  if (!lines.length) return [];
  const repo = stamp?.repo ?? c!.repo;
  return [
    "", `CodeRabbit's checklist for ${repo}${stamp && c?.at !== stamp.version ? "" : `, what it raised most on its last ${c!.merged} merged PRs`} (${path.join(CR_DIR, `${slugFile(repo)}.md`)}, learned ${stamp?.version ?? c!.at}):`,
    ...lines,
    role === "builder" ? "Build so none of these comes back from CodeRabbit: each is checked in review before approval."
      : "Mark each one before approving: one --criterion line each, pass, or n/a when the diff has nothing it covers, with the file or hunk that decides it. Approve is refused while one is unmarked or fails.",
  ];
}

export function reviewerBriefLoop(key: string, l: Loop, item: Item, note?: string): string {
  const me = `${opsBinPath()} agent`;
  // A plan step whose why names a risk (gh#357): this review is strict on exactly that.
  const s = /-s\d+$/.test(l.branch) ? readPlanFile(key)?.steps.find((x) => subsOf(x).includes(item.key)) : null, risk = riskOf(s?.why);
  const sheet = !!item.contract?.criteria.length || !!item.checklist?.criteria.length;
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
    ...(item.checklist ? checklistBlock(item.checklist.repo, "reviewer", item.checklist) : []),
    ...decidedLines(key).map((l, n) => (n === 1 ? l.replace("Don't ask any of these again:", "Judge the work by these, and don't send it back for one of them:") : l)),
    INBOX_LINE(),
    ...(note ? ["", note] : []),
    "",
    "Give your verdict with one of:",
    `- ${me} review ${item.key} approve --notes "<what you checked, and the evidence: tests you ran with counts>"${sheet ? ` --criterion "AC-1 pass: <evidence>" …` : ""}`,
    `- ${me} review ${item.key} changes --notes "<each problem, specific: file, what's wrong, what to do>"${sheet ? ` --criterion "AC-2 fail: <evidence>" …` : ""}`,
    "",
    "Start now.",
  ].join("\n");
}

/** How a risky step names its risk at the end of its why (gh#357): the shared Reviewer's brief reads it back. */
const RISK_MARK = "Risk:";
/** The risk a step's why names after RISK_MARK, or null. */
const riskOf = (why: string | undefined): string | null => why?.match(/\brisk:\s*(.+?)\s*$/i)?.[1] || null;

/** The plan's shape, how to draw it and what the check refuses: the Jira Planner's, and an issue Planner's (no sub-tasks, steps one at a time). */
/** What every Planner reads before it draws: the playbook, the decisions, Lannon's changes and refusals so far. */
function planHistory(t: Ticket | undefined, key: string, p: ReturnType<typeof readPlanFile>): string[] {
  const rules = renderPlaybook(projectName(t)), L: string[] = [];
  if (rules) L.push("", rules);
  L.push(...decidedLines(key));
  if (p?.changes.length) L.push("", "Lannon's changes to earlier revisions, oldest first: the plan you propose has to answer every one:", ...p.changes.map((x) => `- r${x.revision}: "${x.note}"`));
  if (p?.refused) L.push("", "Your last draft was refused:", ...p.refused.findings.map((f) => `- ${f.text}`));
  return L;
}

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
export function plannerBrief(t: Ticket, key: string, note?: string): string {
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
  const sub = (s: (typeof subs)[number]) => {
    const k = s.open ? contract(s.key) : null;
    L.push(`- ${s.key} ${s.title} [${s.status}]${s.open ? "" : " (done: no step needed)"}`, ...(k?.criteria.length ? listCriteria(k.criteria).map((x) => `    ${x}`) : s.open ? ["    (no Acceptance criteria heading: write the step's criteria yourself)"] : []));
  };
  // A master plan (gh#460): one plan over every open sub-task of its phases' tickets, each under its ticket.
  const m = c.master;
  if (m) {
    L.push("", `This is ${m.epic}'s master plan: ${masterTitle(m)}. One plan, approved once, runs to the end: no re-plan between tickets. Its change sets may carry any sub-task below, from any of its tickets, except one finishing on its own ticket's plan: that one and a sub-task of any other ticket are refused (P-SUBTASK), and every step names the sub-tasks it builds. Order the change sets by the files they touch: steps on disjoint files don't wait on each other and build at once, steps on the same files wait on each other. Keep the pool full: agents.cap is 4 to ${MASTER_CAP} Builders at once, with the one Reviewer desk.`);
    if (m.left.length) L.push("", `Left out (each runs on its own, or is done): ${m.left.map((x) => `${x.key} ${x.why}`).join("; ")}.`);
    for (const t of m.tickets) {
      const mine = subs.filter((s) => s.parent === t), own = m.subtasks.filter((s) => s.parent === t && s.on);
      L.push("", `${t}'s sub-tasks, with their acceptance criteria as Mission Control read them:`);
      mine.forEach(sub);
      // Started on the ticket's own plan: it finishes there, and no step of the master's carries it.
      for (const s of own) L.push(`- ${s.key} ${s.title} [${s.status}]: ${finishingWord(s.on!)}, no step needed`);
      if (!mine.length && !own.length) L.push("  (none in Jira: tell your task lead; it can't be built without one)");
    }
  } else if (subs.length) {
    L.push("", "Its sub-tasks, with their acceptance criteria as Mission Control read them:");
    subs.forEach(sub);
  }
  if (guides.length) L.push("", "This repo's own guidance:", ...guides.map((g) => `- ${g}`));
  L.push(...planHistory(t, key, p));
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

/** The issue Planner's first message: the issue and its criteria, the repo's guidance, any doc naming the issue as its starting draft, what's decided, every Change, the plan's shape. */
export function issuePlannerBrief(t: Ticket | undefined, is: GhIssue, wt: string, note?: string): string {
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
  L.push(...planHistory(t, key, p));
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

/** The Builder's brief on a step: the loop's own, then what the step is, what it waits on and who waits on it. */
export function stepBrief(t: Ticket, key: string, l: Loop, item: Item, note?: string): string {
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

// ── one start for a task lead (gh#400 FLOOR-8) ──────────────────────────────
// Every path (the floor's Start, the Workshop's Kick off, the PM's ops kickoff, ops launch) starts the
// lead with this brief: the standing one, then how it started, its project manager's context (the
// reader ops kickoff uses), the roadmap's order, what the other leads on the epic hold, and the check-in.

/** The task lead's brief from lead-start.ts: managerBrief with the start's block before its last line. `parts` is null when the PM's records couldn't be read (`unread` says why). */
export function leadBrief(key: string, s: LeadStart, parts: Pick<Kickoff, "ticket" | "subtasks" | "pm"> | null, unread?: string): string {
  const me = opsBinPath(), e = s.epic, none = (what: string) => [`  (${what})`];
  const pm = parts?.pm;
  const map = e ? readRoadmapFile(e) : null;
  const claims = e ? readClaims(e) : null;
  const others = e && claims ? leadsOn(epicTickets(e).map((r) => r.key), openSurfaces(), claims).filter((l) => l.key !== key) : [];
  const pmLive = !!e && liveChainScopes("pm").has(e);
  const m = readCrew(key).master;
  const L = [
    // The master task lead (gh#460): one lead and one plan over the phases' tickets, approved once and run to the end.
    ...(m ? [
      `You're ${m.epic}'s master task lead: ${masterTitle(m)} (${m.tickets.join(", ")}). One Planner draws one plan over every open sub-task of those tickets not yet started (${m.subtasks.filter((x) => x.open && !x.on).length}; ${m.subtasks.filter((x) => x.on).length} finish on their own ticket's plan); once Lannon approves it, it runs to the end with no re-plan between tickets, and a Change only on his word. Those tickets open no task lead of their own while you run: you're the project's one lead.`,
      `- Keep the pool full: the scheduler starts every change set whose dependencies merged, up to the plan's cap; disjoint files build at once. Your project manager merges each clean PR at once.`,
      `- Jira moves each sub-task under its own ticket: In Progress when its Builder starts, Done when its change set merges (\`${me} jira move <SUB-TASK> inprogress|done --because "<his words>"\`).`,
      "",
    ] : []),
    "How you started, and your project manager:",
    "",
    `- Started ${new Date(s.at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} PT by ${LEAD_WHO[s.by]}. The words: "${s.words}"`,
    ...(e ? [
      `- Your project manager is ${e}'s project manager${pmLive ? " (its window is open)" : " (no window open now: it reads your check-in when it opens)"}. Mission Control posted your start to its inbox. Before your first \`${me} agent hand\` or kick-off, run \`${me} inbox\` and read its reply, and work to it. No reply yet: tell Lannon in one line that you're waiting on your project manager, and go on only on his word.`,
    ] : [`- ${key} sits in no project, so there's no project manager to check in with.`]),
    "",
    `Your project manager's context for ${key}${e ? ` (project ${e})` : ""}, from its own records (the same reader ops kickoff uses):`,
    ...(!pm ? none(`couldn't be read${unread ? `: ${unread}` : ""}; ask your project manager`) : [
      "From its running doc:", ...(pm.doc.length ? pm.doc.map((d) => `- ${d.title} (${d.chapter}, ${d.at.slice(0, 10)}): ${d.line}`) : none("its doc has nothing on this ticket")),
      ...(pm.standing ? [`- Where things stand: ${pm.standing.headline}`] : []),
      "Waiting:", ...(pm.waiting.length ? pm.waiting.map((w) => `- ${w.what} (on ${w.on})`) : none("nothing is waiting on this ticket")),
      "Its pull requests:", ...(pm.prs.length ? pm.prs.map((p) => `- ${p.repo} #${p.number} ${p.title} (${p.waits}) ${p.url}`) : none("none open")),
      "Its last report, where it names the ticket:", ...(pm.report.length ? pm.report.map((r) => `- ${r}`) : none("its last report doesn't name this ticket")),
    ]),
    "",
    ...(e ? [
      map ? `The roadmap's order (${e} r${map.revision}, ${map.status}):` : `The roadmap's order: ${e} has no roadmap yet, so ask your project manager where ${key} fits.`,
      ...(map?.rows ?? []).map((r, i) => `${i + 1}. ${r.key}${r.after.length ? ` (after ${r.after.join(", ")})` : ""}${r.why ? `: ${r.why}` : ""}${r.key === key ? "  ← you" : ""}`),
      "",
      `What the other task leads on ${e} hold now:`,
      ...(others.length ? others.map((l) => `- ${l.key}'s task lead · ${l.state}${l.by ? ` · started by ${LEAD_WHO[l.by]}` : ""} · ${l.claims.length ? l.claims.map((x) => `${x.kind} ${x.value}${x.ref ? ` (${x.ref})` : ""}`).join(", ") : "no claims"}`) : none("no other task lead on this project yet")),
      ...((l) => (l.length ? ["Held under other keys on the epic:", ...l.map((x) => `- ${claimLine(x)}`)] : []))(held(claims!).filter((x) => x.key !== key && !others.some((o) => o.key === x.key))),
      "",
      `Claims: before you take a migration number, a part or a file another lead may take, claim it, and a value another lead holds is refused with its holder's name (sort it out through your project manager):`,
      `- ${me} claim next ${e} migration --key ${key}   (the next free number, claimed for you)`,
      `- ${me} claim ${e} part|file <value> --key ${key} [--ref #<PR>]`,
      `A claim is released when the PR carrying it merges: claim under the sub-task's key, or add --ref #<PR> once the PR is open. Your own: ${held(claims!).filter((x) => x.key === key).map((x) => `${x.kind} ${x.value}`).join(", ") || "none yet"}.`,
    ] : []),
  ];
  const b = managerBrief(key), at = b.lastIndexOf("\n\nStart with three lines");
  return at < 0 ? `${b}\n\n${L.join("\n")}` : `${b.slice(0, at)}\n\n${L.join("\n")}${b.slice(at)}`;
}
