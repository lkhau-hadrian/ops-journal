// Plan to verify (gh#207): a plan waits on Lannon's approval. The needs-you LED from StatusDot,
// blinking blue, with its words beside it, never colour alone. On the task lead's card and the
// issue leaf (a click on the card opens the plan), before the key on its Gantt row, and for the
// Workshop's header (F6b) to drop in. Nothing is stored: it's the plan file's status, read each time.
import type { Verify } from "@/lib/plan";
import { StatusDot } from "./status-dot";

/** `rev`: its revision after the words, as the task lead's card shows it ("Plan to verify · r2"). */
export function VerifyMark({ v, compact, rev }: { v: Verify; compact?: boolean; rev?: boolean }) {
  const tip = `Revision ${v.revision} waits on your approval, since ${new Date(v.since).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}: open it to approve or change it`;
  return <span className={`vfy${compact ? " s" : ""}`} title={tip}><StatusDot dot="waiting" />{v.words}{rev && !v.words.includes(`r${v.revision}`) ? ` · r${v.revision}` : ""}</span>;
}
