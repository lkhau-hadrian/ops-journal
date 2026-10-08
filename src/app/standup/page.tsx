import { StandupView } from "@/components/standup-view";
import { listStandups, readStandup, todayDate } from "@/lib/standup";
export const dynamic = "force-dynamic";
export default function StandupPage() {
  const older = listStandups().find((d) => d.date < todayDate())?.date ?? null;
  return <StandupView initial={readStandup()} older={older} />;
}
