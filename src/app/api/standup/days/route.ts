import { NextResponse } from "next/server";
import { listStandups } from "@/lib/standup";
export const dynamic = "force-dynamic";
// GET /api/standup/days   every saved standup, newest first, with a one-line summary each.
export function GET() { return NextResponse.json({ days: listStandups() }); }
