import { DaysHistory } from "@/components/days-history";
import { daySummaries, localDate } from "@/lib/day";
export const dynamic = "force-dynamic";
export default function DaysPage() { return <DaysHistory days={daySummaries()} today={localDate()} />; }
