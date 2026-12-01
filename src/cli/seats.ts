// Opening seats (terminals, Claude sessions, leads) and the outside world the loop and the plan run in.
import path from "node:path";
import fs from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { OPS_HOME, createTicket, listProjects, listTickets, liveSeatSurface, newId, now, runningSegments } from "../lib/store.ts";
import { findTranscript, lastReport, transcriptFrom } from "../lib/harvest.ts";
import { closeSurface, currentTmuxSurface, focusPane, isPaneSurface, isTmuxSurface, isWezSurface, liveSurfaces, openSurfaces, openViewer, screenOf, tmuxNameOf, tmuxSurface, typeIntoPane } from "../lib/surface.ts";
import { hasSession, respawn, sessionInfo, sessionName, startSession, tmuxBin, tmuxOn } from "../lib/tmux.ts";
import { SeatTaken, findSeat, issueSeatId, liveSeatPane, placeSeat, waitForBox, windowHolds, withSeatLock, type WindowLook } from "../lib/seat-panes.ts";
import type { Ticket } from "../lib/types.ts";
import { jiraGet, jiraPost } from "../lib/jira.ts";
import { addPing, markSeenWhere } from "../lib/pings.ts";
import { deliver, went } from "../lib/undelivered.ts";
import { expectLife } from "../lib/life.ts";
import { keyOf, post, post as postInbox, ring, seatOf, tellSeat, windowOf } from "../lib/inbox.ts";
import { log, readCrew, saveCrew, type Crew } from "../lib/crew.ts";
import { current as loopCurrent, type Loop, type SeatRole } from "../lib/build-loop.ts";
import * as loop from "../lib/loop-cli.ts";
import { knownBlueprint } from "../lib/blueprint-read.ts";
import { parseContract } from "../lib/criteria.ts";
import { baseOnMain, checkWorktree, ensureWorktree, openPrOnGithub, pushLeased, repoSlug, touchedSince } from "../lib/loop-git.ts";
import { pmMerges } from "../lib/approvals.ts";
import { unlabel } from "../lib/review-labels.ts";
import { addDecision, decidedBefore } from "../lib/decisions.ts";
import * as plan from "../lib/plan-cli.ts";
import * as checks from "../lib/plan-check.ts";
import { uiStep } from "../lib/check-evidence.ts";
import { gatePing } from "../lib/auto-held.ts";
import { isIssueKey, issueOf, planKeyOf, type Plan } from "../lib/plan.ts";
import { lineUp, underMaster, type Master } from "../lib/kickoff-epic.ts";
import { pausedBy, readJumps } from "../lib/jump.ts";
import * as parts from "../lib/hot-parts.ts";
import { readRoadmapFile } from "../lib/roadmap-store.ts";
import { readKickoffFile, readPlanFile, savePlan } from "../lib/plan-store.ts";
import { readNorthStar, readNorthStarFile, readNorthStarVersion, saveNorthStar } from "../lib/northstar-store.ts";
import type { NorthStar } from "../lib/northstar.ts";
import { propose as proposeNorthStar, type NorthStarIo } from "../lib/northstar-cli.ts";
import { contextBlock, contextRefusal } from "../lib/ticket-context.ts";
import { hotGate, inMc, mcPlans, mcRebaseHolds } from "../lib/hot-files.ts";
import { startSteps, stepView } from "../lib/plan-run.ts";
import { noteMerges, startStep as startIssueStep, stepBrief as issueStepBrief, type BranchPr, type IssueIo } from "../lib/plan-issue.ts";
import { deskIo, drain } from "../lib/plan-desk.ts";
import { originMain, restack, stackBase } from "../lib/plan-git.ts";
import { restackPlan, type Moved, type RestackGit } from "../lib/plan-restack.ts";
import { ghEpic, chainBrief, builderBrief, reviewerBriefLoop, plannerBrief, issuePlannerBrief, stepBrief, loopRepo, checklistBlock, leadBrief } from "./briefs.ts";
import { readChecklist, stampOf } from "../lib/coderabbit.ts";
import { ticketHome } from "../lib/bind.ts";
import type { Kickoff } from "../lib/kickoff.ts";
import { startTaskLead, type LeadBy, type LeadStarted } from "../lib/lead-start.ts";
import { nameClashes } from "../lib/name-clash.ts";
import { out, die, JIRA_KEY, deptOf, DEPT_NAMES, MC_SCOPE, GH_EPIC, type Lead, leadTitle, leadHome, readIssue, issueWorktreePath, findRow, boardUp, epicRow, epicTickets, epicDept, sh, git, opsBinPath, subtasksOfKey, planEpic } from "./shared.ts";

