// ops launch|open|resume|bind|inbox|unsent: sessions and their windows.
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { OPS_HOME, createTicket, getTicket, listProjects, listTickets, logEvent, now, runningSegment, runningSegments, runningTickets, saveTicket } from "../../lib/store.ts";
import { currentSessionId, gitInfo } from "../../lib/harvest.ts";
import { currentSurface, endedSurfaces, focusPane, isPaneSurface, isTmuxSurface, openSurfaces, openWindow, supersededSegments, tmuxNameOf } from "../../lib/surface.ts";
import { labelSession, respawn } from "../../lib/tmux.ts";
import { SeatTaken, windowHolds } from "../../lib/seat-panes.ts";
import type { Segment, Ticket } from "../../lib/types.ts";
import { loopStep, openFlags } from "../../lib/repo.ts";
import { finalizeSegment } from "../../lib/segment.ts";
import { openUnsent, refreshUnsent } from "../../lib/unsent.ts";
import { render as renderInbox, seatAt, seatFromEnv, take as takeInbox } from "../../lib/inbox.ts";
import { windowScreens } from "../../lib/windows.ts";
import { readCrew, saveCrew } from "../../lib/crew.ts";
import { listCriteria, parseContract } from "../../lib/criteria.ts";
import { repoSlug } from "../../lib/loop-git.ts";
import { guessTickets, inferTicket, lastActivityAt } from "../../lib/bind.ts";
import { claimResume, releaseResume } from "../../lib/resume-guard.ts";
import { LEAD_BY, LEAD_WORDS, type LeadBy } from "../../lib/lead-start.ts";
import { Refused as JumpRefused } from "../../lib/jump.ts";
import { jumpGate, jumpOut, startedJump } from "../jumps.ts";
import * as plan from "../../lib/plan-cli.ts";
import { bigIssue, planKeyOf } from "../../lib/plan.ts";
import { readPlanFile } from "../../lib/plan-store.ts";
import { subtaskOf, sessionBrief, managerReturn, leadMd, chainPicture, issuePlannerBrief } from "../briefs.ts";
import { frontApp, refocus, openLead, launchEnv, homeOf, masterOver, masterRefusal, startLead, envVars, needsInstall, openTerminal, seatOfLaunch, seatDeny, issuePlannerPath, scheduleIssue, planIo, lookOf } from "../seats.ts";
import { type Args, str, out, die, must, JIRA_KEY, currentSessionRole, resolveJira, openSegment, type Lead, leadTitle, oldName, leadHome, type GhIssue, readIssue, issueWorktreePath, sh, planEpic } from "../shared.ts";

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

