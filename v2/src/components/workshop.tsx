"use client";
// The ticket Workshop (gh#193 §6, docs/ticket-workshop.md; F6b, 193-2): one place for a planned
// ticket. Its header (the plan's state, the red dot while it waits on Lannon, Approve and Change, a
// slot for auto mode's switch), the agent graph, #174's steps and design, and an inspector, linked:
// hovering a step lights its lane and its checks, hovering a lane lights its steps (plan-agents.ts
// linked). Clicking an agent opens its session in place (#152's terminal, or its chat); clicking a
// step shows its criteria, branch, PR and rounds (the Workspace tab's facts). It lays itself out by
// its own width: one column in the map's middle panel, two at 1512 (the right one tabbed), three at
// 1920 (the inspector its own column, the panel's width). Read only, except Approve and Change,
// which are /api/plan's as before. Client component.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { agentGraph, agentStates, checkNode, checkWord, linked, type Focus } from "@/lib/plan-agents";
import { planLine, stepState, subsOf, toVerify, type Plan } from "@/lib/plan";
import type { SeatState } from "@v2/lib/status-dot";
import type { WorkshopData } from "@v2/lib/workshop";
import { AskOptions } from "./ask-options";
import { Conversation } from "./conversation";
import { BlueprintChange, DesignPicture, PlanGraph } from "./plan-view";
import { PlanScoreboard } from "./plan-score";
import { planProposal, ProposalActions } from "./proposal";
import { TerminalPane } from "./terminal";
import { AgentGraph } from "./workshop-graph";
import { Timeline } from "./workshop-time";
import { VerifyMark } from "./verify-mark";
import { KickoffView } from "./workshop-kickoff";
import { AutoSwitch, HeldList } from "./workshop-auto";
import { Inked, planInk } from "./ink-layer";
import { CheckForm, EditBar, linkEdit, useEdits, WaitsOn, type Edits } from "./workshop-edit";
import { WriteupPane } from "./writeup-pane";

type Pick = { kind: "node" | "step"; id: string } | null;

/** /api/workshop/<KEY>, asked again 4 s after each answer, never while one is out or the tab is hidden. */
function useWorkshop(key: string) {
  const [d, setD] = useState<WorkshopData | null>(null);
  const [err, setErr] = useState("");
  const [none, setNone] = useState(false); // no plan yet: the kick-off (193-4)
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true, timer = 0;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        const r = await fetch(`/api/workshop/${encodeURIComponent(key)}`, { cache: "no-store" }).catch(() => null);
        const b = r ? await r.json().catch(() => null) : null;
        if (!alive) return;
        if (r?.ok && b) { setD(b); setErr(""); setNone(false); } else { setErr(b?.error ?? "Couldn't reach Mission Control"); setNone(r?.status === 404); }
      }
      if (alive) timer = window.setTimeout(tick, 4000);
    };
    void tick();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [key, n]);
  return { d, err, none, reload: () => setN((x) => x + 1) };
}

/** Its own width: 1, 2 or 3 columns (the PM's Workshop, gh#195, lays itself out the same way). */
export function useCols(): [React.RefCallback<HTMLElement>, number] {
  const [cols, setCols] = useState(1);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    ro.current = new ResizeObserver(([e]) => { const w = e.contentRect.width; setCols(w >= 1700 ? 3 : w >= 1060 ? 2 : 1); });
    ro.current.observe(el);
  }, []);
  return [ref, cols];
}

/** The three panes' one hover state: what's under the pointer or the focus, and everything that lights with it. */
function useLinked(d: WorkshopData | null) {
  const [focus, setFocus] = useState<Focus | null>(null);
  return { focus, setFocus, lit: d ? linked(focus, d.graph, d.states) : { steps: [], nodes: [], rows: [] } };
}

/**
 * `size` "panel" is the map's middle slot (its own header, Open full, ×); "page" sits under the
 * ticket page's header. `title` and `href` come from whoever opens it (the map's seat, the page);
 * `auto` is the slot auto mode's switch takes (gh#193 §8).
 */