/** The app in front right now (the browser showing Mission Control), to put back after a spawn. */
export function frontApp(): string | null {
  try { return execFileSync("osascript", ["-e", 'tell application "System Events" to get name of first application process whose frontmost is true'], { encoding: "utf8", timeout: 3000 }).trim() || null; } catch { return null; }
}
export function refocus(app: string) {
  if (/wezterm/i.test(app)) return;
  // WezTerm raises its new window a moment after spawn returns: wait for that, then put the app back.
  try { execFileSync("/bin/sh", ["-c", `sleep 0.6; osascript -e 'tell application "${app.replace(/"/g, "")}" to activate'`], { timeout: 5000, stdio: "ignore" }); } catch {}
}


/**
 * Tell the ticket's live manager a sub-task just finished, and ask it for the next one.
 * The manager owns "is the ticket done": it reads the report, checks what's left, and
 * recommends the single best next sub-task (or says the ticket is complete). If no manager
 * window is open, the crew log keeps it, and the heartbeat tells the next manager to open.
 */
export function nudgeManager(key: string, what: string, subtask?: string, from?: string) {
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


/**
 * Close an agent's window once it has nothing left to do. Called from inside that very
 * window (an agent running `ops agent done|review`), a direct kill would end this command
 * before it prints its answer. So it's detached: a small background job waits a few
 * seconds, then closes the pane, and survives this process exiting. The heartbeat's sweep
 * (lib/crew-beat.ts) closes anything this misses.
 */
export function closeAgentWindow(surface: string | null | undefined, delaySec = 6) {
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
/** Whether some board knows the epic. True when no board can be reached: the key is trusted then. */
function knownEpic(epic: string): boolean { return !boardUp() || !!epicRow(epic) || epicTickets(epic).length > 0; }

/** Open (or bring forward) a lead's window: the VP, a department's director or a project's manager. */
export function openLead(level: Lead, scope: string, dry: boolean) {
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

/**
 * The env every launched window starts Claude with, for the SessionStart hook (ops bind).
 * Role, scope and seat are always set, empty unless asked: a window opened from a lead's own
 * terminal otherwise inherits the lead's and binds as a second one (a worker as a second
 * manager, 2026-10-20; two gh# issue sessions as directors of mc, 2026-11-10, gh#87).
 */
export function launchEnv(ticketId: string, env: Record<string, string> = {}): Record<string, string> {
  return { OPS_BIN: opsBinPath(), OPS_LAUNCH_TICKET: ticketId, OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_WORKER: "", OPS_SEAT: "", OPS_RESUMED_FROM: "", ...env };
}
export const envVars = (env: Record<string, string>) => Object.entries(env).map(([k, v]) => `${k}=${sh(v)}`).join(" ");

/** A checkout with a lockfile and no node_modules folder of its own (none, or a link to another's). */
export function needsInstall(dir: string): boolean {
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
export function openTerminal(ticketId: string, cwd: string, script: string, title: string, o: { window?: boolean; seat?: { id: string; worktree: string } } = {}): { surface: string; pane: string | null; segment?: string } {
  if (!tmuxOn()) {
    const pane = execFileSync("wezterm", ["cli", "spawn", "--new-window", "--cwd", cwd, "--", "zsh", "-lic", script], { encoding: "utf8" }).trim();
    return { surface: `wezterm:${pane}`, pane };
  }
  const start = () => {
    const segment = newId("s_");
    const name = sessionName(ticketId, segment);
    startSession({ name, cwd, ticket: ticketId, segment, title: title.replace(/ · (starting|resuming)…$/, ""), seat: o.seat?.id, command: ["zsh", "-lic", script], env: { OPS_SEGMENT_ID: segment, OPS_TMUX_SESSION: name } });
    return { surface: tmuxSurface(name), segment, pane: o.window === true ? openViewer(name, cwd) : null };
  };
  const seat = o.seat;
  if (!seat) return start();
  // A seat's window (gh#413): one per seat. A live one in its worktree refuses (SeatTaken, naming
  // it); its own pane whose Claude exited to the shell runs the script again, in the same window.
  return withSeatLock(seat.id, () => {
    const p = findSeat(seat);
    const reuse = p ? placeSeat(p, seat.id).reuse : null;
    if (reuse && respawn(reuse.name, cwd, ["zsh", "-lic", script])) return { surface: tmuxSurface(reuse.name), pane: o.window === true ? openViewer(reuse.name, cwd) : null };
    return start();
  });
}

/** A window ready to be typed into: its Claude's input box up now, or, for one opened in the last
 *  3 minutes (still starting), once it comes, up to 90 seconds (gh#413, ENTAPPS-293). */
export function paneReady(surface: string): boolean {
  const created = isTmuxSurface(surface) ? sessionInfo(tmuxNameOf(surface)!)?.created : undefined;
  const young = !!created && Date.now() - Date.parse(created) < 3 * 60_000;
  return waitForBox(surface, young ? 90_000 : 0);
}

/** The seat a window opens for, from its launch env (OPS_SEAT), with its worktree: the checkout `cwd` is in. */
export function seatOfLaunch(env: Record<string, string>, cwd: string): { id: string; worktree: string } | undefined {
  if (!env.OPS_SEAT) return undefined;
  let worktree = cwd;
  try { worktree = git(cwd, "rev-parse", "--show-toplevel"); } catch { /* not a checkout: the folder itself */ }
  return { id: env.OPS_SEAT, worktree };
}

/** A window as windowHolds watches it: a tmux session's foreground command and screen, a WezTerm pane's screen; null when it's gone. */
export function lookOf(surface: string): WindowLook {
  const name = tmuxNameOf(surface);
  if (name) { const s = sessionInfo(name); return s ? { command: s.command, screen: screenOf(surface, 30) } : null; }
  return openSurfaces().has(surface) ? { command: "", screen: screenOf(surface, 30) } : null;
}

/** A builder's or reviewer's Claude flags: the commands it can never run (loop.SEAT_DENY), last, since the flag takes every word after it. */
export const seatDeny = () => ` --disallowedTools ${loop.SEAT_DENY.map(sh).join(" ")}`;

/** The command a builder or reviewer window runs: Claude with its brief, or its own conversation again, behind the seat's denies. */
export function seatScript(cwd: string, title: string, env: Record<string, string>, start: { brief: string } | { session: string }): string {
  const what = "brief" in start ? `"$(cat ${sh(start.brief)})"` : `--resume ${sh(start.session)}`;
  return `printf '\\033]0;${title.replace(/'/g, "")}\\007'; cd ${sh(cwd)} && ${envVars(env)} claude ${what}${seatDeny()}; exec $SHELL -l`;
}

/** Open a badged window running Claude with a first message; returns its surface. Every caller is a builder or reviewer seat. */
export function spawnClaude(t: Ticket, cwd: string, firstMessage: string, title: string, env: Record<string, string>): string {
  const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, firstMessage);
  return openTerminal(t.id, cwd, seatScript(cwd, title, launchEnv(t.id, env), { brief: file }), title, { seat: seatOfLaunch(env, cwd) }).surface;
}

/**
 * Reopens a seat's own Claude conversation (claude --resume <session>) in a new window, the
 * way `ops resume` does for a session: same cwd, same env, so the SessionStart hook binds it
 * to the same seat. Null when that conversation has no transcript `cwd` can reach: claude --resume
 * looks only in its cwd's project folder, and exits at once when it isn't there (gh#443).
 */
function resumeClaude(t: Ticket, cwd: string, session: string, title: string, env: Record<string, string>): string | null {
  if (!transcriptFrom(cwd, session)) return null;
  return openTerminal(t.id, cwd, seatScript(cwd, title, launchEnv(t.id, env), { session }), title, { seat: seatOfLaunch(env, cwd) }).surface;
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
export const typeInto = (surface: string, text: string, via = "ops") => went(deliver(typeIntoPane, surface, text, { seat: seatName(surface), via }));
export const notDelivered = (surface: string) => `it was typed into ${seatName(surface)}'s window but its input box still holds it, so it didn't go; it's in Lannon's inbox with a Send button`;

/** The real world for loop-cli on one ticket: the seats' terminals, GitHub, the inbox, the task lead. */
/** Where a loop seat's window opens: the project's folder inside the loop's worktree, else the worktree. */
export function loopCwd(t: Ticket, l: Loop): string {
  const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
  const sub = projRepo && fs.existsSync(projRepo) ? path.relative(git(projRepo, "rev-parse", "--show-toplevel"), projRepo) : "";
  return sub && !sub.startsWith("..") && fs.existsSync(path.join(l.worktree, sub)) ? path.join(l.worktree, sub) : l.worktree;
}
export const seatEnv = (key: string, l: Loop, role: SeatRole) => ({ OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: loopCurrent(l)?.key ?? "", OPS_SEAT: l.seats[role].id });

export function loopIo(t: Ticket, key: string, l: Loop): loop.Io {
  const cwd = loopCwd(t, l);
  return {
    spawn: (role, brief, title) => spawnClaude(t, cwd, brief, `${t.id} · ${title}`, seatEnv(key, l, role)),
    // The Builder comes back to its own conversation (it knows the branch and the earlier items);
    // the Reviewer's session is dropped after each item (freeBranch), so it always starts fresh.
    resume: (role, session, title) => resumeClaude(t, cwd, session, `${t.id} · ${title}`, seatEnv(key, l, role)),
    lastReport: (session) => {
      if (transcriptFrom(cwd, session)) return null;
      const file = findTranscript(session);
      return { file, text: file ? (() => { try { return lastReport(file); } catch { return null; } })() : null };
    },
    holds: (surface) => windowHolds(surface, lookOf),
    // Review notes and resubmits go to the seat's inbox and ring at once (inbox.ts); the file is
    // there even if the doorbell couldn't be typed, and the heartbeat rings again. Lannon's own
    // words (ops agent tell, no Msg) are typed.
    tell: (surface, text, msg) => (msg ? tellSeat(typeIntoPane, surface, text, msg, { seat: seatName(surface), via: "ops" }, { ring: "try" }) : typeInto(surface, text)),
    // Open means Claude is there: a pane at the shell its Claude exited to is a session ended (gh#413).
    alive: (surface) => !!surface && liveSurfaces().has(surface),
    liveSeat: (id, worktree) => (worktree ? liveSeatPane({ id, worktree }) : null) ?? liveSeatSurface(id, liveSurfaces()),
    // A seat whose Claude exited to its shell comes back there, on its own conversation, before it's told (gh#413).
    revive: (role) => {
      const seat = l.seats[role];
      if (!seat.session || !findSeat(seat)?.ended) return null;
      const s = resumeClaude(t, cwd, seat.session, `${t.id} · ${key} · ${role} · resumed`, seatEnv(key, l, role));
      return s && waitForBox(s) ? s : null;
    },
    ready: (surface) => paneReady(surface),
    close: (surface) => closeAgentWindow(surface),
    brief: (role, item, note) => {
      if (role === "builder") return /-s\d+$/.test(l.branch) ? stepBrief(t, key, l, item, note) : builderBrief(t, key, l, item, note);
      // The Reviewer's brief stamps the checklist it carries on the item (gh#398); with no stamp, approve needs no CR marks.
      const s = stampOf(readChecklist(loopRepo(l)));
      if (s) item.checklist = s; else delete item.checklist;
      return reviewerBriefLoop(key, l, item, note);
    },
    openPr: (title, body) => {
      try { return openPrOnGithub(l.worktree, l.branch, title, body, path.join(OPS_HOME, "briefs", `pr-${key}-${Date.now().toString(36)}.md`)); } catch (e) { return die((e as Error).message); }
    },
    // A fix to a PR GitHub sent back, or one open on the branch (gh#425): pushed to the same PR without a new word (Lannon, #79, 10 Nov),
    // leased on origin's head. His changes-requested label comes off: that round is answered, and the next application is the next round.
    pushFix: (o) => {
      const slug = repoSlug(l.worktree);
      if (!slug) throw new Error(`can't tell which GitHub repo ${l.worktree} pushes to`);
      const sha = pushLeased(l.worktree, l.branch, o?.known ?? []);
      const pr = o?.pr ?? loopCurrent(l)?.pr?.number;
      if (pr) unlabel(slug, pr, "changes-requested");
      return sha;
    },
    branchPr: () => openPrOfBranch(l.worktree, l.branch),
    autoPr: pmMerges(repoSlug(l.worktree)),
    baseOnMain: () => baseOnMain(l.worktree, l.base),
    // After baseOnMain's fetch: the branch's new names against origin/main's (gh#415).
    nameClash: () => { try { return nameClashes(l.worktree, "HEAD", "origin/main"); } catch { return null; } },
    // Through auto mode's gate (gh#193 193-7): with it on, what §8.1 holds goes to the Workshop's list.
    ping: (p) => { gatePing(key, p, (q) => addPing({ kind: q.kind, key, dept: deptOf(t.id), subtask: q.subtask, title: q.title, body: q.body }), { mustAsk: !!l.items.find((i) => i.key === p.subtask)?.ask?.mustAsk }); },
    nudge: (what, subtask) => nudgeManager(key, what, subtask, "the build loop"),
    contract: (sub) => { try { const j = jiraGet<{ fields: { description?: string | null } }>(`/issue/${sub}`, { fields: "description" }); return j ? parseContract(j.fields.description, sub, now()) : null; } catch { return null; } },
    head: () => { try { return git(l.worktree, "rev-parse", "HEAD"); } catch { return null; } },
    touchedSince: (from) => touchedSince(l.worktree, from),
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

// ── a GitHub issue's Planner (gh#220): the same plan, its own worktree and brief ─

/** The issue Planner's read-only worktree: the issue's own folder name with -plan, ~/repos/<repo>-<NNN>-plan. */
export const issuePlannerPath = (n: number) => `${issueWorktreePath(n)}-plan`;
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

// ── a GitHub issue's steps (gh#221): one Builder at a time, a branch and a PR each ─

/** The open PR on a branch of the repo a worktree pushes to (gh#443: one opened by hand); null when there's none or gh can't be asked. */
export function openPrOfBranch(worktree: string, branch: string): { number: number; url: string } | null {
  const slug = repoSlug(worktree);
  if (!slug) return null;
  try {
    const r = JSON.parse(execFileSync("gh", ["pr", "list", "--repo", slug, "--head", branch, "--state", "open", "--limit", "1", "--json", "number,url"], { encoding: "utf8", timeout: 30_000 })) as { number: number; url: string }[];
    return r[0] ? { number: r[0].number, url: r[0].url } : null;
  } catch { return null; }
}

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
      fs.writeFileSync(file, issueStepBrief({ n, title: is.title, url: is.url, p, s, r, ops: opsBinPath(), context: contextBlock(key), checklist: checklistBlock(repoSlug(top), "builder") }));
      const title = `${t.id} · #${n} · ${s.id} builder`;
      const env = launchEnv(t.id, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: "", OPS_SEAT: issueSeatId(key, s.id) });
      // A new worktree gets its own packages before Claude starts (gh#87), as launchIssue's does.
      const npm = needsInstall(r.worktree) ? `echo "Mission Control · installing this worktree's own packages (npm ci)…"; npm ci --no-audit --no-fund || echo "npm ci failed; carrying on without it"; ` : "";
      const script = `printf '\\033]0;${title}\\007'; cd ${sh(r.worktree)} && { ${npm}${envVars(env)} claude "$(cat ${sh(file)})"${seatDeny()}; }; exec $SHELL -l`;
      return openTerminal(t.id, r.worktree, script, title, { seat: { id: issueSeatId(key, s.id), worktree: r.worktree } }).surface;
    },
    close: (surface) => closeAgentWindow(surface),
    hot: hotFor(key),
    context: () => contextRefusal(key), // no Builder without the ticket's context file (gh#291)
  };
}

/** An issue's runner, once: each step's PR from gh, then the next step if everything before it merged; with rewake, the Builder at work reopens if its window closed. */
export function scheduleIssue(t: Ticket, n: number, o: { rewake?: boolean } = {}): { started: string | null; branch?: string; woke?: string; why?: string } {
  const key = `gh#${n}`, c = readCrew(key), p = readPlanFile(key);
  if (!plan.onPlan(c) || !p || p.status !== "approved") return { started: null, why: `${key}'s plan isn't approved` };
  noteMerges(c, prOfBranch);
  const io = issueStepIo(t, n, p);
  const started = startIssueStep(c, p, io);
  let woke: string | undefined, taken: string | undefined;
  const at = Object.entries(c.plan.issue ?? {}).find(([, r]) => r.pr?.merged === undefined && !r.pr?.closed);
  // Its live window first (gh#413): a record that lost it is re-bound, and a second wake opens nothing.
  const live = at ? liveSeatPane({ id: issueSeatId(key, at[0]), worktree: at[1].worktree }) : null;
  if (at && live && at[1].surface !== live) { at[1].surface = live; log(c, `${at[0]}'s Builder is live in ${live}: its record is re-bound there.`); }
  if (!started && o.rewake && at && !live && !(at[1].surface && liveSurfaces().has(at[1].surface))) {
    const s = p.steps.find((x) => x.id === at[0]);
    try { if (s) { at[1].surface = io.wake(s, at[1]); woke = at[0]; log(c, `${at[0]}'s Builder window opened again, in its own worktree.`); } }
    catch (e) { if (!(e instanceof SeatTaken)) throw e; taken = e.message; } // another live Builder holds the worktree: named, nothing opened
  }
  saveCrew(c);
  // Why nothing started: the step at work hasn't merged, one is stuck, or they all have.
  const why = started || woke ? undefined
    : taken ? taken
    : at ? `${at[0]} is ${at[1].done ? "ready for Lannon's review" : "being built"}: the next step starts once it merges`
    : Object.values(c.plan.stuck ?? {})[0] ?? "every step has merged";
  return { started, ...(started ? { branch: c.plan.issue![started].branch } : {}), ...(woke ? { woke } : {}), ...(why ? { why } : {}) };
}

/** The north-star world for a plan's asks (northstar-cli.ts), read and written in this process: liveNorthStarIo's, without its lazy imports. */
function northIo(epic: string): NorthStarIo {
  return {
    now, read: () => readNorthStarFile(epic), version: (n) => readNorthStarVersion(epic, n), save: (ns: NorthStar) => saveNorthStar(ns),
    decide: (d) => { addDecision(d); },
    tellPm: (text, k) => { const seat = seatOf({ role: "pm", scope: epic }); if (seat) postInbox(seat, { kind: "roadmap", key: k, from: "Mission Control", text }); },
  };
}

/** The real world for plan-cli on one ticket: the Planner's window, Jira, the plan file, Lannon's bell and the task lead. An issue (gh#N) has no Jira and no task lead. */
export function planIo(t: Ticket, key: string, c: Crew): plan.PlanIo {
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
    ...(issue ? {} : { isSubtask: () => isJiraSubtask(key) }),
    worktree,
    spawn: (brief) => spawnClaude(t, cwd(), brief, title, env()),
    resume: (session) => resumeClaude(t, cwd(), session, title, env()),
    brief: (note) => (issue ? issuePlannerBrief(t, readIssue(n), cwd(), note) : plannerBrief(t, key, note)),
    tell: (surface, text, msg) => (msg ? tellSeat(typeIntoPane, surface, text, msg, { seat: seatName(surface), via: "ops" }, { ring: "try" }) : typeInto(surface, text)),
    alive: (surface) => !!surface && liveSurfaces().has(surface),
    livePane: (seat) => liveSeatPane(seat),
    ready: (surface) => paneReady(surface),
    revive: (seat) => {
      if (!seat.session || !findSeat(seat)?.ended) return null;
      const s = resumeClaude(t, cwd(), seat.session, title, env());
      return s && waitForBox(s) ? s : null;
    },
    close: (surface) => closeAgentWindow(surface),
    dropWorktree: (wt) => { try { const top = git(wt, "rev-parse", "--path-format=absolute", "--git-common-dir").replace(/\/\.git$/, ""); git(top, "worktree", "remove", "--force", wt); } catch { /* already gone */ } },
    ping: (p) => { gatePing(key, p, (q) => addPing({ kind: q.kind, key, dept: issue ? "mc" : deptOf(t.id), subtask: "plan", title: q.title, body: q.body }), { mustAsk: !!c.plan?.ask?.mustAsk }); },
    answered: (kind) => { markSeenWhere({ key, subtask: "plan", kind }); },
    lead: (text, k) => { if (issue) return; const lead = seatOf({ role: "manager", key }); if (lead) postInbox(lead, { kind: "plan", key: k, text }); },
    decide: (d) => { addDecision({ ...d, key }); },
    ...(issue ? {} : { makeSubtask: (title: string, body: string) => makeSubtask(key, title, body) }),
  };
}

// ── a planned ticket's steps (gh#174 piece 4, plan-run.ts) ───────────────────

/** Whether a Jira key is itself a sub-task (its issue type says so); false when Jira can't be read. */
const subtaskKind = new Map<string, boolean>();
function isJiraSubtask(key: string): boolean {
  if (subtaskKind.has(key)) return subtaskKind.get(key)!;
  try {
    const r = jiraGet<{ fields?: { issuetype?: { subtask?: boolean } } }>(`/issue/${key}`, { fields: "issuetype" });
    const v = !!r.fields?.issuetype?.subtask; subtaskKind.set(key, v); return v;
  } catch { return false; }
}

/** Makes a Jira sub-task under the ticket, its key or null; the parent's project and the Sub-task type, read from Jira. */
function makeSubtask(key: string, title: string, body: string): string | null {
  try {
    const p = jiraGet<{ fields?: { project?: { key: string } } }>(`/issue/${key}`, { fields: "project" });
    const project = p.fields?.project?.key;
    if (!project) return null; // Jira didn't say which project the ticket is in: no guess from its key
    const types = jiraGet<{ id: string; name: string; subtask: boolean }[]>("/issuetype");
    const type = types.find((x) => x.subtask && /sub-?task/i.test(x.name)) ?? types.find((x) => x.subtask);
    if (!type) return null;
    const r = jiraPost<{ key?: string }>("/issue", { fields: { project: { key: project }, parent: { key }, issuetype: { id: type.id }, summary: title, description: body } });
    return r?.key ?? null;
  } catch (e) { console.error(`ops: Jira refused the sub-task: ${(e as Error).message.slice(0, 300)}`); return null; }
}

// The hot-file board (gh#259): a due step in Mission Control's repo that would build on a hot file
// another of its plans holds waits, and the Director is told why.
const hotFor = (key: string) => (inMc(key, leadHome()) ? hotGate(key, () => mcPlans(leadHome()), (w, why) => {
  postInbox(seatOf({ role: "director", scope: MC_SCOPE })!, { kind: "hot-file", key: `hot:${w.key}:${w.step}:${w.file}`, from: "the hot-file board", text: `[Mission Control · the hot-file board · not Lannon] ${w.key} ${w.step} is due to start, but it ${why}. Let it through only if both can safely build on it at once; else it starts by itself when ${w.heldBy.key} ${w.heldBy.step} merges. \`${opsBinPath()} hot\` shows the board.` });
}, () => mcRebaseHolds(leadHome())) : undefined);

// The floor (gh#397): a Jira ticket's first change set waits while its project's next-in-line is another ticket.
const floorFor = (key: string) => (): string | null => {
  const epic = planEpic(key);
  if (!epic || isIssueKey(epic)) return null;
  const rows = epicTickets(epic);
  if (!rows.length) return null; // the board isn't answering: it doesn't hold work back
  const own = new Set(rows.map((r) => planKeyOf(r.key))), repo = parts.repoOf(key);
  const l = lineUp({ rows: () => rows, roadmap: () => readRoadmapFile(epic), crew: readCrew, plan: readPlanFile, hasLead: () => true, holds: () => parts.repoHolds(repo, own), jumps: () => readJumps(epic) });
  return l.next.find((x) => x.key === key)?.why ?? null;
};

/** Runs the scheduler for a planned ticket and saves what it started (ops plan next, after approve and after a step frees). */
export function scheduleSteps(t: Ticket, key: string): { started: string[]; ready: string[] } {
  const c = readCrew(key);
  const p = readPlanFile(key);
  if (!plan.onPlan(c) || !p || p.status !== "approved") return { started: [], ready: [] };
  // Under its epic's master plan (gh#460), a ticket's own plan starts nothing new: the master owns its sub-tasks (ENTAPPS-737, 30 Nov: both started 1090, 749, 754). Its running steps finish.
  const ep = planEpic(key), m = ep && planKeyOf(ep) !== planKeyOf(key) ? readCrew(planKeyOf(ep)).master : undefined;
  if (m?.tickets.some((k) => planKeyOf(k) === planKeyOf(key))) {
    const why = `under ${m.epic}'s master plan: its task lead starts this ticket's sub-tasks, not this plan`;
    if (c.plan.floor !== why) { c.plan.floor = why; log(c, `${key}'s own plan starts nothing new: ${why}.`); saveCrew(c); }
    return { started: [], ready: [] };
  }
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
    floor: floorFor(key),
    pause: () => pausedBy(key), // paused for a jump until it merges (gh#422)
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

/** The git a planned ticket's restacks run on (plan-restack.ts): its repo's origin/main, stacked bases, a move in the step's own worktree. */
function restackGit(t: Ticket, key: string): RestackGit | null {
  const projRepo = t.project_id ? listProjects().find((x) => x.id === t.project_id)?.repo : null;
  if (!projRepo || !fs.existsSync(projRepo)) return null;
  const top = git(projRepo, "rev-parse", "--show-toplevel");
  return { main: () => originMain(top), base: (on) => stackBase(top, on), move: (l, id, oldBase, newBase) => restack(l.worktree, l.branch, key, id, oldBase, newBase) };
}

/** Restacks what can move now, saves, and returns what happened (ops plan next, the heartbeat, and a step's done). */
export function restackSteps(t: Ticket, key: string, only?: string): Moved[] {
  const c = readCrew(key) as plan.Planned, p = readPlanFile(key), g = restackGit(t, key);
  if (!plan.onPlan(c) || !p || p.status !== "approved" || !g) return [];
  const r = restackPlan(c, p, g, only);
  if (r.length) saveCrew(c);
  return r;
}

/** The next step in line gets the Reviewer, through the same wake the loop uses (its own conversation, resumed for a later round). */
export function drainDesk(t: Ticket, key: string) {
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

// ── one start for a task lead (gh#400 FLOOR-8) ──────────────────────────────

/** Where a ticket's sessions open: its project's repo, else its last worktree, else the trusted checkout (never $HOME: Claude stops at the trust question there). */
export function homeOf(t: Ticket): string {
  const repoOf = (id: string) => listProjects().find((p) => p.id === id)?.repo ?? null;
  const projRepo = t.project_id ? repoOf(t.project_id) : null;
  return (projRepo && fs.existsSync(projRepo) ? projRepo : null) ?? ticketHome(t, repoOf) ?? leadHome();
}

/** The ticket's task lead window, when one is open now. */
export function liveLead(key: string): { segment: string; surface: string } | null {
  const panes = openSurfaces();
  const g = listTickets().flatMap((t) => runningSegments(t)).find((x) => x.role === "manager" && x.jira_key === key && isPaneSurface(x.surface_id) && panes.has(x.surface_id));
  return g ? { segment: g.id, surface: g.surface_id! } : null;
}

/** The command a task lead's window runs: Claude with its brief, the seat's env set (OPS_BIN: this branch's ops binds it). */
const leadScript = (env: Record<string, string>, cwd: string, title: string, file: string, key: string) =>
  `printf '\\033]0;${title.replace(/'/g, "")}\\007'; echo "Mission Control · opening the ${key} task lead, loading context…"; cd ${JSON.stringify(cwd)} && ${envVars(launchEnv(env.OPS_LAUNCH_TICKET, env))} claude "$(cat ${JSON.stringify(file)})"; exec $SHELL -l`;

/**
 * Every path's start (gh#400): lead-start.ts with the real world. The PM's context is the kick-off
 * reader's (`parts`, when the kick-off already read it), the window opens behind the app in front,
 * and the check-in goes to the epic PM's inbox, its doorbell rung now when its window is open.
 */
/** The master plan a ticket is under (gh#460): its epic's, when that takes it; null for the epic's own key. */
export function masterOver(key: string, epic: string | null): Master | null {
  if (!epic || planKeyOf(epic) === planKeyOf(key)) return null;
  const m = readCrew(planKeyOf(epic)).master;
  return m?.tickets.includes(planKeyOf(key)) ? m : null;
}
export const masterRefusal = (key: string, m: Master) => `${key} is ${underMaster(m)}. Its work goes in the master plan: a Change on Lannon's word (ops plan change ${m.epic} "<note>")`;

export async function startLead(t: Ticket, key: string, by: LeadBy, words: string | undefined, o: { dry?: boolean; parts?: Pick<Kickoff, "ticket" | "subtasks" | "pm">; epic?: string | null } = {}): Promise<LeadStarted & { command?: string }> {
  const epic = o.epic !== undefined ? o.epic : planEpic(key);
  const m = masterOver(key, epic);
  if (m) throw new Error(masterRefusal(key, m));
  const dept = findRow((r) => r.key === key)?.dept ?? (epic ? epicDept(epic) : null);
  const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}.md`);
  const r = await startTaskLead(key, { by, words }, {
    now,
    ticket: () => ({ id: t.id, home: homeOf(t) }),
    epic: () => epic,
    live: () => liveLead(key),
    focus: (surface) => { focusPane(surface); },
    brief: async (s) => {
      if (o.parts) return leadBrief(key, s, o.parts);
      const { readKickoffParts } = await import("../lib/kickoff-read.ts");
      try { return leadBrief(key, s, await readKickoffParts(key, { dept, epic })); } catch (e) { return leadBrief(key, s, null, e instanceof Error ? e.message : String(e)); }
    },
    firstLine: (s) => readPlanFile(key)?.summary.split("\n")[0] || readKickoffFile(key)?.words || s.words,
    open: (seat, brief) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, brief);
      // A task lead is talked to in the app: its window opens behind whatever is in front.
      const front = frontApp();
      const w = openTerminal(t.id, seat.cwd, leadScript(seat.env, seat.cwd, seat.title, file, key), seat.title);
      if (front && w.pane) refocus(front); // only a WezTerm window comes forward
      return { surface: w.surface, segment: w.segment ?? null, pane: w.pane, file };
    },
    ring: (seat) => { const w = windowOf(seat, openSurfaces()); if (w) ring(seat, w, typeIntoPane, { seat, via: "ops" }); },
  }, { dry: o.dry, ops: opsBinPath() });
  if (!o.dry) return r;
  // A dry start still writes its brief, as --dry always has: the command it prints reads it.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, r.brief);
  return { ...r, brief_file: file, command: leadScript(r.seat.env, r.seat.cwd, r.seat.title, file, key) };
}
