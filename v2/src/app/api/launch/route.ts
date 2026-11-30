import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
// The repo's ops CLI, not the one on PATH: launching needs this branch's `ops launch`.
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts");

// POST /api/launch { key: "ENTAPPS-191", general?: true, manager?: true, dry?: true }; manager is the floor's Start: the task lead's one start (gh#400), by floor.
// POST /api/launch { issue: 73, plan?: boolean, dry?: true } → a session on Mission Control's own GitHub issue #73.
// plan: true is Plan first (its Planner opens, gh#220); false is Build now; left out, a big issue nobody has started plans first.
// The only way a session starts: from the map. Opens a badged WezTerm window in the
// ticket's repo with Claude already holding the ticket's context. Local-only app, so this
// is the one place it reaches out of the browser and drives the desktop.
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { key?: string; issue?: number; general?: boolean; manager?: boolean; plan?: boolean; dry?: boolean } | null;
  const issue = Number.isInteger(b?.issue) && b!.issue! > 0 && b!.issue! < 100_000 ? b!.issue! : null;
  const key = (b?.key ?? "").trim().toUpperCase();
  if (!issue && !/^[A-Z][A-Z0-9]+-\d+$/.test(key) && !/^\d{1,4}$/.test(key)) return NextResponse.json({ error: "key must be a Jira key or ticket number" }, { status: 400 });
  const args = issue ? ["--no-warnings", OPS, "launch", `gh#${issue}`, ...(b?.plan === true ? ["--plan"] : b?.plan === false ? ["--no-plan"] : []), ...(b?.dry ? ["--dry"] : [])]
    : ["--no-warnings", OPS, "launch", key, ...(b?.general ? ["--general"] : []), ...(b?.manager ? ["--task-lead", "--by", "floor"] : []), ...(b?.dry ? ["--dry"] : [])];
  try {
    const { stdout } = await run("node", args, { timeout: 60_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: (e as { stderr?: string }).stderr?.trim().slice(-300) || String(e) }, { status: 502 });
  }
}
