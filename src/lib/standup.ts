// standup — the day, said out loud. Today is the record: every entry, every ticket,
// in time order. This turns that record into what a person would actually say in a
// standup: per project, a few plain bullets; then what is blocked; then what is next.
// Facts are gathered here from the store and git-derived fields; the model writes the
// sentences. One file per day under ~/.ops/standups; Generate replaces it.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { askClaude, extractJson } from "./claude.ts";
import { OPS_HOME, listProjects, listTickets } from "./store.ts";
import { openFlags } from "./loop.ts";
import type { Standup, StandupDay, StandupLine, StandupTicket } from "./standup-types.ts";
import { entriesOf } from "./notes-index.ts";
import type { Ticket } from "./types.ts";

const DIR = path.join(OPS_HOME, "standups");
const localDate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// The standup's blocks as a notes document: a piece per ticket, then "Also worked
// on" and "Waiting on". Each piece is keyed by its source line, so Regenerate can
// put your cells back after the piece they followed.
function standupDoc(s: Standup): string {
  const piece = (src: string, body: string) => `> ${src}\n\n${body.trim()}\n<!--/piece-->`;
  const refs = (t: string, from: number[]) => (from.length ? " " + from.slice(0, 4).map((n) => `[${String(n).padStart(2, "0")}](/ticket/${t}/notes#n${n})`).join(" ") : "");
  const out: string[] = [];
  for (const b of s.tickets ?? []) {
    const body = [`## ${b.title}`, "**Did**", ...b.did.map((l) => `- ${l.text}${refs(b.ticket, l.from)}`), ...(b.where ? ["**Where it stands**", `${b.where.text}${refs(b.ticket, b.where.from)}`] : []), ...(b.next.length ? ["**Next**", ...b.next.map((l) => `- ${l.text}${refs(b.ticket, l.from)}`)] : [])].join("\n");
    out.push(piece(`${b.ticket} · ${b.project ?? "no project"} · ${b.source === "notes" ? `from ${b.notes} note${b.notes === 1 ? "" : "s"}` : "from the journal"}`, body));
  }
  if (s.also?.length) out.push(piece("Also worked on · no notes", s.also.map((a) => `- ${a.ticket} ${a.line}`).join("\n")));
  if (s.blocked.length) out.push(piece("Waiting on", s.blocked.map((l) => `- ${l}`).join("\n")));
  return out.join("\n\n") + "\n";
}
// Your cells from the previous version, put back after the piece they followed
// (matched by its ticket id), or at the top if they came first.
function keepCells(fresh: string, old: string | undefined): string {
  if (!old) return fresh;
  const key = (src: string) => src.split(" · ")[0];
  const after = new Map<string, string[]>(); let last = ""; const lines = old.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^> /.test(lines[i]) && !/^> → from /.test(lines[i])) { last = key(lines[i].slice(2)); continue; }
    if (/^<!--cell \S+-->$/.test(lines[i].trim())) { let j = i; while (j < lines.length && lines[j].trim() !== "<!--/cell-->") j++; (after.get(last) ?? after.set(last, []).get(last)!).push(lines.slice(i, j + 1).join("\n")); i = j; continue; }
    // A note you sent here from a ticket ("→ from 080 · …") is yours too: kept like a cell.
    if (/^> → from /.test(lines[i])) { let j = i; while (j < lines.length && lines[j].trim() !== "<!--/piece-->") j++; (after.get(last) ?? after.set(last, []).get(last)!).push(lines.slice(i, j + 1).join("\n")); i = j; continue; }
  }
  if (!after.size) return fresh;
  const out: string[] = []; const used = new Set<string>(); const fl = fresh.split("\n");
  if (after.has("")) { out.push(...after.get("")!, ""); used.add(""); }
  let cur = "";
  for (const l of fl) { out.push(l); if (/^> /.test(l)) cur = key(l.slice(2)); if (l.trim() === "<!--/piece-->" && after.has(cur) && !used.has(cur)) { out.push("", ...after.get(cur)!); used.add(cur); } }
  for (const [k, cells] of after) if (!used.has(k)) out.push("", ...cells); // a ticket that dropped out keeps its notes at the end
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
export function saveStandup(s: Standup) { writeStandup(s); }
// Today's standup before anything is generated: just a document to add notes to.
export function emptyStandup(now = new Date()): Standup {
  return { date: localDate(now), generated_at: now.toISOString(), hidden_projects: [], built_from: { entries: 0, tickets: 0, closed: 0, prs_merged: 0, commits: 0, notes: 0 }, projects: [], tickets: [], also: [], blocked: [], next: [], notes: { text: "", updated_at: now.toISOString() } };
}

