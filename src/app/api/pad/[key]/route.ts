import { NextResponse } from "next/server";
import { PAD_KEYS, press, type PadKey } from "@/lib/pad";

export const dynamic = "force-dynamic";

// GET or POST /api/pad/<key>   key: up down left right select back star digest view note notes multi cell_above cell_below delete to_standup
// What a Stream Deck key calls. GET as well as POST because the deck's Website
// action, run in the background, can only send a GET. Goes to the window in use;
// answers 1 if a window got it, 0 if none is open.
function handle(key: string) {
  if (!(PAD_KEYS as readonly string[]).includes(key)) return NextResponse.json({ ok: false, error: `unknown key; use ${PAD_KEYS.join(", ")}` }, { status: 404 });
  return NextResponse.json({ ok: true, key, heard: press(key as PadKey) });
}
export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) { return handle((await params).key); }
export async function POST(_req: Request, { params }: { params: Promise<{ key: string }> }) { return handle((await params).key); }
