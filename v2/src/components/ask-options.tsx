"use client";
// A seat's question with its options as buttons (gh#171): the recommended one marked, and when
// the default applies ("Goes with (b) … at 3:40pm") or that it never will (a must-ask). Pressing
// one answers the seat through POST /api/answer: `ops agent tell`, typed into its window as every
// answer is, and one line in the ticket's decision log.
import { useState } from "react";
import { fallbackLine, letter, type Ask } from "@/lib/ask";

export function AskOptions({ ask, ticketKey, subtask, agent, planner, onDone, onToast }: { ask: Ask; ticketKey: string; subtask?: string | null; agent?: string; planner?: boolean; onDone?: () => void; onToast?: (t: string) => void }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [now] = useState(() => Date.now()); // the clock the default's time is read against: "today" or a weekday
  const press = async (i: number) => {
    setBusy(i); setErr("");
    try {
      const r = await fetch("/api/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: ticketKey, subtask, agent, ...(planner ? { planner: true } : {}), question: ask.id, choice: i }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
      onToast?.(`Answered: (${letter(i)}) ${ask.options[i]}`);
      onDone?.();
    } catch (e) { setErr((e as Error).message); onToast?.(`Couldn't: ${(e as Error).message}`); }
    setBusy(null);
  };
  return (
    <div className="ask-opts">
      <ol>
        {ask.options.map((o, i) => (
          <li key={i}>
            <button type="button" className={i === ask.recommend ? "rec" : ""} disabled={busy !== null} onClick={() => void press(i)} title={i === ask.recommend ? `Recommended: ${ask.because}` : undefined}>
              <b>{letter(i)}</b><span>{o}</span>{i === ask.recommend && <em>Recommended</em>}
            </button>
          </li>
        ))}
      </ol>
      <p className="ask-why"><b>Why {letter(ask.recommend)}:</b> {ask.because}</p>
      <p className={`ask-by${ask.mustAsk ? " must" : ""}`} suppressHydrationWarning>{fallbackLine(ask, now)}</p>
      {err && <p className="ask-err">{err}</p>}
    </div>
  );
}
