import { NextResponse } from "next/server";
import { answerMerge, readMerges, type Answer } from "@/lib/merge-watch";
import { doneReportOf } from "@/lib/report";
import { service } from "@/lib/pm/service";
import { trackerJira } from "@/lib/pm/jira";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

// POST { id, answer: "done" | "later", key } → a merge's prepared Done (gh#416): Lannon's click comments the PR
// and the pod check on that sub-task, then moves its status to Done; only the status, never a date.
// POST { id, answer: "recheck" | "dismiss" } → a flagged merge: its checks run again on the next beat, or the flag goes.
export async function POST(req: Request) {
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { id?: string; answer?: string; key?: string } | null;
  if (!b?.id || !["done", "later", "recheck", "dismiss"].includes(b.answer ?? "")) return NextResponse.json({ error: "send { id, answer: done | later | recheck | dismiss, key? }" }, { status: 400 });
  const jira = trackerJira(), tracker = service(readMerges().merges.find((m) => m.id === b.id)?.dept ?? "legal");
  if (!jira || !tracker) return NextResponse.json({ error: "Jira isn't configured here" }, { status: 503 });
  const r = await answerMerge(b.id, b.answer as Answer, b.key, {
    isDone: async (k) => (await jira.get(k, ["status"])).fields.status.statusCategory.key === "done",
    comment: (k, body) => jira.addComment(k, body),
    done: (k) => tracker.update(k, { status: "done" }),
    hasReport: (sub) => !!doneReportOf(sub).done,
  });
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
}