// Every saved day, newest first, with what the history list shows for it. Read from
// the files themselves, so a day keeps whatever it was when it was last written.
export function listStandups(): StandupDay[] {
  let files: string[] = []; try { files = fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)); } catch { return []; }
  const projects = listProjects();
  const colours = Object.fromEntries(projects.map((p) => [p.name, p.color]));
  const projOfTicket = Object.fromEntries(listTickets().map((t) => [t.id, projects.find((p) => p.id === t.project_id)?.name ?? null]));
  // Days saved before LITT joined legal still say "litt": shown as legal, where that work lives now.
  const now = (n: string | null) => (n === "litt" ? "legal" : n);
  return files.sort().reverse().flatMap((f) => {
    const s = readStandup(f.slice(0, 10)); if (!s) return [];
    const raw = s.tickets ? [...s.tickets.map((b) => b.project), ...(s.also ?? []).map((a) => projOfTicket[a.ticket] ?? null)] : s.projects.map((p) => p.project);
    const names = [...new Set(raw.map(now).filter((x): x is string => !!x))];
    const first = s.tickets?.[0]?.did[0]?.text ?? s.also?.[0]?.line ?? s.projects[0]?.said[0] ?? null;
    const count = s.tickets ? s.tickets.length + (s.also?.length ?? 0) : s.built_from.tickets;
    return [{ date: s.date, generated_at: s.generated_at, tickets: count, notes: s.built_from.notes ?? 0, also: s.also?.length ?? 0, projects: names.map((n) => ({ name: n, color: colours[n] ?? null })), first }];
  });
}
export const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
export const todayDate = () => localDate();

export function readStandup(date = localDate()): Standup | null {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, `${date}.json`), "utf8")); } catch { return null; }
}
function writeStandup(s: Standup) { fs.mkdirSync(DIR, { recursive: true }); writeJson(path.join(DIR, `${s.date}.json`), s); }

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

// The day's notes on a ticket as numbered lines the model can read. Highlights
// are what you marked as mattering most, so they're called out.
function notesFor(t: Ticket, since: number) {
  const day = entriesOf(t).filter((e) => +new Date(e.at) > since && e.body.trim());
  const plainBody = (b: string) => b.replace(/!\[[^\]]*\]\([^)]*\)/g, "[screenshot]").replace(/\[📎 ([^\]]+)\]\([^)]*\)/g, "[file: $1]").replace(/==([^=\n]+)==/g, "$1").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  const lines = day.map((e) => `NOTE ${e.n}${e.kind === "cell" ? " (Lannon wrote this)" : ` ("${e.title}")`}${e.highlights.length ? ` HIGHLIGHTED: ${e.highlights.map((h) => `"${h}"`).join(", ")}` : ""}\n  ${plainBody(e.body).slice(0, 900)}${e.trail?.asked ? `\n  (he had asked: "${e.trail.asked.text.replace(/\s+/g, " ").slice(0, 200)}")` : ""}`);
  return { day, lines };
}

