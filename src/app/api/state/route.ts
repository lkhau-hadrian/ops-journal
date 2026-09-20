import { NextResponse } from "next/server";
import { listProjects, listTickets } from "@/lib/store";
export const dynamic = "force-dynamic";
export function GET() {
  return NextResponse.json({ projects: listProjects(), tickets: listTickets(), now: new Date().toISOString() });
}
