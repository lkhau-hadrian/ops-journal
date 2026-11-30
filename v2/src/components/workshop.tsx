"use client";
// The ticket Workshop (gh#193 §6, docs/ticket-workshop.md; F6b, 193-2): one place for a planned
// ticket. Its header (the plan's state, the red dot while it waits on Lannon, Approve and Change, a
// slot for auto mode's switch), the agent graph, #174's steps and design, and an inspector, linked:
// hovering a step lights its lane and its checks, hovering a lane lights its steps (plan-agents.ts
// linked). Clicking an agent opens its session in place (#152's terminal, or its chat); clicking a
// step shows its criteria, branch, PR and rounds (the Workspace tab's facts). It lays itself out by
// its own width: one column in the map's middle panel, two at 1512 (the right one tabbed), three at
// 1920 (the inspector its own column, the panel's width). Read only, except Approve and Change,
// which are /api/plan's as before. gh#328: a Jira ticket's lower deck under them, its change sets as
// boxes over a Gantt framed by the PM's row, linked to the rest through the same hover. gh#395: it draws only when
// its answer changes (a 304 draws nothing), each section only when its own part does, and what's below the fold
// only once it's near the screen. Client component.
import Link from "next/link";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { agentGraph, agentStates, checkNode, checkStep, checkWord, whereWord, linked, type AgentNode, type Focus } from "@/lib/plan-agents";
import { stepState, subsOf, toVerify, type Plan } from "@/lib/plan";
import type { SeatState } from "@v2/lib/status-dot";
import { headLine, nodeLook, northWords, pollMs, type NoPlan, type WorkshopData } from "@v2/lib/workshop";
import { AskOptions } from "./ask-options";
import { useCachedPoll } from "./cached-poll";
import { Conversation } from "./conversation";
import { OnScreen } from "./on-screen";
import { useStill } from "./still";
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
import { LowerDeck } from "./workshop-deck";
import { fmtDay, frameFinding, writesOf } from "@/lib/plan-deck";

type Pick = { kind: "node" | "step"; id: string } | null;
// The sections drawn only when what they show changes (gh#395): the step graph, the design picture, the write-up.
const StepGraph = memo(PlanGraph), Design = memo(DesignPicture), Writeup = memo(WriteupPane);
const INKS = ["step:", "part:", "state:", "score:"];

/** /api/workshop/<KEY> under its ETag (cached-poll.ts): asked every 4 s while something is at work and every 15 s while it
 *  waits on him (pollMs), never while the tab is hidden, at once after his own action; nothing draws while nothing changed.
 *  With no plan yet, its auto switch (the kick-off's header). */
