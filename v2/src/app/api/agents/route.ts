import { NextResponse } from "next/server";
import { liveAgents } from "@/lib/agents-live";
import { readReport, listReports } from "@/lib/chain";
export const dynamic = "force-dynamic";

// GET → every agent in the org with what it's doing now, plus the latest report at each
// level. The control room re-reads this every few seconds.
export async function GET() {
  const managers = Object.fromEntries(listReports("manager").map((r) => [r.scope, r]));
  const directors = Object.fromEntries(listReports("director").map((r) => [r.scope, r]));
  return NextResponse.json({ at: new Date().toISOString(), agents: liveAgents(), reports: { vp: readReport("vp", "all"), directors, managers } }, { headers: { "Cache-Control": "no-store" } });
}
