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

export function currentSessionId(): string | null {
  return process.env.CLAUDE_CODE_SESSION_ID ?? process.env.CLAUDE_SESSION_ID ?? null;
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

type Line = { type?: string; timestamp?: string; message?: { model?: string; role?: string; usage?: Record<string, number>; content?: unknown }; isSidechain?: boolean; requestId?: string };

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

// A compact, readable transcript slice for the heartbeat prompt: user prompts
// + assistant text + tool names, capped. Never tool results (too big).
export function transcriptDigest(file: string, from: string | null, to: string | null, maxChars = 12000): string {
  const out: string[] = [];
  for (const j of readLines(file)) {
    if (!inWindow(j.timestamp, from, to) || j.isSidechain) continue;
    const t = j.timestamp!.slice(11, 16);
    const content = j.message?.content;
    if (j.type === "user") {
      const text = typeof content === "string" ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text).join(" ") : "";
      if (text && !text.startsWith("<")) out.push(`[${t}] USER: ${text.slice(0, 600)}`);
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
export function diffStat(cwd: string, fromSha: string | null, toSha: string | null) {
  if (!fromSha) return "";
  return sh(`git diff --stat ${fromSha}..${toSha ?? "HEAD"} | tail -1`, cwd);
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
  tools: { name: string; hint: string }[];
  usage: { input: number; output: number; cache_write: number; cache_read: number } | null;
  model: string | null;
};

// One Turn per user prompt and per assistant API call (de-duped by requestId),
// in order, within [from, to]. Tool results are never included.
export function transcriptTurns(file: string, from: string | null, to: string | null): Turn[] {
  const turns: Turn[] = [];
  const byReq = new Map<string, Turn>();
  for (const j of readLines(file)) {
    if (!inWindow(j.timestamp, from, to) || j.isSidechain) continue;
    const content = j.message?.content;
    if (j.type === "user") {
      const text = typeof content === "string" ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text).join("\n") : "";
      if (!text || /^<(?!pasted_content)/.test(text)) continue; // tool results / system attachments
      const clean = text.replace(/<\/?pasted_content[^>]*>/g, "").trim();
      const last = turns.at(-1);
      if (last && last.role === "user" && last.text === clean) continue; // image attachments repeat the prompt line
      turns.push({ id: `u_${turns.length}_${j.timestamp}`, ts: j.timestamp!, role: "user", text: clean, tools: [], usage: null, model: null });
    } else if (j.type === "assistant" && Array.isArray(content)) {
      const key = j.requestId ?? `${turns.length}_${j.timestamp}`;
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
          t.tools.push({ name: p.name, hint: String(hint).slice(0, 160) });
        }
      }
    }
  }
  // drop empty assistant turns (pure tool-result plumbing)
  return turns.filter((t) => t.role === "user" || t.text || t.tools.length);
}
