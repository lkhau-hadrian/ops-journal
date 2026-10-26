import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { readCrew } from "@/lib/crew";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts");
type Ctx = { params: Promise<{ key: string }> };

// GET → the ticket's crew and its log.
export async function GET(_req: Request, ctx: Ctx) {
  const { key } = await ctx.params;
  return NextResponse.json(readCrew(key.toUpperCase()));
}

// POST { action: "hand", subtask } | { action: "tell", agent, text } | { action: "stop" | "merge", agent } | { action: "merge-local", agent }
// Lannon's buttons on the map. Each goes through `ops agent`, the same command a terminal
// would run, so the log reads the same whoever pressed it. A worker opens in its own
// worktree on its own branch, never pushes, and stops at review; merging is his button.
export async function POST(req: Request, ctx: Ctx) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  await ctx.params;
  const b = (await req.json().catch(() => null)) as { action?: string; subtask?: string; agent?: string; text?: string } | null;
  const id = /^w_[a-z0-9]+$/;
  let args: string[];
  if (b?.action === "hand" && /^[A-Z][A-Z0-9]+-\d+$/.test(String(b.subtask))) args = ["hand", String(b.subtask)];
  else if (b?.action === "tell" && id.test(String(b.agent)) && b.text?.trim()) args = ["tell", String(b.agent), b.text.trim().slice(0, 2000)];
  else if ((b?.action === "stop" || b?.action === "merge") && id.test(String(b.agent))) args = [b.action, String(b.agent)];
  else if (b?.action === "merge-local" && id.test(String(b.agent))) args = ["merge", String(b.agent), "--local"];
  else return NextResponse.json({ error: "bad request" }, { status: 400 });
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, "agent", ...args], { timeout: 120_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: ((e as { stderr?: string }).stderr ?? String(e)).replace(/^ops: /, "").trim().slice(-400) }, { status: 502 });
  }
}
