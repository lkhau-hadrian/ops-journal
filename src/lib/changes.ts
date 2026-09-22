// Code changes, for the vibe coder who wants to see what the terminal actually
// did to the repo. Two facts sources, never the model:
//   1. the transcript: which files each assistant turn touched (Edit/Write
//      inputs, and file paths written from inside Bash commands)
//   2. git: the diff of each touched file against the segment's start sha,
//      plus the working tree (under A1 most work is uncommitted)
// The narrative layer (what a change means) is written by the heartbeat as
// `code_notes` on each journal entry, one line per file, from these facts.
import fs from "node:fs";
import path from "node:path";
import { sh } from "./harvest.ts";

// Paths a Bash command writes to. Heuristic on purpose: heredoc redirects,
// fs.writeFileSync targets, sed -i on a path, > redirects to source files.
const WRITE_PATTERNS: RegExp[] = [
  /(?:^|[;&|]\s*|\n)\s*cat\s*>\s*['"]?([^\s'"|;&>]+)/g,
  /fs\.writeFileSync\(\s*['"`]([^'"`]+)['"`]/g,
  /(?:^|\s)sed\s+-i(?:\s+(?:''|""))?\s+(?:-e\s+)?(?:'[^']*'|"[^"]*"|\S+)\s+([^\s;&|]+)/g,
  /(?:^|\s)(?:tee\s+(?:-a\s+)?|>>?\s*)(?!\s*\/dev)['"]?([^\s'"|;&>]+\.(?:tsx|ts|jsx|json|js|mjs|cjs|md|scss|css|sh|py|go|rs|yaml|yml|toml|html|sql))(?![A-Za-z0-9])/g,
];
const SKIP = /^(\/dev\/|\/tmp\/|\$|~|-|&)/;
// A real target has a directory or an extension; bare words like `a` are shell noise.
const LOOKS_LIKE_PATH = /[\/.]/;

export function filesFromCommand(cmd: string): string[] {
  const out = new Set<string>();
  for (const re of WRITE_PATTERNS) for (const m of cmd.matchAll(re)) { const f = m[1]?.replace(/\\$/, "").trim(); if (f && !SKIP.test(f) && !f.startsWith("$(") && LOOKS_LIKE_PATH.test(f)) out.add(f); }
  return [...out];
}

export type TouchedFile = { path: string; ops: ("edit" | "write" | "bash")[] };

// Normalise a path as the transcript wrote it to a repo-relative one.
export function relTo(cwd: string | null, p: string): string {
  if (!cwd) return p;
  return path.isAbsolute(p) ? path.relative(cwd, p) : p.replace(/^\.\//, "");
}

export function collectTouched(tools: { name: string; input?: Record<string, unknown>; hint?: string }[], cwd: string | null, opts: { existing?: boolean } = {}): TouchedFile[] {
  const map = new Map<string, TouchedFile>();
  // A path that only ever appeared inside a command (a test, a grep) and never landed on disk
  // is not a change. Deleted files are the one casualty of this check; git still lists them.
  const exists = (rel: string) => !opts.existing || !cwd || fs.existsSync(path.join(cwd, rel)) || sh(`git ls-files --error-unmatch ${JSON.stringify(rel)} >/dev/null 2>&1 && echo yes`, cwd) === "yes";
  const add = (p: string, op: TouchedFile["ops"][number]) => {
    const rel = relTo(cwd, p);
    if (!rel || rel.startsWith("..") || /^(node_modules|\.next)\//.test(rel) || !exists(rel)) return;
    const cur = map.get(rel) ?? { path: rel, ops: [] };
    if (!cur.ops.includes(op)) cur.ops.push(op);
    map.set(rel, cur);
  };
  for (const t of tools) {
    const fp = typeof t.input?.file_path === "string" ? t.input.file_path : null;
    if ((t.name === "Edit" || t.name === "MultiEdit") && fp) add(fp, "edit");
    else if ((t.name === "Write" || t.name === "NotebookEdit") && fp) add(fp, "write");
    else if (t.name === "Bash" && typeof t.input?.command === "string") for (const f of filesFromCommand(t.input.command)) add(f, "bash");
  }
  return [...map.values()];
}

export type FileDiff = { path: string; status: "modified" | "added" | "deleted" | "unchanged" | "missing"; added: number; removed: number; patch: string };

// Diff one file from a start sha to the working tree (or to an end sha).
export function fileDiff(cwd: string, file: string, fromSha: string | null, toSha: string | null, maxLines = 400): FileDiff {
  const q = JSON.stringify(file);
  const range = fromSha ? (toSha ? `${fromSha} ${toSha}` : fromSha) : "";
  const tracked = sh(`git ls-files --error-unmatch ${q} >/dev/null 2>&1 && echo yes`, cwd) === "yes";
  const inStart = fromSha ? sh(`git cat-file -e ${fromSha}:${q} 2>/dev/null && echo yes`, cwd) === "yes" : tracked;
  let patch = "";
  let status: FileDiff["status"] = "unchanged";
  if (!tracked && !inStart) {
    // untracked new file: synthesize an add diff
    const body = sh(`test -f ${q} && cat ${q}`, cwd);
    if (!body && !sh(`test -f ${q} && echo yes`, cwd)) return { path: file, status: "missing", added: 0, removed: 0, patch: "" };
    const lines = body.split("\n");
    patch = [`--- /dev/null`, `+++ b/${file}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => "+" + l)].join("\n");
    status = "added";
  } else {
    patch = sh(`git diff --no-color --no-ext-diff ${range} -- ${q}`, cwd);
    if (patch) status = !inStart ? "added" : !sh(`test -f ${q} && echo yes`, cwd) && !toSha ? "deleted" : "modified";
  }
  const stat = { added: 0, removed: 0 };
  for (const l of patch.split("\n")) { if (l.startsWith("+") && !l.startsWith("+++")) stat.added++; else if (l.startsWith("-") && !l.startsWith("---")) stat.removed++; }
  const arr = patch.split("\n");
  if (arr.length > maxLines) patch = arr.slice(0, maxLines).join("\n") + `\n… ${arr.length - maxLines} more lines`;
  return { path: file, status, ...stat, patch };
}

// Compact per-file summary for prompts: path, +a/-b, first changed hunk header.
export function changeSummary(cwd: string, files: string[], fromSha: string | null, toSha: string | null, maxFiles = 20): string {
  return files.slice(0, maxFiles).map((f) => {
    const d = fileDiff(cwd, f, fromSha, toSha, 60);
    const hunks = d.patch.split("\n").filter((l) => l.startsWith("@@")).slice(0, 3).map((l) => l.replace(/^@@[^@]*@@\s*/, "").trim()).filter(Boolean);
    return `${f} (${d.status}, +${d.added}/-${d.removed})${hunks.length ? " near: " + hunks.join(" | ") : ""}`;
  }).join("\n");
}
