import { NextResponse } from "next/server";
import { readLoops } from "@/lib/loop-read";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ key: string }> };

// GET → one ticket's build loop (items, seats with their window+session state, history) and
// its summary. Read-only; writes go through POST (step 6), which runs this checkout's ops.
export async function GET(_req: Request, ctx: Ctx) {
  const { key } = await ctx.params;
  const hit = readLoops([key.toUpperCase()]).get(key.toUpperCase());
  if (!hit) return NextResponse.json({ error: `${key.toUpperCase()} isn't on the build loop` }, { status: 404 });
  return NextResponse.json({ at: new Date().toISOString(), key: key.toUpperCase(), ...hit }, { headers: { "Cache-Control": "no-store" } });
}
