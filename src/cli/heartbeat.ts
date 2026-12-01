// Heartbeat — the journal writer. Writes for Lannon, scanning, not for an auditor. On a cadence, for every running ticket:
// harvest what happened since the last beat (transcript, git, gh), refresh the
// live token count, and if anything happened, ask Claude (headless, on the
// user's own plan) for one field-journal entry + a refreshed where-we-are.
import fs from "node:fs";
import { getTicket, listProjects, listTickets, logEvent, newId, now, runningTickets, saveTicket, updateProject } from "../lib/store.ts";
import { commitsSince, diffStat, emptyUsage, findTranscript, transcriptDigest, transcriptTurns, usageBetween } from "../lib/harvest.ts";
import { changeSummary, collectTouched } from "../lib/changes.ts";
import type { JournalEntry, Ticket, Usage } from "../lib/types.ts";
import { addChange, harvestRepo, loopStep, openFlags, raiseFlag, resolveFlags } from "../lib/repo.ts";
import { pullAll } from "../lib/ingest.ts";
import { askClaude, extractJson } from "../lib/claude.ts";
import { summarizeSegment } from "../lib/summarize.ts";
import { markTicket } from "../lib/marks.ts";
import { savePastedImages } from "../lib/attachments.ts";
import { IDLE_MINUTES } from "../lib/bind.ts";
import { expireIdle, expireVanished, reopenIdleClosed } from "../lib/segment.ts";
import { beatAllCrews } from "../lib/crew-beat.ts";
import { refreshBoards, snappedToday, snapshotDocs, tagThursday, type BoardTicket } from "../lib/docs.ts";
import { livePeers, peersText } from "../lib/peers.ts";
import { keepFromBoard, readRoadmapFile, roadmapKeys } from "../lib/roadmap-store.ts";
import { beatWriteups, cacheReaders, type CachedPrs } from "../lib/writeup-beat.ts";
import { DEPTS as CHAIN_DEPTS, beatChain, chainWindows, liveTaskLeads, tellWindow } from "../lib/chain-beat.ts";
import { nameWindows, windowScreens } from "../lib/windows.ts";
import { flagUnsent, openUnsent, refreshUnsent } from "../lib/unsent.ts";
import { refreshChoices } from "../lib/choice.ts";
import { refreshPermissions } from "../lib/permission.ts";
import { choiceStops, fileDefects, ghFileIo, noteStops, permissionStops, type Defect } from "../lib/defects.ts";
import { settleUndelivered } from "../lib/undelivered.ts";
import { post as postInbox, ringAll, seatOf as inboxSeat } from "../lib/inbox.ts";
import { blueprintNews } from "../lib/blueprint-read.ts";
import { reviveBeat } from "../lib/revive-beat.ts";
import { beatFloors, type EpicKickoff, type FloorWord } from "../lib/kickoff-epic.ts";
import { readFloorWords } from "../lib/hot-parts.ts";
import { beatJumpsLive } from "./jumps.ts";
import { sleptFrom } from "../lib/revive.ts";
import { openSurfaces, typeIntoPane } from "../lib/surface.ts";
import { beatRequests } from "../lib/requests.ts";
import { directorChildren, listReports, rollup, type Level } from "../lib/chain.ts";
import { hiddenBranches } from "../lib/branches.ts";
import { saveBoardCache } from "../lib/board-cache.ts";
import { beatCodeRabbit, ghGet } from "../lib/coderabbit.ts";
import { beatMerges, liveMergeIo } from "../lib/merge-watch.ts";
import { appPrs, outsideLines } from "../lib/outside-read.ts";
import { beatPmTells } from "../lib/pm-tell.ts";
import { execFileSync } from "node:child_process";
import path from "node:path";

const args = process.argv.slice(2);
const once = args.includes("--once");
const dry = args.includes("--dry");
const interval = Number(args[args.indexOf("--interval") + 1] || 600);
const only = args.includes("--ticket") ? args[args.indexOf("--ticket") + 1] : null;

function usageDelta(total: Usage, prev: Usage | null): Partial<Usage> {
  if (!prev) return total;
  return {
    input_tokens: total.input_tokens - prev.input_tokens, output_tokens: total.output_tokens - prev.output_tokens,
    cache_creation_input_tokens: total.cache_creation_input_tokens - prev.cache_creation_input_tokens,
    cache_read_input_tokens: total.cache_read_input_tokens - prev.cache_read_input_tokens, turns: total.turns - prev.turns,
  };
}

