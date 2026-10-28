import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { readWorkspace } from "@/lib/loop-read";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's
type Ctx = { params: Promise<{ key: string }> };
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;

// GET → one ticket's build loop: items, the two seats with their window+session state and
// their sessions (for the chat), each open PR's checks, and the tags the branch reset kept.
export async function GET(_req: Request, ctx: Ctx) {
  const key = (await ctx.params).key.toUpperCase();
  const w = readWorkspace(key);
  if (!w) return NextResponse.json({ error: `${key} has no crew yet` }, { status: 404 });
  return NextResponse.json({ at: new Date().toISOString(), key, ...w }, { headers: { "Cache-Control": "no-store" } });
}

// POST { action, subtask, because, role?, text? } → Lannon's actions on the loop, each on his
// word (`because` carries it, and is required). They run `ops agent …` from this checkout, the
// same command the task lead would type, so the log reads the same whoever acted.
//   queue  { subtask }                → ops agent hand <SUB> --because
//   wake   { subtask, role, text? }   → ops agent wake <SUB> <role> "<text>"
//   pr     { subtask }                → ops agent merge <SUB> --because
//   close  { subtask }                → ops agent close <SUB> --because
export async function POST(req: Request, ctx: Ctx) {
  // A preview (OPS_HOME is a copy): its actions would still run real git, gh and windows against real repos.
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const key = (await ctx.params).key.toUpperCase();
  const b = (await req.json().catch(() => null)) as { action?: string; subtask?: string; because?: string; role?: string; text?: string } | null;
  const sub = String(b?.subtask ?? "").toUpperCase(), because = String(b?.because ?? "").trim();
  if (!KEY.test(key) || !KEY.test(sub)) return NextResponse.json({ error: "bad ticket or sub-task" }, { status: 400 });
  if (!because) return NextResponse.json({ error: "say why, in Lannon's words: the because field is required" }, { status: 400 });
  const by = ["--by", "task-lead", "--because", because.slice(0, 400)];
  let args: string[];
  if (b?.action === "queue") args = ["hand", sub, ...by];
  else if (b?.action === "wake" && (b.role === "builder" || b.role === "reviewer")) args = ["wake", sub, b.role, ...(b.text?.trim() ? [b.text.trim().slice(0, 2000)] : [])];
  else if (b?.action === "pr") args = ["merge", sub, ...by];
  else if (b?.action === "close") args = ["close", sub, ...by];
  else return NextResponse.json({ error: "bad request" }, { status: 400 });
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, "agent", ...args], { timeout: 180_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: ((e as { stderr?: string }).stderr ?? String(e)).replace(/^ops: /, "").trim().slice(-400) }, { status: 502 });
  }
}
