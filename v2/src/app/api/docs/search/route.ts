import { NextResponse } from "next/server";
import { searchDocs } from "@/lib/docs";
export const dynamic = "force-dynamic";

// GET ?q= → every doc's titles, section text and Lannon's own notes that hold the words.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return NextResponse.json({ q, hits: searchDocs(q) }, { headers: { "Cache-Control": "no-store" } });
}
