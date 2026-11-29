"use client";
// The ticket Workshop (gh#193 §6, docs/ticket-workshop.md; F6b): one place for a planned ticket.
// Its header (the plan's state, the red dot while it waits on Lannon, Approve and Change, a slot
// for auto mode's switch), #174's steps and design linked by hover, and an inspector: the plan as
// proposed, or the step picked (its criteria, branch, PR and rounds: the Workspace tab's facts).
// It lays itself out by its own width: one column in the map's middle panel, the inspector beside
// on a page. Read only, except Approve and Change, which are /api/plan's as before. Client component.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { planLine, toVerify, type Plan } from "@/lib/plan";
import type { WorkshopData } from "@v2/lib/workshop";
import { AskOptions } from "./ask-options";
import { DesignPicture, PlanGraph } from "./plan-view";
import { PlanScoreboard } from "./plan-score";
import { planProposal, ProposalActions } from "./proposal";

type Pick = { kind: "step"; id: string } | null;

/** /api/workshop/<KEY>, asked again 4 s after each answer, never while one is out or the tab is hidden. */
function useWorkshop(key: string) {
  const [d, setD] = useState<WorkshopData | null>(null);
  const [err, setErr] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true, timer = 0;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        const r = await fetch(`/api/workshop/${encodeURIComponent(key)}`, { cache: "no-store" }).catch(() => null);
        const b = r ? await r.json().catch(() => null) : null;
        if (!alive) return;
        if (r?.ok && b) { setD(b); setErr(""); } else setErr(b?.error ?? "Couldn't reach Mission Control");
      }
      if (alive) timer = window.setTimeout(tick, 4000);
    };
    void tick();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [key, n]);
  return { d, err, reload: () => setN((x) => x + 1) };
}

/** Its own width: 1 column (the middle panel), 2 on a page. */
function useCols(): [React.RefCallback<HTMLElement>, number] {
  const [cols, setCols] = useState(1);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    ro.current = new ResizeObserver(([e]) => { const w = e.contentRect.width; setCols(w >= 1060 ? 2 : 1); });
    ro.current.observe(el);
  }, []);
  return [ref, cols];
}

/** The panes' one hover state: the step under the pointer or the focus, lit in the steps and in the design. */
function useLinked() {
  const [focus, setFocus] = useState<string | null>(null);
  return { focus, setFocus, lit: { steps: focus ? [focus] : [] } };
}

/**
 * `size` "panel" is the map's middle slot (its own header, Open full, ×); "page" sits under the
 * ticket page's header. `title` and `href` come from whoever opens it (the map's seat, the page);
 * `auto` is the slot auto mode's switch takes (gh#193 §8).
 */
export function Workshop({ ticketKey, title, href, size, color, auto, onClose, onChat, onToast }: { ticketKey: string; title?: string; href?: string; size: "panel" | "page"; color?: string | null; auto?: React.ReactNode; onClose?: () => void; onChat?: () => void; onToast?: (t: string) => void }) {
  const { d, err, reload } = useWorkshop(ticketKey);
  const [ref, cols] = useCols();
  const { focus, setFocus, lit } = useLinked();
  const [picked, setPicked] = useState<Pick>(null);
  const toast = onToast ?? (() => {});
  if (!d) return <Frame size={size} title={title} ticketKey={ticketKey} href={href} color={color} onClose={onClose} onChat={onChat}><p className={err ? "pc-err" : "pc-wait"}>{err || "Reading the plan…"}</p></Frame>;
  const p = d.plan, verify = toVerify(p);
  const pickStep = (id: string) => setPicked({ kind: "step", id });

  const line = planLine({ key: p.key, revision: p.revision, status: p.status, steps: p.steps.map((s) => ({ ...s, box: d.states[s.id] })), asking: !!d.ask });
  const steps = p.steps.map((s) => ({ ...s, box: d.states[s.id] }));
  const lightStep = (id: string | null) => setFocus(id);
  const stepsAndDesign = (
    <>
      <Sec h="Steps" note="what waits on what · click a step for its details"><PlanGraph steps={steps} lit={focus} also={lit.steps} onLight={lightStep} onStep={(s) => pickStep(s.id)} wrap={cols === 1 ? 3 : undefined} /></Sec>
      <Sec h="Design"><DesignPicture design={p.design} also={lit.steps} onLight={lightStep} wrap={cols === 1 ? 3 : undefined} /></Sec>
    </>
  );
  const label = picked ? picked.id : "";
  const inspector = picked ? <Inspector d={d} picked={picked} /> : <PlanDetail d={d} ticketKey={ticketKey} onToast={toast} onDone={reload} />;
  const head = (
    <div className={`wk-h s-${p.status}`}>
      {verify && <span className="wk-verify" title={`Since ${verify.since.slice(0, 16).replace("T", " ")}`}><i aria-hidden="true" />{verify.words}</span>}
      <span className="wk-line">{line}</span>
      {d.findings.some((f) => f.level === "error") && <span className="wk-bad">no longer passes the check</span>}
      <span className="wk-sp" />
      <ProposalActions p={planProposal(ticketKey, p)} onToast={toast} onDone={reload} />
      {auto}
      {size === "page" && href && <Link href={`${href}?view=stages`} className="wk-link">Jira stages ↗</Link>}
    </div>
  );
  const score = size === "page" && p.status === "approved" && <div className="wk-score"><PlanScoreboard ticketKey={ticketKey} /></div>;
  return (
    <Frame size={size} title={title} ticketKey={ticketKey} href={href} color={color} onClose={onClose} onChat={onChat}>
      <div ref={ref} className={`wk c${cols}`}>
        {head}
        {cols === 1 ? (
          <div className="wk-one">{picked && <Sec h={label} onClear={() => setPicked(null)}>{inspector}</Sec>}{stepsAndDesign}{!picked && <Sec h="The plan">{inspector}</Sec>}</div>
        ) : (
          <div className="wk-two"><div className="wk-col">{stepsAndDesign}</div><div className="wk-col wk-insp">{picked && <div className="wk-sec-h wk-pad"><h4>{label}</h4><button type="button" className="wk-x" onClick={() => setPicked(null)} aria-label="Back to the plan">×</button></div>}{inspector}</div></div>
        )}
        {score}
      </div>
    </Frame>
  );
}

