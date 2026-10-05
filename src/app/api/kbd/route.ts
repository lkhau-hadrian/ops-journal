import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// POST /api/kbd  { color: "#2438ff" } | { restore: true }
// Lights the Keychron V1 Max in the project colour of the ticket you open, over
// its VIA raw HID channel (~/.ops/kbd-color.py; source and setup in bin/keyboard/). Not saved to the keyboard, so
// unplugging it brings back its own lighting. One call at a time; the latest wins.
const PY = path.join(os.homedir(), ".ops", "kbd-venv", "bin", "python");
const SCRIPT = path.join(os.homedir(), ".ops", "kbd-color.py");
let last = ""; let busy: Promise<void> = Promise.resolve();
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const arg = b.restore ? "--restore" : String(b.color ?? "");
  if (!b.restore && !/^#[0-9a-f]{6}$/i.test(arg)) return NextResponse.json({ error: "color like #2438ff" }, { status: 400 });
  if (arg === last) return NextResponse.json({ ok: true, same: true });
  last = arg;
  busy = busy.then(() => new Promise((res) => { if (last !== arg) return res(); execFile(PY, [SCRIPT, arg], { timeout: 4000 }, () => res()); }));
  return NextResponse.json({ ok: true, color: arg });
}
