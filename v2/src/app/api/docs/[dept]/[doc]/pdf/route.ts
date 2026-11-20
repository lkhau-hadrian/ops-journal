import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
type Ctx = { params: Promise<{ dept: string; doc: string }> };

// POST { sections? } → Save as PDF: the whole doc or the sections named, ink drawn in, into
// ~/Documents/remarkable/<Department>/<project or department>/. Runs `ops doc pdf` (headless Chromium).
export async function POST(req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  if (!ID.test(dept) || !ID.test(doc)) return NextResponse.json({ error: "bad doc" }, { status: 400 });
  const b = (await req.json().catch(() => ({}))) as { sections?: unknown };
  const secs = Array.isArray(b.sections) ? b.sections.filter((s): s is string => typeof s === "string" && ID.test(s)) : [];
  try {
    const { stdout } = await run(process.execPath, ["--no-warnings", OPS, "doc", "pdf", dept, doc, ...secs.flatMap((s) => ["--section", s])], { timeout: 180_000, maxBuffer: 4 << 20 });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    return NextResponse.json({ error: (err.stderr || err.message).replace(/^ops: /, "").trim().slice(0, 400) }, { status: 500 });
  }
}
