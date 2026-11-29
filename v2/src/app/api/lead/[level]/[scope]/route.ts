import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { readReport } from "@/lib/chain";
import { listTickets } from "@/lib/store";
import { isPaneSurface, openSurfaces } from "@/lib/surface";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts");
const DEPT = /^[a-z0-9][a-z0-9-]{0,29}$/; // a department id: listed, or found on the board by its tag
const JIRA = /^[A-Z][A-Z0-9]+-\d+$/;

function parse(level: string, scope: string): { level: "pm" | "director" | "vp"; scope: string } | null {
  if (level === "vp") return { level, scope: "all" };
  if (level === "director" && DEPT.test(scope)) return { level, scope };
  if (level === "pm" && /^gh#\d+$/i.test(scope)) return { level, scope: scope.toLowerCase() }; // a Mission Control epic's (gh#248)
  if (level === "pm" && JIRA.test(scope.toUpperCase())) return { level, scope: scope.toUpperCase() }; // a project manager, by its epic
  return null;
}

// GET /api/lead/director/legal | /api/lead/pm/ENTAPPS-292 | /api/lead/vp/all → its latest
// report, and its chat: the newest session in its office, live or not.
export async function GET(_: Request, { params }: { params: Promise<{ level: string; scope: string }> }) {
  const { level, scope } = await params;
  const p = parse(level, scope);
  if (!p) return NextResponse.json({ error: "no such lead" }, { status: 404 });
  const alias = p.level === "vp" ? "chain:vp" : `chain:${p.level}:${p.scope}`;
  const t = listTickets().find((x) => x.aliases.includes(alias));
  const seg = t?.segments.filter((s) => s.role === p.level).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
  const open = openSurfaces();
  const live = !!seg && seg.ended_at === null && isPaneSurface(seg.surface_id) && open.has(seg.surface_id);
  return NextResponse.json({
    report: readReport(p.level, p.scope),
    session: t && seg ? { ticketId: t.id, segmentId: seg.id, live } : null,
  }, { headers: { "Cache-Control": "no-store" } });
}

// POST → open the project manager's, the director's or the VP's window (behind the app); its chat opens here.
export async function POST(_: Request, { params }: { params: Promise<{ level: string; scope: string }> }) {
  const { level, scope } = await params;
  const p = parse(level, scope);
  if (!p) return NextResponse.json({ error: "no such lead" }, { status: 404 });
  const args = ["--no-warnings", OPS, "lead", p.level, ...(p.level === "vp" ? [] : [p.scope])];
  try {
    const { stdout } = await run("node", args, { timeout: 60_000, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: (e as { stderr?: string }).stderr?.trim().slice(-300) || String(e) }, { status: 502 });
  }
}
