import { NextResponse } from "next/server";
import { storeUpload } from "@/lib/upload";
export const dynamic = "force-dynamic";
// POST /api/standup/upload?name=<file>   a file dropped into the standup, kept in the "standup" artifacts folder.
export async function POST(req: Request) {
  const r = await storeUpload("standup", req);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, file: r.file, markdown: r.markdown });
}
