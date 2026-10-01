import { StandupView } from "@/components/standup-view";
import { readStandup } from "@/lib/standup";
export const dynamic = "force-dynamic";
export default function StandupPage() { return <StandupView initial={readStandup()} />; }
