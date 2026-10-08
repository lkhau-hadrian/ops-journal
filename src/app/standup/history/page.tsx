import { StandupHistory } from "@/components/standup-history";
import { listStandups, todayDate } from "@/lib/standup";
export const dynamic = "force-dynamic";
export default function StandupHistoryPage() { return <StandupHistory days={listStandups()} today={todayDate()} />; }