export function Workshop({ ticketKey, title, href, due, size, color, auto, onClose, onChat, onToast }: { ticketKey: string; title?: string; href?: string; due?: string | null; size: "panel" | "page"; color?: string | null; auto?: React.ReactNode; onClose?: () => void; onChat?: () => void; onToast?: (t: string) => void }) {
  const { d: saved, err, none, reload } = useWorkshop(ticketKey);
  const ed = useEdits(saved?.plan ?? null);
  // While he edits, every pane draws the draft: its agents, steps and boxes from the pure rules (193-5).
  const d = useMemo(() => {
    if (!saved || !ed.on || !ed.draft) return saved;
    const states = stepState(ed.draft), graph = agentGraph(ed.draft, saved.forecast.lanes);
    return { ...saved, plan: ed.draft, states, graph, agents: agentStates(ed.draft, states, graph) };
  }, [saved, ed.on, ed.draft]);
  const [ref, cols] = useCols();
  const { focus, setFocus, lit } = useLinked(d ?? null);
  const [picked, setPicked] = useState<Pick>(null);
  const [tab, setTab] = useState<"steps" | "pick">("steps");
  const [seatOpen, setSeatOpen] = useState(false);
  const toast = onToast ?? (() => {});
  if (!d && none) return <Frame size={size} title={title} ticketKey={ticketKey} href={href} color={color} onClose={onClose} onChat={onChat}><KickoffView ticketKey={ticketKey} onToast={toast} onDone={reload} /></Frame>;
  if (!d) return <Frame size={size} title={title} ticketKey={ticketKey} href={href} color={color} onClose={onClose} onChat={onChat}><p className={err ? "pc-err" : "pc-wait"}>{err || "Reading the plan…"}</p></Frame>;
  const p = d.plan, verify = toVerify(p);
  const pickNode = (id: string) => { setPicked({ kind: "node", id }); setTab("pick"); setSeatOpen(!!d.seats[id]); };
  const pickStep = (id: string) => { setPicked({ kind: "step", id }); setTab("pick"); setSeatOpen(false); };
  const seat = picked?.kind === "node" ? d.seats[picked.id] : undefined;
  const label = picked ? (picked.kind === "node" ? d.graph.nodes.find((n) => n.id === picked.id)?.label ?? picked.id : picked.id) : "";
  const seatPane = seat && seatOpen && <SeatPane key={seat.segmentId} label={`${label} · ${ticketKey}`} seat={seat} color={color} state={d.agents[picked!.id]} onBack={() => setSeatOpen(false)} />;
  // The middle panel: an open seat takes the whole slot, with the way back.
  if (size === "panel" && seatPane) return seatPane;

  const line = planLine({ key: p.key, revision: p.revision, status: p.status, steps: p.steps.map((s) => ({ ...s, box: d.states[s.id] })), asking: !!d.ask });
  const steps = p.steps.map((s) => ({ ...s, box: d.states[s.id] }));
  const lightStep = (id: string | null) => setFocus(id ? { kind: "step", id } : null);
  const stepsAndDesign = (
    <>
      <Sec h="Steps" note={ed.on ? "drag a step onto the one it should wait on · click one for what it waits on" : "what waits on what · click a step for its details"}><PlanGraph steps={steps} lit={focus?.kind === "step" ? focus.id : null} also={lit.steps} onLight={lightStep} onStep={(s) => pickStep(s.id)} onLink={ed.on ? (from, to) => ed.tryEdit(linkEdit(p, from, to)) : undefined} wrap={cols === 1 ? 3 : undefined} /></Sec>
      <Sec h="Design"><DesignPicture design={p.design} also={lit.steps} onLight={lightStep} wrap={cols === 1 ? 3 : undefined} />{p.blueprint && <BlueprintChange change={p.blueprint} />}</Sec>
    </>
  );
  const graph = <Sec h="Agents" note={cols === 1 ? "click one to open its session" : "click an agent to open its session in place"}><AgentGraph d={d} fresh={ed.on ? (p.agents?.checks ?? []).filter((c) => !saved!.plan.agents?.checks.some((x) => x.id === c.id)).map((c) => checkNode(c.id)) : []} dir={cols === 1 ? "tb" : "lr"} lit={lit.nodes} picked={picked?.kind === "node" ? picked.id : null} onHover={(id) => setFocus(id ? { kind: "node", id } : null)} onPick={pickNode} /></Sec>;
  const detail = ed.on ? <EditInspector ed={ed} plan={p} picked={picked} /> : picked ? <Inspector d={d} picked={picked} onSeat={() => setSeatOpen(true)} /> : <PlanDetail d={d} ticketKey={ticketKey} onToast={toast} onDone={reload} />;
  const inspector = seatPane || detail;
  const head = (
    <div className={`wk-h s-${p.status}`}>
      {verify && <VerifyMark v={verify} />}
      <span className="wk-line">{line}</span>
      {p.status === "approved" && p.approved?.by === "auto" && <span className="wk-autoby" title={p.approved.words}>Approved by Auto</span>}
      {d.findings.some((f) => f.level === "error") && <span className="wk-bad">no longer passes the check</span>}
      <span className="wk-sp" />
      {!ed.on && <ProposalActions p={planProposal(ticketKey, p)} onToast={toast} onDone={reload} />}
      {!ed.on && p.status === "proposed" && <button type="button" onClick={() => { ed.start(); setPicked(null); setSeatOpen(false); }} title="Add a verifier or a second reviewer, set the Builders at once, or drag a step's dependency; saved as the next revision, still yours to approve">Edit</button>}
      {auto ?? (!ed.on && d.auto?.allowed && <AutoSwitch d={d} onToast={toast} onDone={reload} />)}
      {size === "page" && href && <Link href={`${href}?view=stages`} className="wk-link">Jira stages ↗</Link>}
    </div>
  );
  const time = <Sec h="Timeline" note={`hatched: estimated · solid: what happened${due ? "" : " · no due date in Jira"}`}><Timeline d={d} due={due} lit={lit.rows} onHover={(id) => setFocus(id ? { kind: "row", id } : null)} /></Sec>;
  const score = size === "page" && p.status === "approved" && <div className="wk-score"><PlanScoreboard ticketKey={ticketKey} /></div>;
  return (
    <Frame size={size} title={title} ticketKey={ticketKey} href={href} color={color} onClose={onClose} onChat={onChat}>
      {/* His ink on the Workshop (gh#216): on a step, a part or a scoreboard row it's shared with every view of the plan; on anything else, this size's own. */}
      <Inked view={planInk(ticketKey)} host={`workshop-${size}`} draws={["step:", "part:", "state:", "score:"]}>
      <div ref={ref} className={`wk c${cols}`}>
        {head}
        {ed.on && <EditBar ed={ed} plan={saved!.plan} onSave={async (note) => { const e = await saveEdits(ticketKey, saved!.plan.revision, ed.edits, note); if (!e) { toast(`Saved as r${saved!.plan.revision + 1}: approve it when you're ready`); ed.stop(); reload(); } return e; }} />}
        {cols === 1 ? (
          <div className="wk-one">{graph}{picked && <Sec h={label} onClear={() => setPicked(null)}>{detail}</Sec>}{stepsAndDesign}{time}{!picked && <Sec h="The plan">{detail}</Sec>}</div>
        ) : cols === 2 ? (
          <><div className="wk-two"><div className="wk-col">{graph}{!picked && <Sec h="The plan">{detail}</Sec>}</div>
            <div className="wk-col"><div className="wk-tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === "steps" || !picked} className={tab === "steps" || !picked ? "on" : ""} onClick={() => setTab("steps")}>Steps and design</button>{picked && <button type="button" role="tab" aria-selected={tab === "pick"} className={tab === "pick" ? "on" : ""} onClick={() => setTab("pick")}>{label}</button>}</div>
              {tab === "steps" || !picked ? stepsAndDesign : <div className="wk-insp">{inspector}</div>}</div></div><div className="wk-full">{time}</div></>
        ) : (
          <div className="wk-three"><div className="wk-col">{graph}</div><div className="wk-col">{stepsAndDesign}</div><div className="wk-col wk-insp wk-tall">{inspector}</div><div className="wk-col wk-span">{time}</div></div>
        )}
        {score}
      </div>
      </Inked>
      {/* The ticket's write-up (gh#232): the doc's own page and ink, so it sits outside the Workshop's ink. */}
      <div className="wk-wu"><Sec h="The write-up" note={d.writeup ? "the ticket's eight parts, as in its doc" : undefined}><WriteupPane at={d.writeup ?? null} ticketKey={ticketKey} /></Sec></div>
    </Frame>
  );
}

