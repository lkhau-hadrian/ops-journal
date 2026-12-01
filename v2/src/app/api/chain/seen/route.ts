import { NextResponse } from "next/server";
import { levelOfSlug } from "@/lib/chain-view";
import { markSeen } from "@/lib/chain-world";
export const dynamic = "force-dynamic";

// POST { level: "pm", scope: "ENTAPPS-292", at } → Lannon opened that level's page as of `at` (gh#427):
// what was new then leaves its Since you last looked. One marker per level; it never moves back.
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { level?: string; scope?: string; at?: string } | null;
  const level = levelOfSlug(b?.level ?? "");
  if (!level || typeof b?.scope !== "string" || !b.scope || typeof b.at !== "string" || Number.isNaN(Date.parse(b.at))) return NextResponse.json({ error: "send { level, scope, at }" }, { status: 400 });
  const at = new Date(Math.min(Date.parse(b.at), Date.now())).toISOString(); // never ahead of now
  return NextResponse.json({ ok: true, seen: markSeen(level, b.scope, at) });
}
