// Heartbeat — the outside reader. On a cadence, for every running ticket:
// harvest what happened since the last beat (transcript, git, gh), refresh the
// live token count, and if anything happened, ask Claude (headless, on the
// user's own plan) for one field-journal entry + a refreshed where-we-are.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { getTicket, listProjects, logEvent, newId, now, runningTickets, saveTicket, updateProject } from "../lib/store.ts";
import { commitsSince, diffStat, emptyUsage, transcriptDigest, usageBetween } from "../lib/harvest.ts";
import type { JournalEntry, Ticket, Usage } from "../lib/types.ts";
import { addChange, harvestRepo, loopStep, openFlags, raiseFlag, resolveFlags } from "../lib/repo.ts";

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

function askClaude(prompt: string): string | null {
  const env = { ...process.env };
  delete env.CLAUDECODE; delete env.CLAUDE_CODE_SESSION_ID; // allow running from inside a session
  const r = spawnSync("claude", ["-p", prompt, "--output-format", "text"], { env, encoding: "utf8", timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
  if (r.status !== 0) { console.error("heartbeat: claude failed:", (r.stderr || "").slice(0, 400)); return null; }
  return r.stdout;
}

function extractJson(s: string): Record<string, unknown> | null {
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

function beat(t: Ticket) {
  const seg = t.segments.find((s) => s.ended_at === null)!;
  const from = t.last_heartbeat_at && t.last_heartbeat_at > seg.started_at ? t.last_heartbeat_at : seg.started_at;
  const to = now();
  const prevUsage = seg.usage;
  // 1. refresh live usage on the running segment
  if (seg.session_ref && fs.existsSync(seg.session_ref)) seg.usage = usageBetween(seg.session_ref, seg.started_at, null);
  // 2. gather the delta
  const digest = seg.session_ref && fs.existsSync(seg.session_ref) ? transcriptDigest(seg.session_ref, from, to) : "";
  const commits = seg.cwd ? commitsSince(seg.cwd, from, to) : [];
  const changesBefore = t.changelog.length;
  harvestRepo(t, seg); // commits, PRs, CI → changelog (facts only)
  const newChanges = t.changelog.slice(changesBefore).filter((c) => c.kind !== "entry");
  const stat = seg.cwd ? diffStat(seg.cwd, seg.git_start_sha, null) : "";
  const prs = t.prs.map((p) => `#${p.number} ${p.state}${p.ci ? " ci:" + p.ci : ""} "${p.title}" (${p.branch})`).join("; ") || "none";
  const delta = usageDelta(seg.usage ?? emptyUsage(), prevUsage);
  t.last_heartbeat_at = to;
  if (!digest.trim() && commits.length === 0 && newChanges.length === 0) { saveTicket(t); console.log(`[${t.id}] quiet`); return; }
  const flags = openFlags(t);
  const project = t.project_id ? listProjects().find((p) => p.id === t.project_id) : undefined;

  const recent = t.journal.slice(-3).map((e) => `- ${e.ts.slice(0, 16)} ${e.headline}${e.watch_for ? " (watch: " + e.watch_for + ")" : ""}${e.waiting_on ? " (waiting: " + e.waiting_on + ")" : ""}`).join("\n");
  const prompt = `You are the outside reader keeping a Field Journal for a software ticket. You did not do the work; you notice what the builder did not. Plain, specific, a little dry. No cheerleading.

PROJECT: ${project?.name ?? "(none)"}
Working agreements (check the builder against these; a broken one is a "watch for"):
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
Tokens spent in window: in ${delta.input_tokens} out ${delta.output_tokens} cache-write ${delta.cache_creation_input_tokens} cache-read ${delta.cache_read_input_tokens}, turns ${delta.turns}
PRs on this ticket's branches: ${prs}
Repo events this window (facts): ${newChanges.map((c) => `${c.kind} ${c.text}`).join("; ") || "none"}

TRANSCRIPT DIGEST (user prompts, assistant text, tool names; no tool output):
${digest || "(no conversation in window)"}

Write ONE journal entry for this window as strict JSON, no prose around it:
{"headline":"one line: the event and its significance","body":"what happened concretely, 1-2 short paragraphs; ids, counts, quoted decisions; only what the digest and git show","loop_step":"ticket|branch|work|commit|PR|review|merge","lessons":["1-3 things that would still be true on another project"],"watch_for":"something the builder did not notice, or null","waiting_on":"the one thing only the user can do, or null","resolved":"an earlier flag this window closed, in words, or null","resolves":["flag ids from the open list that this window actually closed, e.g. F1"],"agreement_broken":"A<n> if this window broke a working agreement, else null","new_terms":[{"term":"a project-specific word or id a newcomer would not know, only if it appeared this window and is not in the glossary","def":"one plain sentence"}],"where_we_are":"rolling one-paragraph state: done, next, blocked"}`;

  if (dry) { console.log(prompt); saveTicket(t); return; }
  const raw = askClaude(prompt);
  const j = raw ? extractJson(raw) : null;
  if (!j) { console.error(`[${t.id}] no usable entry`); saveTicket(t); return; }
  const entry: JournalEntry = {
    id: newId("j_"), ts: to, segment_id: seg.id, headline: String(j.headline ?? "(untitled)"), body: String(j.body ?? ""),
    loop_step: (j.loop_step as string) ?? null, lessons: Array.isArray(j.lessons) ? (j.lessons as string[]) : [],
    watch_for: (j.watch_for as string) || null, waiting_on: (j.waiting_on as string) || null, resolved: (j.resolved as string) || null,
    provenance: "model", usage_delta: delta,
  };
  t.journal.push(entry);
  if (entry.waiting_on && !t.waiting_on.includes(entry.waiting_on)) t.waiting_on.push(entry.waiting_on);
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
  saveTicket(t);
  logEvent({ ts: to, type: "journal.append", ticket_id: t.id, data: { headline: entry.headline, heartbeat: true } });
  console.log(`[${t.id}] ${entry.headline}`);
}

function tick() {
  const list = runningTickets().filter((t) => !only || t.id === only);
  if (list.length === 0) console.log("heartbeat: nothing running");
  for (const t of list) { try { beat(getTicket(t.id)!); } catch (e) { console.error(`[${t.id}] beat failed:`, e); } }
}

tick();
if (!once) {
  console.log(`heartbeat: every ${interval}s`);
  setInterval(tick, interval * 1000);
}
