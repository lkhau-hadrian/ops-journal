import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { issueOf, planKeyOf } from "@/lib/plan";
import { kickoffCall } from "@v2/lib/workshop-doors";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's
type Ctx = { params: Promise<{ key: string }> };
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const ok = (key: string) => KEY.test(key) || issueOf(key) !== null;
// The app's own process isn't a seat: it runs as Lannon, from the Workshop.
const env = () => ({ ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin`, OPS_SEAT: "", OPS_WORKER: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "" });
const keyOf = async (ctx: Ctx) => { let k = (await ctx.params).key; try { k = decodeURIComponent(k); } catch { /* as sent */ } return planKeyOf(k); };
const ops = async (args: string[]) => {
  try { const { stdout } = await run("node", ["--no-warnings", OPS, ...args], { timeout: 120_000, env: env(), maxBuffer: 8 << 20 }); return NextResponse.json(JSON.parse(stdout)); }
  catch (e) { return NextResponse.json({ error: ((e as { stderr?: string }).stderr ?? String(e)).replace(/^ops: /, "").trim().slice(-400) }, { status: 502 }); }
};

// GET → the kick-off payload as Kick off would send it now (gh#193 193-4): ops kickoff --dry, the same
// reader the PM's ops kickoff uses, so what he sees is what the Planner gets. Opens nothing.
// An issue's (gh#311) is Plan first's: ops launch gh#N --plan --dry, the brief its Planner opens with.
export async function GET(_req: Request, ctx: Ctx) {
  const key = await keyOf(ctx);
  if (!ok(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  return ops(kickoffCall(key, { dry: true }));
}

// POST { words? } → Kick off: one Planner with the payload, or his words to the one already drawing. An issue's is Plan first, without words.
// A preview (OPS_PREVIEW) never acts.
export async function POST(req: Request, ctx: Ctx) {
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const key = await keyOf(ctx);
  if (!ok(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const b = (await req.json().catch(() => null)) as { words?: string } | null;
  return ops(kickoffCall(key, { dry: false, words: b?.words?.trim().slice(0, 600) }));
}
