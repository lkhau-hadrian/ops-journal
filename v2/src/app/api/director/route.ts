import { NextResponse } from "next/server";
import { readDirector } from "@v2/lib/director-read";
import { shared } from "@v2/lib/shared";
export const dynamic = "force-dynamic";

// GET → the Director's Workshop (gh#260): every open epic as a lane, its sub-issues and what they
// wait on, each PM's roadmap light, and the blueprint when #258 has written it. Read only. Tabs
// asking within two seconds share one read.
export async function GET() {
  const d = await shared("director", 2000, () => readDirector());
  return NextResponse.json(d, { status: d.error ? 502 : 200, headers: { "Cache-Control": "no-store" } });
}
