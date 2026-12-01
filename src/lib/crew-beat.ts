// The crew's cadence. On every heartbeat: each agent still working reports one line of
// progress into its ticket's log (read from its own branch and transcript, so it costs the
// agent nothing), agents whose window closed are marked stopped, and the ticket's live
// manager is told what's new since it last heard. The manager hears it from the log, not
// from the agents, so a report reads the same whether it came from the cadence, the agent
// itself (`ops agent ask|done|review`), or you. Server only.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { findTranscript, transcriptTurns } from "./harvest.ts";
import { sessionsByJiraKey } from "./pm/sessions.ts";
import { OPS_HOME, listProjects, listTickets, liveSeatSurface, now } from "./store.ts";
import { crewSeats, liveSeatPane, reconcileLive } from "./seat-panes.ts";
import { listSessions } from "./tmux.ts";
import { closeSurface, endedSurfaces, liveSurfaces, promptLine, promptOn, readWindow, screenOf, typeIntoPane, windowDialog } from "./surface.ts";
import { keyOf, post, seatOf, tellSeat, unread, windowOf, type Msg } from "./inbox.ts";
import { leadDown } from "./lead-down.ts";
import { noteNotRunning } from "./defects.ts";
import { ACTIVE, isDone, log, readCrew, saveCrew, set, type Crew, type Worker } from "./crew.ts";
import type { Segment } from "./types.ts";
import { beatLoop, type LoopBeat } from "./loop-beat.ts";
import { current, type Item, type Loop } from "./build-loop.ts";
import { baseOnMain, openPrOnGithub, prState, pushedPast, pushLeased, pushRead, repoSlug, resetToMain, removeWorktree, touchedSince } from "./loop-git.ts";
import { commitPrAssets, loopPrText } from "./loop-pr.ts";
import { pmMerges } from "./approvals.ts";
import { autoMergeOn, prFacts, squashMerge, unlabel } from "./review-labels.ts";
import { closePane, execOps } from "./loop-io.ts";
import { prsIn } from "./prs.ts";
import { addPing, markSeenWhere } from "./pings.ts";
import { deptOfProject } from "./departments.ts";
import { defaultDue, defaultText, optionLabel } from "./ask.ts";
import { addDecision, type Decision } from "./decisions.ts";
import { architectureDue } from "./architecture-read.ts";
import { beatPlan } from "./plan-beat.ts";
import { beatChecks, dueChecks } from "./plan-check.ts";
import { gatePing } from "./auto-held.ts";
import { liftHeld, onPlan, type Planned } from "./plan-cli.ts";
import { readNorthStar } from "./northstar-store.ts";
import { readPlanFile } from "./plan-store.ts";
import { isIssueKey } from "./plan.ts";
import { prsByBranch } from "./plan-issue.ts";
import { dueSteps, stepOf as planStepOf, stepView } from "./plan-run.ts";
import { deskBeat, inLine } from "./plan-desk.ts";
import { prHold, restackDue } from "./plan-stack.ts";
import { prWaitHold } from "./pr-wait.ts";
import { releaseMerged } from "./claims.ts";
import { followRead, mergedSince, pushRebased, tryRebase } from "./follow-git.ts";
import { holdLine, holdRebase, pushOn, releaseRebase } from "./rebase-board.ts";
import { nameClashes } from "./name-clash.ts";

const DIR_STATES: Worker["state"][] = ["working", "changes"]; // states where progress is worth a line

/** The worker's own session: the live segment opened from its window. */
function segmentOf(w: Worker): Segment | null {
  for (const t of listTickets()) {
    const s = [...t.segments].reverse().find((x) => x.worker_id === w.id);
    if (s) return s;
  }
  return null;
}

/** One plain progress line from what the agent did since `since`: commits and its last words. */
export function progressLine(w: Worker, since: string, read = { commits: commitsSince, said: lastSaid }): string | null {
  const commits = read.commits(w, since);
  const said = read.said(w, since);
  if (!commits.length && !said) return null; // nothing happened: no line, so the log stays readable
  const parts: string[] = [];
  if (commits.length) parts.push(`${commits.length} new commit${commits.length === 1 ? "" : "s"} (${commits.slice(0, 2).map((c) => `"${c}"`).join(", ")}${commits.length > 2 ? ", …" : ""})`);
  if (said) parts.push(`last said: "${said}"`);
  return `${w.name} on ${w.subtask}: ${parts.join("; ")}`;
}