export const cmds = {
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
    // Home: the project's repo first (that's where the work for this ticket lives), else the
    // ticket's last worktree. A session started from the app never lands in the wrong repo
    // just because an earlier session ran somewhere else.
    const home = homeOf(t);
    // A sub-task with its own plan (ENTAPPS-831 under ENTAPPS-744, 30 Nov) keeps its own key: its task lead leads that plan, not its parent.
    const ownPlan = JIRA_KEY.test(ref.toUpperCase()) && Object.keys(readCrew(ref.toUpperCase()).plan?.started ?? {}).length ? ref.toUpperCase() : null;
    const key = ownPlan ?? viaJira?.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x)) ?? null;
    if (a.manager === true) oldName("--manager", "--task-lead");
    const asManager = a["task-lead"] === true || a.manager === true;
    if (asManager && !key) die("the task lead works on a Jira ticket: ops launch <JIRA-KEY> --task-lead");
    // The task lead (gh#400): the one start every path takes; --by says which (the floor's Start sends floor).
    if (asManager) {
      const by = str(a.by) ?? (currentSessionRole() === "pm" ? "pm" : "terminal");
      if (!(LEAD_BY as readonly string[]).includes(by)) die(`--by is one of ${LEAD_BY.join(", ")}`);
      // Under its epic's master plan (gh#460): no lead of its own, and no jump to hold either.
      const m = masterOver(key!, planEpic(key!));
      if (m) die(masterRefusal(key!, m));
      // A task lead started by hand out of the roadmap's order is a jump (gh#422): the same gate as ops kickoff, so a held one opens nothing.
      const gate = (() => { try { return jumpGate(key!, planEpic(key!), by, str(a.because)?.trim() || LEAD_WORDS[by as LeadBy], { explicit: a.jump === true || by === "floor" || by === "terminal", dry: a.dry === true }); } catch (e) { if (e instanceof JumpRefused) die(e.message); throw e; } })();
      if (gate.at === "held" && a.dry !== true) return out({ ok: true, key, held: true, jump: jumpOut(gate.jump), note: `No task lead opened: ${gate.jump.conflict?.why.join("; ")}. It's one row on his Needs you, and its PM has it.` });
      return startLead(t, key!, by as LeadBy, str(a.because), { dry: a.dry === true }).then(async (r) => {
        const j = !r.dry && !r.already_open && gate.at === "go" ? await startedJump(gate).catch((e: unknown) => ({ error: `the jump started but wasn't absorbed: ${(e as Error).message.slice(0, 300)}` })) : null;
        out(r.dry ? { ...r, jira: key, subtask: null, cwd: r.seat.cwd } : { ...r, brief: undefined, jira: key, subtask: null, task_lead: true, manager: true, cwd: r.seat.cwd, ...(j ? { jump: "error" in j ? j : jumpOut(j) } : {}) });
      });
    }
    const sub = a.general === true ? null : viaJira?.jira_subtask ?? null;
    const brief = sessionBrief(t, key, sub, a.general === true);
    const file = path.join(OPS_HOME, "briefs", `${t.id}-${Date.now()}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, brief);
    // The window starts Claude straight away, with the brief as its first message, and tells
    // Claude's SessionStart hook (ops bind) which ticket and sub-task this is. The hook then
    // opens the segment from inside Claude, so the segment knows Claude's own session id and
    // transcript, which is what the conversation view reads. Starting the segment from the
    // shell first left it with no transcript at all.
    // OPS_BIN: the SessionStart hook runs this same ops (this branch's), not whatever is on PATH.
    const env = envVars(launchEnv(t.id, { OPS_LAUNCH_JIRA: key ?? "", OPS_LAUNCH_SUB: sub ?? "", OPS_ROLE: "" }));
    const title = `${t.id} · ${sub ?? key ?? ""} · starting…`.replace(/'/g, "");
    const script = `printf '\\033]0;${title}\\007'; echo "Mission Control · starting ${sub ?? key ?? t.id}, loading context…"; cd ${JSON.stringify(home)} && ${env} claude "$(cat ${JSON.stringify(file)})"; exec $SHELL -l`;
    if (a.dry === true) return out({ ok: true, dry: true, ticket_id: t.id, jira: key, subtask: sub, cwd: home, brief_file: file, brief, command: script });
    const panes = openSurfaces();
    // One window per sub-task: a second click brings it forward.
    const run = sub ? runningSegments(t).find((x) => x.jira_subtask === sub && x.role !== "manager" && isPaneSurface(x.surface_id) && panes.has(x.surface_id)) : undefined;
    if (run) {
      focusPane(run.surface_id!); // activates WezTerm and switches desktop, not just the pane
      fs.rmSync(file, { force: true });
      return out({ ok: true, ticket_id: t.id, jira: key, subtask: sub, segment: run.id, cwd: run.cwd, focused: run.surface_id, already_open: true });
    }
    const r = openTerminal(t.id, home, script, title);
    out({ ok: true, ticket_id: t.id, jira: key, subtask: sub, task_lead: false, manager: false, segment: r.segment ?? null, cwd: home, surface: r.surface, pane_id: r.pane, brief_file: file, background: false });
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
  // ops resume <ticket> <segment> [--dry] [--watch] — the app's "Continue this conversation".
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
    // A window whose Claude exited to its shell (ENTAPPS-214 S1, 30 Nov) isn't open for this: the conversation resumes in it, below (gh#413).
    const ended = run && endedSurfaces().has(run.surface_id!) ? run.surface_id! : null;
    // --watch: the heartbeat's wake of a task lead not running (gh#442). It brings nothing forward, and a window that doesn't hold 30 s is ok: false.
    const watch = a.watch === true;
    if (run && !ended) {
      if (!watch) focusPane(run.surface_id!); // activates WezTerm and switches desktop, not just the pane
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
    const env = envVars(launchEnv(t.id, { OPS_LAUNCH_JIRA: asLead ? "" : jkey ?? "", OPS_LAUNCH_SUB: asManager || asLead ? "" : gsub ?? "", OPS_ROLE: asManager ? "manager" : asLead ? g.role! : "", OPS_CHAIN_SCOPE: asLead ? g.chain_scope! : "", OPS_SEAT: g.seat_id ?? "", OPS_RESUMED_FROM: g.id }));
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
    if (a.dry === true) return out({ ok: true, dry: true, ticket_id: t.id, session: g.id, cwd: home, branch: moved, command: script, ...(ended ? { revive_in: ended } : {}) });
    // A second click while the first window is still starting (not bound yet, so not found above): open nothing.
    const at = Date.now();
    const sid = g.session_id!; // checked at the top: a session with no saved conversation is refused
    if (!claimResume(sid, at)) return out({ ok: true, ticket_id: t.id, session: g.id, already_open: true, opening: true });
    const front = (asManager || asLead) && !watch ? frontApp() : null;
    let term: ReturnType<typeof openTerminal>;
    try {
      if (ended && respawn(tmuxNameOf(ended)!, home, ["zsh", "-lic", script])) term = { surface: ended, pane: null };
      else term = openTerminal(t.id, home, script, `${t.id} · ${label}`, { seat: g.seat_id ? seatOfLaunch({ OPS_SEAT: g.seat_id }, home) : undefined });
    }
    catch (e) { releaseResume(sid, at); if (e instanceof SeatTaken) die(e.message); throw e; }
    if (front && term.pane) refocus(front); // only a WezTerm window comes forward
    const failed = watch && term.surface ? windowHolds(term.surface, lookOf) : null;
    if (failed) return out({ ok: false, ticket_id: t.id, session: g.id, surface: term.surface, why: `the wake failed: ${failed}` });
    out({ ok: true, ticket_id: t.id, session: g.id, segment: term.segment ?? null, cwd: home, surface: term.surface, pane_id: term.pane, branch: moved, ...(ended ? { revived: true } : {}) });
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
  // ops whoami — what would bind in this directory, and why. Read-only.
  // ops unsent [--json] — every window whose input box holds text that never went, read now.
  unsent(a) {
    const list = openUnsent(refreshUnsent(windowScreens()));
    if (a.json === true) return out({ ok: true, unsent: list });
    if (!list.length) return console.log("Nothing sitting unsent in any window.");
    for (const u of list) console.log(`${u.surface.padEnd(13)} ${u.title.slice(0, 40).padEnd(40)}  since ${u.since.slice(11, 16)}  "${u.text.slice(0, 100)}"`);
  },
} satisfies Record<string, (a: Args) => void>;
