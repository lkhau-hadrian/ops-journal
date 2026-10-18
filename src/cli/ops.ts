#!/usr/bin/env node
// ops — the terminal face of Mission Control. Runs on plain Node ≥ 22.6 (type
// stripping), no build step. Skills call this; the app reads the same files.
import path from "node:path";
import fs from "node:fs";
import { execFileSync, execSync } from "node:child_process";
import {
  OPS_HOME, addArtifact, createProject, createTicket, findProject, getTicket, listProjects, listTickets,
  logEvent, newId, now, runningSegment, runningTickets, saveTicket, updateProject,
} from "../lib/store.ts";
import { currentSessionId, currentTermId, findTranscript, gitInfo, isChildSession, newestTranscriptFor } from "../lib/harvest.ts";
import { currentSurface, isWezSurface, sameSurface, wezPanes } from "../lib/surface.ts";
import type { JournalEntry, Segment, Star, Ticket } from "../lib/types.ts";
import { addChange, harvestRepo, loopStep, openFlags, raiseFlag, resolveFlags } from "../lib/repo.ts";
import { pullAll } from "../lib/ingest.ts";
import { jiraConfig, jiraGet, jiraMyself } from "../lib/jira.ts";
import { summarizeTicket } from "../lib/summarize.ts";
import { applyMarks, hasMarks, markTexts, planMarks } from "../lib/marks.ts";
import { expireIdle, expireVanished, finalizeSegment } from "../lib/segment.ts";
import { IDLE_MINUTES, guessTickets, idleMinutes, inferTicket, ticketHome } from "../lib/bind.ts";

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
  const is = jiraGet<{ key: string; fields: { summary: string; issuetype: { subtask: boolean }; parent?: { key: string; fields?: { summary?: string } } } }>(`/issue/${key}`, { fields: "summary,issuetype,parent" });
  const parent = is.fields.issuetype.subtask && is.fields.parent ? is.fields.parent : null;
  const jiraKey = parent?.key ?? is.key;
  const title = (parent?.fields?.summary ?? is.fields.summary).replace(/^\s*\[[^\]]+\]\s*-?\s*/, "").trim();
  const has = (x: Ticket) => x.aliases.some((a) => a.toUpperCase() === jiraKey);
  let t = listTickets().filter((x) => x.status === "open" && has(x)).sort((a, b) => b.id.localeCompare(a.id))[0];
  let created = false;
  if (!t) {
    const tag = (parent?.fields?.summary ?? is.fields.summary).match(/^\s*\[([^\]]+)\]/)?.[1]?.toLowerCase() ?? "";
    const project = tag === "people ops" ? "people ops" : tag === "legal" || tag === "litt" || tag === "terms" ? "legal" : tag === "nexus" ? "nexus" : "entapps";
    t = createTicket({ title, situation: `Work on Jira ${jiraKey}: ${title}`, project, aliases: [jiraKey] });
    created = true;
  }
  return { t, jira_key: jiraKey, jira_subtask: parent ? is.key : undefined, created };
}

