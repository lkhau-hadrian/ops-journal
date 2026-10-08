import { NextResponse } from "next/server";
import { generateDay, isDay, listDays, localDate, readDay } from "@/lib/day";
export const dynamic = "force-dynamic";
// GET  /api/day[?date=YYYY-MM-DD]   that day as last generated (today by default), and every saved day.
// POST /api/day { date? }           build the day from its terminals and save it. Takes a minute or two.
export function GET(req: Request) {
  const d = new URL(req.url).searchParams.get("date");
  const date = isDay(d) ? d : localDate();
  return NextResponse.json({ date, day: readDay(date), days: listDays() });
}
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { date?: string };
  const r = generateDay(isDay(body.date) ? body.date : localDate());
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: 422 });
  return NextResponse.json({ day: r });
}