function useWorkshop(key: string) {
  const { data: d, fail, reload } = useCachedPoll<WorkshopData>(`/api/workshop/${encodeURIComponent(key)}`, (g) => pollMs(g.data));
  const err = fail ? fail.body?.error ?? "Couldn't reach Mission Control" : "";
  const none = useMemo<NoPlan | null>(() => (fail?.status === 404 ? { auto: (fail.body?.auto as NoPlan["auto"]) ?? null } : null), [fail]); // no plan yet: the kick-off (193-4)
  return { d, err, none, reload };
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

const UNLIT = { steps: [], nodes: [], rows: [] };
/** The three panes' one hover state: what's under the pointer or the focus, and everything that lights with it. */
function useLinked(d: WorkshopData | null) {
  const [focus, setFocus] = useState<Focus | null>(null);
  const graph = d?.graph, states = d?.states;
  const lit = useMemo(() => (graph && states ? linked(focus, graph, states) : UNLIT), [focus, graph, states]);
  return { focus, setFocus, lit };
}

/** The ticket's own head on the page (gh#346): the template puts it in one row with the plan's line and its buttons. */
export type PageHead = { back: { href: string; label: string }; facts?: React.ReactNode };
/** "Due Tue 1 Dec", from Jira's YYYY-MM-DD. */
const dueWord = (due?: string | null) => (due ? `Due ${new Date(`${due}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "")}` : null);
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * The header, as the template draws it. On a page, one row: the ticket (when `head` is given), the plan's
 * line, Due, Jira stages, then Plan to verify, the buttons and Auto. In the middle panel, the line and
 * Due over a row of the buttons, Auto at its right.
 */
function WkHead({ size, ticketKey, title, head, line, due, href, mark, bad, acts, auto }: { size: "panel" | "page"; ticketKey: string; title?: string; head?: PageHead; line: string; due: string | null; href?: string; mark?: React.ReactNode; bad?: boolean; acts?: React.ReactNode; auto?: React.ReactNode }) {
  if (size === "panel") return (
    <div className="wk-h">
      <span className="wk-line">{line}{due ? ` · ${due}` : ""}{bad && <span className="wk-bad"> · no longer passes the check</span>}</span>
      <div className="wk-acts">{mark}{acts}<span className="wk-sp" />{auto}</div>
    </div>
  );
  return (
    <div className={`wk-h${head ? " wk-top" : ""}`}>
      {head && <><Link href={head.back.href} className="tc-back">← {head.back.label}</Link><span className="tc-key">{ticketKey}</span>{title && <h1 className="wk-title">{title}</h1>}</>}
      <span className="wk-fact">{line}</span>
      {due && <span className="wk-fact">{due}</span>}
      {bad && <span className="wk-bad">no longer passes the check</span>}
      {head?.facts}
      {href && <Link href={`${href}?view=stages`} className="wk-fact wk-link">Jira stages ↗</Link>}
      <span className="wk-sp" />
      {mark}{acts}{auto}
    </div>
  );
}

type Props = { ticketKey: string; title?: string; href?: string; due?: string | null; size: "panel" | "page"; color?: string | null; auto?: React.ReactNode; head?: PageHead; onClose?: () => void; onChat?: () => void; onTerminal?: () => void; onToast?: (t: string) => void };

/**
 * `size` "panel" is the map's middle slot (its own header, Open full, ×); "page" sits under the
 * ticket page's header, or is the page's header itself when `head` is given. `title` and `href` come from
 * whoever opens it (the map's seat, the page); `auto` is the slot auto mode's switch takes (gh#193 §8).
 * gh#395: the map draws its slot again on each of its own polls, with new callbacks each time; they're held
 * here, so the Workshop under it draws only when what it shows changes.
 */
export function Workshop(props: Props) {
  const fns = useRef(props);
  useLayoutEffect(() => { fns.current = props; });
  const c = !!props.onClose, ch = !!props.onChat, tm = !!props.onTerminal, ts = !!props.onToast;
  const held = useMemo(() => ({
    onClose: c ? () => fns.current.onClose?.() : undefined,
    onChat: ch ? () => fns.current.onChat?.() : undefined,
    onTerminal: tm ? () => fns.current.onTerminal?.() : undefined,
    onToast: ts ? (t: string) => fns.current.onToast?.(t) : undefined,
  }), [c, ch, tm, ts]);
  return <WorkshopView {...props} {...held} />;
}

const noToast = () => {};

const WorkshopView = memo(function WorkshopView({ ticketKey, title, href, due, size, color, auto, head, onClose, onChat, onTerminal, onToast }: Props) {
  const { d: saved, err, none, reload } = useWorkshop(ticketKey);
  const ed = useEdits(saved?.plan ?? null);
  // While he edits, every pane draws the draft: its agents, steps and boxes from the pure rules (193-5).
  const d = useMemo(() => {
    if (!saved || !ed.on || !ed.draft) return saved;
    const states = stepState(ed.draft), graph = agentGraph(ed.draft, saved.forecast.lanes);
    return { ...saved, plan: ed.draft, states, graph, agents: agentStates(ed.draft, states, graph) };
  }, [saved, ed.on, ed.draft]);
  const [colsRef, cols] = useCols();
  const stillRef = useStill(); // its breathing boxes and dot held still off screen and while the tab is hidden
  const ref = useCallback((el: HTMLElement | null) => { colsRef(el); stillRef(el); }, [colsRef, stillRef]);
  const { focus, setFocus, lit } = useLinked(d ?? null);
  const [picked, setPicked] = useState<Pick>(null);
  const [tab, setTab] = useState<"steps" | "plan" | "pick">("steps");
  const [seatOpen, setSeatOpen] = useState(false);
  const toast = onToast ?? noToast;
  // The memoized sections' handlers, the same from one draw to the next: they read the latest answer from here.
  const now = useRef(d);
  useLayoutEffect(() => { now.current = d; });
  const pickNode = useCallback((id: string) => { setPicked({ kind: "node", id }); setTab("pick"); setSeatOpen(!!now.current?.seats[id]); }, []);
  const pickStep = useCallback((id: string) => { setPicked({ kind: "step", id }); setTab("pick"); setSeatOpen(false); }, []);
  const onStep = useCallback((s: { id: string }) => pickStep(s.id), [pickStep]);
  const lightStep = useCallback((id: string | null) => setFocus(id ? { kind: "step", id } : null), [setFocus]);
  const lightNode = useCallback((id: string | null) => setFocus(id ? { kind: "node", id } : null), [setFocus]);
  const lightRow = useCallback((id: string | null) => setFocus(id ? { kind: "row", id } : null), [setFocus]);
  const p = d?.plan, states = d?.states, graphOf = d?.graph, agents = d?.agents, seats = d?.seats, autoMode = d?.auto?.mode;
  const verify = useMemo(() => (p ? toVerify(p) : null), [p]);
  const steps = useMemo(() => (p && states ? p.steps.map((s) => ({ ...s, box: states[s.id] && { ...states[s.id], word: cap(states[s.id].word) } })) : []), [p, states]);
  const fresh = useMemo(() => (ed.on && p ? (p.agents?.checks ?? []).filter((c) => !saved?.plan.agents?.checks.some((x) => x.id === c.id)).map((c) => checkNode(c.id)) : []).join(" "), [ed.on, p, saved?.plan]);
  const looks = useMemo(() => (p && states && graphOf && agents && seats ? Object.fromEntries(graphOf.nodes.map((n) => [n.id, nodeLook(n, agents[n.id], { key: ticketKey, plan: p, boxes: states, seat: seats[n.id], auto: autoMode, verify: verify?.words ?? null, editing: ed.on, fresh: fresh.split(" ").includes(n.id) })])) : {}), [p, states, graphOf, agents, seats, autoMode, ticketKey, verify, ed.on, fresh]);
  const tip = useCallback((n: AgentNode) => { const k = looks[n.id], s = seats?.[n.id]; return `${n.label}: ${k.s}${k.s2 ? ` · ${k.s2}` : ""}${k.dot ? " · needs you" : ""}${s ? `. Click to open its ${s.live ? "live terminal" : "session"}` : ""}`; }, [looks, seats]);
  const due0 = dueWord(due);
  const frame = (body: React.ReactNode) => <Frame size={size} title={title} ticketKey={ticketKey} href={href} color={color} onClose={onClose} onChat={onChat} onTerminal={onTerminal}>{body}</Frame>;
  if (!d && none) {
    const sw = none.auto?.allowed ? <AutoSwitch ticketKey={ticketKey} mode={none.auto.mode} approved={false} onToast={toast} onDone={reload} /> : null;
    return frame(<KickoffView ticketKey={ticketKey} onToast={toast} onDone={reload}
      head={(go, busy, fromLoop) => <WkHead size={size} ticketKey={ticketKey} title={title} head={head} line={fromLoop ? "On the build loop · no plan yet" : "No plan yet"} due={due0} href={href} acts={<button type="button" className="pri" disabled={busy} onClick={go}>{busy ? "Kicking off…" : fromLoop ? "Kick off onto a plan" : "Kick off"}</button>} auto={auto ?? sw} />} />);
  }
  if (!d || !p) return frame(<p className={err ? "pc-err" : "pc-wait"}>{err || "Reading the plan…"}</p>);
  const seat = picked?.kind === "node" ? d.seats[picked.id] : undefined;
  const label = picked ? (picked.kind === "node" ? d.graph.nodes.find((n) => n.id === picked.id)?.label ?? picked.id : picked.id) : "";
  const seatPane = seat && seatOpen && <SeatPane key={seat.segmentId} label={`${label} · ${ticketKey}`} seat={seat} color={color} state={d.agents[picked!.id]} onBack={() => setSeatOpen(false)} />;
  // The middle panel: an open seat takes the whole slot, with the way back.
  if (size === "panel" && seatPane) return seatPane;

  const nParts = p.design.parts.length, nLinks = p.design.links.length;
  // Drawn on sight (gh#395): the design picture, the deck, the timeline, the held-back list and the write-up wait under a placeholder of their height until they're near the screen.
  const design = <OnScreen id={`design:${ticketKey}:${cols}`} h={480}><><Design design={p.design} also={lit.steps} onLight={lightStep} wrap={cols === 1 ? 3 : undefined} />{p.blueprint && <BlueprintChange change={p.blueprint} />}</></OnScreen>;
  const stepsAndDesign = (
    <>
      <Sec h="Steps" note={ed.on ? "drag a step onto the one it should wait on · click one for what it waits on" : "what waits on what · click a step for its details"}><StepGraph steps={steps} words lit={focus?.kind === "step" ? focus.id : null} also={lit.steps} onLight={lightStep} onStep={onStep} onLink={ed.on ? (from, to) => ed.tryEdit(linkEdit(p, from, to)) : undefined} wrap={cols === 1 ? 3 : undefined} /></Sec>
      {/* The middle panel folds the design to its count, as the template does; a click opens it. */}
      <Sec h="Design">{cols === 1 && nParts ? <details className="wk-fold"><summary>{nParts} part{nParts === 1 ? "" : "s"}, {nLinks} link{nLinks === 1 ? "" : "s"}</summary>{design}</details> : design}</Sec>
    </>
  );
  const graph = <Sec h="Agents" note={p.status === "approved" ? "click a node to open its terminal" : "click a node to inspect it"}><AgentGraph nodes={d.graph.nodes} edges={d.graph.edges} looks={looks} ticket={d.key} dir={cols === 1 ? "tb" : "lr"} lit={lit.nodes} picked={picked?.kind === "node" ? picked.id : null} tip={tip} onHover={lightNode} onPick={pickNode} /></Sec>;
  const planH = `Planner · r${p.revision}`;
  const planDetail = <PlanDetail plan={p} findings={d.findings} ask={d.ask} revisions={d.revisions} ticketKey={ticketKey} onToast={toast} onDone={reload} />;
  const detail = ed.on ? <EditInspector ed={ed} plan={p} picked={picked} onPick={pickNode} /> : picked ? <Inspector d={d} picked={picked} onSeat={() => setSeatOpen(true)} onNode={pickNode} onStep={pickStep} /> : planDetail;
  const held = d.auto?.held.length ? <Sec h="Auto mode held back" note="nothing here rang your bell"><OnScreen id={`held:${ticketKey}`} h={d.auto.held.length * 21}><HeldList held={d.auto.held} /></OnScreen></Sec> : null;
  const head0 = (
    <WkHead size={size} ticketKey={ticketKey} title={title} head={head} line={headLine(p, d.states)} due={due0} href={href} bad={d.findings.some((f) => f.level === "error")}
      mark={<>{verify && <VerifyMark v={verify} />}{p.status === "approved" && p.approved?.by === "auto" && <span className="wk-autoby" title={p.approved.words}>Approved by Auto</span>}</>}
      acts={!ed.on && <>
        <ProposalActions p={planProposal(ticketKey, p)} onToast={toast} onDone={reload} />
        {p.status === "proposed" && <button type="button" onClick={() => { ed.start(); setPicked(null); setSeatOpen(false); }} title="Add a verifier or a second reviewer, set the Builders at once, or drag a step's dependency; saved as the next revision, still yours to approve">Edit</button>}
      </>}
      auto={auto ?? (!ed.on && d.auto?.allowed && <AutoSwitch ticketKey={ticketKey} mode={d.auto.mode} approved={p.status === "approved"} onToast={toast} onDone={reload} />)} />
  );
  const deck = d.deck && p.steps.length > 0 && <OnScreen id={`deck:${ticketKey}:${cols}`} h={640}><LowerDeck deck={d.deck} plan={p} states={d.states} ticketKey={d.key} cols={cols} lit={focus?.kind === "step" ? focus.id : null} picked={picked?.kind === "step" ? picked.id : null} onLight={lightStep} onPick={pickStep} /></OnScreen>;
  const time = <Sec h="Timeline" note={`${p.status === "approved" ? "solid: what happened · hatched: estimated" : "estimated from the scoreboard's medians"}${due ? "" : " · no due date in Jira"}`}><OnScreen id={`time:${ticketKey}`} h={82 + d.forecast.rows.length * 24}><Timeline forecast={d.forecast} at={d.at} states={d.states} plan={p} due={due} lit={lit.rows} onHover={lightRow} /></OnScreen></Sec>;
  const score = size === "page" && p.status === "approved" && d.score && <div className="wk-score"><PlanScoreboard score={d.score.of} boxes={d.score.boxes} /></div>;
  // The inspector's column at 1920: the pick (or its session), else the plan as the Planner proposed it.
  const side = seatPane || (picked || ed.on ? <Sec h={ed.on && !picked ? "Add a check" : label} onClear={picked ? () => setPicked(null) : undefined}>{detail}</Sec> : <Sec h={planH}>{planDetail}</Sec>);
  const right = tab === "pick" && picked ? <div className="wk-insp">{seatPane || detail}</div> : tab === "plan" && !ed.on ? <Sec h={planH}>{planDetail}</Sec> : stepsAndDesign;
  return frame(
    <>
      {head0}
      {/* His ink on the Workshop (gh#216): on a step, a part or a scoreboard row it's shared with every view of the plan; on anything else, this size's own. */}
      <Inked view={planInk(ticketKey)} host={`workshop-${size}`} draws={INKS}>
      <div ref={ref} className={`wk c${cols}`}>
        {ed.on && <EditBar ed={ed} plan={saved!.plan} onSave={async (note) => { const e = await saveEdits(ticketKey, saved!.plan.revision, ed.edits, note); if (!e) { toast(`Saved as r${saved!.plan.revision + 1}: approve it when you're ready`); ed.stop(); reload(); } return e; }} />}
        {cols === 1 ? (
          <div className="wk-one">{graph}{(picked || ed.on) && <Sec h={picked ? label : "Add a check"} onClear={picked ? () => setPicked(null) : undefined}>{detail}</Sec>}{stepsAndDesign}{deck}{time}{held}{!picked && !ed.on && <Sec h={planH}>{planDetail}</Sec>}</div>
        ) : cols === 2 ? (
          <><div className="wk-two"><div className="wk-col">{graph}{held}{ed.on && <Sec h={picked ? label : "Add a check"} onClear={picked ? () => setPicked(null) : undefined}>{detail}</Sec>}</div>
            <div className="wk-col"><div className="wk-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "steps" || (tab === "pick" && !picked)} onClick={() => setTab("steps")}>Steps and design</button>
              {!ed.on && <button type="button" role="tab" aria-selected={tab === "plan"} onClick={() => setTab("plan")}>{planH}</button>}
              {picked && <button type="button" role="tab" aria-selected={tab === "pick"} onClick={() => setTab("pick")}>{label}{seat?.live ? " ●" : ""}</button>}
            </div>{right}</div></div><div className="wk-full">{deck}{time}</div></>
        ) : (
          <div className="wk-three"><div className="wk-col">{graph}</div><div className="wk-col">{stepsAndDesign}</div><div className="wk-col wk-insp wk-tall">{side}{held}</div><div className="wk-col wk-span">{deck}{time}</div></div>
        )}
        {score}
      </div>
      </Inked>
      {/* The ticket's write-up (gh#232): the doc's own page and ink, so it sits outside the Workshop's ink. */}
      <div className="wk-wu"><Sec h="The write-up" note={d.writeup ? "the ticket's eight parts, as in its doc" : undefined}><OnScreen id={`writeup:${ticketKey}`} h={d.writeup ? 600 : 40}><Writeup at={d.writeup ?? null} ticketKey={ticketKey} /></OnScreen></Sec></div>
    </>,
  );
});

