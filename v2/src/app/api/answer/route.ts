import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { isIssueKey, planKeyOf } from "@/lib/plan";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;

// POST { key, question, choice, subtask } | { key, question, choice, agent } | { key, question, choice, planner: true } → Lannon pressed an
// option on a seat's question (gh#171). It runs `ops agent tell`, the same command a terminal
// would: typed into the seat's window as today's answers are, and one line in the decision log.
// `question` is the question's id: one already answered or defaulted is refused, never answered twice.
export async function POST(req: Request) {
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { key?: string; subtask?: string; agent?: string; planner?: boolean; question?: string; choice?: number } | null;
  const key = planKeyOf(String(b?.key ?? "")), sub = String(b?.subtask ?? "").toUpperCase(), q = String(b?.question ?? ""), n = Number(b?.choice);
  if (!(KEY.test(key) || (b?.planner === true && isIssueKey(key))) || !/^q_[a-z0-9]+$/.test(q) || !Number.isInteger(n) || n < 0 || n > 25) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const letter = String.fromCharCode(97 + n);
  // The Planner's question (gh#174): `ops plan tell`, the same way.
  if (b?.planner === true) {
    try {
      const { stdout } = await run("node", ["--no-warnings", OPS, "plan", "tell", key, letter, "--question", q], { timeout: 60_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin`, OPS_SEAT: "", OPS_WORKER: "", OPS_ROLE: "" } });
      return NextResponse.json(JSON.parse(stdout));
    } catch (e) { return NextResponse.json({ error: ((e as { stderr?: string }).stderr ?? String(e)).replace(/^ops: /, "").trim().slice(-400) }, { status: 502 }); }
  }
  let args: string[];
  if (b?.agent && /^w_[a-z0-9]+$/.test(b.agent)) args = ["tell", b.agent, letter, "--question", q];
  else if (KEY.test(sub)) args = ["tell", sub, "builder", letter, "--question", q];
  else return NextResponse.json({ error: "say the sub-task or the agent" }, { status: 400 });
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, "agent", ...args], { timeout: 60_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: ((e as { stderr?: string }).stderr ?? String(e)).replace(/^ops: /, "").trim().slice(-400) }, { status: 502 });
  }
}
