import { TodayV2 } from "@/components/today-v2";
import { isDay, localDate, readDay } from "@/lib/day";
export const dynamic = "force-dynamic";
// Today is Today v2: the day as it went, built from the terminals. ?date=YYYY-MM-DD opens
// another day. The old Today (the board) still lives at /board.
export default async function Home({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const q = (await searchParams).date;
  const today = localDate();
  const date = isDay(q) ? q : today;
  return <TodayV2 key={date} initial={readDay(date)} date={date} today={today} />;
}
