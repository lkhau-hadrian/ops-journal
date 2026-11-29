"use client";
// Approve and Change on whatever waits on Lannon's word (gh#193 F6b): a ticket's plan today, a
// project's roadmap (gh#195) and an epic's north star (gh#326), through one adapter, so both carry the same buttons and the same
// rule: Approve pins the revision on screen; Change sends his note and the next revision replaces it.
import { useState } from "react";

export type Proposal = { kind: "plan" | "roadmap" | "northstar"; key: string; status: string; revision: number; approve: (revision: number) => Promise<unknown>; change: (note: string) => Promise<unknown> };

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
  return b;
}

/** A ticket's plan as a proposal: its buttons post to /api/plan/<KEY> as they always have. */
export const planProposal = (key: string, p: { status: string; revision: number }): Proposal => ({
  kind: "plan", key, status: p.status, revision: p.revision,
  approve: (revision) => post(`/api/plan/${encodeURIComponent(key)}`, { action: "approve", revision }),
  change: (note) => post(`/api/plan/${encodeURIComponent(key)}`, { action: "change", note }),
});

/** An epic's roadmap as a proposal (gh#195 195-4): its buttons post to /api/roadmap/<EPIC>, which runs ops roadmap as Lannon. */
export const roadmapProposal = (epic: string, r: { status: string; revision: number }): Proposal => ({
  kind: "roadmap", key: epic, status: r.status, revision: r.revision,
  approve: (revision) => post(`/api/roadmap/${encodeURIComponent(epic)}`, { action: "approve", revision }),
  change: (note) => post(`/api/roadmap/${encodeURIComponent(epic)}`, { action: "change", note }),
});

/** An epic's north star as a proposal (gh#326): Approve v<n>, and Refuse… in place of Change… (his words drop the version). */
export const northStarProposal = (epic: string, ns: { status: string; version: number }): Proposal => ({
  kind: "northstar", key: epic, status: ns.status, revision: ns.version,
  approve: (version) => post(`/api/roadmap/${encodeURIComponent(epic)}`, { action: "northstar-approve", version }),
  change: (note) => post(`/api/roadmap/${encodeURIComponent(epic)}`, { action: "northstar-refuse", version: ns.version, note }),
});

const WHO: Record<Proposal["kind"], string> = { plan: "the Planner", roadmap: "the project manager", northstar: "the project manager" };

/** Approve r<n> and Change… while it's proposed, and the note box Change opens. Nothing while it isn't. */
export function ProposalActions({ p, hint, onToast, onDone }: { p: Proposal; hint?: string; onToast?: (t: string) => void; onDone?: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (p.status !== "proposed") return null;
  const star = p.kind === "northstar", n = `${star ? "v" : "r"}${p.revision}`;
  const act = async (done: string | ((res: unknown) => string), fn: () => Promise<unknown>) => {
    setBusy(true);
    try { const res = await fn(); onToast?.(typeof done === "string" ? done : done(res)); setNote(null); onDone?.(); } catch (e) { onToast?.(`Couldn't: ${(e as Error).message}`); }
    setBusy(false);
  };
  return (
    <>
      <div className="pc-acts">
        <button type="button" className="pri" disabled={busy || note !== null} onClick={() => void act(p.kind === "plan" ? `Approved plan r${p.revision}. Nothing is built yet: steps start once the scheduler runs them` : star ? `Approved the north star v${p.revision}. Plans under the epic are drawn against it now` : (res: unknown) => `Approved the roadmap r${p.revision}. ${(res as { note?: string } | null)?.note ?? "Its dates go to Jira; Due date is left alone."}`, () => p.approve(p.revision))}>Approve {n}</button>
        <button type="button" disabled={busy} onClick={() => setNote(note === null ? "" : null)} aria-expanded={note !== null}>{star ? "Refuse…" : "Change…"}</button>
        {hint && <span className="quiet">{hint}</span>}
      </div>
      {note !== null && (
        <form className="pc-note" onSubmit={(e) => { e.preventDefault(); const t = note.trim(); if (t) void act(star ? `Refused ${n}: ${WHO[p.kind]} hears why, and the approved version stays` : `Sent to ${WHO[p.kind]}: it redraws, and the next revision replaces this one`, () => p.change(t)); }}>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder={star ? "Why you refuse it…" : `What to change in the ${p.kind}…`} autoFocus onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }} />
          <div><button type="submit" className="pri" disabled={!note.trim() || busy}>{star ? `Refuse ${n}` : `Send to ${WHO[p.kind]}`}</button><button type="button" onClick={() => setNote(null)}>Cancel</button><span className="quiet">⌘↵ sends</span></div>
        </form>
      )}
    </>
  );
}
