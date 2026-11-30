// ops create|start|stop|close|list…: a ticket's basics, its story fields, projects and doctor.
import path from "node:path";
import fs from "node:fs";
import { execSync } from "node:child_process";
import { OPS_HOME, addArtifact, createProject, createTicket, findProject, getTicket, listProjects, listTickets, logEvent, newId, now, runningSegment, runningSegments, runningTickets, saveTicket, updateProject } from "../../lib/store.ts";
import { currentSessionId, gitInfo } from "../../lib/harvest.ts";
import { currentSurface, isWezSurface, sameSurface, wezPanes } from "../../lib/surface.ts";
import type { JournalEntry, Segment, Star, Ticket } from "../../lib/types.ts";
import { addChange, harvestRepo, loopStep, openFlags, raiseFlag, resolveFlags } from "../../lib/repo.ts";
import { pullAll } from "../../lib/ingest.ts";
import { jiraConfig } from "../../lib/jira.ts";
import { summarizeTicket } from "../../lib/summarize.ts";
import { applyMarks, hasMarks, markTexts, planMarks } from "../../lib/marks.ts";
import { expireIdle, expireVanished, finalizeSegment } from "../../lib/segment.ts";
import { IDLE_MINUTES, guessTickets, idleMinutes, inferTicket, ticketHome } from "../../lib/bind.ts";
import { APP_PORT } from "../../lib/app-release.ts";
import { homeIo, homeOf, remapPlan } from "../../lib/key-home.ts";
import { type Args, arr, str, out, die, must, badge, JIRA_KEY, resolveJira, openSegment, allRows } from "../shared.ts";

// Badge (or clear) another WezTerm window, by its pane's tty: the window a ticket moved away from.
function badgeAt(surface: string, arg: string) {
  const tty = wezPanes()?.find((p) => p.surface === surface)?.tty;
  if (tty) badge(arg, { ...process.env, OPS_BADGE_TTY: tty });
}

export const cmds = {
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
  // ops tickets remap [--dry] [--because "<his words>"] (gh#408): the one-time fix for tickets the old rule filed
  // under EntApps' project by their key's prefix. Each moves to its department's project (key-home.ts), each
  // move logged (events.jsonl and the ticket's changelog). --dry lists them and writes nothing. Lannon's word:
  // never from a seat; a lead carries his words in --because.
  tickets(a) {
    if (a._[0] !== "remap") die('usage: ops tickets remap [--dry] [--because "<his words>"]');
    const dry = a.dry === true;
    if (!dry && (process.env.OPS_SEAT || process.env.OPS_WORKER)) die("refused: a seat can't remap tickets; only Lannon, or a lead on his word (--because)");
    if (!dry && process.env.OPS_ROLE && !str(a.because)?.trim()) die(`refused: remapping tickets is Lannon's word: pass --because "<what he said>"`);
    const io = homeIo({ rows: allRows });
    const plan = remapPlan(listTickets(), listProjects(), (k) => homeOf(k, io));
    const rows = plan.move.map((m) => ({ ticket: m.id, key: m.key, from: m.from, to: m.to, via: m.via === "parent" ? `parent ${m.through.at(-1)}` : m.via, title: m.title.slice(0, 80) }));
    if (dry) return out({ ok: true, dry: true, move: rows, stay: plan.stay.map((x) => ({ ticket: x.id, key: x.key, dept: x.dept, why: x.why })) });
    const at = now(), because = str(a.because)?.trim() ?? null;
    for (const m of plan.move) {
      const t = getTicket(m.id)!, to = findProject(m.to)!;
      t.project_id = to.id;
      addChange(t, { ts: at, kind: "move", text: `moved from ${m.from} to ${m.to}: ${m.key}'s department (${m.via === "parent" ? `through its parent ${m.through.at(-1)}` : m.via === "board" ? "its board row" : m.via}), not its key's prefix (gh#408)`, ref: `remap:${m.from}:${m.to}` });
      saveTicket(t);
      logEvent({ ts: at, type: "ticket.move", ticket_id: t.id, project_id: to.id, data: { remap: "gh#408", key: m.key, from: m.from, to: m.to, via: m.via, through: m.through, because } });
    }
    out({ ok: true, moved: rows, stay: plan.stay.map((x) => ({ ticket: x.id, key: x.key, dept: x.dept, why: x.why })) });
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
} satisfies Record<string, (a: Args) => void>;
