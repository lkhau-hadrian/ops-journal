import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
// The repo's ops CLI, not the one on PATH: launching needs this branch's `ops launch`.
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts");

// POST /api/launch { key: "ENTAPPS-191", general?: true, manager?: true, dry?: true }
// The only way a session starts: from the map. Opens a badged WezTerm window in the
// ticket's repo with Claude already holding the ticket's context. Local-only app, so this
// is the one place it reaches out of the browser and drives the desktop.
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { key?: string; general?: boolean; manager?: boolean; dry?: boolean } | null;
  const key = (b?.key ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key) && !/^\d{1,4}$/.test(key)) return NextResponse.json({ error: "key must be a Jira key or ticket number" }, { status: 400 });
  const args = ["--no-warnings", OPS, "launch", key, ...(b?.general ? ["--general"] : []), ...(b?.manager ? ["--manager"] : []), ...(b?.dry ? ["--dry"] : [])];
  try {
    const { stdout } = await run("node", args, { timeout: 60_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: (e as { stderr?: string }).stderr?.trim().slice(-300) || String(e) }, { status: 502 });
  }
}
