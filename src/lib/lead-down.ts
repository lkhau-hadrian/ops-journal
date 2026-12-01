// A task lead not running (gh#442, FLOOR-21). ENTAPPS-746, 30 Nov: the PM's tell sat unread in the
// lead's inbox with no window to ring, and nothing said so. Work unread in its inbox for over a beat,
// with no live window, while its ticket is open with work in flight: stuck, task lead not running,
// said once per message, and Mission Control resumes its conversation itself, the way the loop's
// beat wakes a Reviewer or Builder (gh#413). Lannon hears only if that wake fails. Pure: the
// windows, the inbox and the wake are handed in.
import { ACTIVE, log, type Crew } from "./crew.ts";
import type { InboxMsg } from "./inbox.ts";
import { BEAT_MS } from "./loop-beat.ts";

export type LeadDownIo = {
  /** The lead's unread inbox files, oldest first. */
  unread: () => InboxMsg[];
  /** Its live window, if any. */
  live: () => string | null;
  /** Its Mission Control ticket is open (a closed ticket's lead is never woken). */
  open: () => boolean;
  /** Resumes its newest conversation: the window, or why it couldn't. */
  wake: () => { surface: string } | { why: string };
  ping: (p: { title: string; body: string }) => void;
  /** The lead found not running with unread work, once per message: a defect (gh#461). */
  defect?: (msg: InboxMsg) => void;
  at?: string;
};

const LIVE_STATES = ["queued", "building", "in review", "changes", "pr-open"];

/** Work in flight on the ticket: an item on its loop or a plan step, an issue's step not merged, or an old agent working. */
export function inFlight(c: Crew): boolean {
  const items = [...(c.loop?.items ?? []), ...Object.values(c.plan?.steps ?? {}).flatMap((l) => l.items)];
  if (items.some((i) => LIVE_STATES.includes(i.state))) return true;
  if (Object.values(c.plan?.issue ?? {}).some((s) => !s.pr?.merged && !s.pr?.closed)) return true;
  return c.workers.some((w) => ACTIVE.includes(w.state));
}

/** One beat for the task lead: the line it logged (null when nothing was due). */
export function leadDown(c: Crew, io: LeadDownIo): string | null {
  const at = io.at ?? new Date().toISOString();
  const waiting = io.unread().find((m) => Date.parse(at) - (Date.parse(m.at) || Date.parse(at)) >= BEAT_MS);
  if (!waiting || c.plan?.parked || !inFlight(c) || !io.open() || io.live()) return null; // a parked ticket's lead isn't woken (gh#436)
  const before = c.log.length;
  if (c.leadDown?.msg !== waiting.name) {
    c.leadDown = { msg: waiting.name, at };
    io.defect?.(waiting);
    log(c, `stuck: task lead not running. ${c.key}'s ${waiting.kind || "inbox"} message${waiting.from ? ` from ${waiting.from}` : ""} has waited unread in the task lead's inbox since ${waiting.at.slice(11, 16)} UTC with no live task lead window; Mission Control wakes it.`);
  }
  const w = io.wake();
  if ("surface" in w) log(c, `The task lead is woken on ${c.key}${w.surface ? ` (${w.surface})` : ""}: its conversation resumed, and its inbox doorbell rings there.`);
  else if (!c.leadDown!.failed) {
    c.leadDown!.failed = at;
    io.ping({ title: `stuck: task lead not running on ${c.key}`, body: `Its ${waiting.kind || "inbox"} message has waited unread since ${waiting.at}, and Mission Control couldn't wake the task lead: ${w.why}. It tries again each beat.` });
  }
  return c.log.length > before ? c.log.at(-1)!.text : null;
}
