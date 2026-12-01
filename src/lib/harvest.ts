// Harvest, don't instrument. Claude Code writes every session as JSONL under
// ~/.claude/projects/<encoded-cwd>/<session-id>.jsonl. Each assistant line
// carries model + usage; each user line carries the prompt. Summing between
// two timestamps gives a deterministic token bill for a segment.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import type { Usage } from "./types.ts";

export const CLAUDE_PROJECTS = path.join(os.homedir(), ".claude", "projects");

// A Claude child session (spawned by another Claude's Bash tool, hook, or a terminal that
// inherited that env) saves no transcript, by design. We record it so the "last said" panel
// can explain the gap. See CLAUDE_CODE_CHILD_SESSION in the Claude Code env-vars docs.
export function isChildSession(): boolean {
  return process.env.CLAUDE_CODE_CHILD_SESSION === "1" && process.env.CLAUDE_CODE_FORCE_SESSION_PERSISTENCE !== "1";
}

export function currentSessionId(): string | null {
  // An empty value means "not set" (the WezTerm config blanks an inherited one).
  return process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SESSION_ID || null;
}

// The terminal this command was typed in, from TERM_SESSION_ID. Recorded on the segment
// for the record only: a nested Claude session inherits its parent's value, so it cannot
// tell two windows apart. Identity is the Ghostty surface (see surface.ts).
export function currentTermId(): string | null {
  return process.env.TERM_SESSION_ID ?? null;
}

// Find the transcript for a session id across all project dirs.
export function findTranscript(sessionId: string): string | null {
  if (!fs.existsSync(CLAUDE_PROJECTS)) return null;
  for (const dir of fs.readdirSync(CLAUDE_PROJECTS)) {
    const fp = path.join(CLAUDE_PROJECTS, dir, `${sessionId}.jsonl`);
    if (fs.existsSync(fp)) return fp;
  }
  return null;
}

// Claude Code's project folder for a cwd: its real path with every character but a letter or digit as "-" (/Users/lannon.khau/repos → -Users-lannon-khau-repos).
export function projectDirOf(cwd: string): string {
  const real = (() => { try { return fs.realpathSync(cwd); } catch { return path.resolve(cwd); } })();
  return path.join(CLAUDE_PROJECTS, real.replace(/[^A-Za-z0-9]/g, "-"));
}

// A session's transcript where `claude --resume` run in `cwd` looks for it (that cwd's project folder only), or null (gh#443).
export function transcriptFrom(cwd: string, sessionId: string): string | null {
  const fp = path.join(projectDirOf(cwd), `${sessionId}.jsonl`);
  return fs.existsSync(fp) ? fp : null;
}

// Copies a session's transcript (and its folder of subagents and tool results) into `cwd`'s project folder, so a resume there finds it (gh#443).
// The original is never moved or deleted. "there" when `cwd` already reaches it; null when there's no transcript anywhere.
export function carryTranscript(sessionId: string, cwd: string): { from: string; to: string } | "there" | null {
  if (transcriptFrom(cwd, sessionId)) return "there";
  const from = findTranscript(sessionId);
  if (!from) return null;
  const dir = projectDirOf(cwd), to = path.join(dir, `${sessionId}.jsonl`);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  const side = path.join(path.dirname(from), sessionId);
  if (fs.existsSync(side)) fs.cpSync(side, path.join(dir, sessionId), { recursive: true, force: false });
  return { from, to };
}

// A conversation's last report: its newest assistant turn with words, cut to `max` characters; null when it has none.
export function lastReport(file: string, max = 4000): string | null {
  const said = (turns: Turn[]) => turns.findLast((t) => t.role === "assistant" && t.text)?.text ?? null;
  const text = said(tailTurns(file, null, null, null, (turns) => !!said(turns), 1 << 20).turns);
  return text ? (text.length > max ? `…${text.slice(-max)}` : text) : null;
}