// The standup from the day's notes: one block per ticket you noted on, in your
// own words where you wrote them; tickets you worked on without noting come from
// the journal, as one line each. Regenerate replaces today's file.
export function generateNotesStandup(hidden: string[] = [], now = new Date()): Standup | { error: string } {
  const since = now.getTime() - 864e5;
  const projects = listProjects(); const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
  const hiddenSet = new Set(hidden);
  const tickets = listTickets().filter((t) => !hiddenSet.has(t.project_id ?? ""));
  const built = { entries: 0, tickets: 0, closed: 0, prs_merged: 0, commits: 0, notes: 0 };
  const noted: { t: Ticket; lines: string[]; n: number; facts: string[] }[] = []; const unnoted: { t: Ticket; facts: string[] }[] = [];
  for (const t of tickets) {
    const n = notesFor(t, since); const f = factsFor(t, since);
    if (n.day.length) { noted.push({ t, lines: n.lines, n: n.day.length, facts: f.lines }); built.notes += n.day.length; built.tickets += 1; }
    else if (f.entries || f.prs || f.commits || f.closed) { unnoted.push({ t, facts: f.lines }); built.tickets += 1; }
    built.entries += f.entries; built.closed += f.closed ? 1 : 0; built.prs_merged += f.prs; built.commits += f.commits;
  }
  if (!noted.length && !unnoted.length) return { error: "Nothing noted or worked on in the last 24 hours on the visible projects." };
  const blockOf = (x: { t: Ticket; lines: string[]; facts: string[] }) => `TICKET ${x.t.id} "${x.t.title.replace(/\*\*/g, "")}" (project ${byId[x.t.project_id ?? ""]?.name ?? "none"}; goal: ${x.t.star?.task?.replace(/\*\*/g, "") ?? "—"})\nHIS NOTES TODAY:\n${x.lines.join("\n")}\nOTHER FACTS TODAY:\n${x.facts.slice(0, 8).join("\n") || "- none"}`;
  const prompt = `Lannon reads this standup out loud tomorrow morning to a small team of engineers and a product manager. Build it from HIS NOTES: he saved and annotated them on purpose, so they say what he actually did and thinks matters. Highlighted phrases matter most. Use the other facts only to fill gaps.

For each ticket below write:
- "did": two to four bullets, what he did or decided today. One spoken sentence each, 18 words or fewer.
- "where": one line, where the work stands now.
- "next": one or two lines, what he does next.
Every line: plain words, no semicolons, no parentheticals, no file paths or ports; wrap exactly ONE phrase in **double asterisks** (the verb and its outcome, two to five words). Each line lists "from": the NOTE numbers it is based on (empty if only from other facts).
Then for each ticket in WORKED ON, NOT NOTED write ONE line, 14 words or fewer, saying what happened.
Then "blocked": one line per thing waiting on a named person, the name first, 14 words or fewer; empty if none.

NOTED TICKETS:
${noted.map(blockOf).join("\n\n") || "(none)"}

WORKED ON, NOT NOTED:
${unnoted.map((x) => `TICKET ${x.t.id} "${x.t.title.replace(/\*\*/g, "")}"\n${x.facts.slice(0, 6).join("\n")}`).join("\n\n") || "(none)"}

Return strict JSON only:
{"tickets":[{"ticket":"<id>","did":[{"text":"","from":[1]}],"where":{"text":"","from":[]},"next":[{"text":"","from":[]}]}],"also":[{"ticket":"<id>","line":""}],"blocked":["<line>"]}`;
  const raw = askClaude(prompt, 180000); const j = raw ? extractJson(raw) : null;
  if (!j || !Array.isArray(j.tickets)) return { error: "The model did not return a usable standup. Try again." };
  const trim = (x: unknown) => { const v = String(x ?? "").trim(); if (v.split(/\s+/).length <= 26) return v; const m = /^(.*?[.!?])\s/.exec(v); return m ? m[1] : v.split(/\s+/).slice(0, 26).join(" ") + "…"; };
  const line = (x: unknown): StandupLine | null => { const o = (x ?? {}) as { text?: unknown; from?: unknown }; const text = trim(o.text); return text ? { text, from: Array.isArray(o.from) ? o.from.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [] } : null; };
  const ticketOf = Object.fromEntries(tickets.map((t) => [t.id, t]));
  const blocks: StandupTicket[] = (j.tickets as Record<string, unknown>[]).flatMap((x) => {
    const t = ticketOf[String(x.ticket)]; if (!t) return [];
    const p = byId[t.project_id ?? ""]; const nn = noted.find((y) => y.t.id === t.id);
    return [{ ticket: t.id, title: t.title.replace(/\*\*/g, ""), project: p?.name ?? null, color: p?.color ?? null, source: nn ? "notes" : "journal", notes: nn?.n ?? 0,
      did: (Array.isArray(x.did) ? x.did : []).map(line).filter((l): l is StandupLine => !!l), where: line(x.where), next: (Array.isArray(x.next) ? x.next : []).map(line).filter((l): l is StandupLine => !!l) }];
  });
  const also = (Array.isArray(j.also) ? j.also : []).flatMap((x: { ticket?: unknown; line?: unknown }) => { const t = ticketOf[String(x.ticket)]; const l = trim(x.line); return t && l ? [{ ticket: t.id, title: t.title.replace(/\*\*/g, ""), line: l }] : []; });
  const s: Standup = {
    date: localDate(now), generated_at: now.toISOString(), hidden_projects: hidden, built_from: built,
    projects: [], tickets: blocks, also,
    blocked: Array.isArray(j.blocked) ? (j.blocked as unknown[]).map(trim).filter(Boolean) : [],
    next: blocks.flatMap((b) => b.next.slice(0, 1).map((l) => l.text)),
  };
  const prev = readStandup(s.date);
  s.notes = { text: keepCells(standupDoc(s), prev?.notes?.text), updated_at: now.toISOString() };
  s.notes_trash = prev?.notes_trash;
  writeStandup(s);
  return s;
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
