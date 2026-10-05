import { NextResponse } from "next/server";
import { activeWindow, claimWindow } from "@/lib/pad";

export const dynamic = "force-dynamic";

// POST /api/pad/here  { w }   this window is the one in use: deck presses come here.
// GET  /api/pad/here           which window has the deck.
export async function POST(req: Request) {
  const { w } = await req.json().catch(() => ({ w: "" }));
  return NextResponse.json({ ok: claimWindow(String(w ?? "")), active: activeWindow() });
}
export function GET() { return NextResponse.json({ active: activeWindow() }); }