function commitsSince(w: Worker, since: string): string[] {
  try {
    const out = execFileSync("git", ["-C", w.worktree, "log", `--since=${since}`, "--format=%s", `${w.base}..HEAD`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out ? out.split("\n") : [];
  } catch { return []; }
}

function lastSaid(w: Worker, since: string): string | null {
  const seg = segmentOf(w);
  const ref = seg?.session_ref ?? (seg?.session_id ? findTranscript(seg.session_id) : null);
  if (!ref || !fs.existsSync(ref)) return null;
  const turn = transcriptTurns(ref, since, null).filter((x) => x.role === "assistant" && x.text.trim()).at(-1);
  if (!turn) return null;
  const first = turn.text.replace(/\s+/g, " ").trim();
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}

/**
 * A session's newest reply since `since`, once it has finished speaking: the last assistant
 * turn, if nothing from Lannon came after it and it's at least a minute old (so a reply that
 * is still being written isn't passed on half done). Long replies are trimmed.
 */
function latestReply(ticketId: string, segmentId: string, since: string): { text: string; ts: string } | null {
  const t = listTickets().find((x) => x.id === ticketId);
  const g = t?.segments.find((x) => x.id === segmentId);
  const ref = g?.session_ref ?? (g?.session_id ? findTranscript(g.session_id) : null);
  if (!g || !ref || !fs.existsSync(ref)) return null;
  const turns = transcriptTurns(ref, since, null).filter((x) => x.text.trim());
  const last = turns.at(-1);
  if (!last || last.role !== "assistant" || last.ts <= since) return null;
  if (Date.now() - Date.parse(last.ts) < 60_000) return null;
  const text = last.text.replace(/\s+/g, " ").trim();
  return { text: text.length > 1800 ? `${text.slice(0, 1800)}…` : text, ts: last.ts };
}

/**
 * Who a crew log line is from, in words: "Agent 3 · worker on ENTAPPS-143", "Agent 5 ·
 * reviewer of Agent 3 on ENTAPPS-143", or "Lannon" / "the task lead" for their own lines.
 * With several agents reporting at once, every line names its sender.
 */
export function senderOf(c: Crew, line: { worker?: string; subtask?: string; text: string }): string {
  const w = line.worker ? c.workers.find((x) => x.id === line.worker) : undefined;
  if (w) {
    const of = w.role === "reviewer" ? `reviewer of ${c.workers.find((x) => x.id === w.for)?.name ?? "a worker"}` : "worker";
    return `${w.name} · ${of} on ${w.subtask}`;
  }
  if (/^Lannon /.test(line.text)) return "Lannon";
  if (/^The (manager|task lead) /.test(line.text)) return "you (the task lead)";
  return line.subtask ? `Mission Control · ${line.subtask}` : "Mission Control";
}

/** A session's map label and what it's on: "ENTAPPS-99-B · Lannon's session on ENTAPPS-144". */
function sessionName(key: string, ticketId: string, segmentId: string): string {
  const t = listTickets().find((x) => x.id === ticketId);
  const g = t?.segments.find((x) => x.id === segmentId);
  const s = (sessionsByJiraKey(listTickets()).get(key) ?? []).find((x) => x.segmentId === segmentId || (g?.session_id && x.conversation === g.session_id));
  return `${s?.label ?? "a session"} · Lannon's session${s?.subtask ? ` on ${s.subtask}` : g?.jira_subtask ? ` on ${g.jira_subtask}` : ""}`;
}

/** The ticket's live manager window, if one is open. */
function managerWindow(key: string): string | null {
  const open = liveSurfaces();
  for (const t of listTickets()) {
    const s = t.segments.find((x) => x.role === "manager" && x.ended_at === null && x.jira_key === key && x.surface_id && open.has(x.surface_id));
    if (s) return s.surface_id;
  }
  return null;
}

type Beat = { key: string; lines: string[]; told: boolean; closed: string[]; loop?: Pick<LoopBeat, "merged" | "started"> };

// A reviewer that sent work back waits for the second round; after this long with no
// resubmission it's finished, and its window goes. (The worker can still resubmit: a new
// reviewer starts then.)
const REVIEWER_WAIT_MS = 45 * 60_000;

/** One crew beat for one ticket. Pure enough to test: windows, reading and telling are injected. */
export function beatCrew(c: Crew, io: {
  alive: (w: Worker) => boolean;
  progress: (w: Worker, since: string) => string | null;
  manager: (key: string) => string | null;
  tell: (surface: string, text: string, msg?: Msg) => boolean; // with a Msg, to the task lead's inbox (inbox.ts)
  close?: (surface: string) => boolean; // close an agent's window; true if it was open
  reply?: (ticketId: string, segmentId: string, since: string) => { text: string; ts: string } | null; // a followed session's newest reply after `since`
  sessionName?: (key: string, ticketId: string, segmentId: string) => string; // its map label, for the sender line
  isAgent?: (ticketId: string, segmentId: string) => boolean; // the segment is an agent's window, not Lannon's
  decide?: (d: Omit<Decision, "key" | "ts">) => void; // a line in the ticket's decision log (decisions.ts)
  answered?: (subtask: string) => void; // its open question pings are marked seen
  at?: string;
}): Beat {
  const at = io.at ?? now();
  const before = c.log.length;
  const lead = seatOf({ role: "manager", key: c.key });
  // The sweep: any agent with nothing left to do loses its window. Covers whatever the
  // commands missed (an agent that crashed, a close that didn't take, older agents).
  const closed: string[] = [];
  for (const w of c.workers) {
    const idleReviewer = w.role === "reviewer" && w.state === "working" && c.workers.find((x) => x.id === w.for)?.state === "changes" && Date.parse(at) - Date.parse(w.updated) > REVIEWER_WAIT_MS;
    if (idleReviewer) { set(w, { state: "finished" }); log(c, `${w.name} closed: no resubmission within ${REVIEWER_WAIT_MS / 60_000} minutes of its notes.`, w); }
    if ((isDone(w) || idleReviewer) && w.surface && io.close?.(w.surface)) { closed.push(w.name); }
  }
  for (const w of c.workers.filter((x) => ACTIVE.includes(x.state) && !(x.role === "reviewer" && x.state === "working" && c.workers.find((y) => y.id === x.for)?.state === "changes"))) {
    if (!io.alive(w)) {
      // Its window is gone and it never said it was done: stopped, not lost. Its branch stays.
      set(w, { state: "stopped" });
      log(c, `${w.name}'s window closed before it finished ${w.subtask}. Marked stopped; its branch ${w.branch} keeps whatever it committed.`, w);
      continue;
    }
    if (!DIR_STATES.includes(w.state)) continue;
    const since = c.log.filter((e) => e.worker === w.id).map((e) => e.ts).sort().at(-1) ?? w.started;
    const line = io.progress(w, since);
    if (line) log(c, line, w);
  }
  // A question past its time (ask.ts, gh#171): its default applies. The agent hears it once,
  // the decision log says defaulted, and it's working again. A must-ask one waits for Lannon.
  for (const w of c.workers.filter((x) => x.state === "needs-you" && defaultDue(x.ask, at))) {
    const a = w.ask!;
    io.decide?.({ subtask: w.subtask, id: a.id, question: a.question, options: a.options, recommend: a.recommend, because: a.because, choice: a.default, answer: optionLabel(a, a.default!), by: "default", from: a.from, ...(a.changes ? { changes: a.changes } : {}) });
    const heard = io.alive(w) && io.tell(w.surface!, `[From Mission Control's heartbeat · not Lannon] ${defaultText(a, Date.parse(at))} Carry on with that on ${w.subtask}; it's in the ticket's decision log.`, { kind: "default", key: `default:${a.id}` });
    set(w, { state: "working", question: undefined, ask: undefined });
    io.answered?.(w.subtask);
    log(c, `No answer from Lannon on ${w.subtask} by its time: ${w.name} goes with its default, ${optionLabel(a, a.default!)}.${heard ? "" : " Its window is closed: it reads the decision when it's reopened."}`, w);
  }
  // Sessions the manager is following for Lannon: bring it each one's newest reply, once.
  // Only Lannon's own sessions are followed. A follow that points at an agent's window (a
  // manager, director, VP or crew agent) is dropped: following the manager's own window fed
  // its replies back to it as "session updates", an echo loop (2026-10-25).
  if (io.isAgent) c.following = (c.following ?? []).filter((f) => !io.isAgent!(f.ticketId, f.segmentId));
  for (const f of c.following ?? []) {
    const reply = io.reply?.(f.ticketId, f.segmentId, f.since);
    if (!reply) continue;
    const win = io.manager(c.key);
    if (!win) break;
    const from = io.sessionName?.(c.key, f.ticketId, f.segmentId) ?? `session [${f.segmentId}]`;
    if (io.tell(win, `[From ${from} · via Mission Control's heartbeat, not Lannon] It replied: "${reply.text}" — If it needs Lannon (a draft to approve, a question), tell him who said it and what it needs, with options.`, { kind: "session-reply", key: `session-reply:${f.segmentId}:${reply.ts}`, seat: lead })) f.since = reply.ts;
  }
  const fresh = c.log.slice(before);
  // Questions for the manager that couldn't be delivered when they were asked ("a sub-task
  // finished: what's next?"). Delivered first, on their own, so they're not lost in an update.
  if (c.pendingAsk?.length) {
    const win = io.manager(c.key);
    if (win) c.pendingAsk = c.pendingAsk.filter((q) => !io.tell(win, q, { kind: "ask", key: `ask:${keyOf(q)}`, seat: lead }));
    if (!c.pendingAsk.length) delete c.pendingAsk;
  }
  // Tell the manager everything it hasn't heard: this beat's lines plus any reports the
  // agents made themselves since the last time it was told.
  const told = c.told ?? "";
  const unheard = c.log.filter((e) => e.ts > told);
  let sent = false;
  if (unheard.length) {
    const win = io.manager(c.key);
    if (win) {
      // One line per sender, so several agents reporting at once never blur together.
      const lines = unheard.map((e) => `- [From ${senderOf(c, e)}] ${e.text}`);
      const text = `Crew update for ${c.key} (via Mission Control's heartbeat, not Lannon), ${unheard.length} line${unheard.length === 1 ? "" : "s"}: ${lines.join(" ")} — Note anything that needs Lannon and say who it came from; otherwise just keep track. Don't reply unless something needs him.`;
      sent = io.tell(win, text, { kind: "crew-update", key: `crew-update:${c.key}:${unheard.map((e) => e.ts).sort().at(-1)}`, seat: lead });
      if (sent) c.told = at;
    }
  }
  return { key: c.key, lines: fresh.map((e) => e.text), told: sent, closed };
}

/** One line of what the Builder did since `since`: new commits on the ticket's branch, and its last words. */
function loopProgress(c: Crew & { loop: Loop }, item: Item, since: string): string | null {
  const l = c.loop;
  let commits: string[] = [];
  try { const o = execFileSync("git", ["-C", l.worktree, "log", `--since=${since}`, "--format=%s", `${l.base}..HEAD`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); commits = o ? o.split("\n") : []; } catch {}
  const seg = listTickets().flatMap((t) => t.segments).filter((g) => g.seat_id === l.seats.builder.id).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
  const ref = seg?.session_ref ?? (seg?.session_id ? findTranscript(seg.session_id) : null);
  const turn = ref && fs.existsSync(ref) ? transcriptTurns(ref, since, null).filter((x) => x.role === "assistant" && x.text.trim()).at(-1) : undefined;
  const said = turn ? turn.text.replace(/\s+/g, " ").trim().slice(0, 160) : null;
  if (!commits.length && !said) return null;
  const parts: string[] = [];
  if (commits.length) parts.push(`${commits.length} new commit${commits.length === 1 ? "" : "s"} (${commits.slice(0, 2).map((x) => `"${x}"`).join(", ")}${commits.length > 2 ? ", …" : ""})`);
  if (said) parts.push(`last said: "${said}"`);
  return `Builder on ${item.key}: ${parts.join("; ")}`;
}

/** When a seat last did anything: the Builder's newest commit on the ticket's branch, or the seat's last word in its chat. */
function seatLastActive(c: Crew & { loop: Loop }, role: "builder" | "reviewer"): string | null {
  const l = c.loop;
  let commit: string | null = null;
  if (role === "builder") try { commit = execFileSync("git", ["-C", l.worktree, "log", "-1", "--format=%cI", `${l.base}..HEAD`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch {}
  const seg = listTickets().flatMap((t) => t.segments).filter((g) => g.seat_id === l.seats[role].id).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
  const ref = seg?.session_ref ?? (seg?.session_id ? findTranscript(seg.session_id) : null);
  const said = ref && fs.existsSync(ref) ? new Date(fs.statSync(ref).mtimeMs).toISOString() : null;
  return [commit && new Date(commit).toISOString(), said].filter((x): x is string => !!x).sort().at(-1) ?? null;
}

/** The V2 department tab a ticket opens in, from its Mission Control project's name. */
function deptOfKey(key: string): string | null {
  const t = listTickets().find((x) => x.aliases.some((a) => a.toUpperCase() === key));
  const name = (t?.project_id ? listProjects().find((p) => p.id === t.project_id)?.name : null)?.toLowerCase();
  return deptOfProject(name)?.id ?? null;
}

/** The tmux sessions at a shell now, read once per beat process when a loop seat's window is found shut. */
let endedAt: { at: number; set: Set<string> } | null = null;
const ended = () => { if (!endedAt || Date.now() - endedAt.at > 30_000) endedAt = { at: Date.now(), set: endedSurfaces() }; return endedAt.set; };

/** The loop's beat for one ticket, with the real world wired in: GitHub, git, the seats' windows, the task lead. `step` names a planned ticket's step (gh#174). */
function beatLoopFor(c: Crew & { loop: Loop }, open: Set<string>, step?: string, waitingReview?: boolean): LoopBeat {
  const l = c.loop;
  const slug = repoSlug(l.worktree);
  return beatLoop(c, {
    ...(step ? { quietLead: true } : {}),
    // The seats' windows are opened by `ops agent` (the CLI owns the briefs); the beat only needs to
    // tell, close and check them. Waking the Builder on the next item goes through the CLI too.
    // A wake that failed (ok: false, gh#443: its window exited, or closed again) opened nothing the beat can count on.
    spawn: (role) => { const r: { ok?: unknown; surface?: string } = execOps(["agent", "wake", current(l)?.key ?? l.items[0]?.key ?? "", role]); return r.ok === false ? "" : r.surface ?? ""; },
    // To the seat's inbox (inbox.ts). A nudge rings at once and counts as told only if the
    // doorbell was typed, so a window at a dialog still adds up to stuck (quiet.ts).
    tell: (s, text, msg) => tellSeat(typeIntoPane, s, text, msg, { seat: msg?.kind === "nudge" || msg?.kind === "github" ? `${c.key}${step ? ` ${step}` : ""} builder` : `${c.key} task lead`, via: "the heartbeat" }, msg?.kind === "nudge" ? { ring: "must" } : {}),
    alive: (s) => !!s && open.has(s),
    liveSeat: (id, worktree) => (worktree ? liveSeatPane({ id, worktree }) : null) ?? liveSeatSurface(id, open),
    ended: (s) => ended().has(s),
    // A step in line for the one Reviewer waits on the desk, not on a Reviewer that isn't running.
    unread: (role) => { const s = seatOf({ seat: l.seats[role].id }); return !s || (role === "reviewer" && waitingReview) ? [] : unread(s); },
    defect: (role, m, sub) => { noteNotRunning({ seat: l.seats[role].id, title: `${c.key}${step ? ` ${step}` : ""} ${role === "builder" ? "Builder" : "Reviewer"}`, key: sub, msg: m }); },
    close: (s) => { if (s) closePane(s, open); },
    brief: () => "",
    // Where the PM merges (gh#425): an approved item's PR is opened here, through merge()'s checks, and a reviewed fix is pushed to a PR
    // the beat adopts. Elsewhere autoPr is off and merge() is never called from the beat, so openPr stays a seat's on Lannon's word.
    autoPr: pmMerges(slug),
    openPr: (title, body) => openPrOnGithub(l.worktree, l.branch, title, body, path.join(OPS_HOME, "briefs", `pr-${c.key}-${Date.now().toString(36)}.md`)),
    prText: (i) => { commitPrAssets(l, i); return loopPrText(l, i); },
    prHold: () => { if (!step) return null; const s = planStepOf(readPlanFile(c.key), current(l)?.key ?? ""); return (s ? prHold(s, c.plan?.steps ?? {}) : null) ?? prWaitHold(c, step, prState); },
    baseOnMain: () => baseOnMain(l.worktree, l.base),
    nameClash: () => { try { return nameClashes(l.worktree, "HEAD", "origin/main"); } catch { return null; } },
    head: () => { try { return execFileSync("git", ["-C", l.worktree, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { return null; } },
    touchedSince: (from) => touchedSince(l.worktree, from),
    pushFix: (o) => {
      const sha = pushLeased(l.worktree, l.branch, o?.known ?? []);
      if (slug && o?.pr) unlabel(slug, o.pr, "changes-requested");
      return sha;
    },
    ping: (p) => { gatePing(c.key, p, (q) => addPing({ kind: q.kind, key: c.key, dept: deptOfKey(c.key), subtask: q.subtask, title: q.title, body: q.body }), { mustAsk: !!l.items.find((i) => i.key === p.subtask)?.ask?.mustAsk }); },
    nudge: () => { /* the beat tells the task lead itself, below */ },
    prState: (n) => (slug ? prState(slug, n) : null),
    prsNaming: () => (slug ? prsIn(slug) : null),
    // Review by label (#79): one gh call per open PR. Auto-merge only where Lannon turned it on.
    facts: (n) => (slug ? prFacts(slug, n) : null),
    autoMerge: !!slug && autoMergeOn(slug),
    unlabel: (n, label) => !!slug && unlabel(slug, n, label),
    squash: (n, sha) => !!slug && squashMerge(slug, n, sha),
    reset: (sub, merged, held) => {
      const r = resetToMain(l.worktree, c.key, sub, merged, held);
      if (!l.items.some((i) => ["queued", "building", "in review", "changes", "pr-open"].includes(i.state))) removeWorktree(l.repo, l.worktree); // nothing left for this ticket: the worktree goes
      return r;
    },
    progress: (item, since) => loopProgress(c, item, since),
    pushRead: () => { try { return pushRead(l.worktree, l.branch); } catch { return null; } },
    // A head pushed past the approved one by hand (gh#446): fetched, the worktree fast-forwarded when clean.
    pushedPast: (reviewed, since) => { try { return pushedPast(l.worktree, l.branch, reviewed, since); } catch { return null; } },
    ...(step ? { step } : {}),
    // When main moves (gh#415): a stacked step still on another is its plan's to restack.
    stacked: !!step && !!c.plan?.stacks?.[step]?.on.length,
    follow: {
      read: () => { try { return followRead(l.worktree, l.branch); } catch { return null; } },
      rebase: (from, main) => tryRebase(l.worktree, l.branch, from, main),
      clash: (from, main) => { try { return nameClashes(l.worktree, from, main); } catch { return []; } },
      mergedSince: (from, main, files) => mergedSince(l.worktree, from, main, files),
      push: (from, to) => { try { return pushRebased(l.worktree, l.branch, from, to); } catch { return false; } },
      on: pushOn(slug),
      hold: (i, files) => { const by = holdRebase({ repo: l.repo, key: c.key, ...(step ? { step } : {}), sub: i.key, pr: i.pr!.number, files }); return by ? holdLine(files, by) : null; },
      release: (i) => { if (i.pr) releaseRebase(l.repo, i.pr.number); },
    },
    // A step waiting in line for the one Reviewer (plan-desk.ts) is waiting on the desk, not quiet: its Reviewer's clock reads now.
    lastActive: (role) => (role === "reviewer" && waitingReview ? new Date().toISOString() : seatLastActive(c, role)),
    showing: (s) => {
      const w = readWindow(s), screen = w && "screen" in w ? w.screen : null;
      const at = promptOn(screen);
      if (at) return `the window is at a prompt: ${at.prompt.toLowerCase()}`;
      const box = promptLine(screen);
      return box ? `its input box already holds text: "${box.slice(0, 80)}"` : null;
    },
    dialog: windowDialog,
    lead: () => managerWindow(c.key),
    link: (sub) => { const d = deptOfKey(c.key); return d ? `${process.env.OPS_BOARD_URL || "http://localhost:3010"}/t/${d}/${c.key}?sub=${sub}` : null; },
    // To the director's inbox: Lannon works in the director's chat, and its doorbell rings on the beat's last step.
    director: (text, key) => { const d = deptOfKey(c.key); return !!d && (post(`director.${d}`, { kind: "waiting-on-lannon", key, text }), true); },
    answered: (sub) => { markSeenWhere({ key: c.key, subtask: sub, kind: "question" }); },
    decide: (d) => { addDecision({ ...d, key: c.key }); },
    // Triage (gh#172): a stuck seat goes to the task lead's inbox first; its doorbell rings on the beat's last step.
    toLead: (text, key) => { const lead = seatOf({ role: "manager", key: c.key }); return !!lead && (post(lead, { kind: "triage", key, text }), true); },
    screen: (s) => screenOf(s, 30),
    lastCommit: () => { try { return execFileSync("git", ["-C", l.worktree, "log", "-1", "--format=%h %s (%cr)", `${l.base}..HEAD`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { return null; } },
    ops: path.join(import.meta.dirname, "../../bin/ops"),
  });
}

/** A git or gh failure that means GitHub wouldn't let us in, not that the work is wrong. */
export const AUTH_FAILED = /could not read (Username|Password)|Authentication failed|terminal prompts disabled|Permission denied \(publickey\)|Device not configured/i;

/** What went wrong, in two parts: the command that failed (if it was one) and its last word. */
export function failureOf(e: unknown): { command: string | null; reason: string } {
  const text = e instanceof Error ? e.message : String(e);
  const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
  const command = /^Command failed: (.+)$/.exec(lines[0] ?? "")?.[1] ?? null;
  const rest = command ? lines.slice(1) : lines;
  return { command, reason: rest.filter((s) => /^(fatal|error):/i.test(s)).at(-1) ?? rest.at(-1) ?? text };
}

/**
 * One crew's failed beat (gh#120): logged once, and when GitHub refused us, the task lead hears
 * "can't reach GitHub from <worktree>" once a day (the inbox keeps one message per key).
 */
export function reportFailure(c: Crew | null, file: string, e: unknown, io = { error: console.error, post, at: now() }) {
  const key = c?.key ?? file;
  const { command, reason } = failureOf(e);
  io.error(`[crew ${key}] beat failed${command ? `: ${command}` : ""}: ${reason}`);
  if (!AUTH_FAILED.test(e instanceof Error ? e.message : String(e))) return;
  const worktree = c?.loop?.worktree ?? /-C (\S+)/.exec(command ?? "")?.[1] ?? "its worktree";
  const lead = seatOf({ role: "manager", key });
  if (lead) io.post(lead, { kind: "github-unreachable", key: `github-unreachable:${key}:${io.at.slice(0, 10)}`, text: `From Mission Control's heartbeat, not Lannon: can't reach GitHub from ${worktree}: ${reason}. ${key}'s beat is skipped until it can (its PRs aren't checked, its branch isn't reset). Fixing the remote's credentials is Lannon's call: tell him once, with the command that failed: ${command ?? "(none)"}.` }, io.at);
}

/** Every crew on this machine, one beat each. One crew's failure is its own: the others still beat (gh#120). */
export function beatAllCrews(io: { beat?: (c: Crew, open: Set<string>) => Beat | null; report?: typeof reportFailure; open?: Set<string> } = {}): Beat[] {
  const dir = `${process.env.OPS_HOME ?? `${process.env.HOME}/.ops`}/crew`;
  if (!fs.existsSync(dir)) return [];
  // Live means Claude is in it: a pane at the shell its Claude exited to counts as closed (gh#413).
  const open = io.open ?? liveSurfaces();
  const sessions = io.open ? null : listSessions(); // tmux asked once for every crew's seats; a test's own `open` skips it
  const out: Beat[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    let c: Crew | null = null;
    try {
      c = readCrew(f.slice(0, -5));
      // Each seat's record against tmux first (gh#413): one that lost its live window is re-bound to it, so the beat below tells it.
      const seen = sessions ? reconcileLive(crewSeats(c), sessions) : null;
      for (const l of seen ?? []) { console.log(`[seats ${c.key}] ${l.text}`); if (l.kind === "rebound") log(c, `${l.text}.`); }
      if (seen?.some((l) => l.kind === "rebound")) saveCrew(c, { fileWins: true }); // kept even when the beat below has nothing to save
      const r = (io.beat ?? beatOne)(c, open);
      if (r) out.push(r);
      // A merge releases the claims its sub-task or PR held on the epic (gh#400).
      if (r?.loop?.merged.length) releaseMerged(mergedPrs(readCrew(c.key), r.loop.merged), now());
    } catch (e) { (io.report ?? reportFailure)(c, f.slice(0, -5), e); }
  }
  return out;
}

/** The merged sub-tasks with their PRs, from the loop's items and each plan step's (gh#400: what releases a claim). */
export function mergedPrs(c: Crew, keys: string[]): { key: string; pr?: number }[] {
  const items = [...(c.loop?.items ?? []), ...Object.values(c.plan?.steps ?? {}).flatMap((l) => l.items)];
  return keys.map((k) => ({ key: k, pr: items.find((i) => i.key.toUpperCase() === k.toUpperCase())?.pr?.number }));
}

/** One crew's beat with the real world wired in, saved; null when there was nothing to do. */
/** A planned ticket's beat (gh#174), before its steps run: the Planner's clocks, its question's default, the approval raised daily. */
function beatPlanFor(c: Planned, open: Set<string>): Beat & { next?: boolean } {
  const seat = c.plan.planner;
  // An issue's step at work (gh#221): its repo's PRs, once a beat, so its merge is seen.
  const at = Object.values(c.plan.issue ?? {}).find((x) => x.pr?.merged === undefined && !x.pr?.closed);
  const slug = isIssueKey(c.key) && at ? repoSlug(at.worktree) : "", prs = slug ? prsIn(slug) : null;
  const r = beatPlan(c, {
    read: () => readPlanFile(c.key),
    alive: (s) => !!s && open.has(s),
    tell: (s, text, msg) => tellSeat(typeIntoPane, s, text, msg, { seat: msg?.seat === seat?.id ? `${c.key} planner` : `${c.key} task lead`, via: "the heartbeat" }, msg?.kind === "nudge" ? { ring: "must" } : {}),
    lastActive: () => {
      const g = listTickets().flatMap((t) => t.segments).filter((x) => x.seat_id === seat?.id).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
      const ref = g?.session_ref ?? (g?.session_id ? findTranscript(g.session_id) : null);
      return ref && fs.existsSync(ref) ? new Date(fs.statSync(ref).mtimeMs).toISOString() : null;
    },
    ping: (p) => { gatePing(c.key, p, (q) => addPing({ kind: q.kind, key: c.key, dept: deptOfKey(c.key), subtask: "plan", title: q.title, body: q.body }), { mustAsk: !!c.plan.ask?.mustAsk }); },
    decide: (d) => { addDecision({ ...d, key: c.key }); },
    answered: (kind) => { markSeenWhere({ key: c.key, subtask: "plan", kind }); },
    lead: () => managerWindow(c.key),
    ...(prs ? { prOf: prsByBranch(prs) } : {}),
  });
  return { key: c.key, lines: r.lines, told: r.told, closed: [], ...(r.next ? { next: true } : {}) };
}

/** Which beat a crew takes: its plan's steps, the loop and its Planner side by side (drafting from the loop, gh#331), the loop alone, or the old per-agent crew. */
export function beatRoute(c: Crew): "plan" | "drafting" | "loop" | "crew" {
  if (onPlan(c) && !c.loop) return "plan";
  if (c.loop && c.workers.some((w) => ACTIVE.includes(w.state))) return "crew"; // an old agent still holds work: as the loop's beat refuses it
  if (c.loop) return onPlan(c) && c.plan.fromLoop ? "drafting" : "loop";
  return "crew";
}

/**
 * Drafting from the loop (gh#331, §6.3): the loop's own beat (its PR, its quiet, its review by label)
 * and the Planner's clocks, both, so the running item goes on while the plan is drawn.
 */
export function beatDrafting(c: Planned & { loop: Loop }, beats: { loop: (c: Planned & { loop: Loop }) => LoopBeat; plan: (c: Planned) => Beat }): Beat {
  const l = beats.loop(c), p = beats.plan(c);
  return { key: c.key, lines: [...l.lines, ...p.lines], told: l.told || p.told, closed: [], loop: { merged: l.merged, started: l.started } };
}

/** The task lead not running (gh#442, lead-down.ts): its newest conversation is resumed through ops, watched 30 s (gh#443). */
function leadBeatFor(c: Crew, open: Set<string>) {
  const seat = seatOf({ role: "manager", key: c.key });
  if (!seat) return;
  const was = JSON.stringify([c.leadDown ?? null, c.log.length]);
  const segs = listTickets().flatMap((t) => t.segments.filter((g) => g.role === "manager" && g.jira_key?.toUpperCase() === c.key.toUpperCase()).map((g) => ({ t, g })));
  const last = segs.filter((x) => x.g.session_id).sort((a, b) => b.g.started_at.localeCompare(a.g.started_at))[0];
  const ticket = last?.t ?? listTickets().find((t) => t.aliases.some((a) => a.toUpperCase() === c.key.toUpperCase()));
  leadDown(c, {
    unread: () => unread(seat),
    defect: (m) => { noteNotRunning({ seat: `mgr:${c.key}`, title: `${c.key} task lead`, key: c.key, msg: m }); },
    // A pane of its conversation still open though its segment ended (idle expiry) is live too: ops resume would only bring it forward.
    live: () => windowOf(seat, open) ?? segs.find((x) => x.g.surface_id && open.has(x.g.surface_id))?.g.surface_id ?? null,
    open: () => ticket?.status === "open",
    wake: () => {
      if (!last) return { why: "it has no saved conversation on this machine to resume" };
      const r: { ok?: unknown; surface?: string; why?: string } = execOps(["resume", last.t.id, last.g.id, "--watch"]);
      return r.ok === true ? { surface: r.surface ?? "" } : { why: r.why ?? `ops resume ${last.t.id} ${last.g.id} failed` };
    },
    ping: (p) => { gatePing(c.key, { kind: "stuck" as const, subtask: "task-lead", ...p }, (q) => addPing({ kind: q.kind, key: c.key, dept: deptOfKey(c.key), subtask: q.subtask, title: q.title, body: q.body })); },
  });
  if (JSON.stringify([c.leadDown ?? null, c.log.length]) !== was) saveCrew(c, { fileWins: true });
}

/** One crew's beat, then its task lead's (gh#442), whatever its route. */
function beatOne(c: Crew, open: Set<string>): Beat | null {
  const r = beatRoutes(c, open);
  leadBeatFor(c, open);
  return r;
}

function beatRoutes(c: Crew, open: Set<string>): Beat | null {
  const route = beatRoute(c);
  if (route === "drafting") {
    const r = beatDrafting(c as Planned & { loop: Loop }, { loop: (x) => beatLoopFor(x, open), plan: (x) => beatPlanFor(x, open) });
    saveCrew(c, { fileWins: true });
    return r;
  }
  // A ticket on a plan with no loop (gh#174): each started step's own loop beats (the watcher: its
  // merge, its quiet, its review by label), then the Planner's clocks and the task lead's one update,
  // then the scheduler, which starts the next step once one has merged (through ops, which owns briefs).
  if (route === "plan" && onPlan(c)) {
    const merged: string[] = [];
    for (const id of Object.keys(c.plan.steps ?? {})) {
      const r = beatLoopFor(stepView(c, id), open, id, inLine(c, id));
      merged.push(...r.merged);
    }
    // The one Reviewer: a desk whose step left review (settled on GitHub, closed) frees; the next in line is woken through ops.
    deskBeat(c, { close: (s) => { if (s) closePane(s, open); }, alive: (s) => !!s && open.has(s) }); // ops does the waking, below
    const r = beatPlanFor(c, open);
    // The checks he added (gh#193 193-6): a closed window, quiet, the task lead's triage, then Lannon.
    beatChecks(c, {
      alive: (s) => !!s && open.has(s),
      tell: (s, text, msg) => tellSeat(typeIntoPane, s, text, msg, { seat: `${c.key} check`, via: "the heartbeat" }, { ring: "must" }),
      lastActive: (seat) => {
        const g = listTickets().flatMap((t) => t.segments).filter((x) => x.seat_id === seat).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
        const ref = g?.session_ref ?? (g?.session_id ? findTranscript(g.session_id) : null);
        return ref && fs.existsSync(ref) ? new Date(fs.statSync(ref).mtimeMs).toISOString() : null;
      },
      lead: (text, k) => { const lead = seatOf({ role: "manager", key: c.key }); if (lead) post(lead, { kind: "triage", key: k, text }); },
      ping: (p) => { gatePing(c.key, { kind: "stuck", ...p }, (q) => addPing({ kind: "stuck", key: c.key, dept: deptOfKey(c.key), subtask: "plan", title: q.title, body: q.body })); },
    });
    saveCrew(c, { fileWins: true });
    const p = readPlanFile(c.key);
    // A north-star part Lannon approved frees the steps that waited on it (gh#327).
    if (c.plan.north?.waits.some((w) => !w.refused) && liftHeld(c, readNorthStar(c.plan.north.epic))) saveCrew(c, { fileWins: true });
    // Only call ops when a stacked step's base moved, a step may start, or the Reviewer may move on (it runs git, makes worktrees, opens windows).
    const restackDueNow = Object.keys(c.plan.stacks ?? {}).some((id) => restackDue(c.plan.stacks![id], c.plan.steps ?? {}));
    // An issue's next step: only once the one at work has merged (plan-beat.ts said so).
    if (p && (isIssueKey(c.key) ? r.next : restackDueNow || dueSteps(c, p).length || dueChecks(p, c.plan).length || (!c.plan.desk?.on && c.plan.desk?.line.length))) execOps(["plan", "next", c.key]);
    // The last change set merged (gh#358): the Architecture section, once, to the completion report and the epic's PM.
    // gh down or offline: asked again next beat. The repo gone, or none named: recorded as failed once, then never asked.
    if (p && architectureDue(c, p)) execOps(["architecture", c.key, "--send"]);
    return { key: r.key, lines: r.lines, told: r.told, closed: r.closed, ...(merged.length ? { loop: { merged, started: [] } } : {}) };
  }
  // A ticket on the loop: its own beat (the watcher), unless an old agent still holds work.
  if (route === "loop") {
    // The beat runs on this read: GitHub, git and the windows, seconds of it, outside any lock.
    // The save then takes the lock only to read the file again and apply what the beat changed,
    // so an agent's `ops agent done` saved meanwhile stands (and wins where both changed a value).
    const r = beatLoopFor(c as Crew & { loop: Loop }, open);
    saveCrew(c, { fileWins: true });
    return { key: c.key, lines: r.lines, told: r.told, closed: [], loop: { merged: r.merged, started: r.started } };
  }
  const lingering = c.workers.some((w) => isDone(w) && w.surface && open.has(w.surface));
  if (!lingering && !c.workers.some((w) => ACTIVE.includes(w.state)) && !c.log.some((e) => e.ts > (c.told ?? "")) && !c.pendingAsk?.length && !c.following?.length) return null;
  const r = beatCrew(c, {
    alive: (w) => !!w.surface && open.has(w.surface),
    progress: (w, since) => progressLine(w, since),
    manager: managerWindow,
    tell: (s, text, msg) => tellSeat(typeIntoPane, s, text, msg, { seat: `${c.key} task lead`, via: "the heartbeat" }),
    close: (s) => { if (!open.has(s) || !closeSurface(s)) return false; open.delete(s); return true; },
    reply: latestReply,
    sessionName,
    isAgent: (ticketId, segmentId) => { const g = listTickets().find((x) => x.id === ticketId)?.segments.find((x) => x.id === segmentId); return !!g && (!!g.role || !!g.worker_id); },
    decide: (d) => { addDecision({ ...d, key: c.key }); },
    answered: (sub) => { markSeenWhere({ key: c.key, subtask: sub, kind: "question" }); },
  });
  saveCrew(c, { fileWins: true });
  return r;
}
