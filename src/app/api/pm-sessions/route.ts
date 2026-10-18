import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { OPS_HOME, listTickets } from "@/lib/store";
import { sessionsByJiraKey } from "@/lib/pm/sessions";
export const dynamic = "force-dynamic";

// GET  /api/pm-sessions[?all=1] → { since, sessions: { "ENTAPPS-167": Session[] } }
// PUT  /api/pm-sessions { since: "2026-10-16" | null } → set the fresh-start date
//
// "Start fresh" is a view setting, never a delete: segments before `since` stay
// in ~/.ops (the journal, standups and Today read them) and come back with ?all=1.
// Letters are given after the cut, so a fresh start begins again at -A.
const FILE = path.join(OPS_HOME, "pm-sessions.json");
const readSince = (): string | null => { try { return (JSON.parse(fs.readFileSync(FILE, "utf8")) as { since?: string }).since ?? null; } catch { return null; } };

export function GET(req: Request) {
  const all = new URL(req.url).searchParams.get("all") === "1";
  const since = readSince();
  const cut = !all && since ? since : null;
  const tickets = cut ? listTickets().map((t) => ({ ...t, segments: t.segments.filter((s) => s.started_at.slice(0, 10) >= cut) })) : listTickets();
  return NextResponse.json({ since, sessions: Object.fromEntries(sessionsByJiraKey(tickets)) }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const body = (await req.json().catch(() => null)) as { since?: string | null } | null;
  const since = body?.since ?? null;
  if (since !== null && !/^\d{4}-\d{2}-\d{2}$/.test(since)) return NextResponse.json({ error: "since must be YYYY-MM-DD or null" }, { status: 400 });
  fs.writeFileSync(FILE, JSON.stringify({ since }, null, 2));
  return NextResponse.json({ since });
}