/** A scan's defects, in the beat's log. */
function logDefects(r: { opened: Defect[]; ended: Defect[] }) {
  for (const d of r.opened) console.log(`[defect] ${d.kind}: ${d.title} stopped on ${d.command ?? "a tool"}`);
  for (const d of r.ended) console.log(`[defect] ${d.kind} cleared after ${Math.round((d.waited_ms ?? 0) / 60_000)} min: ${d.title}`);
}

// Anything flat on the ticket (a story the skill forgot to mark, a where-we-are the model returned plain) gets its marks now.
function markFlat(t: Ticket) {
  try { const m = markTicket(t); if (m.length) console.log(`[${t.id}] marked ${m.join(", ")}`); } catch (e) { console.error(`[${t.id}] marks failed:`, e); }
}

// One beat per live session: a ticket with two windows open gets a journal line for each,
// each covering only its own conversation since its own last entry.
function beatAll(t: Ticket) {
  for (const seg of t.segments.filter((s) => s.ended_at === null)) {
    try { beat(getTicket(t.id)!, seg.id); } catch (e) { console.error(`[${t.id}/${seg.id}] beat failed:`, e); }
  }
}

function beat(t: Ticket, segId: string) {
  const seg = t.segments.find((s) => s.id === segId && s.ended_at === null);
  if (!seg) return;
  // Bound before Claude wrote its transcript (every window opened from the app): find it now.
  if (!seg.session_ref && seg.session_id) { const ref = findTranscript(seg.session_id); if (ref) { seg.session_ref = ref; saveTicket(t); } }
  const lastMine = t.journal.filter((e) => e.segment_id === seg.id).map((e) => e.ts).sort().at(-1) ?? null;
  // 0. pasted screenshots → artifacts (idempotent), then bubble previews for any long turn that has none yet
  try { savePastedImages(t, seg); } catch (e) { console.error(`[${t.id}] images failed:`, e); }
  try { const n = summarizeSegment(seg, { max: 48 }); if (n) console.log(`[${t.id}] ${n} previews`); } catch (e) { console.error(`[${t.id}] summarize failed:`, e); }
  markFlat(t); // a story the skill left flat gets its marks even on a quiet beat
  const from = lastMine && lastMine > seg.started_at ? lastMine : seg.started_at;
  const to = now();
  const prevUsage = seg.usage;
  // 1. refresh live usage on the running segment
  if (seg.session_ref && fs.existsSync(seg.session_ref)) seg.usage = usageBetween(seg.session_ref, seg.started_at, null);
  // 2. gather the delta
  const prevEnd = t.segments.filter((s) => s.ended_at && s.ended_at <= seg.started_at).map((s) => s.ended_at!).sort().at(-1) ?? null;
  const digest = seg.session_ref && fs.existsSync(seg.session_ref) ? transcriptDigest(seg.session_ref, from, to, 12000, prevEnd) : "";
  const commits = seg.cwd ? commitsSince(seg.cwd, from, to) : [];
  const changesBefore = t.changelog.length;
  harvestRepo(t, seg); // commits, PRs, CI → changelog (facts only)
  const newChanges = t.changelog.slice(changesBefore).filter((c) => c.kind !== "entry");
  const stat = seg.cwd ? diffStat(seg.cwd, seg.git_start_sha, null) : "";
  // files the terminal touched this window (transcript facts) and what git says changed in them
  const touched = seg.session_ref && fs.existsSync(seg.session_ref)
    ? [...new Set(transcriptTurns(seg.session_ref, from, to, prevEnd).flatMap((x) => collectTouched(x.tools, seg.cwd, { existing: true }).map((f) => f.path)))]
    : [];
  const changes = seg.cwd && touched.length ? changeSummary(seg.cwd, touched, seg.git_start_sha, null) : "";
  const prs = t.prs.map((p) => `#${p.number} ${p.state}${p.ci ? " ci:" + p.ci : ""} "${p.title}" (${p.branch})`).join("; ") || "none";
  const delta = usageDelta(seg.usage ?? emptyUsage(), prevUsage);
  t.last_heartbeat_at = to;
  if (!digest.trim() && commits.length === 0 && newChanges.length === 0 && touched.length === 0) { saveTicket(t); console.log(`[${t.id}] quiet`); return; }
  const flags = openFlags(t);
  const project = t.project_id ? listProjects().find((p) => p.id === t.project_id) : undefined;

  const recent = t.journal.slice(-3).map((e) => `- ${e.ts.slice(0, 16)} ${e.headline}${e.watch_for ? " (watch: " + e.watch_for + ")" : ""}${e.waiting_on ? " (waiting: " + e.waiting_on + ")" : ""}`).join("\n");
  const prompt = `You write a short journal for Lannon, who did this work and is now scanning to remember where things stand. One reader, in a hurry, switching between terminals. Write the way a good colleague would text him: plain words, his words where the digest has them, no analysis of his process, no counts of turns or tokens, no observations about the assistant or about how the window went. If nothing worth remembering happened, return {"empty":true} and nothing else; an entry that says "nothing happened" is worse than no entry.

PROJECT: ${project?.name ?? "(none)"}
Working agreements (if this window broke one, name it in agreement_broken; otherwise ignore them):
${project?.agreements.map((r, i) => `A${i + 1}: ${r}`).join("\n") || "(none)"}
Glossary so far: ${project?.glossary.map((g) => g.term).join(", ") || "(none)"}

TICKET ${t.id}: ${t.title}
Situation: ${t.context.situation || "(none)"}
Where we are (previous): ${t.where_we_are || "(none yet)"}
Loop step (derived from git/gh): ${loopStep(t)}
Open waiting-on items: ${t.waiting_on.join("; ") || "(none)"}
Open flags (earlier "watch for" items, still unresolved):
${flags.map((f) => `${f.id}: ${f.text}`).join("\n") || "(none)"}
Recent entries:
${recent || "(none)"}

WINDOW ${from} → ${to}, branch ${seg.git_branch ?? "?"}, cwd ${seg.cwd ?? "?"}
Commits in window: ${commits.map((c) => `${c.sha} ${c.subject}`).join("; ") || "none"}
Diff since segment start: ${stat || "none"}
PRs on this ticket's branches: ${prs}
Repo events this window (facts): ${newChanges.map((c) => `${c.kind} ${c.text}`).join("; ") || "none"}

FILES TOUCHED THIS WINDOW (from the transcript) with git's view of each since segment start:
${changes || "none"}

TRANSCRIPT DIGEST (user prompts, assistant text, tool names; no tool output):
${digest || "(no conversation in window)"}

Write ONE journal entry for this window as strict JSON, no prose around it. Most windows have nothing to watch for and nothing to wait on; say null rather than restate. Never repeat an open flag or waiting-on item in different words.
{"headline":"ONE plain sentence, what happened, no semicolons, no ids, no numbers unless Lannon would say them out loud. Wrap the one phrase that matters most in **double asterisks**","body":"2 to 4 short sentences at most: only facts he might have forgotten (who said what, what was decided, which PR or ticket). Never describe the session, the assistant, turns, tokens or effort. Empty string if the headline says it all","loop_step":"ticket|branch|work|commit|PR|review|merge","lessons":["usually empty. ONE item only if it would genuinely change how Lannon works next time, on any project. Never a restatement of what happened"],"watch_for":"usually null. ONE sentence under 120 characters only if something concrete will bite in the next day AND no open flag already says it","waiting_on":"null unless one specific person must do one specific thing before this can move; then ONE imperative sentence naming that person, under 120 characters. Replaces the previous item, so restate it if it still holds","resolved":"null. Flag bookkeeping goes in resolves, not prose","resolves":["flag ids from the open list that this window actually closed, e.g. F1"],"agreement_broken":"A<n> if this window broke a working agreement, else null","new_terms":[{"term":"a project-specific word or id a newcomer would not know, only if it appeared this window and is not in the glossary","def":"one plain sentence"}],"code_notes":[{"path":"<one of the FILES TOUCHED, exactly as listed>","why":"one plain sentence for someone who did not write it: what this file now does differently and why it matters"}],"where_we_are":"2 to 4 sentences, present tense, replacing the previous: what is done, what is next, who or what it is blocked on. Wrap the two or three phrases that carry the meaning in **double asterisks** (the verb and the outcome, e.g. **all green**, **blocked on Sean**, **not yet started**), never a whole sentence"}

code_notes: one per touched file, every file listed, in the order listed. If a file is listed as unchanged, say what the terminal did to it and that git sees no net change.

Test before you answer: read the headline and waiting_on aloud. If they would not make sense texted to Lannon with no other context, rewrite them.`;

  if (dry) { console.log(prompt); saveTicket(t); return; }
  const raw = askClaude(prompt);
  const j = raw ? extractJson(raw) : null;
  if (!j) { console.error(`[${t.id}] no usable entry`); saveTicket(t); return; }
  // The model may decline to write. Idle windows used to produce a stamp every ten minutes; now they produce nothing.
  if (j.empty === true || !String(j.headline ?? "").trim()) { saveTicket(t); console.log(`[${t.id}] nothing to record`); return; }
  const entry: JournalEntry = {
    id: newId("j_"), ts: to, segment_id: seg.id, headline: String(j.headline ?? "(untitled)"), body: String(j.body ?? ""),
    loop_step: (j.loop_step as string) ?? null, lessons: Array.isArray(j.lessons) ? (j.lessons as string[]) : [],
    watch_for: typeof j.watch_for === "string" && j.watch_for.trim() ? j.watch_for.trim().slice(0, 240) : null,
    waiting_on: typeof j.waiting_on === "string" && j.waiting_on.trim() ? j.waiting_on.trim().slice(0, 160) : null,
    resolved: (j.resolved as string) || null,
    provenance: "model", usage_delta: delta,
    files_touched: touched.length ? touched : undefined,
  };
  if (Array.isArray(j.code_notes) && seg.cwd) {
    const counts = new Map(changes.split("\n").map((l) => { const m = l.match(/^(\S+) \((\w+), \+(\d+)\/-(\d+)\)/); return m ? [m[1], { added: Number(m[3]), removed: Number(m[4]) }] as const : ["", { added: 0, removed: 0 }] as const; }));
    entry.code_notes = (j.code_notes as { path?: string; why?: string }[])
      .filter((n) => n.path && n.why && touched.includes(n.path))
      .map((n) => ({ path: n.path!, why: String(n.why).slice(0, 400), ...(counts.get(n.path!) ?? { added: 0, removed: 0 }) }));
  }
  t.journal.push(entry);
  // "waiting on" is the ONE thing only the user can do. A new one replaces the old; it never piles up.
  if (entry.waiting_on) t.waiting_on = [entry.waiting_on.slice(0, 160)];
  if (entry.watch_for) raiseFlag(t, entry.watch_for, entry.id);
  if (Array.isArray(j.resolves)) resolveFlags(t, (j.resolves as string[]).map(String), entry.id);
  addChange(t, { ts: entry.ts, kind: "entry", text: entry.headline, ref: entry.id, segment_id: seg.id });
  if (typeof j.agreement_broken === "string" && /^A\d+$/.test(j.agreement_broken) && project) {
    const rule = project.agreements[Number(j.agreement_broken.slice(1)) - 1];
    if (rule && !entry.watch_for) { entry.watch_for = `Broke agreement ${j.agreement_broken}: ${rule}`; raiseFlag(t, entry.watch_for, entry.id); }
  }
  if (project && Array.isArray(j.new_terms)) {
    const terms = (j.new_terms as { term?: string; def?: string }[]).filter((x) => x.term && x.def).slice(0, 3);
    if (terms.length) updateProject(project.id, (p) => { for (const x of terms) if (!p.glossary.some((g) => g.term.toLowerCase() === x.term!.toLowerCase())) p.glossary.push({ term: x.term!, def: x.def!, added_by: "model" }); });
  }
  if (typeof j.where_we_are === "string" && j.where_we_are.trim()) t.where_we_are = j.where_we_are.trim();
  markFlat(t);
  saveTicket(t);
  logEvent({ ts: to, type: "journal.append", ticket_id: t.id, data: { headline: entry.headline, heartbeat: true } });
  console.log(`[${t.id}] ${entry.headline}`);
}

