// The beat's hands on the world for the loop: closing a WezTerm pane, and running `ops`
// itself for what the CLI owns (waking a seat with its brief, a ping). Server only.
import { execFileSync } from "node:child_process";
import path from "node:path";

const WEZ = "/Applications/WezTerm.app/Contents/MacOS/wezterm";

export function closePane(surface: string, open: Set<string>) {
  if (!open.has(surface)) return;
  try { execFileSync(WEZ, ["cli", "--no-auto-start", "kill-pane", "--pane-id", surface.split(":")[1]], { stdio: "ignore", timeout: 4000 }); open.delete(surface); } catch {}
}

/** Runs this checkout's `ops` and returns its JSON answer ({} on failure). */
export function execOps(args: string[]): Record<string, string> {
  const ops = path.join(import.meta.dirname, "../cli/ops.ts");
  try { return JSON.parse(execFileSync("node", ["--no-warnings", ops, ...args], { encoding: "utf8", timeout: 120_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } })) as Record<string, string>; }
  catch { return {}; }
}
