// Headless Claude, on the user's own plan: `claude -p`. Shared by the heartbeat
// (journal entries) and the summarizer (bubble previews). Server-only.
import { spawn, spawnSync } from "node:child_process";

function headlessEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.CLAUDECODE; delete env.CLAUDE_CODE_SESSION_ID; // allow running from inside a session
  // Never let a headless call re-bind: the launch variables belong to the terminal that was
  // opened from the app, not to the summaries and journal entries written for it. Without
  // this, ending a session ran claude -p, whose SessionStart hook ran ops bind, which ended
  // the session again — a loop of 50+ binds on 2026-10-18.
  delete env.OPS_LAUNCH_TICKET; delete env.OPS_LAUNCH_JIRA; delete env.OPS_LAUNCH_SUB;
  env.OPS_NO_BIND = "1";
  return env;
}

export function askClaude(prompt: string, timeoutMs = 180000): string | null {
  const r = spawnSync("claude", ["-p", prompt, "--output-format", "text"], { env: headlessEnv(), encoding: "utf8", timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
  if (r.status !== 0) { console.error("claude -p failed:", (r.stderr || "").slice(0, 400)); return null; }
  return r.stdout;
}

/** askClaude without blocking, so several prompts can run at once. */
export function askClaudeAsync(prompt: string, timeoutMs = 180000): Promise<string | null> {
  return new Promise((resolve) => {
    const p = spawn("claude", ["-p", prompt, "--output-format", "text"], { env: headlessEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
    p.stdout.on("data", (b) => { out += b; });
    p.stderr.on("data", (b) => { err += b; });
    p.on("error", () => { clearTimeout(timer); resolve(null); });
    p.on("close", (code) => { clearTimeout(timer); if (code !== 0) console.error("claude -p failed:", err.slice(0, 400)); resolve(code === 0 ? out : null); });
  });
}

export function extractJson(s: string): Record<string, unknown> | null {
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
