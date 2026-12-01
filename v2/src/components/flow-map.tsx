"use client";
// The flow map: the whole org on one plane you can pan, zoom and rearrange, n8n-style.
// You at the top, the VP, a director per department, each project, each ticket's task lead, and the agents
// and sessions under them, wired as they report. Every message between two seats travels
// its wire as a pulse: down the chain for an ask, an order or a hand-off, up for a report,
// an answer or finished work. Live by default (re-reads every 4s); Replay plays any window
// back at speed so you can watch a status request fan out and the reports come back.
// Click a card for what it's on and its last messages; its chat opens beside the map.
// The chat and the side panel are one drawer (drawer.tsx) you size by its left edge, whose
// side panel folds to a strip of icons, by itself on a laptop while a chat is open.
// Draw turns the map into a workshop (sketch-layer.tsx): stickies, shapes, text, a pen and
// arrows on the same grid, pinned to cards when an arrow is dropped on one. A sticky connected
// to a card is tied to it, and sends to that card's running doc (#128). Meeting (meeting-end.tsx,
// #126) gathers the stickies written while it's on and files them in their docs when it ends.
// This file keeps the map's state and lays out the page (gh#389): the canvas (flow-canvas.tsx),
// the header (flow-header.tsx), the drawer's slot (flow-slot.tsx) and its side panels (flow-panels/).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Flow, Seat } from "@v2/lib/flow";
import { colorsFor } from "@v2/lib/people";
import { cardOf, layout, type Pt, type Size } from "@v2/lib/flow-layout";
import { askTargets, colorOf, day, fitView, hhmm, KIND_WORD, nameOf, RANGES, tiesOf, visibleSeats, withBuilder, type Chat, type Side, type View } from "@v2/lib/flow-ui";
import { WindowsPanel } from "./windows-panel";
import { AskBar } from "./ask-bar";
import { useHiddenBranches } from "./branch-filter";
import { SketchLayer, useSketch, type Ties, type Tool } from "./sketch-layer";
import { MeetingBanner } from "./meeting-end";
import type { TieCard } from "@v2/lib/sketch";
import { GanttTab } from "./gantt-tab";
import { Drawer } from "./drawer";
import { DocPanel, type DocDraft } from "./doc-panel";
import { usePeek } from "./seat-peek";
import { headerCounts, type Lit } from "@v2/lib/status-dot";
import { roadmapDoor } from "@v2/lib/workshop-doors";
import { BEFORE_RELOAD, keep, take } from "@v2/lib/view-keep";
import { RecentIcon, RecentPanel, inSlot, recentNeeds, useRecent } from "./recent-panel";
import type { Recent } from "@v2/lib/recent";
import { CanvasTools, Colors, FlowCanvas, useDrag, usePanZoom, usePulses } from "./flow-canvas";
import { FlowHeader } from "./flow-header";
import { FlowSlot } from "./flow-slot";
import { EpicPanel } from "./flow-panels/epic";
import { InboxPanel } from "./flow-panels/inbox";
import { IssuePanel } from "./flow-panels/issue";
import { ProjectPanel } from "./flow-panels/project";
import { SeatPanel } from "./flow-panels/seat";

const STORE = "mc-v3-flow-layout";
const SIZES = "mc-v3-flow-sizes";
const FOLDED = "mc-v3-flow-folded";

// What the map hands itself across an update's reload (gh#189).
type Kept = { view: View; range: string; sel: string | null; chat: Chat | null; slot: "terminal" | "chat"; planKey: string | null; side: Side; ganttDept: string; docOpen: boolean };

