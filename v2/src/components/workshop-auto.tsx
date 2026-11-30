"use client";
// Auto mode on the Workshop (gh#193 193-7, docs/ticket-workshop.md §8): the switch in the header
// (POST /api/auto/<KEY>, ops auto, a decision-log line) and what it held back from Needs you. It approves
// a proposed plan with no error for him (gh#345), its warnings said; merging stays his button. Client component: types only.
import { memo, useState } from "react";
import type { AutoMode } from "@/lib/auto";
import type { WorkshopData } from "@v2/lib/workshop";

const pt = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hour12: false });
const CASE: Record<string, string> = { question: "a question with a default", "question-waited": "a question, again", escalate: "the task lead's triage", stuck: "a stuck seat, with the task lead", complete: "a step's report", window: "a closed window" };

/** "Auto · off" or "Auto · on since 14:05 PT", a switch as the template draws it: one press flips it; it approves the next clean proposal, and runs an approved plan. */
export function AutoSwitch({ ticketKey, mode: m, approved, onToast, onDone }: { ticketKey: string; mode: AutoMode | null; approved: boolean; onToast: (t: string) => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const on = !!m?.on;
  const flip = async () => {
    setBusy(true);
    const r = await fetch(`/api/auto/${encodeURIComponent(ticketKey)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: !on }) }).catch(() => null);
    const b = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { onToast(`Couldn't: ${b?.error ?? "Mission Control didn't answer"}`); return; }
    onToast(b.note ?? `Auto mode ${on ? "off" : "on"}`);
    onDone();
  };
  const word = on ? `Auto · on since ${pt(m!.at)} PT, by ${m!.by === "Lannon" ? "you" : m!.by}` : "Auto · off";
  const why = on ? `On by ${m!.by}: a plan proposed with no error is approved for you (its warnings come to your bell as an FYI), and it runs to PRs ready without stopping for you. A plan with an error or a sub-task left out, a must-ask question, a PR to merge and a login still reach you. Press to turn it off.` : "Press to let it approve a plan with no error for you (its warnings come to your bell as an FYI) and run to PRs ready without stopping for you. It never merges, and a plan with an error or a sub-task left out, or a must-ask question, still waits on you.";
  return (
    <button type="button" className={`wk-auto${on ? " on" : ""}`} aria-pressed={on} disabled={busy} onClick={() => void flip()} title={why}>
      <span className="wk-sw" aria-hidden="true" />{busy ? "Switching…" : word}{on && !approved && <span className="quiet"> · this one waits on you</span>}
    </button>
  );
}

/** What auto mode held back from Needs you, newest first: on the Workshop instead of his bell (its section says so). */
export const HeldList = memo(function HeldList({ held: h }: { held: WorkshopData["auto"]["held"] }) {
  if (!h.length) return null;
  return (
    <div className="wk-held">
      <ul className="wk-list">{h.map((x, i) => <li key={i}><span className="mono quiet">{pt(x.at)}</span> {x.title}<span className="quiet"> · {CASE[x.case] ?? x.case}</span></li>)}</ul>
    </div>
  );
});
