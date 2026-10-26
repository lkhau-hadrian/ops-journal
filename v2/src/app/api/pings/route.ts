import { NextResponse } from "next/server";
import { markSeen, readPings } from "@/lib/pings";
export const dynamic = "force-dynamic";

// GET → every ping, newest first, with how many are unseen.
export async function GET() {
  const all = readPings().reverse();
  return NextResponse.json({ pings: all.slice(0, 50), unseen: all.filter((p) => !p.seen).length }, { headers: { "Cache-Control": "no-store" } });
}

// POST { seen: ["p_…"] } | { seen: "all", key?: "ENTAPPS-99" } → mark them seen.
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { seen?: string[] | "all"; key?: string } | null;
  if (b?.seen !== "all" && !(Array.isArray(b?.seen) && b.seen.every((x) => /^p_[a-z0-9]+$/.test(x)))) return NextResponse.json({ error: "bad request" }, { status: 400 });
  return NextResponse.json({ ok: true, marked: markSeen(b.seen, b.key) });
}
