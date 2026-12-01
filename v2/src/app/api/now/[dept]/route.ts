import { NextResponse } from "next/server";
import { jsonOr304 } from "@v2/lib/etag";
import { deptNow } from "@v2/lib/now-live";
export const dynamic = "force-dynamic";

// GET /api/now/<dept>[?epic=KEY] → what's running now (gh#451): one row per epic, read live from the floor and
// the PMs' reports, under its ETag (a 304 while nothing moved). Read only: no doc is written.
export async function GET(req: Request, { params }: { params: Promise<{ dept: string }> }) {
  const { dept } = await params;
  const epic = new URL(req.url).searchParams.get("epic")?.toUpperCase() || undefined;
  if (epic && !/^[A-Z][A-Z0-9]+-\d+$/.test(epic)) return NextResponse.json({ error: "epic is a Jira key" }, { status: 400 });
  const d = await deptNow(dept.toLowerCase(), epic);
  return d ? jsonOr304(req, d) : NextResponse.json({ error: `no board for ${dept}` }, { status: 404 });
}