const namedWindows = new Map<string, string>(); // surface → the seat name it was last given

async function tick() {
  // Ingestion first: new GitHub issues assigned to me become tickets before the beat.
  try { for (const r of pullAll()) if (r.created.length) console.log(`[pull] ${r.project}: +${r.created.join(", ")}`); } catch (e) { console.error("pull failed:", e); }
  // Then retire whatever went quiet, dated to its last real activity, so a forgotten
  // stop never bills a night or a weekend to the ticket.
  try {
    // A segment idle expiry closed while its tmux session stayed open gets a new one from its next turn (gh#194); a no-op once repaired.
    for (const r of reopenIdleClosed(listTickets())) console.log(`[${r.ticket_id}] ${r.resumed_from} was idle closed at ${r.closed_at.slice(0, 16)} with its window open → ${r.segment_id} from ${r.started_at.slice(0, 16)}`);
    for (const c of expireVanished(runningTickets())) {
      console.log(`[${c.ticket_id}] window closed → segment closed at ${c.ended_at.slice(0, 16)}`);
    }
    for (const c of expireIdle(runningTickets(), IDLE_MINUTES)) {
      console.log(`[${c.ticket_id}] idle ${c.idle_minutes}m → segment closed at ${c.ended_at.slice(0, 16)}`);
    }
  } catch (e) { console.error("idle expiry failed:", e); }
  // Every agent window wears its seat's name (VP, Legal director, ENTAPPS-99 manager,
  // Agent 3 · on ENTAPPS-143), so the windows on screen can be told apart.
  // Every seat's pane, read once for every scan (gh#412): text sitting unsent in its input box (an
  // inbox line each, and its task lead told once after two minutes, never sent), and a choice menu
  // it's stopped at (a Needs you row with its options: choice.ts), and a permission prompt it's
  // stopped at (a Needs you row naming the command: permission.ts, gh#417).
  let screens: ReturnType<typeof windowScreens> = [];
  try { screens = windowScreens(); } catch (e) { console.error("window read failed:", e); }
  try {
    const u = openUnsent(refreshUnsent(screens));
    if (u.length) console.log(`[unsent] ${u.length}: ${u.map((x) => x.title).join(", ")}`);
    for (const f of flagUnsent((key, text, msgKey) => { const lead = inboxSeat({ role: "manager", key }); if (!lead) return false; postInbox(lead, { kind: "unsent", key: msgKey, text }); return true; })) console.log(`[unsent] ${f.key} task lead told: ${f.title}`);
  } catch (e) { console.error("unsent scan failed:", e); }
  // Each one that isn't a real decision is a defect too (gh#461): opened once, ended when its pane moves on.
  try { const c = refreshChoices(screens); if (c.length) console.log(`[choice] ${c.length} waiting on Lannon: ${c.map((x) => x.title).join(", ")}`); logDefects(noteStops("choice", choiceStops(c))); } catch (e) { console.error("choice scan failed:", e); }
  try { const p = refreshPermissions(screens); if (p.length) console.log(`[permission] ${p.length} waiting on Lannon: ${p.map((x) => x.title).join(", ")}`); logDefects(noteStops("permission", permissionStops(p))); } catch (e) { console.error("permission scan failed:", e); }
  // Receipts for messages that arrived after all (queued mid-turn, or read before the box cleared).
  try { const n = settleUndelivered(); if (n) console.log(`[delivery] ${n} arrived after all`); } catch (e) { console.error("delivery settle failed:", e); }
  try { const n = nameWindows(undefined, namedWindows); if (n.length) console.log(`[windows] named ${n.length}`); } catch (e) { console.error("window naming failed:", e); }
  // The crew: each working agent reports a line, and each ticket's live manager hears it.
  try {
    for (const b of beatAllCrews()) {
      for (const l of b.lines) console.log(`[crew ${b.key}] ${l}`);
      if (b.told) console.log(`[crew ${b.key}] manager told`);
      if (b.closed.length) console.log(`[crew ${b.key}] closed windows: ${b.closed.join(", ")}`);
      if (b.loop?.merged.length) console.log(`[loop ${b.key}] merged: ${b.loop.merged.join(", ")}${b.loop.started.length ? ` · started: ${b.loop.started.join(", ")}` : ""}`);
    }
  } catch (e) { console.error("crew beat failed:", e); }
  // Each learned CodeRabbit checklist (gh#398): one GET a repo, and a relearn after a merge.
  try { for (const l of await beatCodeRabbit(ghGet)) console.log(`[coderabbit] ${l}`); } catch (e) { console.error("coderabbit beat failed:", e); }
  // The defects (gh#461): each root on one GitHub issue, every new stop counted onto it.
  try { for (const f of fileDefects(ghFileIo())) console.log(`[defect] ${f.count} ${f.created ? "filed as" : "counted onto"} gh#${f.issue}: ${f.sig}`); } catch (e) { console.error("defect filing failed:", e); }
  // After any merge on a project repo, whoever merged (gh#416): Build & Push, the pods on its digest, a prepared Done, the PM's line.
  try { for (const l of await beatMerges(liveMergeIo())) console.log(`[merges] ${l}`); } catch (e) { console.error("merge beat failed:", e); }
  // The reporting chain: managers → directors → the VP, each on its cadence.
  try {
    // Each department's board, once a tick: its tickets (epics are projects, not tickets) and
    // the epic each belongs to, which says which project manager a ticket reports through.
    const boards = new Map<string, { key: string; epic: string }[]>();
    const rowsOf = new Map<string, BoardTicket[]>(); // the same read, whole, for the running docs below
    const boardOf = (dept: string) => {
      if (!boards.has(dept)) {
        try {
          const raw = execFileSync("curl", ["-sS", "-m", "60", `http://localhost:3010/api/pm/${dept}/board`], { encoding: "utf8" });
          const b = JSON.parse(raw) as { tasks: BoardTicket[]; epics?: BoardTicket[] };
          rowsOf.set(dept, [...b.tasks, ...(b.epics ?? []).filter((e) => !b.tasks.some((t) => t.key === e.key))]);
          boards.set(dept, b.tasks.filter((t) => !t.isEpic).map((t) => ({ key: t.key, epic: t.epic ?? "" })));
          try { saveBoardCache(dept, rowsOf.get(dept)!, { from: "http://localhost:3010", every: interval }); } catch (e) { console.error(`[board] ${dept}: cache not written:`, e); } // ops reads it (gh#320)
        } catch { boards.set(dept, []); }
      }
      return boards.get(dept)!;
    };
    // The departments on the board this tick: the listed ones, and any a title tag names.
    let depts = CHAIN_DEPTS;
    try {
      const raw = execFileSync("curl", ["-sS", "-m", "60", "http://localhost:3010/api/pm/departments"], { encoding: "utf8" });
      const ds = (JSON.parse(raw) as { departments: { id: string }[] }).departments.map((d) => d.id);
      if (ds.length) depts = ds;
    } catch { /* the app is down: the listed ones */ }
    const deptKeys = (dept: string) => boardOf(dept).map((t) => t.key);
    const epicOf = (key: string) => { for (const d of depts) { const t = boardOf(d).find((x) => x.key === key); if (t) return t.epic || null; } return null; };
    const windows = chainWindows();
    const ops = path.join(import.meta.dirname, "../../bin/ops");
    const hidden = hiddenBranches();
    const peers = (epic: string) => { const x = livePeers(path.join(import.meta.dirname, "..", "..")); return peersText(x.plans, x.holds, x.waits, epic).join("\n"); };
    // Built outside the floor (gh#399): the app's PR list as it is, read once a tick, for a director's or the VP's roll-up.
    const floorPrs = appPrs("http://localhost:3010");
    const outside = (level: "director" | "vp", scope: string) => !floorPrs ? [] : outsideLines(level === "vp" ? depts.filter((d) => !hidden.includes(d)).flatMap(deptKeys) : deptKeys(scope), floorPrs);
    const c = beatChain({ deptKeys, epicOf, depts, window: windows, tell: tellWindow, asked: chainAsked, hidden, peers, outside, leads: liveTaskLeads() }, ops);
    if (c.asked.length) console.log(`[chain] asked for reports: ${c.asked.join(", ")}`);
    if (c.nudged.length) console.log(`[chain] stale, nudged: ${c.nudged.join(", ")}`);
    if (c.rolled.length) console.log(`[chain] rolled up: ${c.rolled.join(", ")}`);
    // Lannon's requests ("VP, where are we?"): each one steps down and back up the chain.
    const roll = (level: Exclude<Level, "manager">, scope: string) => level === "vp" ? rollup("vp", "all", listReports("director").filter((r) => !hidden.includes(r.scope)))
      : level === "pm" ? rollup("pm", scope, listReports("manager").filter((m) => epicOf(m.scope) === scope))
      : rollup("director", scope, directorChildren(listReports("manager").filter((m) => deptKeys(scope).includes(m.scope)), listReports("pm"), epicOf, (e) => !!windows("pm", e)));
    for (const q of beatRequests({ window: windows, tell: tellWindow, ops }, roll)) {
      if (q.asked.length) console.log(`[request ${q.id}] asked: ${q.asked.join(", ")}`);
      if (q.answered.length) console.log(`[request ${q.id}] answered: ${q.answered.join(", ")}`);
      if (q.done) console.log(`[request ${q.id}] done`);
    }
    // The tell, flagged (gh#399): a PM seat that sends Agent-tool builders or writes code itself, to its director's inbox once a day.
    try {
      const pms = [...new Map(listTickets().flatMap((t) => t.segments).filter((g) => g.role === "pm" && g.chain_scope && g.session_ref).map((g) => [g.session_ref!, { epic: g.chain_scope!, ref: g.session_ref! }])).values()];
      const deptOfEpic = (epic: string) => /^gh#\d+$/i.test(epic) ? "mc" : depts.find((d) => { boardOf(d); return (rowsOf.get(d) ?? []).some((t) => t.key === epic) || boardOf(d).some((t) => t.epic === epic); }) ?? null;
      for (const l of beatPmTells({ pms, deptOf: deptOfEpic, post: (seat, m) => { postInbox(seat, m); return true; } })) console.log(`[pm-tell] ${l}`);
    } catch (e) { console.error("pm tell beat failed:", e); }
    // The running docs keep Jira's facts current from the boards read above (#133): a doc is written only when a fact changed.
    try {
      for (const d of depts) { boardOf(d); const changed = refreshBoards(d, rowsOf.get(d) ?? []); if (changed.length) console.log(`[docs] board facts: ${changed.join(", ")}`); }
    } catch (e) { console.error("docs board refresh failed:", e); }
    // The PM's Workshop keeps each epic's done tickets past the board's 90 days (gh#195 §6.1): written only when one turns done or reopens.
    try {
      for (const epic of roadmapKeys()) {
        const dept = readRoadmapFile(epic)?.dept;
        if (!dept || dept === "mc") continue; // a gh#N epic: GitHub keeps its closed issues, and ops roadmap keeps them as it reads (gh#317)
        boardOf(dept);
        const rows = (rowsOf.get(dept) ?? []).filter((t) => t.epic === epic && !t.isEpic) as unknown as Parameters<typeof keepFromBoard>[1];
        if (rows.length && keepFromBoard(epic, rows, new Date().toISOString())) console.log(`[roadmap] ${epic}: done tickets kept`);
      }
    } catch (e) { console.error("roadmap keep failed:", e); }
    // Every living write-up keeps itself current (gh#300): its facts from the boards above and the app's PR list as it already is, no gh call of its own.
    try {
      let prs: CachedPrs | null = null;
      try { prs = JSON.parse(execFileSync("curl", ["-sS", "-m", "30", "http://localhost:3010/api/prs?cached=1"], { encoding: "utf8", maxBuffer: 64 << 20 })) as CachedPrs; } catch { /* the app is down: PR facts keep what they had */ }
      const lines = await beatWriteups(await cacheReaders(depts, rowsOf, prs), { answered: (d) => !depts.includes(d) || rowsOf.has(d) });
      for (const l of lines) if (l.did === "made" || l.did === "refreshed" || l.did === "skipped") console.log(`[writeup] ${l.dept}/${l.doc} ${l.subject}: ${l.did}${l.version ? ` v${l.version}` : ""}${l.parts?.length ? ` (${l.parts.join(", ")})` : ""}${l.why ? ` · ${l.why}` : ""}`);
    } catch (e) { console.error("write-up refresh failed:", e); }
  } catch (e) { console.error("chain beat failed:", e); }
  // Jumps (gh#422): one that merged frees what waited on it before the floor runs, so the next starts this beat.
  try { for (const l of beatJumpsLive()) console.log(`[jump] ${l}`); } catch (e) { console.error("jump beat failed:", e); }
  // The floor (gh#397): each epic Lannon kicked off is run again on his kept word, after the boards above are cached, so a
  // project's next ticket starts once the one before it merges. ops kickoff --epic <EPIC> --stop ends it.
  try {
    const ops = path.join(import.meta.dirname, "../../bin/ops");
    const run = async (w: FloorWord) => JSON.parse(execFileSync(ops, ["kickoff", "--epic", w.epic, "--because", w.because, "--by", w.by, "--beat"], { encoding: "utf8", timeout: 300_000, maxBuffer: 16 << 20, stdio: ["ignore", "pipe", "pipe"] })) as EpicKickoff;
    for (const l of await beatFloors(readFloorWords(), run)) console.log(`[floor] ${l}`);
  } catch (e) { console.error("floor beat failed:", e); }
  // The blueprint (gh#261): when main has moved past its version, the Mission Control Director hears it once per commit.
  try {
    const repo = path.join(import.meta.dirname, "..", "..");
    execFileSync("git", ["-C", repo, "fetch", "--quiet", "origin", "main"], { timeout: 30_000, stdio: "ignore" });
    const n = blueprintNews(repo);
    if (n && postInbox("director.mc", { kind: "blueprint", key: `blueprint:${n.sha}`, text: n.line }).fresh) console.log(`[blueprint] ${n.line}`);
  } catch (e) { console.error("blueprint news failed:", e); }
  // Once a day, a copy of the whole docs folder, the newest 14 kept (#137).
  // After Thursday's triage, each write-up's version as of then is tagged by name (gh#229): last week one click away.
  try { for (const t of tagThursday()) console.log(`[docs] ${t.tag}: ${t.doc}#s=${t.section} v${t.n}`); } catch (e) { console.error("thursday tags failed:", e); }
  try { if (!snappedToday()) { const sn = snapshotDocs(); console.log(`[docs] snapshot: ${sn.files} files → ${sn.path}${sn.dropped.length ? ` (dropped ${sn.dropped.join(", ")})` : ""}`); } } catch (e) { console.error("docs snapshot failed:", e); }
  // Every live seat that can't reach the model, or was woken and never answered (revive.ts, gh#114):
  // a carry-on typed, or Lannon told. Before the doorbells, so the ones rung below are judged next beat.
  revive();
  // Last: every seat with unread inbox files hears its one-line doorbell (inbox.ts), once when
  // they arrive and again while they sit unread.
  try {
    for (const r of ringAll(typeIntoPane, openSurfaces())) if (r.result !== "waiting") console.log(`[inbox] ${r.seat}: ${r.result}`);
  } catch (e) { console.error("inbox doorbells failed:", e); }
  const list = runningTickets().filter((t) => !only || t.id === only);
  if (list.length === 0) console.log("heartbeat: nothing running");
  for (const t of list) { try { beatAll(getTicket(t.id)!); } catch (e) { console.error(`[${t.id}] beat failed:`, e); } }
}

// The machine slept (gh#199): this process's clock stood still while the wall clock ran on, and the
// beat's own timer waits out the rest of its interval after waking. A look every minute sees the
// jump, and the first one after it checks every live seat then, not at the next beat.
let clock = { wall: Date.now(), mono: performance.now() };
function revive() {
  const n = { wall: Date.now(), mono: performance.now() };
  const woke = sleptFrom(clock, n);
  clock = n;
  try { for (const l of reviveBeat(openSurfaces(), now(), woke)) console.log(`[revive] ${l}`); } catch (e) { console.error("revive check failed:", e); }
}

const chainAsked = new Map<string, string>();
let ticking = false; // a beat still reading when the next is due: the next one waits for the one after
const beatOnce = async () => { if (ticking) return; ticking = true; try { await tick(); } catch (e) { console.error("beat failed:", e); } finally { ticking = false; } };
void beatOnce();
if (!once) {
  console.log(`heartbeat: every ${interval}s`);
  setInterval(beatOnce, interval * 1000);
  setInterval(() => { if (sleptFrom(clock, { wall: Date.now(), mono: performance.now() })) revive(); }, 60_000);
}
