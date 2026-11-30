// The beat's hands on the world for the loop: closing a seat's window, and running `ops`
// itself for what the CLI owns (waking a seat with its brief, a ping). Server only.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { closeSurface, isTmuxSurface } from "./surface.ts";

export function closePane(surface: string, open: Set<string>) {
  // A tmux seat is closed even when it reads as gone from `open`: its Claude may have exited to the shell (gh#413).
  if (!open.has(surface) && !isTmuxSurface(surface)) return;
  if (closeSurface(surface)) open.delete(surface);
}

/** Runs this checkout's `ops` and returns its JSON answer ({} on failure). */
export function execOps(args: string[]): Record<string, string> {
  const ops = path.join(import.meta.dirname, "../cli/ops.ts");
  try { return JSON.parse(execFileSync("node", ["--no-warnings", ops, ...args], { encoding: "utf8", timeout: 120_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } })) as Record<string, string>; }
  catch { return {}; }
}
