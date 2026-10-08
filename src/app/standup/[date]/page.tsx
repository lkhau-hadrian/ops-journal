import { notFound, redirect } from "next/navigation";
import { StandupView } from "@/components/standup-view";
import { isDate, listStandups, readStandup, todayDate } from "@/lib/standup";
export const dynamic = "force-dynamic";
// One past day's standup, as it was saved. Today's lives at /standup, where it can be regenerated.
export default async function StandupDayPage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  if (!isDate(date)) notFound();
  if (date === todayDate()) redirect("/standup");
  const s = readStandup(date); if (!s) notFound();
  const days = listStandups().map((d) => d.date);
  const i = days.indexOf(date);
  return <StandupView initial={s} day={date} older={days[i + 1] ?? null} newer={i > 0 ? days[i - 1] : null} />;
}
