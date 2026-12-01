"use client";
// Awaiting your approval (gh#404): one row per thing waiting on Lannon's word, newest first. The row itself is
// never a button: only its own Approve (ProposalActions, pinned to the revision it shows), its answer options
// on a must-ask, or Open. After an answer the row leaves the list. A Needs you line opens /approve#<row id>.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Waiting } from "@/lib/approvals";
import { deptColor, deptName } from "@v2/lib/depts";
import { AskOptions } from "./ask-options";
import { ProposalActions, proposalOfRow } from "./proposal";

const KIND: Record<Waiting["kind"], string> = { plan: "Plan", northstar: "North star", roadmap: "Roadmap", ask: "Must-ask", merge: "Merge" };
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

/** The rows and their count, re-read every 15 seconds and whenever an answer goes (mc:approve). */
export function useApprovals() {
  const [d, setD] = useState<{ rows: Waiting[]; count: number } | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/approve", { cache: "no-store" }).catch(() => null);
    if (r?.ok) setD((await r.json()) as { rows: Waiting[]; count: number });
  }, []);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    const on = () => void load();
    window.addEventListener("mc:approve", on);
    return () => { window.clearInterval(t); window.removeEventListener("mc:approve", on); };
  }, [load]);
  return d;
}

/** The whole list, or (`match`, `bare`) one level's own rows inside its Needs you (gh#427), with the same buttons. */
export function ApproveList({ match, bare, empty }: { match?: (r: Waiting) => boolean; bare?: boolean; empty?: React.ReactNode } = {}) {
  const d = useApprovals();
  const [toast, setToast] = useState("");
  const [lit, setLit] = useState("");
  const [gone, setGone] = useState<Set<string>>(new Set());
  useEffect(() => {
    const read = () => setLit(decodeURIComponent(window.location.hash.slice(1)));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => { if (lit && d) document.getElementById(lit)?.scrollIntoView({ block: "center" }); }, [lit, d]);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(""), 6000); return () => window.clearTimeout(t); }, [toast]);
  const done = (id: string) => { setGone((g) => new Set(g).add(id)); window.dispatchEvent(new Event("mc:approve")); };
  const rows = (d?.rows ?? []).filter((r) => !gone.has(r.id) && (!match || match(r)));
  if (bare) return rows.length ? (
    <>
      <ol className="ap-list">{rows.map((r) => <Row key={r.id} r={r} lit={false} onToast={setToast} onDone={() => done(r.id)} />)}</ol>
      {toast && <div className="ap-toast" role="status">{toast}</div>}
    </>
  ) : <>{empty ?? null}</>;
  return (
    <div className="ap">
      <header className="ap-head">
        <h1>Awaiting your approval</h1>
        <p className="quiet">{!d ? "Reading…" : rows.length ? `${rows.length} waiting on your word, newest first. Only a row's own button approves it.` : "Nothing waits on you right now."}</p>
      </header>
      <ol className="ap-list">
        {rows.map((r) => <Row key={r.id} r={r} lit={r.id === lit} onToast={setToast} onDone={() => done(r.id)} />)}
      </ol>
      {toast && <div className="ap-toast" role="status">{toast}</div>}
    </div>
  );
}

function Row({ r, lit, onToast, onDone }: { r: Waiting; lit: boolean; onToast: (t: string) => void; onDone: () => void }) {
  const p = proposalOfRow(r);
  const color = deptColor(r.dept);
  const ext = r.kind === "merge";
  return (
    <li id={r.id} className={`ap-row k-${r.kind}${lit ? " lit" : ""}`} style={color ? { "--dept": color } as React.CSSProperties : undefined}>
      <div className="ap-top">
        <span className={`ap-kind k-${r.kind}`}>{r.what}</span>
        <span className="ap-key mono">{r.key}</span>
        {r.dept && <span className="ap-dept"><i />{deptName(r.dept)}</span>}
        {r.epic && r.epic !== r.key && <span className="ap-epic">Epic <span className="mono">{r.epic}</span></span>}
        <time dateTime={r.since} suppressHydrationWarning>{when(r.since)}</time>
      </div>
      <p className="ap-title">{r.title ?? (r.kind === "roadmap" || r.kind === "northstar" ? `${KIND[r.kind]} for ${r.key}` : r.key)}</p>
      <p className="ap-line">{r.line}</p>
      <p className="ap-by quiet">{r.kind === "ask" ? "Asked by" : r.kind === "merge" ? "In" : "Proposed by"} {r.by}</p>
      <div className="ap-acts">
        {p && <ProposalActions p={p} onToast={onToast} onDone={onDone} />}
        {r.kind === "ask" && r.ask && <AskOptions ask={r.ask} ticketKey={r.key} subtask={r.subtask} agent={r.agent} planner={r.planner} onToast={onToast} onDone={onDone} />}
        {ext ? <a className="ap-open" href={r.open} target="_blank" rel="noreferrer">Open PR #{r.pr?.number} ↗</a> : <Link className="ap-open" href={r.open}>Open {r.kind === "plan" ? "the Workshop" : r.kind === "ask" ? "its Workshop" : `the ${KIND[r.kind].toLowerCase()}`} →</Link>}
      </div>
    </li>
  );
}