function openSegment(t: Ticket, cwd: string, opts: { inferred?: string; jira_key?: string; jira_subtask?: string } = {}) {
  if (t.status === "closed") die(`ticket ${t.id} is closed — use "ops reopen ${t.id}" first`);
  const was = runningSegment(t);
  if (was) {
    if (opts.inferred) return; // bind is idempotent; a running ticket is already bound
    // Starting a ticket that already runs elsewhere moves it here: you started it in this
    // window because this is where you mean to work. The old segment closes, a new one
    // opens below for this window, and the badge and sidebar link follow. Starting it
    // again in the same window only puts the badge back.
    const here = currentSurface(), sid = currentSessionId();
    if (sameSurface({ surface: here, sid }, was)) { badge(t.id); out({ ok: true, ticket_id: t.id, already_here: true, segment: was }); process.exit(0); }
    finalizeSegment(t, was, "command"); saveTicket(t);
    logEvent({ ts: now(), type: "ticket.stop", ticket_id: t.id, data: { segment_id: was.id, reason: "moved", to: here } });
    if (isWezSurface(was.surface_id)) badgeAt(was.surface_id!, "--clear");
  }
  // One ticket per window. The window names itself: currentSurface marks this terminal's
  // title through its tty and asks Ghostty which surface carries the mark, so nothing is
  // inferred from focus, cwd or inherited ids (each of which put a ticket in the wrong
  // window at least once). Only a segment in this same surface gives up its ticket.
  const sid = currentSessionId();
  const term = currentTermId();
  const surface = currentSurface();
  for (const other of runningTickets()) {
    const s = runningSegment(other)!;
    if (sameSurface({ surface, sid }, s)) { finalizeSegment(other, s, "command"); saveTicket(other); logEvent({ ts: now(), type: "ticket.stop", ticket_id: other.id, data: { auto: true, reason: `start ${t.id}` } }); }
  }
  const g = gitInfo(cwd);
  const seg: Segment = {
    id: newId("s_"), started_at: now(), ended_at: null,
    session_id: sid, term_id: term, surface_id: surface, session_ref: sid ? findTranscript(sid) ?? newestTranscriptFor(cwd) : newestTranscriptFor(cwd),
    cwd, git_branch: g.branch, git_start_sha: g.sha, git_end_sha: null, commits: [], usage: null, stop_reason: null,
    no_transcript: isChildSession() || undefined,
    ...(opts.jira_key ? { jira_key: opts.jira_key } : null),
    ...(opts.jira_subtask ? { jira_subtask: opts.jira_subtask } : null),
  };
  t.segments.push(seg);
  addChange(t, { ts: seg.started_at, kind: "start", text: opts.inferred ? `picked up on ${g.branch ?? "?"} in ${path.basename(cwd)}` : `started on ${g.branch ?? "?"} in ${path.basename(cwd)}`, ref: `${seg.id}:start`, segment_id: seg.id });
  harvestRepo(t, null);
  saveTicket(t);
  logEvent({ ts: seg.started_at, type: "ticket.start", ticket_id: t.id, data: { segment_id: seg.id, cwd, session_id: sid, inferred: opts.inferred ?? null } });
  badge(t.id);
}

// Everything a terminal needs to pick a ticket back up, in one shape, so `bind` reads the
// same whether it just opened the segment or found one already running.
function brief(t: Ticket, why: string, confidence: string) {
  out({ ok: true, bound: t.id, title: t.title, confidence, why, loop_step: loopStep(t), context: t.context, star: t.star, where_we_are: t.where_we_are, waiting_on: t.waiting_on, open_flags: openFlags(t), prs: t.prs, recent_journal: t.journal.slice(-3), segment: runningSegment(t) });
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
  // ops bind — infer the ticket for this terminal and open a segment, silently.
  // Called by the SessionStart hook, so it must never fail loudly and never guess
  // when the evidence is thin: no binding is always better than the wrong one.
  bind(a) {
    const cwd = str(a.cwd) ?? process.cwd();
    // Resuming a terminal that is already bound is the common case (reopening a session in
    // a worktree that never stopped), so it gets the same brief as a fresh binding — the
    // whole point is to be handed the ticket's memory, not a bare id.
    const surface = currentSurface();
    const already = runningTickets().find((t) => {
      const s = runningSegment(t)!;
      return surface && s.surface_id ? s.surface_id === surface : s.cwd === cwd;
    });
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
  // ops whoami — what would bind in this directory, and why. Read-only.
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
    if (a._[0]) t = must(a._[0]);
    else {
      const sid = currentSessionId();
      t = runningTickets().find((x) => runningSegment(x)!.session_id === sid) ?? runningTickets()[0];
      if (!t) die("nothing is running");
    }
    const seg = runningSegment(t!) ?? die(`ticket ${t!.id} is not running`);
    finalizeSegment(t!, seg!, (str(a.reason) as Segment["stop_reason"]) ?? "command");
    saveTicket(t!);
    logEvent({ ts: seg!.ended_at!, type: "ticket.stop", ticket_id: t!.id, data: { segment_id: seg!.id, usage: seg!.usage } });
    badge("--clear");
    out({ ok: true, ticket_id: t!.id, segment: seg });
  },
  close(a) {
    const t = must(a._[0]);
    const seg = runningSegment(t);
    if (seg) finalizeSegment(t, seg, "close");
    t.status = "closed";
    t.closed_at = now();
    saveTicket(t);
    logEvent({ ts: t.closed_at, type: "ticket.close", ticket_id: t.id });
    if (seg) badge("--clear");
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
    if (a._[0] !== "whoami") die("usage: ops jira whoami");
    try { out({ ok: true, ...jiraMyself(), url: jiraConfig()?.url }); } catch (e) { die((e as Error).message); }
  },
  doctor() {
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
    if (!ok) process.exitCode = 1;
  },
};

const a = parse(process.argv.slice(2));
const cmd = a._.shift() ?? "list";
(cmds[cmd] ?? (() => die(`unknown command "${cmd}". commands: ${Object.keys(cmds).join(", ")}`)))(a);
