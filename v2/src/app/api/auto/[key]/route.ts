import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { planKeyOf } from "@/lib/plan";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's
type Ctx = { params: Promise<{ key: string }> };
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const keyOf = async (ctx: Ctx) => { let k = (await ctx.params).key; try { k = decodeURIComponent(k); } catch { /* as sent */ } return planKeyOf(k); };

// POST { on } → Lannon's auto mode switch in the Workshop (gh#193 193-7): ops auto <KEY> on|off, a line in the decision log. A preview never acts.
export async function POST(req: Request, ctx: Ctx) {
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const no = notLocal(req); // what reaches his bell: a Mission Control page on this machine only
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const key = await keyOf(ctx);
  if (!KEY.test(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const b = (await req.json().catch(() => null)) as { on?: boolean } | null;
  if (typeof b?.on !== "boolean") return NextResponse.json({ error: "say on: true or false" }, { status: 400 });
  const env = { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin`, OPS_SEAT: "", OPS_WORKER: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "" };
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, "auto", key, b.on ? "on" : "off", "--because", `Lannon switched auto mode ${b.on ? "on" : "off"} in the Workshop`], { timeout: 60_000, env });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: ((e as { stderr?: string }).stderr ?? String(e)).replace(/^ops: /, "").trim().slice(-400) }, { status: 502 });
  }
}
