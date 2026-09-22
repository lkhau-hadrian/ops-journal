// Headless Claude, on the user's own plan: `claude -p`. Shared by the heartbeat
// (journal entries) and the summarizer (bubble previews). Server-only.
import { spawnSync } from "node:child_process";

export function askClaude(prompt: string, timeoutMs = 180000): string | null {
  const env = { ...process.env };
  delete env.CLAUDECODE; delete env.CLAUDE_CODE_SESSION_ID; // allow running from inside a session
  const r = spawnSync("claude", ["-p", prompt, "--output-format", "text"], { env, encoding: "utf8", timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
  if (r.status !== 0) { console.error("claude -p failed:", (r.stderr || "").slice(0, 400)); return null; }
  return r.stdout;
}

export function extractJson(s: string): Record<string, unknown> | null {
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
