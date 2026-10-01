import { NextResponse } from "next/server";
import { generateStandup, readStandup } from "@/lib/standup";
export const dynamic = "force-dynamic";
export function GET() { return NextResponse.json({ standup: readStandup() }); }
// POST { hidden: string[] } — generate for today, honoring the Today filter's hidden projects. Replaces today's file.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({})) as { hidden?: string[] };
  const r = generateStandup(Array.isArray(body.hidden) ? body.hidden.map(String) : []);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: 422 });
  return NextResponse.json({ standup: r });
}
