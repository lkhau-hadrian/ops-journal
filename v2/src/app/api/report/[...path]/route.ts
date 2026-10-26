import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { REPORTS } from "@/lib/report";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".json": "application/json" };

// GET /api/report/<SUB-TASK>                       → that sub-task's reports, newest first
// GET /api/report/<SUB-TASK>/<id>/index.html (etc) → a report page and its screenshots
// Read-only, and only from ~/.ops/reports: a path that escapes it is refused.
export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path;
  if (!parts.length || !/^[A-Z][A-Z0-9]+-\d+$/.test(parts[0])) return NextResponse.json({ error: "bad sub-task" }, { status: 400 });
  const dir = path.join(REPORTS, parts[0]);
  if (parts.length === 1) {
    if (!fs.existsSync(dir)) return NextResponse.json({ reports: [] });
    const reports = fs.readdirSync(dir).filter((id) => fs.existsSync(path.join(dir, id, "report.json"))).map((id) => {
      const { input, meta } = JSON.parse(fs.readFileSync(path.join(dir, id, "report.json"), "utf8"));
      return { id, title: input.title, outcome: input.outcome, summary: input.summary, agent: meta.agent, at: meta.at, url: `/api/report/${parts[0]}/${id}/index.html` };
    }).sort((a, b) => b.at.localeCompare(a.at));
    return NextResponse.json({ reports });
  }
  const file = path.resolve(dir, ...parts.slice(1));
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return NextResponse.json({ error: "not served" }, { status: 415 });
  return new NextResponse(fs.readFileSync(file), { headers: { "Content-Type": type, "Cache-Control": "no-store" } });
}