// Fallback when no session id: newest transcript for this cwd.
export function newestTranscriptFor(cwd: string): string | null {
  const dir = path.join(CLAUDE_PROJECTS, cwd.replace(/\//g, "-"));
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => ({ f: path.join(dir, f), m: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  return files[0]?.f ?? null;
}

export function emptyUsage(): Usage {
  return { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, turns: 0, tool_calls: {}, by_model: {} };
}

type Line = { type?: string; timestamp?: string; message?: { model?: string; role?: string; usage?: Record<string, number>; content?: unknown }; isSidechain?: boolean; requestId?: string; uuid?: string };

function* readLines(file: string): Generator<Line> {
  const text = fs.readFileSync(file, "utf8");
  for (const raw of text.split("\n")) {
    if (!raw) continue;
    try {
      yield JSON.parse(raw);
    } catch {
      /* partial line */
    }
  }
}

function inWindow(ts: string | undefined, from: string | null, to: string | null) {
  if (!ts) return false;
  if (from && ts < from) return false;
  if (to && ts > to) return false;
  return true;
}

// Sum usage for assistant messages between [from, to]. Claude Code writes one
// line per content block with the same requestId and usage repeated, so
// de-dupe by requestId to avoid multi-counting a single API call.
export function usageBetween(file: string, from: string | null, to: string | null): Usage {
  const u = emptyUsage();
  const seen = new Set<string>();
  for (const j of readLines(file)) {
    if (j.type !== "assistant" || !inWindow(j.timestamp, from, to)) continue;
    const content = j.message?.content;
    if (Array.isArray(content)) {
      for (const p of content as { type?: string; name?: string }[]) {
        if (p?.type === "tool_use" && p.name) u.tool_calls[p.name] = (u.tool_calls[p.name] ?? 0) + 1;
      }
    }
    const key = j.requestId ?? `${j.timestamp}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const us = j.message?.usage ?? {};
    const model = j.message?.model ?? "unknown";
    const inp = us.input_tokens ?? 0, out = us.output_tokens ?? 0, cw = us.cache_creation_input_tokens ?? 0, cr = us.cache_read_input_tokens ?? 0;
    u.input_tokens += inp; u.output_tokens += out; u.cache_creation_input_tokens += cw; u.cache_read_input_tokens += cr; u.turns += 1;
    const m = (u.by_model[model] ??= { input: 0, output: 0, cache_write: 0, cache_read: 0, turns: 0 });
    m.input += inp; m.output += out; m.cache_write += cw; m.cache_read += cr; m.turns += 1;
  }
  return u;
}

// The prompt that opens a segment always lands a few seconds before `ops start`
// runs, so a window that begins at started_at cuts off the user's own words. Widen
// the start back to the last real user prompt within LEAD_IN_MS before it.
const LEAD_IN_MS = 10 * 60 * 1000;
function userText(content: unknown): string {
  return typeof content === "string" ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text).join("\n") : "";
}
// A real prompt typed by the user: not a tool result or system attachment, not the
// image-path echo that follows a pasted screenshot, not an interrupt marker, and not
// the SKILL.md body Claude Code injects as a user turn when a skill runs.
const NOT_PROMPT = [
  /^<(?!pasted_content)/, // tool results, system attachments
  /^\[Image: source:/, // path echo after a pasted screenshot
  /^\[Image: original \d+x\d+/, // dimension note after Claude reads an image
  /^\[Request interrupted/, // interrupt marker
  /^Base directory for this skill:/, // SKILL.md body injected when a skill runs
  /^Skill \/\S+ is already loaded/, // ...and its two re-invocation variants
  /^\(Re-invocation of \//,
];
function isPrompt(text: string) { return !!text && !NOT_PROMPT.some((re) => re.test(text)); }
export function leadInFrom(file: string, from: string | null, notBefore?: string | null): string | null {
  if (!from) return from;
  let lead: string | null = null;
  let floor = new Date(+new Date(from) - LEAD_IN_MS).toISOString();
  if (notBefore && notBefore > floor) floor = notBefore; // never reach into the previous segment
  for (const j of readLines(file)) {
    if (!j.timestamp || j.isSidechain) continue;
    if (j.timestamp >= from) break;
    if (j.timestamp < floor) continue;
    if (j.type === "user" && isPrompt(userText(j.message?.content))) lead = j.timestamp;
  }
  return lead ?? from;
}

// A compact, readable transcript slice for the heartbeat prompt: user prompts
// + assistant text + tool names, capped. Never tool results (too big).
export function transcriptDigest(file: string, from: string | null, to: string | null, maxChars = 12000, notBefore?: string | null): string {
  const out: string[] = [];
  from = leadInFrom(file, from, notBefore);
  for (const j of readLines(file)) {
    if (!inWindow(j.timestamp, from, to) || j.isSidechain) continue;
    const t = j.timestamp!.slice(11, 16);
    const content = j.message?.content;
    if (j.type === "user") {
      const text = typeof content === "string" ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text).join(" ") : "";
      if (isPrompt(text)) out.push(`[${t}] USER: ${text.slice(0, 600)}`);
    } else if (j.type === "assistant" && Array.isArray(content)) {
      for (const p of content as { type?: string; text?: string; name?: string; input?: Record<string, unknown> }[]) {
        if (p.type === "text" && p.text?.trim()) out.push(`[${t}] CLAUDE: ${p.text.slice(0, 500)}`);
        if (p.type === "tool_use") {
          const hint = typeof p.input?.description === "string" ? p.input.description : typeof p.input?.file_path === "string" ? p.input.file_path : "";
          out.push(`[${t}] TOOL ${p.name}${hint ? ": " + String(hint).slice(0, 120) : ""}`);
        }
      }
    }
  }
  let s = out.join("\n");
  if (s.length > maxChars) s = "…(earlier omitted)…\n" + s.slice(s.length - maxChars);
  return s;
}

export function addUsage(a: Usage, b: Usage): Usage {
  const r = emptyUsage();
  for (const k of ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "turns"] as const) r[k] = a[k] + b[k];
  for (const src of [a, b]) {
    for (const [n, c] of Object.entries(src.tool_calls)) r.tool_calls[n] = (r.tool_calls[n] ?? 0) + c;
    for (const [m, v] of Object.entries(src.by_model)) {
      const t = (r.by_model[m] ??= { input: 0, output: 0, cache_write: 0, cache_read: 0, turns: 0 });
      t.input += v.input; t.output += v.output; t.cache_write += v.cache_write; t.cache_read += v.cache_read; t.turns += v.turns;
    }
  }
  return r;
}

// ---------- git ----------
export function sh(cmd: string, cwd?: string): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000 }).trim();
  } catch {
    return "";
  }
}
export function gitInfo(cwd: string) {
  const root = sh("git rev-parse --show-toplevel", cwd);
  if (!root) return { root: null, branch: null, sha: null };
  return { root, branch: sh("git rev-parse --abbrev-ref HEAD", cwd) || null, sha: sh("git rev-parse HEAD", cwd) || null };
}
export function commitsSince(cwd: string, sinceIso: string | null, untilIso?: string | null) {
  if (!sinceIso) return [];
  const range = untilIso ? `--since='${sinceIso}' --until='${untilIso}'` : `--since='${sinceIso}'`;
  const out = sh(`git log --all ${range} --format='%H|%cI|%s'`, cwd);
  return out
    ? out.split("\n").map((l) => {
        const [sha, at, ...rest] = l.split("|");
        return { sha: sha.slice(0, 7), at, subject: rest.join("|") };
      })
    : [];
}
// Diff since a sha. With no end sha this measures the working tree, tracked and
// untracked, because under A1 most of a segment's work is uncommitted until review.
export function diffStat(cwd: string, fromSha: string | null, toSha: string | null) {
  if (!fromSha) return "";
  if (toSha) return sh(`git diff --stat ${fromSha}..${toSha} | tail -1`, cwd);
  const tracked = sh(`git diff --shortstat ${fromSha}`, cwd);
  const untracked = sh("git ls-files --others --exclude-standard", cwd).split("\n").filter(Boolean);
  let added = 0;
  for (const f of untracked) { const n = sh(`wc -l < ${JSON.stringify(f)}`, cwd); added += Number(n) || 0; }
  const parts: string[] = [];
  if (tracked) parts.push(tracked.trim());
  if (untracked.length) parts.push(`${untracked.length} untracked file${untracked.length === 1 ? "" : "s"}, ${added} lines`);
  return parts.join("; ") + (parts.length ? " (uncommitted)" : "");
}
export function ghSnapshot(cwd: string) {
  const prs = sh("gh pr list --state all --limit 10 --json number,title,state,mergedAt,headRefName", cwd);
  return prs || "[]";
}

// ---------- structured turns (for the conversation view) ----------
export type Turn = {
  id: string;
  ts: string;
  role: "user" | "assistant";
  text: string; // full text (assistant: all text blocks joined)
  summary?: string | null; // one-line preview written by the summarizer, merged in by the turns route
  attachments?: { media: string; data: string }[]; // base64 images pasted with a user prompt; server-only, stripped before the wire
  images?: string[]; // artifact file names once saved under ~/.ops/artifacts/<ticket>/ (see attachments.ts)
  superseded?: { ts: string; text: string }[]; // earlier submissions of this prompt collapsed into it (re-sent within 30s)
  tools: { name: string; hint: string; input?: Record<string, unknown> }[]; // input is server-only, stripped before the wire
  files?: { path: string; ops: ("edit" | "write" | "bash")[] }[]; // files this turn touched, from tool inputs (see changes.ts)
  usage: { input: number; output: number; cache_write: number; cache_read: number } | null;
  model: string | null;
};

// One Turn per user prompt and per assistant API call (de-duped by requestId),
// in order, within [from, to]. Tool results are never included.
export function transcriptTurns(file: string, from: string | null, to: string | null, notBefore?: string | null): Turn[] {
  const b = new TurnBuilder(leadInFrom(file, from, notBefore), to);
  for (const j of readLines(file)) b.add(j);
  return b.done();
}

// Turns are built one line at a time, so the full read, the read from the end (tailTurns)
// and the running count (turnCount) all build them the same way.
class TurnBuilder {
  turns: Turn[] = [];
  byReq = new Map<string, Turn>();
  from: string | null;
  to: string | null;
  constructor(from: string | null, to: string | null) { this.from = from; this.to = to; }
  add(j: Line) {
    const { from, to, turns, byReq } = this;
    if (!inWindow(j.timestamp, from, to) || j.isSidechain) return;
    const content = j.message?.content;
    if (j.type === "user") {
      const text = typeof content === "string" ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text).join("\n") : "";
      if (!isPrompt(text)) return; // tool results, system attachments, image-path echoes, interrupt markers
      const clean = text.replace(/<\/?pasted_content[^>]*>/g, "").trim();
      const attachments = Array.isArray(content)
        ? (content as { type?: string; source?: { type?: string; media_type?: string; data?: string } }[]).filter((p) => p.type === "image" && p.source?.type === "base64" && p.source.data).map((p) => ({ media: p.source!.media_type ?? "image/png", data: p.source!.data! }))
        : [];
      // Claude Code can write a prompt twice within seconds: once from the screenshot
      // temp file, once from its image cache, sometimes with the text edited between.
      // Same text, or same image bytes, inside 30s = one turn; the later one is the one
      // the assistant actually answered, so it wins.
      const li = turns.findLastIndex((x) => x.role === "user");
      const lastUser = li >= 0 ? turns[li] : null;
      let superseded: { ts: string; text: string }[] = [];
      if (lastUser && +new Date(j.timestamp!) - +new Date(lastUser.ts) < 30_000) {
        const sameImage = attachments.length > 0 && !!lastUser.attachments?.some((p) => attachments.some((q) => q.data.length === p.data.length && q.data.slice(0, 256) === p.data.slice(0, 256)));
        if (lastUser.text === clean || sameImage) {
          turns.splice(li, 1);
          superseded = [...(lastUser.superseded ?? []), { ts: lastUser.ts, text: lastUser.text }];
        }
      }
      turns.push({ id: `u_${j.timestamp}`, ts: j.timestamp!, role: "user", text: clean, tools: [], usage: null, model: null, ...(attachments.length ? { attachments } : {}), ...(superseded.length ? { superseded } : {}) });
    } else if (j.type === "assistant" && Array.isArray(content)) {
      // No requestId (Claude Code's own "<synthetic>" replies): the line's uuid, never its
      // place in the file, so a read from the end gives it the same id as a full read.
      const key = j.requestId ?? j.uuid ?? `${j.timestamp}`;
      let t = byReq.get(key);
      if (!t) {
        const us = j.message?.usage ?? {};
        t = { id: `a_${key}`, ts: j.timestamp!, role: "assistant", text: "", tools: [], usage: { input: us.input_tokens ?? 0, output: us.output_tokens ?? 0, cache_write: us.cache_creation_input_tokens ?? 0, cache_read: us.cache_read_input_tokens ?? 0 }, model: j.message?.model ?? null };
        byReq.set(key, t);
        turns.push(t);
      }
      for (const p of content as { type?: string; text?: string; name?: string; input?: Record<string, unknown> }[]) {
        if (p.type === "text" && p.text?.trim()) t.text += (t.text ? "\n\n" : "") + p.text.trim();
        if (p.type === "tool_use" && p.name) {
          const hint = typeof p.input?.description === "string" ? p.input.description : typeof p.input?.file_path === "string" ? p.input.file_path : typeof p.input?.command === "string" ? p.input.command.slice(0, 100) : "";
          t.tools.push({ name: p.name, hint: String(hint).slice(0, 160), input: p.input });
        }
      }
    }
  }
  // drop empty assistant turns (pure tool-result plumbing)
  done(): Turn[] { return this.turns.filter((t) => t.role === "user" || t.text || t.tools.length); }
}

function parseLines(text: string): Line[] {
  const out: Line[] = [];
  for (const raw of text.split("\n")) {
    if (!raw) continue;
    try { out.push(JSON.parse(raw)); } catch { /* partial line */ }
  }
  return out;
}

// A long chat read from its end (gh#93): the Legal director's transcript is 110 MB and a full
// read takes 0.4–1 s, while the last 50 exchanges sit in its last ~6 MB. Reads the last
// `start` bytes, then twice as many, until `enough` says the turns found hold the page asked
// for. Everything before the chunk's second prompt is thrown away: a reply cut in two by the
// chunk's edge, or a prompt whose re-sent copy lies before it, reads differently there. From
// the second prompt on every turn reads as the full read gives it (same ids, text, tools): a
// reply never spans a prompt, and a re-sent copy only ever folds into the prompt just before. A chunk that reaches the start
// of the file, or back past `from` (where the lead-in can widen the window), is a full read.
export function tailTurns(file: string, from: string | null, to: string | null, notBefore: string | null | undefined, enough: (turns: Turn[]) => boolean, start = 4 << 20): { turns: Turn[]; whole: boolean } {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, "r");
  try {
    for (let len = start; len < size; len *= 2) {
      const buf = Buffer.allocUnsafe(len);
      fs.readSync(fd, buf, 0, len, size - len);
      const lines = parseLines(buf.toString("utf8", buf.indexOf(10) + 1)); // from the first whole line
      if (from && lines.some((j) => j.timestamp && !j.isSidechain && j.timestamp < from)) break;
      const b = new TurnBuilder(from, to);
      for (const j of lines) b.add(j);
      const all = b.done();
      const first = all.findIndex((t) => t.role === "user");
      const safe = first < 0 ? -1 : all.findIndex((t, i) => i > first && t.role === "user");
      if (safe >= 0 && enough(all.slice(safe))) return { turns: all.slice(safe), whole: false };
    }
  } finally { fs.closeSync(fd); }
  return { turns: transcriptTurns(file, from, to, notBefore), whole: true };
}

// How many turns a transcript holds (the chat's "1,790 messages") without reading it whole on
// every open: the first call reads it once, 8 MB at a time so the server keeps answering,
// and every call after reads only what was appended since. Only the turns from the last
// prompt on are kept (they can still change: a reply grows, a prompt re-sent folds in); the
// ones before are only counted. `counts` = the turns the caller shows.
type Counter = { offset: number; ready: Promise<void>; b: TurnBuilder | null; early: Line[]; lead: string | null; floor: string | null; settled: number };
const counters = ((globalThis as unknown as { __mcTurnCounts?: Map<string, Counter> }).__mcTurnCounts ??= new Map());
export async function turnCount(file: string, from: string | null, to: string | null, notBefore: string | null | undefined, counts: (t: Turn) => boolean): Promise<number> {
  const key = [file, from, to, notBefore].join("|");
  let c = counters.get(key);
  if (c) { counters.delete(key); counters.set(key, c); } // the newest-used last
  if (!c || fs.statSync(file).size < c.offset) { // first time, or the file was rewritten
    while (counters.size >= 24) counters.delete(counters.keys().next().value!); // windows nobody's looked at in a while
    const floor = from ? [new Date(+new Date(from) - LEAD_IN_MS).toISOString(), notBefore ?? ""].sort()[1] : null;
    const n: Counter = c = { offset: 0, ready: Promise.resolve(), b: from ? null : new TurnBuilder(null, to), early: [], lead: null, floor, settled: 0 };
    n.ready = countFrom(n, file, from, to, counts).catch((e) => { counters.delete(key); throw e; });
    counters.set(key, n);
  }
  await c.ready;
  const size = fs.statSync(file).size;
  if (size > c.offset) {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.allocUnsafe(size - c.offset);
      fs.readSync(fd, buf, 0, buf.length, c.offset);
      const end = buf.lastIndexOf(10) + 1; // a line still being written waits for the next call
      feedCounter(c, parseLines(buf.toString("utf8", 0, end)), from, to, counts);
      c.offset += end;
    } finally { fs.closeSync(fd); }
  }
  return c.settled + (c.b?.done().filter(counts).length ?? 0);
}

async function countFrom(c: Counter, file: string, from: string | null, to: string | null, counts: (t: Turn) => boolean) {
  const fh = await fs.promises.open(file, "r");
  try {
    const step = 8 << 20, size = (await fh.stat()).size;
    let buf = Buffer.allocUnsafe(step);
    while (c.offset < size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, size - c.offset), c.offset);
      if (!bytesRead) break;
      const end = buf.lastIndexOf(10, bytesRead - 1) + 1;
      if (!end) { if (bytesRead < buf.length) break; buf = Buffer.allocUnsafe(buf.length * 2); continue; } // one line longer than the buffer
      feedCounter(c, parseLines(buf.toString("utf8", 0, end)), from, to, counts);
      c.offset += end;
      await new Promise((f) => setImmediate(f));
    }
  } finally { await fh.close(); }
}

// The lead-in (leadInFrom) as the lines go by: until the first line at or after `from`, the
// lines from `floor` on wait, and the last prompt among them moves the window's start back.
function feedCounter(c: Counter, lines: Line[], from: string | null, to: string | null, counts: (t: Turn) => boolean) {
  for (const j of lines) {
    if (!c.b) {
      if (!j.timestamp || j.isSidechain) continue;
      if (j.timestamp < from!) {
        if (j.timestamp >= c.floor!) { c.early.push(j); if (j.type === "user" && isPrompt(userText(j.message?.content))) c.lead = j.timestamp; }
        continue;
      }
      c.b = new TurnBuilder(c.lead ?? from, to);
      for (const e of c.early) c.b.add(e);
      c.early = [];
    }
    c.b.add(j);
  }
  const b = c.b;
  const li = b ? b.turns.findLastIndex((t) => t.role === "user") : -1;
  if (!b || li <= 0) return;
  for (const t of b.turns.slice(0, li)) {
    if (t.role === "assistant") b.byReq.delete(t.id.slice(2));
    if ((t.role === "user" || t.text || t.tools.length) && counts(t)) c.settled++;
  }
  b.turns = b.turns.slice(li);
}