/** The middle panel's slot (its header, Open full, ×) or the page's plain frame; `kicker` names whose Workshop it is. */
export function Frame({ size, title, ticketKey, href, color, onClose, onChat, kicker = "The Workshop", children }: { size: "panel" | "page"; title?: string; ticketKey: string; href?: string; color?: string | null; onClose?: () => void; onChat?: () => void; kicker?: string; children: React.ReactNode }) {
  if (size === "page") return <div className="wk-page" data-keep-scroll="wk-page">{children}</div>;
  return (
    <aside className="cvs wk-slot" style={color ? ({ "--cvs": color } as React.CSSProperties) : undefined} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <header className="cvs-h">
        <div className="cvs-h-l"><div className="cvs-k">{kicker} · <span className="mono">{ticketKey}</span></div>{title && <h3>{title}</h3>}</div>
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

export const Sec = ({ h, note, onClear, children }: { h: string; note?: string; onClear?: () => void; children: React.ReactNode }) => (
  <section className="wk-sec"><div className="wk-sec-h"><h4>{h}</h4>{note && <span>{note}</span>}{onClear && <button type="button" className="wk-x" onClick={onClear} aria-label="Close the details">×</button>}</div>{children}</section>
);

/** An agent's session in place: its live terminal when it has one, else its chat (#152's two panes). */
function SeatPane({ label, seat, color, state, onBack }: { label: string; seat: WorkshopData["seats"][string]; color?: string | null; state?: { state: string; word: string }; onBack: () => void }) {
  const [kind, setKind] = useState<"terminal" | "chat" | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/term/${seat.ticketId}/${seat.segmentId}`, { cache: "no-store" }).then((r) => r.json()).then((t: { kind: string }) => { if (alive) setKind(t.kind === "none" ? "chat" : "terminal"); }).catch(() => { if (alive) setKind("chat"); });
    return () => { alive = false; };
  }, [seat.ticketId, seat.segmentId]);
  // The header's state as the map reads a seat: at work, waiting on you, idle; off when its window is shut.
  const live: { state: SeatState; stuck: string | null } = { state: !seat.live ? "off" : state?.state === "building" || state?.state === "in review" ? "working" : state?.state === "waiting" ? "waiting" : "idle", stuck: state?.state === "stuck" ? state.word : null };
  return (
    <div className="wk-seat">
      {kind === "terminal" ? <TerminalPane label={label} ticketId={seat.ticketId} segmentId={seat.segmentId} color={color} seat={live} onChat={() => setKind("chat")} onClose={onBack} onPlan={onBack} />
        : kind === "chat" ? <Conversation label={label} ticketId={seat.ticketId} segmentId={seat.segmentId} onClose={onBack} onPlan={onBack} color={color} onTerminal={() => setKind("terminal")} />
        : <p className="pc-wait">Opening its session…</p>}
    </div>
  );
}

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
      {d.auto?.held && <HeldList d={d} />}
      {d.revisions.length > 1 && <p className="quiet wk-small">Revisions: {d.revisions.map((r) => `r${r.revision} ${r.status}`).join(" · ")}</p>}
    </div>
  );
}

const VERDICT: Record<string, string> = { approved: "approved", changes: "sent back" };
/** A step or an agent picked: what it is, what it's held to, and where it stands. */
function Inspector({ d, picked, onSeat }: { d: WorkshopData; picked: NonNullable<Pick>; onSeat: () => void }) {
  if (picked.kind === "step") {
    const s = d.plan.steps.find((x) => x.id === picked.id) as Plan["steps"][number] | undefined, f = d.steps[picked.id], b = d.states[picked.id];
    if (!s) return null;
    const subs = subsOf(s);
    return (
      <div className="wk-detail">
        <p><b>{s.id} · {s.title}</b> <span className="quiet">{subs.length > 1 ? `${subs.length} sub-tasks, one PR` : s.subtask ?? "sub-task made on approve"}</span></p>
        <p className="wk-small">{b?.word}{b?.why ? `: ${b.why}` : ""} · {s.size.est}{s.size.loc ? ` ~${s.size.loc} lines` : ""}{s.depends_on.length ? ` · waits on ${s.depends_on.join(", ")}` : ""}</p>
        {subs.length > 1 && <><h5>Its sub-tasks</h5><ul className="wk-list mono">{subs.map((k) => <li key={k}>{k}</li>)}</ul></>}
        {s.why && <p className="wk-why">{s.why}</p>}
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
  const n = d.graph.nodes.find((x) => x.id === picked.id), a = d.agents[picked.id], seat = d.seats[picked.id];
  if (!n) return null;
  const check = n.kind === "check" ? d.plan.agents?.checks.find((c) => `check:${c.id}` === n.id) : undefined;
  return (
    <div className="wk-detail">
      <p><b>{n.label}</b> <span className="quiet">{a?.word}</span></p>
      {check && <><p className="wk-small">{check.brief}</p><h5>It passes on</h5><ol className="wk-list">{check.criteria.map((c, i) => <li key={i}>{c}</li>)}</ol></>}
      {n.steps.length > 0 && n.kind !== "reviewer" && <p className="wk-small">Steps: {n.steps.join(" → ")}</p>}
      {seat ? <button type="button" className="pri" onClick={onSeat}>Open its {seat.live ? "terminal" : "session"}</button>
        : <p className="quiet wk-small">{n.kind === "you" ? "Every PR opens and merges on your word." : "Not running: it opens from the plan when its step is ready, never by hand."}</p>}
    </div>
  );
}

/** Saves his edits as the next revision (POST /api/plan, ops plan edit); null, or the refusal with every reason. */
async function saveEdits(key: string, revision: number, edits: Edits["edits"], note: string): Promise<string | null> {
  const r = await fetch(`/api/plan/${encodeURIComponent(key)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "edit", revision, edits, note }) }).catch(() => null);
  if (r?.ok) return null;
  const b = await r?.json().catch(() => ({}));
  return b?.error ?? "Mission Control didn't answer";
}

