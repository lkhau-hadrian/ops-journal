import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { listReports, rollup } from "@/lib/chain";
import { chainWindows, tellWindow } from "@/lib/chain-beat";
import { beatRequests, listRequests, startRequest } from "@/lib/requests";
import { boards } from "@v2/lib/flow";
import { DEPTS } from "@v2/lib/depts";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "bin", "ops");
const DEPT_IDS = DEPTS.filter((d) => d.source).map((d) => d.id);

// GET → every request, newest first.
export async function GET() {
  return NextResponse.json({ at: new Date().toISOString(), requests: listRequests().slice(0, 20) }, { headers: { "Cache-Control": "no-store" } });
}

// POST { to: "vp" | "director" | "manager", scope, question } → start a request and take
// its first step at once (the first level is asked now, not on the next heartbeat).
// POST { step: true } → advance every open request now (the map polls this while one runs).
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { to?: string; scope?: string; question?: string; step?: boolean } | null;
  const board = await boards();
  const deptKeys = (dept: string) => board.filter((t) => t.dept === dept && !t.done).map((t) => t.key);
  const roll = (level: "director" | "vp", scope: string) => level === "vp" ? rollup("vp", "all", listReports("director")) : rollup("director", scope, listReports("manager").filter((m) => deptKeys(scope).includes(m.scope)));
  const step = () => beatRequests({ window: chainWindows(), tell: tellWindow, ops: OPS }, roll);
  if (b?.step) return NextResponse.json({ ok: true, stepped: step() });
  const to = b?.to, scope = (b?.scope ?? "").trim(), question = (b?.question ?? "").trim().slice(0, 600);
  if (!question) return NextResponse.json({ error: "what's the question?" }, { status: 400 });
  if (!(to === "vp" || (to === "director" && DEPT_IDS.includes(scope)) || (to === "manager" && /^[A-Z][A-Z0-9]+-\d+$/.test(scope)))) return NextResponse.json({ error: "ask the VP, a director (by department) or a manager (by Jira key)" }, { status: 400 });
  const r = startRequest(to, to === "vp" ? "all" : scope, question, deptKeys, DEPT_IDS);
  step();
  void run; // (kept for parity with the other routes; requests don't shell out)
  return NextResponse.json({ ok: true, request: r });
}
