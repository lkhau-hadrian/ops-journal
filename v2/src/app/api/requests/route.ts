import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { directorChildren, listReports, rollup, type Level } from "@/lib/chain";
import { chainWindows, tellWindow } from "@/lib/chain-beat";
import { beatRequests, listRequests, startRequest } from "@/lib/requests";
import { hiddenBranches, shownBranches } from "@/lib/branches";
import { boards } from "@v2/lib/flow";
import { liveDepts } from "@v2/lib/depts-live";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "bin", "ops");

// GET → every request, newest first.
export async function GET() {
  return NextResponse.json({ at: new Date().toISOString(), requests: listRequests().slice(0, 20) }, { headers: { "Cache-Control": "no-store" } });
}

// POST { to: "vp" | "director" | "pm" | "manager", scope, question } → start a request and take
// its first step at once (the first level is asked now, not on the next heartbeat).
// POST { step: true } → advance every open request now (the map polls this while one runs).
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { to?: string; scope?: string; question?: string; step?: boolean } | null;
  const DEPT_IDS = (await liveDepts()).map((d) => d.id);
  const board = await boards();
  const deptKeys = (dept: string) => board.filter((t) => t.dept === dept && !t.done && !t.isEpic).map((t) => t.key);
  const epicOf = (key: string) => board.find((t) => t.key === key)?.epic || null;
  const windows = chainWindows();
  const hidden = hiddenBranches();
  const roll = (level: Exclude<Level, "manager">, scope: string) => level === "vp" ? rollup("vp", "all", listReports("director").filter((r) => !hidden.includes(r.scope)))
    : level === "pm" ? rollup("pm", scope, listReports("manager").filter((m) => epicOf(m.scope) === scope))
    : rollup("director", scope, directorChildren(listReports("manager").filter((m) => deptKeys(scope).includes(m.scope)), listReports("pm"), epicOf, (e) => !!windows("pm", e)));
  const step = () => beatRequests({ window: windows, tell: tellWindow, ops: OPS }, roll);
  if (b?.step) return NextResponse.json({ ok: true, stepped: step() });
  const to = b?.to, scope = (b?.scope ?? "").trim(), question = (b?.question ?? "").trim().slice(0, 600);
  if (!question) return NextResponse.json({ error: "what's the question?" }, { status: 400 });
  if (!(to === "vp" || (to === "director" && DEPT_IDS.includes(scope)) || ((to === "manager" || to === "pm") && /^[A-Z][A-Z0-9]+-\d+$/.test(scope)))) return NextResponse.json({ error: "ask the VP, a director (by department), a project manager (by epic) or a manager (by Jira key)" }, { status: 400 });
  // A VP question reaches only the branches Lannon is showing (lib/branches.ts).
  const r = startRequest(to, to === "vp" ? "all" : scope, question, deptKeys, to === "vp" ? shownBranches(DEPT_IDS, hidden) : DEPT_IDS, epicOf);
  step();
  void run; // (kept for parity with the other routes; requests don't shell out)
  return NextResponse.json({ ok: true, request: r });
}