/** The middle panel's slot (its header, Workshop | Chat | Terminal, Open full, ×) or the page's plain frame; `kicker` names whose Workshop it is. */
export function Frame({ size, title, ticketKey, href, color, onClose, onChat, onTerminal, kicker = "The Workshop", children }: { size: "panel" | "page"; title?: string; ticketKey: string; href?: string; color?: string | null; onClose?: () => void; onChat?: () => void; onTerminal?: () => void; kicker?: string; children: React.ReactNode }) {
  if (size === "page") return <div className="wk-page" data-keep-scroll="wk-page">{children}</div>;
  return (
    <aside className="cvs wk-slot" style={color ? ({ "--cvs": color } as React.CSSProperties) : undefined} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <header className="cvs-h">
        <div className="cvs-h-l"><div className="cvs-k">{kicker} · <span className="mono">{ticketKey}</span></div>{title && <h3>{title}</h3>}</div>
        <div className="cvs-h-r">
          {onChat && <div className="cvs-seg" role="group" aria-label="View"><button type="button" className="on" aria-pressed="true">Workshop</button><button type="button" onClick={onChat}>Chat</button>{onTerminal && <button type="button" onClick={onTerminal}>Terminal</button>}</div>}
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

const pt = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "America/Los_Angeles", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");
const KICKED_BY: Record<string, string> = { pm: "the project manager", "task-lead": "the task lead", workshop: "you, in the Workshop" };
/** Nothing picked: the plan itself, as the Planner proposed it, under the template's heads, and its open question. */
const PlanDetail = memo(function PlanDetail({ plan: p, findings, ask, revisions, ticketKey, onToast, onDone }: { plan: Plan; findings: WorkshopData["findings"]; ask: WorkshopData["ask"]; revisions: WorkshopData["revisions"]; ticketKey: string; onToast: (t: string) => void; onDone: () => void }) {
  const warns = p.warnings ?? [], errs = findings.filter((f) => f.level === "error");
  return (
    <div className="wk-detail">
      {p.summary && <><h5>Plan r{p.revision} · from the Planner</h5><p className="pc-sum">{p.summary}</p></>}
      {p.agents?.why && <><h5>Its orchestration</h5><p className="wk-why">{p.agents.why}</p></>}
      <h5>Check</h5>
      {!errs.length && !warns.length && <p className="quiet wk-small">Passes · no warnings</p>}
      {errs.length > 0 && <ul className="pc-warn">{errs.map((f, i) => <li key={i}><b>Refused now</b> {f.text}</li>)}</ul>}
      {warns.length > 0 && <ul className="pc-warn">{warns.map((w, i) => <li key={i}><b>Warning</b> {w.text}</li>)}</ul>}
      {p.kickoff && <><h5>Drawn from</h5><p className="wk-small">Kick-off {pt(p.kickoff.at)} PT by {KICKED_BY[p.kickoff.by] ?? p.kickoff.by}</p></>}
      {ask && <AskOptions ask={ask} ticketKey={ticketKey} planner onToast={onToast} onDone={onDone} />}
      {p.changes.length > 0 && <p className="pc-changes">Your changes so far: {p.changes.map((c) => `r${c.revision}: “${c.note}”`).join(" · ")}</p>}
      {revisions.length > 1 && <p className="quiet wk-small">Revisions: {revisions.map((r) => `r${r.revision} ${r.status}`).join(" · ")}</p>}
    </div>
  );
});

const VERDICT: Record<string, string> = { approved: "approved", changes: "sent back" };
/** A step or an agent picked: what it is, what it's held to, and where it stands. */
function Inspector({ d, picked, onSeat, onNode, onStep }: { d: WorkshopData; picked: NonNullable<Pick>; onSeat: () => void; onNode: (id: string) => void; onStep: (id: string) => void }) {
  if (picked.kind === "step") {
    const s = d.plan.steps.find((x) => x.id === picked.id) as Plan["steps"][number] | undefined, f = d.steps[picked.id], b = d.states[picked.id];
    if (!s) return null;
    const subs = subsOf(s), north = northWords(d, s.id);
    return (
      <div className="wk-detail">
        <p><b>{s.id} · {s.title}</b> <span className="quiet">{subs.length > 1 ? `${subs.length} sub-tasks, one PR` : s.subtask ?? "sub-task made on approve"}</span></p>
        <p className="wk-small">{b?.word}{b?.why ? `: ${b.why}` : ""} · {s.size.est}{s.size.loc ? ` ~${s.size.loc} lines` : ""}{s.depends_on.length ? ` · waits on ${s.depends_on.join(", ")}` : ""}</p>
        {subs.length > 1 && !d.deck && <><h5>Its sub-tasks</h5><ul className="wk-list mono">{subs.map((k) => <li key={k}>{k}</li>)}</ul></>}
        {s.why && <p className="wk-why">{s.why}</p>}
        {north.builds && <p className="wk-small">{north.builds}</p>}
        {north.waits && <p className="wk-small">{north.waits}</p>}
        {d.deck && <DeckFacts d={d} id={s.id} />}
        <h5>Acceptance criteria</h5><ol className="wk-list">{s.criteria.map((c, i) => <li key={i}>{c}</li>)}</ol>
        <ChecksList d={d} onPick={onNode} step={s.id} />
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
  const title = (s: string) => d.plan.steps.find((x) => x.id === s)?.title ?? "";
  return (
    <div className="wk-detail">
      <p><b>{n.label}</b> <span className="quiet">{a?.word}</span></p>
      {check && <><p className="wk-small">{check.brief}</p><h5>It passes on</h5><ol className="wk-list">{check.criteria.map((c, i) => <li key={i}>{c}</li>)}</ol>
        <p className="wk-small quiet">{failsTo(check)}</p></>}
      {/* A lane's steps, in the order it builds them: each opens its own details. */}
      {n.kind === "lane" && n.steps.length > 0 && <><h5>Its steps</h5><ol className="wk-list wk-picks">{n.steps.map((s) => <li key={s}><button type="button" className="wk-pick" onClick={() => onStep(s)}><b className="mono">{s}</b> {title(s)} <span className="quiet">· {d.states[s]?.word ?? ""}</span></button></li>)}</ol></>}
      {n.kind === "reviewer" && <p className="wk-small quiet">One step at a time, as each Builder hands it its diff. Fails go back to the step&apos;s Builder.</p>}
      {n.kind === "reviewer" && (d.plan.agents?.checks.length ?? 0) > 0 && <ChecksList d={d} onPick={onNode} />}
      {n.steps.length > 0 && n.kind !== "reviewer" && n.kind !== "lane" && <p className="wk-small">Steps: {n.steps.join(" → ")}</p>}
      {seat ? <button type="button" className="pri" onClick={onSeat}>Open its {seat.live ? "terminal" : "session"}</button>
        : <p className="quiet wk-small">{n.kind === "you" ? "Every PR opens and merges on your word." : "Not running: it opens from the plan when its step is ready, never by hand."}</p>}
    </div>
  );
}

/** Where a check's fail goes, in words: the inspector's, never a wire on the canvas (gh#356). */
const failsTo = (c: { before?: string; after?: string }) => c.after === "end" ? "Fails go to the task lead, to triage." : c.before ? `Fails hold ${c.before} back: its Builder doesn't start.` : `Fails go back to ${c.after}'s Builder.`;

/** The plan's checks (gh#356), in the Reviewer's inspector and a step's: each one's kind, its step, what waits on it and where it stands; one click opens it. */
function ChecksList({ d, onPick, edit, step }: { d: { plan: Plan; agents: WorkshopData["agents"] }; onPick: (id: string) => void; edit?: boolean; step?: string }) {
  const cs = (d.plan.agents?.checks ?? []).filter((c) => !step || checkStep(c) === step || c.after === "end");
  if (!cs.length) return null;
  const waits = (c: (typeof cs)[number]) => (c.after === "end" ? (c.blocks ? "the PR waits on it" : "nothing waits on it") : c.before ? `${c.before} starts on it` : !c.blocks ? "nothing waits on it" : ((w) => (w.length ? `${w.join(", ")} wait${w.length === 1 ? "s" : ""} on it` : "nothing waits on it"))(d.plan.steps.filter((s) => s.depends_on.includes(c.after!)).map((s) => s.id)));
  return (
    <>
      <h5>{step ? "Its checks" : `The plan's ${cs.length === 1 ? "check" : `${cs.length} checks`}`}</h5>
      <p className="wk-small quiet">{edit ? "Click one to change or remove it." : "Click one for its brief and criteria."}</p>
      <ol className="wk-list wk-picks">{cs.map((c) => <li key={c.id}><button type="button" className="wk-pick" onClick={() => onPick(checkNode(c.id))}><b className="mono">{c.id}</b> {checkWord(c.kind)} · {whereWord(c)} · {waits(c)} <span className="quiet">· {d.agents[checkNode(c.id)]?.word ?? ""}</span></button></li>)}</ol>
      <p className="wk-small quiet">Fails go back to the step&apos;s Builder; one at the end goes to the task lead, to triage.</p>
    </>
  );
}

/** A change set's deck facts (gh#328 §3.2): its days, what Approve writes, the PM's row, and each sub-task's Jira status. */
function DeckFacts({ d, id }: { d: WorkshopData; id: string }) {
  const deck = d.deck!, s = d.plan.steps.find((x) => x.id === id)!, dt = deck.dates[id], frame = frameFinding(deck);
  const subs = subsOf(s).map((k) => ({ k, j: deck.subs.find((x) => x.key.toUpperCase() === k.toUpperCase()) }));
  const asks = subs.map((x) => x.j?.open && x.j.due).filter((x): x is string => !!x).sort();
  return (
    <>
      <h5>Dates</h5>
      <p className="wk-small">{dt ? `${dt.started ? "started" : "planned"} ${fmtDay(dt.start, true)} → ${fmtDay(dt.end, true)}, merged at your pace` : "no dates yet: it waits on an answer from you"}{asks.length ? ` · asked for ${fmtDay(asks[0])}` : ""}</p>
      <h5>Approve writes to Jira</h5>
      <p className="wk-small">{writesOf(d.plan, d.states, deck, id)}</p>
      {deck.frame && <p className="wk-small quiet">The PM&apos;s row for this ticket: {fmtDay(deck.frame.start)} → {fmtDay(deck.frame.end)}{deck.frame.from === "roadmap" ? ` (${deck.frame.epic}'s roadmap r${deck.frame.revision})` : " (Jira's Target dates)"}. The deck never writes the ticket&apos;s own dates.</p>}
      {frame && <ul className="pc-warn"><li><b>Warning</b> {frame.text}</li></ul>}
      <h5>Its sub-tasks</h5>
      <ul className="wk-list">{subs.map(({ k, j }) => <li key={k}><span className="mono">{k}</span> {j?.title ?? ""}{j && <span className="quiet"> · {j.status}{j.due ? `, asked for ${fmtDay(j.due)}` : ""}{d.plan.jira?.[k.toUpperCase()] ? ` · Jira has ${fmtDay(d.plan.jira[k.toUpperCase()].start)} → ${fmtDay(d.plan.jira[k.toUpperCase()].end)}` : ""}</span>}{j?.url && <> · <a href={j.url} target="_blank" rel="noreferrer">Open in Jira ↗</a></>}</li>)}</ul>
      <p className="quiet wk-small mono">{s.id} · subtasks [{subsOf(s).join(", ")}]</p>
    </>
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
function EditInspector({ ed, plan, picked, onPick }: { ed: Edits; plan: Plan; picked: Pick; onPick: (id: string) => void }) {
  const check = picked?.kind === "node" && picked.id.startsWith("check:") ? plan.agents?.checks.find((c) => checkNode(c.id) === picked.id) : undefined;
  const step = picked?.kind === "step" ? plan.steps.find((s) => s.id === picked.id) : undefined;
  return (
    <div className="wk-detail">
      {step ? <WaitsOn key={step.id} step={step} steps={plan.steps} onSet={(deps) => ed.tryEdit({ op: "depends", step: step.id, depends_on: deps })} />
        : check ? <><h5>{check.id} · {checkWord(check.kind)}</h5><CheckForm key={check.id} steps={plan.steps} check={check} onChange={(patch) => ed.tryEdit({ op: "check", id: check.id, ...patch })} onRemove={() => ed.tryEdit({ op: "remove-check", id: check.id })} /></>
        : <><ChecksList d={{ plan, agents: {} }} onPick={onPick} edit /><h5>Add a check</h5><CheckForm steps={plan.steps} onAdd={(c) => ed.tryEdit({ op: "add-check", check: c })} /><p className="quiet wk-small">Click a step for what it waits on.</p></>}
    </div>
  );
}