export function FlowMap() {
  const [kept] = useState(() => (typeof window === "undefined" ? null : take<Kept>("flow", "/flow")));
  const [flow, setFlow] = useState<Flow | null>(null);
  const [range, setRange] = useState(kept?.range ?? "24h");
  const [err, setErr] = useState("");
  const [now, setNow] = useState(0);
  const [moved, setMoved] = useState<Record<string, Pt>>(() => { try { return JSON.parse(localStorage.getItem(STORE) ?? "{}"); } catch { return {}; } });
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(moved)); } catch { /* storage blocked: positions last for this visit */ } }, [moved]);
  // Each card's size: the default for its kind, grown to fit its words (measured after
  // render), or whatever you dragged its corner to (remembered on this machine).
  const [measured, setMeasured] = useState<Record<string, number>>({}); // id → content height
  const [resized, setResized] = useState<Record<string, Size>>(() => { try { return JSON.parse(localStorage.getItem(SIZES) ?? "{}"); } catch { return {}; } });
  useEffect(() => { try { localStorage.setItem(SIZES, JSON.stringify(resized)); } catch { /* storage blocked */ } }, [resized]);
  const sizeOf = useCallback((id: string, kind: string): Size => {
    const c = cardOf(kind);
    // A hand-sized card keeps its width; its height never clips its words (the saved size may
    // predate a line the card gained, like a task lead's loop summary).
    const r = resized[id]; if (r) return { w: r.w, h: Math.max(r.h, measured[id] ?? 0) };
    return { w: c.w, h: Math.max(c.h, measured[id] ?? 0) };
  }, [resized, measured]);
  const [sel, setSel] = useState<string | null>(kept?.sel ?? null);
  const [hover, setHover] = useState<string | null>(null); // the card under the mouse: it lights its wires (gh#380)
  const [focus, setFocus] = useState<string | null>(null); // a message picked in the feed
  const [chat, setChat] = useState<Chat | null>(kept?.chat ?? null);
  // The drawer's slot shows a seat's live terminal or its chat (gh#152): a seat running in tmux
  // opens on its terminal; Chat / Terminal switches, and the choice holds as you move between seats.
  const [slot, setSlot] = useState<"terminal" | "chat">(() => { if (kept) return kept.slot; try { return localStorage.getItem("mc-v3-slot") === "chat" ? "chat" : "terminal"; } catch { return "terminal"; } });
  // A big ticket's plan in the drawer's slot (gh#174): clicking its task lead or its Planner opens
  // the plan first, whatever the width; its chat and terminal are a click away, as for any seat.
  // Needs you opens an issue's plan here, /flow?plan=gh%23191 (gh#220): an issue has no ticket page.
  const [planKey, setPlanKey] = useState<string | null>(() => kept?.planKey ?? (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("plan")));
  useEffect(() => { try { localStorage.setItem("mc-v3-slot", slot); } catch { /* storage blocked: the choice lasts this visit */ } }, [slot]);
  // A project manager's Workshop in the slot (gh#195): clicking its card opens the epic's roadmap first, its chat a click away.
  const [roadmapKey, setRoadmapKey] = useState<string | null>(null);
  // The Director's Workshop (gh#260): clicking Mission Control's Director opens every epic's lanes first, its chat a click away.
  const [directorWs, setDirectorWs] = useState(false);
  // Whether the open seat has a terminal to show, asked of the app (it reads the seat's record and
  // tmux): any seat, a director, a PM, a builder or an issue's leaf, the same way.
  const [hasTerm, setHasTerm] = useState<{ seg: string; yes: boolean } | null>(null);
  const chatSeg = chat ? `${chat.chat.ticketId}/${chat.chat.segmentId}` : null;
  useEffect(() => {
    if (!chatSeg) return;
    let alive = true;
    fetch(`/api/term/${chatSeg}`, { cache: "no-store" }).then((r) => r.json()).then((t: { kind: string }) => { if (alive) setHasTerm({ seg: chatSeg, yes: t.kind !== "none" }); }).catch(() => { if (alive) setHasTerm({ seg: chatSeg, yes: false }); });
    return () => { alive = false; };
  }, [chatSeg]);
  const termFor = !!chatSeg && hasTerm?.seg === chatSeg && hasTerm.yes;
  const [toast, setToast] = useState("");
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(""), 6000); return () => window.clearTimeout(t); }, [toast]);
  const [hideIdle, setHideIdle] = useState(false);
  // The workshop: Lannon's notes on the map, and the tool in hand (Select when not drawing).
  const sketch = useSketch();
  const [drawOn, setDrawOn] = useState(() => { try { return localStorage.getItem("mc-v3-draw") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("mc-v3-draw", drawOn ? "1" : "0"); } catch { /* storage blocked */ } }, [drawOn]);
  const [tool, setTool] = useState<Tool>("select");
  // Department branches Lannon hid under the VP: off the map, and out of the VP's questions.
  const [hiddenDepts, setHiddenDepts] = useHiddenBranches();
  // Projects folded shut: their managers (and everything under them) leave the map.
  const [folded, setFolded] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(FOLDED) ?? "[]")); } catch { return new Set(); } });
  useEffect(() => { try { localStorage.setItem(FOLDED, JSON.stringify([...folded])); } catch { /* storage blocked */ } }, [folded]);
  const fold = (id: string) => setFolded((f) => { const n = new Set(f); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // A Mission Control epic is folded until opened (gh#248): the same set keeps "<id>:open", and the server draws only what's open.
  const shut = (s: Seat) => (s.epic ? !folded.has(`${s.id}:open`) : folded.has(s.id));
  const foldOf = (s: Seat) => fold(s.epic ? `${s.id}:open` : s.id);
  const openEpics = [...folded].filter((k) => /^proj:gh#\d+:open$/.test(k)).map((k) => k.slice(8, -5)).sort().join(",");
  const [side, setSide] = useState<Side>(kept?.side ?? "inbox");
  // The running doc beside the chat (#108): open or not, kept per browser; what's waiting to go in.
  const [docOpen, setDocOpen] = useState(() => { if (kept) return kept.docOpen; try { return localStorage.getItem("mc-v3-doc-open") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("mc-v3-doc-open", docOpen ? "1" : "0"); } catch { /* storage blocked */ } }, [docOpen]);
  const [docDraft, setDocDraft] = useState<DocDraft | null>(null);
  const toDoc = useCallback((text: string, images: string[], from: string) => setDocDraft({ text, images, from }), []);
  const draftDone = useCallback(() => setDocDraft(null), []);
  const [ganttDept, setGanttDept] = useState<string>(kept?.ganttDept ?? "legal");
  const [ask, setAsk] = useState(false);
  const [lit, setLit] = useState<Lit | null>(null); // a header bucket picked: its cards stay lit (gh#310)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setAsk((v) => !v); } else if (e.key === "Escape") setLit(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const showWindows = side === "windows";
  // Picking a card opens its chat beside the side panel; picking nothing closes it.
  const pick = (id: string | null) => {
    setSel(id);
    const s = id ? flow?.seats.find((x) => x.id === id) : null;
    // A task lead opens its Workshop (gh#193): its plan, or with none and off the loop, the kick-off; its chat is a toggle away.
    setPlanKey(s && (s.kind === "manager" || s.kind === "planner" || s.kind === "issue") && s.plan ? s.plan.key : s?.kind === "manager" && !s.loop && !s.issue ? s.title : null);
    setRoadmapKey(s ? roadmapDoor(s) : null); // a Jira project's epic, or a Mission Control epic's gh#N (gh#317)
    setDirectorWs(s?.kind === "director" && s.dept === "mc");
    setChat(s?.chat && s.kind !== "you" ? { title: s.project ? `${s.project.epic} project manager` : s.epic ? `${s.task} project manager` : s.title, kind: s.kind, task: s.project ? s.title : s.task, chat: s.chat, dept: s.dept } : null);
  };
  // Sessions open in the app only (gh#164): after a launch or resume from here, or "Show terminal"
  // on one with no WezTerm window, the seat's terminal opens in the drawer, on the session ops named.
  const land = (s: Seat, r: unknown) => {
    const b = r as { ticket_id?: string; segment?: string | null } | null | undefined;
    if (!b?.ticket_id || !b.segment) return;
    setChat({ title: s.project ? `${s.project.epic} project manager` : s.epic ? `${s.task} project manager` : s.kind === "issue" ? `Issue ${s.title}` : s.title, kind: s.kind, task: s.project ? s.title : s.task, chat: { ticketId: b.ticket_id, segmentId: b.segment }, dept: s.dept });
    setSlot("terminal");
  };

  // The map asks again 4 seconds after its last answer came back, never while one is on its
  // way, and not while the tab is hidden (gh#89: overlapping polls from every tab piled up on
  // the server, and a chat clicked on the map waited behind them). The range, not a time, goes
  // to the server, so every tab on the same range shares one picture.
  useEffect(() => {
    const ms = RANGES.find((r) => r.id === range)!.ms;
    let alive = true, timer = 0, asking = false;
    const next = () => { if (alive) timer = window.setTimeout(tick, 4000); };
    const tick = async () => {
      if (document.visibilityState !== "visible") return next();
      asking = true;
      const r = await fetch(`/api/flow?range=${ms}${openEpics ? `&open=${openEpics}` : ""}`, { cache: "no-store" }).catch(() => null);
      const f = r?.ok ? await r.json().catch(() => null) : null;
      asking = false;
      if (!alive) return;
      if (!f) setErr("Couldn't read the org. Retrying…");
      else { setErr(""); setFlow(f); setNow(Date.now()); }
      next();
    };
    // Back on the tab: ask now rather than at the next tick.
    const shown = () => { if (document.visibilityState === "visible" && !asking) { window.clearTimeout(timer); void tick(); } };
    document.addEventListener("visibilitychange", shown);
    timer = window.setTimeout(tick, 0);
    return () => { alive = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", shown); };
  }, [range, openEpics]);

  // ── seats on the plane ────────────────────────────────────────────────────
  const seats = useMemo(() => visibleSeats(flow, hideIdle, folded, hiddenDepts), [flow, hideIdle, folded, hiddenDepts]);
  const byId = useMemo(() => new Map(seats.map((s) => [s.id, s])), [seats]);
  // Everyone's owner colour on this map, most tickets first, so no two people share one.
  const colors = useMemo(() => colorsFor((flow?.seats ?? []).flatMap((s) => (s.kind === "manager" && s.ticket && !s.ticket.done ? [s.ticket.owner] : []))), [flow]);
  const base = useMemo(() => layout(seats, sizeOf), [seats, sizeOf]);
  const pos = useCallback((id: string): Pt => moved[id] ?? base.get(id) ?? { x: 0, y: 0 }, [moved, base]);
  const parentOf = useCallback((id: string) => byId.get(id)?.parent ?? null, [byId]);
  const messages = useMemo(() => (flow?.messages ?? []).filter((m) => byId.has(m.from) && byId.has(m.to)), [flow, byId]);
  // A card's box, for the workshop's arrows pinned to it; and the card under a map point.
  const seatBox = useCallback((id: string) => { const s = byId.get(id); if (!s) return null; const p = pos(id), c = sizeOf(id, s.kind); return { x: p.x - c.w / 2, y: p.y - c.h / 2, w: c.w, h: c.h }; }, [byId, pos, sizeOf]);
  // What a sticky connected to a card is tied to (#128), hidden cards too (tiesOf).
  const ties = useMemo((): Ties => tiesOf(flow, sel, seatBox), [flow, sel, seatBox]);
  const addNote = useCallback((card: TieCard) => { setDrawOn(true); setTool("select"); sketch.addBeside(card); }, [sketch]);
  const seatAt = useCallback((q: { x: number; y: number }) => {
    for (const s of seats) { const p = pos(s.id), c = sizeOf(s.id, s.kind); if (Math.abs(q.x - p.x) <= c.w / 2 && Math.abs(q.y - p.y) <= c.h / 2) return s.id; }
    return null;
  }, [seats, pos, sizeOf]);

  // ── pan and zoom ──────────────────────────────────────────────────────────
  const wrap = useRef<HTMLDivElement>(null);
  // The hover peek on each card (gh#201): Chat and Open terminal in it act like a click on the card.
  const peek = usePeek({ wrap, byId, onToast: setToast, onOpen: (id, to) => { if (sel !== id) pick(id); setSide("feed"); setSlot(to); } });
  const [view, setView] = useState<View>(kept?.view ?? { x: 0, y: 0, k: 0.8 });
  const fit = useCallback(() => { const v = fitView(wrap.current, seats, pos, sizeOf); if (v) setView(v); }, [seats, pos, sizeOf]);
  const closeDoc = useCallback(() => { setDocOpen(false); setDocDraft(null); }, []);
  const fitted = useRef(!!kept); // a view handed over by an update stays as it was, not refitted
  useEffect(() => { if (!fitted.current && seats.length) { fitted.current = true; fit(); } }, [fit, seats.length]);
  // An update's reload (gh#189): hand the view over, so the reloaded map opens where this one was.
  const shown = useRef<Kept | null>(null);
  useEffect(() => { shown.current = { view, range, sel, chat, slot, planKey, side, ganttDept, docOpen }; });
  useEffect(() => {
    const save = () => { if (shown.current) keep("flow", "/flow", shown.current); };
    window.addEventListener(BEFORE_RELOAD, save);
    return () => window.removeEventListener(BEFORE_RELOAD, save);
  }, []);
  const zoomAt = usePanZoom(wrap, setView, !!flow);
  // A press that didn't move: a card picks it (or lets it go), the plane lets go of the pick and the message.
  const { down, move, up, sizeDown, cancel } = useDrag({ seats, pos, sizeOf, parentOf, view, setView, setMoved, setResized, tookPress: peek.tookPress,
    onTap: (d) => { pick(d.kind === "card" ? (sel === d.id ? null : d.id!) : null); if (d.kind === "card" && sel !== d.id) setSide("feed"); if (d.kind === "pan") setFocus(null); } });

  // ── pulses: live arrivals, or a replay ────────────────────────────────────
  const { pulses, replay, setReplay, fire, startReplay, seen } = usePulses(flow, messages, parentOf);

  const feed = useMemo(() => {
    const list = sel ? messages.filter((m) => m.from === sel || m.to === sel) : messages;
    const upto = replay ? messages.filter((m) => Date.parse(m.ts) <= replay.t) : null;
    return (upto ? list.filter((m) => upto.includes(m)) : list).slice(-120).reverse();
  }, [messages, sel, replay]);

  // What the slot shows, recorded for the Recent tab (gh#382) each time it changes.
  const recent = useRecent();
  const inSlotNow = flow ? inSlot({ roadmapKey, directorWs, planKey, chat, terminal: slot === "terminal" && termFor, seats: flow.seats }) : null;
  useEffect(() => { if (inSlotNow) recent.open(inSlotNow); }, [inSlotNow?.id, inSlotNow?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!flow) return <div className="fm"><p className="fm-loading">{err || "Reading every seat in the org…"}</p></div>;
  const counts = headerCounts(flow.seats);
  const lighting = lit && counts[lit] ? lit : null;
  const picked = sel ? byId.get(sel) ?? null : null;
  // The project a seat sits under (itself, or up through its task lead), for its project's doc.
  const epicOf = (s: Seat): string | null => { for (let x: Seat | undefined = s, i = 0; x && i < 6; x = x.parent ? byId.get(x.parent) : undefined, i++) if (x.kind === "project") return x.project?.epic ?? null; return null; };
  // A Recent row back in the slot, its card selected, the map left where it is; centre pans to the card on ask.
  const reopen = (r: Recent) => {
    if (r.seat && flow.seats.some((x) => x.id === r.seat)) pick(r.seat); else { setSel(null); setChat(r.chat ?? null); }
    setPlanKey(r.plan ?? null); setRoadmapKey(r.roadmap ?? null); setDirectorWs(!!r.director);
    if (r.chat) { setChat(r.chat); setSlot(r.kind === "terminal" ? "terminal" : "chat"); }
  };
  const centre = (id: string) => { const el = wrap.current; if (!el || !byId.has(id)) return; const p = pos(id), k = Math.max(view.k, 0.9); setView({ k, x: el.clientWidth / 2 - p.x * k, y: el.clientHeight / 2 - p.y * k }); };

  return (
    <Colors.Provider value={colors}>
    <div className="fm">
      <div className="fm-board @container" ref={wrap} onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
        onPointerOver={(e) => { if (e.pointerType !== "mouse") return; const id = (e.target as Element).closest("[data-seat]")?.getAttribute("data-seat") ?? null; setHover((h) => (h === id ? h : id)); }} onPointerLeave={() => setHover(null)}>
        <FlowCanvas view={view} seats={seats} byId={byId} messages={messages} parentOf={parentOf} pos={pos} sizeOf={sizeOf} sel={sel} hover={hover} focus={focus} lighting={lighting} pulses={pulses}
          resized={resized} folded={folded} shut={shut} foldOf={foldOf} fit={fit} setResized={setResized} setMeasured={setMeasured} onDown={down} onGrip={sizeDown} bind={peek.bind}
          under={<SketchLayer part="under" view={view} wrap={wrap} tool={tool} setTool={setTool} seatBox={seatBox} seatAt={seatAt} sketch={sketch} ties={ties} controls={!drawOn} />} />

        {peek.node}
        {drawOn && <SketchLayer part="over" view={view} wrap={wrap} tool={tool} setTool={setTool} seatBox={seatBox} seatAt={seatAt} sketch={sketch} ties={ties} />}
        <FlowHeader floor={flow?.floor} counts={counts} lighting={lighting} onLit={(l) => setLit((v) => (v === l ? null : l))} msgs={messages.length} range={range} onRange={(id) => { setRange(id); setReplay(null); seen.current = null; }}
          replay={replay} setReplay={setReplay} startReplay={startReplay} depts={flow.depts} hidden={hiddenDepts} onHidden={(h) => { setHiddenDepts(h); setTimeout(fit, 0); }}
          drawOn={drawOn} onDraw={() => { setDrawOn((v) => !v); setTool("select"); }} sketch={sketch} onMeeting={() => { setDrawOn(true); setTool("select"); }}
          hideIdle={hideIdle} onHideIdle={(on) => { setHideIdle(on); setTimeout(fit, 0); }} onAsk={() => setAsk((v) => !v)} />

        <CanvasTools k={view.k} zoom={(f) => { const r = wrap.current!.getBoundingClientRect(); zoomAt(f, r.width / 2, r.height / 2); }} fit={fit}
          laidOut={Object.keys(moved).length > 0 || Object.keys(resized).length > 0} reset={() => { setMoved({}); setResized({}); setTimeout(fit, 0); }} />
        {err && <div className="fm-err">{err}</div>}
        <MeetingBanner sketch={sketch} nameOf={(s) => (s.tag ? ties.sendName(s.tag) : "")} onEnded={setToast} />
        <AskBar open={ask} onClose={() => setAsk(false)} onToast={setToast} targets={askTargets(flow.seats, hiddenDepts)} />
      </div>

      <Drawer id="flow" name="fm" room={360} tab={side} onTab={(t) => setSide(t as typeof side)}
        toggle={{ label: docOpen ? "Close the running doc" : "Open the running doc beside the map", icon: "doc", on: docOpen, onClick: () => setDocOpen((v) => !v) }}
        doc={docOpen && <DocPanel dept={picked?.dept ?? null} epic={picked ? epicOf(picked) : null} draft={docDraft} onDraftDone={draftDone} onClose={closeDoc} />}
        tabs={[{ id: "inbox", label: "Needs you", icon: "inbox", n: flow.inbox }, { id: "feed", label: "Messages", icon: "feed" }, { id: "gantt", label: "Gantt", icon: "gantt" }, { id: "windows", label: "Windows", icon: "windows" }, { id: "recent", label: "Recent", icon: "recent", n: recentNeeds(recent.list, flow.seats) }]}
        chat={(roadmapKey || directorWs || planKey || chat) && <FlowSlot flow={flow} byId={byId} picked={picked} chat={chat} slot={slot} termFor={termFor} roadmapKey={roadmapKey} directorWs={directorWs} planKey={planKey} toDoc={docOpen ? toDoc : undefined}
          setRoadmapKey={setRoadmapKey} setDirectorWs={setDirectorWs} setPlanKey={setPlanKey} setSlot={setSlot} setChat={setChat} onPm={(id) => { setSide("feed"); pick(id); }} setToast={setToast} />}
        side={<>
          <nav className="fm-tabs" aria-label="Side panel">
            <button type="button" className={side === "inbox" ? "on" : ""} onClick={() => { setSide("inbox"); pick(null); }}>Needs you{flow.inbox > 0 && <b>{flow.inbox}</b>}</button>
            <button type="button" className={side === "feed" ? "on" : ""} onClick={() => setSide("feed")}>Messages</button>
            <button type="button" className={side === "gantt" ? "on" : ""} onClick={() => { setSide("gantt"); if (picked?.dept) setGanttDept(picked.dept); }}>Gantt</button>
            <button type="button" className={side === "windows" ? "on" : ""} onClick={() => { setSide("windows"); pick(null); }}>Windows</button>
            <button type="button" className={side === "recent" ? "on" : ""} onClick={() => setSide("recent")} aria-label="Recent" title="Recent: the chats, terminals and Workshops you opened"><RecentIcon />{recentNeeds(recent.list, flow.seats) > 0 && <b>{recentNeeds(recent.list, flow.seats)}</b>}</button>
            <button type="button" className={docOpen ? "on" : ""} onClick={() => setDocOpen((v) => !v)} aria-pressed={docOpen} title="The running doc, beside the map">Doc</button>
          </nav>
          {showWindows ? (
            <WindowsPanel seats={byId} onClose={() => setSide("inbox")} onPick={(id) => { setSide("feed"); pick(id); }} />
          ) : side === "recent" ? (
            <RecentPanel recent={recent} seats={flow.seats} current={inSlotNow?.id ?? null} onOpen={reopen} onMap={centre} canMap={(id) => byId.has(id)} onClose={() => setSide("inbox")} />
          ) : side === "gantt" ? (
            <GanttTab gantts={flow.gantts} seats={byId} dept={ganttDept} focusKey={picked?.kind === "manager" ? picked.title : picked?.kind === "project" ? picked.id : picked?.parent?.startsWith("mgr:") ? picked.parent.slice(4) : null} onDept={setGanttDept} onPick={(seat) => { pick(seat); }} />
          ) : picked?.epic ? (
            <EpicPanel key={picked.id} s={picked} byId={byId} onWorkshop={roadmapKey !== picked.task ? () => setRoadmapKey(picked.task) : undefined} folded={shut(picked)} onFold={() => foldOf(picked)} onClose={() => pick(null)} onPick={(id) => { setSide("feed"); pick(id); }} onLand={(r) => land(picked, r)} toast={setToast}
              talking={chat?.chat.segmentId === picked.chat?.segmentId} onTalk={() => picked.chat && setChat({ title: `${picked.task} project manager`, kind: picked.kind, task: picked.title, chat: picked.chat, dept: picked.dept })} />
          ) : picked?.issue ? (
            <IssuePanel key={picked.id} s={withBuilder(picked, byId)} onPlan={setPlanKey} onLand={(r) => land(picked, r)} onClose={() => pick(null)} talking={!!picked.issue.builder && chat?.chat.segmentId === withBuilder(picked, byId).chat?.segmentId} onTalk={() => { const b = withBuilder(picked, byId); if (b.chat) setChat({ title: `Issue ${picked.title}`, kind: "builder", task: picked.task, chat: b.chat, dept: picked.dept }); }} toast={setToast} />
          ) : picked?.kind === "project" ? (
            <ProjectPanel key={picked.id} s={picked} onWorkshop={picked.project?.epic && roadmapKey !== picked.project.epic ? () => setRoadmapKey(picked.project!.epic!) : undefined} onLand={(r) => land(picked, r)} now={now} byId={byId} onNote={ties.selCard ? () => addNote(ties.selCard!) : undefined} folded={folded.has(picked.id)} onFold={() => { fold(picked.id); setTimeout(fit, 0); }} onClose={() => pick(null)} onPick={(id) => { setSide("feed"); pick(id); }} onGantt={() => { if (picked.dept) setGanttDept(picked.dept); setSide("gantt"); }}
              talking={chat?.chat.segmentId === picked.chat?.segmentId} onTalk={() => picked.chat && setChat({ title: `${picked.project?.epic} project manager`, kind: picked.kind, task: picked.title, chat: picked.chat, dept: picked.dept })} toast={setToast} />
          ) : picked ? (
            <SeatPanel key={picked.id} s={picked} onLand={(r) => land(picked, r)} now={now} byId={byId} onNote={ties.selCard ? () => addNote(ties.selCard!) : undefined} onClose={() => pick(null)} talking={chat?.chat.segmentId === picked.chat?.segmentId} onTalk={() => picked.chat && setChat({ title: picked.title, kind: picked.kind, task: picked.task, chat: picked.chat, dept: picked.dept })} toast={setToast} gantts={flow.gantts} onGantt={(d) => { setGanttDept(d); setSide("gantt"); }} onKickoff={picked.kind === "manager" ? () => setPlanKey(picked.title) : undefined} onWorkshop={picked.kind === "director" && picked.dept === "mc" && !directorWs ? () => setDirectorWs(true) : undefined} />
          ) : side === "inbox" ? (
            <InboxPanel onSeat={(id) => { setSide("feed"); pick(id); }} onTalk={(label, ticketId, segmentId, dept) => setChat({ title: label, kind: "manager", task: "", chat: { ticketId, segmentId }, dept })} onToast={setToast} />
          ) : (
            <div className="fm-side-h"><h2>Every message</h2><p className="quiet">Newest first. Click one to light up the path it took.</p></div>
          )}
          {(side === "feed" || (picked && side !== "gantt" && side !== "recent")) && !showWindows && <ol className="fm-feed">
            {feed.map((m) => {
              const f = byId.get(m.from), t = byId.get(m.to);
              return (
                <li key={m.id} className={`d-${m.dir}${focus === m.id ? " on" : ""}`} onClick={() => { setFocus(focus === m.id ? null : m.id); fire([m]); }}>
                  <div className="fm-f-h">
                    <span className="fm-f-arrow" aria-hidden>{m.dir === "down" ? "↓" : "↑"}</span>
                    <b style={{ color: colorOf(f) }} title={f?.title}>{nameOf(f)}</b> <span className="quiet">{KIND_WORD[m.kind]}</span> <b style={{ color: colorOf(t) }} title={t?.title}>{nameOf(t)}</b>
                    <time title={`${day(m.ts)} ${hhmm(m.ts)}`}>{day(m.ts) === day(new Date(now || Date.now()).toISOString()) ? hhmm(m.ts) : `${day(m.ts).split(" ")[0]} ${hhmm(m.ts)}`}</time>
                  </div>
                  {m.text && <p>{m.text}</p>}
                </li>
              );
            })}
            {!feed.length && <li className="fm-none quiet">Nothing passed between seats in this window.</li>}
          </ol>}
        </>} />

      {toast && <div className="fm-toast">{toast}</div>}
    </div>
    </Colors.Provider>
  );
}
