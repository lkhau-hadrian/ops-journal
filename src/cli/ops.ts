#!/usr/bin/env node
// ops — the terminal face of Ops Journal. Runs on plain Node ≥ 22.6 (type
// stripping), no build step. Skills call this; the app reads the same files.
import path from "node:path";
import fs from "node:fs";
import { execSync } from "node:child_process";
import {
  OPS_HOME, addArtifact, createProject, createTicket, findProject, getTicket, listProjects, listTickets,
  logEvent, newId, now, runningSegment, runningTickets, saveTicket, updateProject,
} from "../lib/store.ts";
import { commitsSince, currentSessionId, findTranscript, gitInfo, newestTranscriptFor, usageBetween } from "../lib/harvest.ts";
import type { JournalEntry, Segment, Ticket } from "../lib/types.ts";
import { addChange, harvestRepo, loopStep, openFlags, raiseFlag, resolveFlags } from "../lib/repo.ts";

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

function finalizeSegment(t: Ticket, seg: Segment, reason: Segment["stop_reason"]) {
  seg.ended_at = now();
  seg.stop_reason = reason;
  if (seg.cwd) {
    const g = gitInfo(seg.cwd);
    seg.git_end_sha = g.sha;
    seg.commits = commitsSince(seg.cwd, seg.started_at, seg.ended_at);
  }
  if (seg.session_ref && fs.existsSync(seg.session_ref)) seg.usage = usageBetween(seg.session_ref, seg.started_at, seg.ended_at);
  harvestRepo(t, seg);
  addChange(t, { ts: seg.ended_at, kind: reason === "close" ? "close" : "stop", text: `${reason === "close" ? "closed" : "stopped"} · ${seg.usage?.turns ?? 0} turns · ${seg.commits.length} commits`, ref: `${seg.id}:end`, segment_id: seg.id });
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
  start(a) {
    const t = must(a._[0]);
    if (t.status === "closed") die(`ticket ${t.id} is closed — use "ops reopen ${t.id}" first`);
    if (runningSegment(t)) die(`ticket ${t.id} already running (segment ${runningSegment(t)!.id})`);
    // one running ticket per session: stop any other ticket on this session
    const sid = currentSessionId();
    for (const other of runningTickets()) {
      const s = runningSegment(other)!;
      if (sid && s.session_id === sid) { finalizeSegment(other, s, "command"); saveTicket(other); logEvent({ ts: now(), type: "ticket.stop", ticket_id: other.id, data: { auto: true, reason: `start ${t.id}` } }); }
    }
    const cwd = process.cwd();
    const g = gitInfo(cwd);
    const seg: Segment = {
      id: newId("s_"), started_at: now(), ended_at: null,
      session_id: sid, session_ref: sid ? findTranscript(sid) ?? newestTranscriptFor(cwd) : newestTranscriptFor(cwd),
      cwd, git_branch: g.branch, git_start_sha: g.sha, git_end_sha: null, commits: [], usage: null, stop_reason: null,
    };
    t.segments.push(seg);
    addChange(t, { ts: seg.started_at, kind: "start", text: `started on ${g.branch ?? "?"} in ${path.basename(cwd)}`, ref: `${seg.id}:start`, segment_id: seg.id });
    harvestRepo(t, null);
    saveTicket(t);
    logEvent({ ts: seg.started_at, type: "ticket.start", ticket_id: t.id, data: { segment_id: seg.id, cwd, session_id: sid } });
    out({ ok: true, ticket_id: t.id, title: t.title, loop_step: loopStep(t), segment: seg, context: t.context, where_we_are: t.where_we_are, waiting_on: t.waiting_on, open_flags: openFlags(t), prs: t.prs, recent_journal: t.journal.slice(-3), recent_changelog: t.changelog.slice(-8) });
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
    // ops project create <name> [--repo path] | ops project agree <name> "<rule>" | ops project term <name> "<term>" "<definition>" | ops project show <name>
    const sub = a._[0];
    if (sub === "create") return out(createProject(a._[1] ?? die("name required"), { repo: str(a.repo), color: str(a.color) }));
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
      provenance: e.provenance ?? "model", usage_delta: e.usage_delta ?? null,
    };
    t.journal.push(entry);
    if (entry.waiting_on && !t.waiting_on.includes(entry.waiting_on)) t.waiting_on.push(entry.waiting_on);
    if (entry.watch_for) raiseFlag(t, entry.watch_for, entry.id);
    if (Array.isArray((e as { resolves?: string[] }).resolves)) resolveFlags(t, (e as { resolves: string[] }).resolves, entry.id);
    addChange(t, { ts: entry.ts, kind: "entry", text: entry.headline, ref: entry.id, segment_id: entry.segment_id });
    saveTicket(t);
    logEvent({ ts: entry.ts, type: "journal.append", ticket_id: t.id, data: { headline: entry.headline } });
    out({ ok: true, entry });
  },
  where(a) {
    const t = must(a._[0]);
    t.where_we_are = a._.slice(1).join(" ") || t.where_we_are; saveTicket(t); out({ ok: true });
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
  doctor() {
    // everything a fresh machine needs, checked in one place
    const has = (cmd: string) => { try { execSync(cmd, { stdio: "ignore" }); return true; } catch { return false; } };
    const [maj, min] = process.versions.node.split(".").map(Number);
    const rows: [string, boolean, string][] = [
      ["node ≥ 22.6", maj > 22 || (maj === 22 && min >= 6), process.versions.node],
      ["git", has("git --version"), ""],
      ["gh (GitHub CLI)", has("gh --version"), ""],
      ["gh auth", has("gh auth status"), "run: gh auth login"],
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