/** The inspector while he edits: a picked step's waits, a picked check's form, or a new check. */
function EditInspector({ ed, plan, picked }: { ed: Edits; plan: Plan; picked: Pick }) {
  const check = picked?.kind === "node" && picked.id.startsWith("check:") ? plan.agents?.checks.find((c) => checkNode(c.id) === picked.id) : undefined;
  const step = picked?.kind === "step" ? plan.steps.find((s) => s.id === picked.id) : undefined;
  return (
    <div className="wk-detail">
      {step ? <WaitsOn key={step.id} step={step} steps={plan.steps} onSet={(deps) => ed.tryEdit({ op: "depends", step: step.id, depends_on: deps })} />
        : check ? <><h5>{check.id} · {checkWord(check.kind)}</h5><CheckForm key={check.id} steps={plan.steps} check={check} onChange={(patch) => ed.tryEdit({ op: "check", id: check.id, ...patch })} onRemove={() => ed.tryEdit({ op: "remove-check", id: check.id })} /></>
        : <><h5>Add a check</h5><CheckForm steps={plan.steps} onAdd={(c) => ed.tryEdit({ op: "add-check", check: c })} /><p className="quiet wk-small">Click a check on the graph to change or remove it; click a step for what it waits on.</p></>}
    </div>
  );
}
