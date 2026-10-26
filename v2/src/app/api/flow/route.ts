import { NextResponse } from "next/server";
import { readFlow } from "@v2/lib/flow";
export const dynamic = "force-dynamic";

// GET ?since=<ISO> → every seat in the org and every message between them since then
// (default: the last 24 hours). The flow map re-reads this every few seconds.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("since");
  const since = q && !Number.isNaN(Date.parse(q)) ? new Date(q).toISOString() : new Date(Date.now() - 86_400_000).toISOString();
  return NextResponse.json(await readFlow(since), { headers: { "Cache-Control": "no-store" } });
}
