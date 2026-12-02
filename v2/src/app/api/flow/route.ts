import { NextResponse } from "next/server";
import { readFlow } from "@v2/lib/flow";
import { shared } from "@v2/lib/shared";
export const dynamic = "force-dynamic";

// The picture is built at most this often, whoever asks (gh#89): every tab polling within it
// gets the same answer, and a request that comes during a build waits on that one build.
const FRESH_MS = 2000;
const DAY = 86_400_000;

// GET ?range=<ms> → every seat in the org and every message between them in the last <ms>
// (default: 24 hours). The flow map re-reads this every few seconds; tabs on the same range
// share one picture.
export async function GET(req: Request) {
  const range = Number(new URL(req.url).searchParams.get("range")) || DAY;
  const flow = await shared(`flow:${range}`, FRESH_MS, () => readFlow(new Date(Date.now() - range).toISOString()));
  return NextResponse.json(flow, { headers: { "Cache-Control": "no-store" } });
}
