"use client";
// Auto mode on the Workshop (gh#193 193-7, docs/ticket-workshop.md §8): the switch in the header
// (POST /api/auto/<KEY>, ops auto, a decision-log line) and what it held back from Needs you. It never
// approves the plan or merges: those stay his buttons. Client component: types only.
import { useState } from "react";
import type { WorkshopData } from "@v2/lib/workshop";

const pt = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hour12: false });
const CASE: Record<string, string> = { question: "a question with a default", "question-waited": "a question, again", escalate: "the task lead's triage", stuck: "a stuck seat, with the task lead", complete: "a step's report", window: "a closed window" };

/** "Auto · off" or "Auto · on since 14:05 PT": one press flips it; it applies once the plan is approved. */
export function AutoSwitch({ d, onToast, onDone }: { d: WorkshopData; onToast: (t: string) => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const m = d.auto.mode, on = !!m?.on;
  const flip = async () => {
    setBusy(true);
    const r = await fetch(`/api/auto/${encodeURIComponent(d.key)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: !on }) }).catch(() => null);
    const b = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { onToast(`Couldn't: ${b?.error ?? "Mission Control didn't answer"}`); return; }
    onToast(b.note ?? `Auto mode ${on ? "off" : "on"}`);
    onDone();
  };
  const word = on ? `Auto · on since ${pt(m!.at)} PT` : "Auto · off";
  const why = on ? `On by ${m!.by}: it runs to PRs ready without stopping for you. A must-ask question, a PR to merge and a login still reach you. Press to turn it off.` : "Press to let it run to PRs ready without stopping for you, once you approve the plan. It never approves or merges, and a must-ask question still reaches you.";
  return (
    <button type="button" className={`wk-auto${on ? " on" : ""}`} aria-pressed={on} disabled={busy} onClick={() => void flip()} title={why}>
      {busy ? "Switching…" : word}{on && d.plan.status !== "approved" && <span className="quiet"> · once approved</span>}
    </button>
  );
}

/** What auto mode held back from Needs you, newest first: on the Workshop instead of his bell. */
export function HeldList({ d }: { d: WorkshopData }) {
  const h = d.auto.held;
  if (!h.length) return null;
  return (
    <div className="wk-held">
      <h5>Auto mode held back {h.length === 1 ? "one ping" : `${h.length} pings`}</h5>
      <ul className="wk-list">{h.map((x, i) => <li key={i}><span className="mono quiet">{pt(x.at)}</span> {x.title}<span className="quiet"> · {CASE[x.case] ?? x.case}</span></li>)}</ul>
    </div>
  );
}
