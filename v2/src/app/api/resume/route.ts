import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts");

// POST /api/resume { ticket: "119", segment: "s_x" } → reopen that exact conversation in a
// badged terminal (claude --resume), or bring its window forward if it's already open.
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { ticket?: string; segment?: string } | null;
  const ticket = String(b?.ticket ?? ""), segment = String(b?.segment ?? "");
  if (!/^\d{1,4}$/.test(ticket) || !/^s_[a-z0-9]+$/.test(segment)) return NextResponse.json({ error: "bad ticket or session" }, { status: 400 });
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, "resume", ticket, segment], { timeout: 60_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: (e as { stderr?: string }).stderr?.trim().slice(-300) || String(e) }, { status: 502 });
  }
}
