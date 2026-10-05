import { NextResponse } from "next/server";
import { notesIndex } from "@/lib/notes-index";
export const dynamic = "force-dynamic";
// GET /api/notes — every ticket that has notes, newest first, with its dated entries.
export function GET() { return NextResponse.json({ tickets: notesIndex() }); }
