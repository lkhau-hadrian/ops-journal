"use client";
// What the flow map's side panels share (gh#389): the panel in its seat's colour with its close
// button, what a seat asks you and its PR, and a seat's last report.
import * as React from "react";
import { useState } from "react";
import type { Seat } from "@v2/lib/flow";
import { ago, colorOf, HEALTH } from "@v2/lib/flow-ui";
import { AskOptions } from "../ask-options";

export function Panel({ s, onClose, children }: { s: Seat; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fm-panel" style={{ "--c": colorOf(s) } as React.CSSProperties}>
      <button type="button" className="sm-x" onClick={onClose} aria-label="Close">×</button>
      {children}
    </div>
  );
}

/** What it asks you, its question as buttons, and its open PR. */
export function Asks({ s, toast }: { s: Seat; toast: (t: string) => void }) {
  return (
    <>
      {s.ask && <p className="fm-p-ask"><b>Asking you:</b> {s.ask}</p>}
      {s.question && <AskOptions ask={s.question.ask} ticketKey={s.question.key} subtask={s.question.subtask} agent={s.question.agent} onToast={toast} />}
      {s.pr && <a className={`fm-p-pr on-${s.pr.waits.on}`} href={s.pr.url} target="_blank" rel="noreferrer"><b>PR #{s.pr.number}</b> {s.pr.waits.why} ↗</a>}
    </>
  );
}

/** A panel's button doing its thing: busy while it runs, then a toast with what it did (said) or why it couldn't. */
export function useAct(toast: (t: string) => void, said: (label: string, r: unknown) => string = (label) => label) {
  const [busy, setBusy] = useState("");
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try { const r = await fn(); toast(said(label, r)); } catch (e) { toast(`Couldn't: ${(e as Error).message}`); }
    setBusy("");
  };
  return { busy, act };
}

export function ReportBlock({ r, now }: { r: NonNullable<Seat["report"]>; now: number }) {
  return (
    <>
      <h4>Its report · {ago(r.at, now)}{r.by === "rollup" ? " · rolled up" : ""}</h4>
      <p><span className={`fm-h ${r.health}`}>{HEALTH[r.health]}</span> {r.headline}</p>
      {r.needsLannon.length > 0 && <><h5>Needs you</h5><ul>{r.needsLannon.map((n, i) => <li key={i}>{n}</li>)}</ul></>}
      {r.blocked.length > 0 && <><h5>Blocked</h5><ul>{r.blocked.map((b, i) => <li key={i}>{b.what} <span className="quiet">on {b.on}</span></li>)}</ul></>}
    </>
  );
}
