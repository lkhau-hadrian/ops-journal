import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { writeFileAtomic } from "@/lib/atomic";
import { OPS_HOME } from "@/lib/store";
import { clean } from "@v2/lib/sketch";
export const dynamic = "force-dynamic";

// The workshop on the flow map: Lannon's own notes, shapes, strokes and arrows (lib/sketch.ts).
// One file, ~/.ops/sketch.json, machine-local like the rest of ~/.ops: notes name people.
const FILE = path.join(OPS_HOME, "sketch.json");
const read = () => { try { return clean((JSON.parse(fs.readFileSync(FILE, "utf8")) as { shapes?: unknown }).shapes); } catch { return []; } };

// GET → every note on the board.
export async function GET() {
  return NextResponse.json({ shapes: read() }, { headers: { "Cache-Control": "no-store" } });
}

// PUT { shapes } → the whole board, as the map has it now (saved a moment after each change).
// The last good board is kept beside it, so one bad save never loses the notes.
export async function PUT(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { shapes?: unknown } | null;
  if (!b || !Array.isArray(b.shapes)) return NextResponse.json({ error: "send { shapes: [...] }" }, { status: 400 });
  const shapes = clean(b.shapes);
  if (fs.existsSync(FILE)) fs.copyFileSync(FILE, `${FILE}.bak`);
  writeFileAtomic(FILE, JSON.stringify({ shapes }) + "\n");
  return NextResponse.json({ ok: true, count: shapes.length });
}