/** The middle panel's slot (its header, Open full, ×) or the page's plain frame. */
function Frame({ size, title, ticketKey, href, color, onClose, onChat, children }: { size: "panel" | "page"; title?: string; ticketKey: string; href?: string; color?: string | null; onClose?: () => void; onChat?: () => void; children: React.ReactNode }) {
  if (size === "page") return <div className="wk-page" data-keep-scroll="wk-page">{children}</div>;
  return (
    <aside className="cvs wk-slot" style={color ? ({ "--cvs": color } as React.CSSProperties) : undefined} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <header className="cvs-h">
        <div className="cvs-h-l"><div className="cvs-k">The Workshop · <span className="mono">{ticketKey}</span></div>{title && <h3>{title}</h3>}</div>
        <div className="cvs-h-r">
          {onChat && <div className="cvs-seg" role="group" aria-label="View"><button type="button" className="on" aria-pressed="true">Workshop</button><button type="button" onClick={onChat}>Chat</button></div>}
          {href && <Link href={href} className="wk-link">Open full ↗</Link>}
          {onClose && <button type="button" className="cvs-x" onClick={onClose} aria-label="Close">×</button>}
        </div>
      </header>
      <div className="cvs-body wk-body">{children}</div>
    </aside>
  );
}

const Sec = ({ h, note, onClear, children }: { h: string; note?: string; onClear?: () => void; children: React.ReactNode }) => (
  <section className="wk-sec"><div className="wk-sec-h"><h4>{h}</h4>{note && <span>{note}</span>}{onClear && <button type="button" className="wk-x" onClick={onClear} aria-label="Close the details">×</button>}</div>{children}</section>
);

/** Nothing picked: the plan itself, as the Planner proposed it, and its open question. */
function PlanDetail({ d, ticketKey, onToast, onDone }: { d: WorkshopData; ticketKey: string; onToast: (t: string) => void; onDone: () => void }) {
  const p = d.plan, warns = p.warnings ?? [], errs = d.findings.filter((f) => f.level === "error");
  return (
    <div className="wk-detail">
      {p.summary && <p className="pc-sum">{p.summary}</p>}
      {p.agents?.why && <p className="wk-why">{p.agents.why}</p>}
      {errs.length > 0 && <ul className="pc-warn">{errs.map((f, i) => <li key={i}><b>Refused now</b> {f.text}</li>)}</ul>}
      {warns.length > 0 && <ul className="pc-warn">{warns.map((w, i) => <li key={i}><b>Warning</b> {w.text}</li>)}</ul>}
      {d.ask && <AskOptions ask={d.ask} ticketKey={ticketKey} planner onToast={onToast} onDone={onDone} />}
      {p.changes.length > 0 && <p className="pc-changes">Your changes so far: {p.changes.map((c) => `r${c.revision}: “${c.note}”`).join(" · ")}</p>}
      {d.revisions.length > 1 && <p className="quiet wk-small">Revisions: {d.revisions.map((r) => `r${r.revision} ${r.status}`).join(" · ")}</p>}
    </div>
  );
}

const VERDICT: Record<string, string> = { approved: "approved", changes: "sent back" };
/** A step picked: what it is, what it's held to, and where its loop stands. */
function Inspector({ d, picked }: { d: WorkshopData; picked: NonNullable<Pick> }) {
  const s = d.plan.steps.find((x) => x.id === picked.id) as Plan["steps"][number] | undefined, f = d.steps[picked.id], b = d.states[picked.id];
  if (!s) return null;
  return (
    <div className="wk-detail">
      <p><b>{s.id} · {s.title}</b> <span className="quiet">{s.subtask ?? "sub-task made on approve"}</span></p>
      <p className="wk-small">{b?.word}{b?.why ? `: ${b.why}` : ""} · {s.size.est}{s.size.loc ? ` ~${s.size.loc} lines` : ""}{s.depends_on.length ? ` · waits on ${s.depends_on.join(", ")}` : ""}</p>
      <h5>Acceptance criteria</h5><ol className="wk-list">{s.criteria.map((c, i) => <li key={i}>{c}</li>)}</ol>
      {(s.do_not_touch ?? []).length > 0 && <><h5>Do not touch</h5><ul className="wk-list">{s.do_not_touch!.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
      {s.changes.length > 0 && <><h5>Changes</h5><ul className="wk-list mono">{s.changes.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
      {f ? <>
        <h5>Its loop</h5>
        <p className="wk-small mono">{f.branch} · {f.worktree}</p>
        {f.pr && <p className="wk-small"><a href={f.pr.url} target="_blank" rel="noreferrer">PR #{f.pr.number}</a></p>}
        {f.rounds.length > 0 && <ol className="wk-list">{f.rounds.map((r, i) => <li key={i}><b>{VERDICT[r.verdict] ?? r.verdict}</b> {r.at.slice(5, 16).replace("T", " ")}{r.notes && <span className="quiet"> · {r.notes.slice(0, 240)}</span>}</li>)}</ol>}
      </> : <p className="quiet wk-small">Not started: its Builder opens when everything it waits on is approved.</p>}
    </div>
  );
}
