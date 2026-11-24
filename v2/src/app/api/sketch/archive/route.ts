import path from "node:path";
import { NextResponse } from "next/server";
import { OPS_HOME } from "@/lib/store";
import { archiveBoard, listBoards, readBoard } from "@v2/lib/sketch-archive";
export const dynamic = "force-dynamic";

// Saved boards (lib/sketch-archive.ts): the flow map's sketch put away whole and brought back.
const DIR = path.join(OPS_HOME, "sketch-archive");

// GET → every saved board, newest first · GET ?name=2026-11-18-2015 → that board's notes.
export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name");
  if (!name) return NextResponse.json({ boards: listBoards(DIR) }, { headers: { "Cache-Control": "no-store" } });
  const shapes = readBoard(DIR, name);
  return shapes ? NextResponse.json({ name, shapes }) : NextResponse.json({ error: "no such board" }, { status: 404 });
}

// POST { shapes, title? } → saves them as a new board (a meeting's under its title); the map then clears itself (or loads another).
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { shapes?: unknown; title?: unknown } | null;
  if (!b || !Array.isArray(b.shapes) || !b.shapes.length) return NextResponse.json({ error: "send { shapes: [...] } with at least one note" }, { status: 400 });
  return NextResponse.json({ ok: true, ...archiveBoard(DIR, b.shapes, new Date(), typeof b.title === "string" ? b.title : undefined) });
}
