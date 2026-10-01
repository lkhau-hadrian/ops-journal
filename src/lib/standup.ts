// standup — the day, said out loud. Today is the record: every entry, every ticket,
// in time order. This turns that record into what a person would actually say in a
// standup: per project, a few plain bullets; then what is blocked; then what is next.
// Facts are gathered here from the store and git-derived fields; the model writes the
// sentences. One file per day under ~/.ops/standups; Generate replaces it.
import fs from "node:fs";
import path from "node:path";
import { askClaude, extractJson } from "./claude.ts";
import { OPS_HOME, listProjects, listTickets } from "./store.ts";
import { openFlags } from "./loop.ts";
import type { Standup } from "./standup-types.ts";
import type { Ticket } from "./types.ts";

const DIR = path.join(OPS_HOME, "standups");
const localDate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export function readStandup(date = localDate()): Standup | null {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, `${date}.json`), "utf8")); } catch { return null; }
}
function writeStandup(s: Standup) { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(path.join(DIR, `${s.date}.json`), JSON.stringify(s, null, 2) + "\n"); }

// Everything that happened to a ticket since `since`, as plain lines the model can read.
function factsFor(t: Ticket, since: number): { lines: string[]; entries: number; closed: boolean; prs: number; commits: number } {
  const lines: string[] = [];
  const entries = t.journal.filter((e) => +new Date(e.ts) > since);
  for (const e of entries) lines.push(`- ${e.headline.replace(/\*\*/g, "")}${e.body ? ` ${e.body.replace(/\*\*/g, "").slice(0, 240)}` : ""}`);
  const closed = t.status === "closed" && !!t.closed_at && +new Date(t.closed_at) > since;
  if (closed) lines.push(`- CLOSED today${t.star?.result ? `: ${t.star.result.replace(/\*\*/g, "")}` : ""}`);
  const prs = t.prs.filter((p) => p.merged_at && +new Date(p.merged_at) > since);
  for (const p of prs) lines.push(`- PR #${p.number} merged: ${p.title}`);
  for (const p of t.prs.filter((p) => p.state === "open" && +new Date(p.created_at) > since)) lines.push(`- PR #${p.number} opened: ${p.title}`);
  const commits = t.segments.flatMap((s) => s.commits).filter((c) => +new Date(c.at) > since);
  if (commits.length) lines.push(`- ${commits.length} commit${commits.length === 1 ? "" : "s"}: ${commits.slice(0, 4).map((c) => c.subject).join("; ")}${commits.length > 4 ? "; …" : ""}`);
  for (const w of t.waiting_on) lines.push(`- WAITING ON: ${w}`);
  for (const f of openFlags(t).slice(0, 3)) lines.push(`- WATCH: ${f.text}`);
  if (t.where_we_are) lines.push(`- Where we are: ${t.where_we_are.replace(/\*\*/g, "").slice(0, 300)}`);
  return { lines, entries: entries.length, closed, prs: prs.length, commits: commits.length };
}

export function generateStandup(hidden: string[] = [], now = new Date()): Standup | { error: string } {
  const since = now.getTime() - 864e5;
  const projects = listProjects();
  const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
  const hiddenSet = new Set(hidden);
  const tickets = listTickets().filter((t) => !hiddenSet.has(t.project_id ?? ""));
  const built = { entries: 0, tickets: 0, closed: 0, prs_merged: 0, commits: 0 };
  const blocks: string[] = [];
  for (const p of [...projects, null]) {
    const mine = tickets.filter((t) => (p ? t.project_id === p.id : !t.project_id || !byId[t.project_id]));
    const chunks: string[] = [];
    for (const t of mine) {
      const f = factsFor(t, since);
      if (!f.lines.length) continue;
      built.entries += f.entries; built.tickets += 1; built.closed += f.closed ? 1 : 0; built.prs_merged += f.prs; built.commits += f.commits;
      chunks.push(`TICKET ${t.id} "${t.title.replace(/\*\*/g, "")}" (${t.status}${t.aliases.length ? `, ${t.aliases.join(", ")}` : ""})\n${f.lines.join("\n")}`);
    }
    if (chunks.length) blocks.push(`PROJECT: ${p?.name ?? "unassigned"}\n${chunks.join("\n\n")}`);
  }
  if (!blocks.length) return { error: "Nothing happened on the visible projects in the last 24 hours." };

  const prompt = `You are writing Lannon's standup for tomorrow morning from the facts of his day. He will read this out loud to a small team of engineers and a product manager. Write what a competent, concise person would actually say: plain words, past tense for what happened, present for what is blocked, no filler, no cheerleading, no emojis, no "I" at the start of every line.

FACTS, grouped by project, then by ticket (dated entries are the journal the heartbeat wrote during the day):

${blocks.join("\n\n")}

Rules:
- One group per project that has anything worth saying. Three or four bullets each, never more. Merge related tickets into one bullet when they tell one story. Lead with what shipped or got decided; drop activity that produced nothing.
- Each bullet is ONE spoken sentence, 18 words or fewer. If a thing needs more, split it into two bullets. No semicolons, no colons introducing lists, no parentheticals.
- In every bullet wrap exactly ONE phrase in **double asterisks**: the verb and its outcome, two to five words ("**Merged five PRs** to main", "**Still no review** after a week", "**Blocked on Monica** for the token"). Never the whole bullet.
- Use PR numbers and people's names. At most two PR numbers in a bullet. Do not use ticket ids like 062 unless the team knows them. No file paths, no ports.
- "blocked": one line per thing waiting on a named person or an external decision, 14 words or fewer, the name first, one phrase marked. Empty array if none.
- "next": two to four lines, what tomorrow starts with, in priority order, 12 words or fewer, one phrase marked.
- Return strict JSON only, nothing else:
{"projects":[{"project":"<name exactly as given>","said":["<bullet>", "..."]}],"blocked":["<line>"],"next":["<line>"]}`;
  const raw = askClaude(prompt, 180000);
  const j = raw ? extractJson(raw) : null;
  if (!j || !Array.isArray(j.projects)) return { error: "The model did not return a usable standup. Try again." };
  const colour = (name: string) => projects.find((p) => p.name === name)?.color ?? null;
  // Safety net on length: a bullet past 24 words is cut at its first sentence end, so a long one reads as one line, not a paragraph.
  const trim = (x: unknown) => { const v = String(x).trim(); if (v.split(/\s+/).length <= 24) return v; const m = /^(.*?[.!?])\s/.exec(v); return m ? m[1] : v.split(/\s+/).slice(0, 24).join(" ") + "…"; };
  const s: Standup = {
    date: localDate(now), generated_at: now.toISOString(), hidden_projects: hidden, built_from: built,
    projects: (j.projects as { project?: string; said?: unknown }[]).filter((p) => p.project && Array.isArray(p.said)).map((p) => ({ project: String(p.project), color: colour(String(p.project)), said: (p.said as unknown[]).map(trim).filter(Boolean) })),
    blocked: Array.isArray(j.blocked) ? (j.blocked as unknown[]).map(trim).filter(Boolean) : [],
    next: Array.isArray(j.next) ? (j.next as unknown[]).map(trim).filter(Boolean) : [],
  };
  writeStandup(s);
  return s;
}
