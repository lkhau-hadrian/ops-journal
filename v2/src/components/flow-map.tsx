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
import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Flow, Message, Seat, Ticket } from "@v2/lib/flow";
import { deptColor, deptName } from "@v2/lib/depts";
import { colorsFor, initials, peopleOf, personColor } from "@v2/lib/people";

/** Everyone's colour on this map (colorsFor), so no two owners share one. */
const Colors = React.createContext<Map<string, string> | undefined>(undefined);
import { cardOf, layout, route, MAX_CARD, MIN_CARD, type Pt, type Size } from "@v2/lib/flow-layout";
import { pathOf, wireKey, wires } from "@v2/lib/flow-wires";
import { Conversation } from "./conversation";
import { TerminalPane } from "./terminal";
import { WindowsPanel } from "./windows-panel";
import { InboxPanel } from "./inbox-panel";
import { AskOptions } from "./ask-options";
import { AskBar } from "./ask-bar";
import { BranchFilter, useHiddenBranches } from "./branch-filter";
import { SketchLayer, useSketch, type Ties, type Tool } from "./sketch-layer";
import { MeetingBanner, MeetingStart } from "./meeting-end";
import type { Tag, TieCard } from "@v2/lib/sketch";
import { GanttTab, timing } from "./gantt-tab";
import { Drawer } from "./drawer";
import { DocPanel, type DocDraft } from "./doc-panel";
import { PlanStrip } from "./plan-view";
import { Workshop } from "./workshop";
import { PmWorkshop } from "./roadmap-gantt";
import { DirectorWorkshop } from "./director-workshop";
import { planLine } from "@/lib/plan";
import { ReportOn } from "./report-on";
import { StatusDot } from "./status-dot";
import { usePeek } from "./seat-peek";
import { VerifyMark } from "./verify-mark";
import { dotWord, headerCounts, prReady, seatLit, type Lit } from "@v2/lib/status-dot";
import { EpicCard, EpicPanel } from "./mc-epic";
import { issueDoor, leadDoor, roadmapDoor } from "@v2/lib/workshop-doors";
import { BEFORE_RELOAD, keep, take } from "@v2/lib/view-keep";
import { RecentIcon, RecentPanel, inSlot, recentNeeds, useRecent } from "./recent-panel";
import type { Recent } from "@v2/lib/recent";

type View = { x: number; y: number; k: number };
type Pulse = { id: string; m: Message; path: string[]; t0: number; dur: number };

const KIND_WORD: Record<Message["kind"], string> = { ask: "asked", answer: "answered", order: "told", handoff: "handed work to", done: "finished, to", review: "reviewed, to", report: "reported to", read: "was read by", nudge: "asked for a report from", action: "did, for" };
// A seat's state on its card or panel: its LED and the word beside it (gh#200). none: no session yet, an empty slot.
/** Its plan waits on Lannon (gh#207): the card reads needs you, whatever its window is doing, unless it's stuck (gh#346). */
const planWaits = (s: Seat) => !!s.verify && !s.stuck;
const St = ({ s, none }: { s: Seat; none?: boolean }) => <><StatusDot state={none ? null : s.state} stuck={s.stuck} ready={prReady(s.pr)} />{dotWord(none ? null : s.state, s.stuck, prReady(s.pr))}</>;
// What a leaf's state word means, on hover (gh#194).
const STATE_TIP: Record<Seat["state"] | "none", string> = {
  working: "Its window is open and it wrote in the last 90 seconds",
  waiting: "Its window is open and it ended its turn on a question for you",
  idle: "Its window is open; it's quiet",
  off: "Not running: it has a session, but its window is closed",
  none: "No session yet: nothing has been started on it",
};
const HEALTH: Record<string, string> = { "on-track": "On track", "at-risk": "At risk", blocked: "Blocked", done: "Done" };
const LEVEL: Record<Seat["kind"], string> = { you: "You · CTO", vp: "VP", director: "Director", project: "Project manager", manager: "Task lead", planner: "Planner", builder: "Builder", reviewer: "Reviewer", check: "Check", worker: "Agent", session: "Your session", issue: "GitHub issue" };
const RANGES = [{ id: "1h", ms: 3_600_000, label: "1 hour" }, { id: "6h", ms: 6 * 3_600_000, label: "6 hours" }, { id: "24h", ms: 86_400_000, label: "24 hours" }, { id: "3d", ms: 3 * 86_400_000, label: "3 days" }];
const STORE = "mc-v3-flow-layout";
const SIZES = "mc-v3-flow-sizes";
const FOLDED = "mc-v3-flow-folded";
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const ago = (iso: string, now: number) => { const s = Math.max(0, (now - Date.parse(iso)) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
const colorOf = (s: Seat | undefined) => (s?.dept ? deptColor(s.dept) ?? "var(--ink-3)" : "var(--ink)");
// A seat's name in a sentence: a task lead by its ticket's title (short), never by its number.
const nameOf = (s: Seat | undefined) => {
  if (!s) return "?";
  if (s.kind === "builder" || s.kind === "reviewer") return `${s.parent?.slice(4) ?? ""} ${LEVEL[s.kind]}${s.seat?.agent ? ` (${s.seat.agent})` : ""}`;
  if (s.kind === "manager") { const t = s.task.split(/[:.]\s/)[0].trim(); return `${t.length > 48 ? `${t.slice(0, 46)}…` : t} task lead`; }
  return s.title;
};

// What the map hands itself across an update's reload (gh#189).
type Kept = { view: View; range: string; sel: string | null; chat: Chat | null; slot: "terminal" | "chat"; planKey: string | null; side: Side; ganttDept: string; docOpen: boolean };
type Chat = { title: string; kind: Seat["kind"]; task: string; chat: { ticketId: string; segmentId: string }; dept?: string | null };
type Side = "inbox" | "feed" | "gantt" | "windows" | "recent";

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
  const seats = useMemo(() => {
    const parentIn = new Map((flow?.seats ?? []).map((s) => [s.id, s.parent]));
    const underFold = (id: string) => { let c = parentIn.get(id); while (c) { if (folded.has(c)) return true; c = parentIn.get(c); } return false; };
    const off = new Set(hiddenDepts);
    // A folded epic's task leads with no running Builder leave at once; the next answer from the server leaves them out too.
    const shutEpics = new Set((flow?.seats ?? []).filter((s) => s.epic && !folded.has(`${s.id}:open`)).map((s) => s.id));
    // Running, as the server reads it: its Builder's window is open, or its Planner is up.
    const running = new Set((flow?.seats ?? []).flatMap((s) => (s.epic?.subs ?? []).filter((x) => x.live).map((x) => `issue:${x.number}`)));
    const shutOut = (id: string): boolean => { const p = parentIn.get(id); return !!p && ((shutEpics.has(p) && !running.has(id)) || shutOut(p)); };
    const all = (flow?.seats ?? []).filter((s) => !(s.dept && off.has(s.dept)) && !underFold(s.id) && !shutOut(s.id));
    if (!hideIdle) return all;
    const spoke = new Set((flow?.messages ?? []).flatMap((m) => [m.from, m.to]));
    // A project stays while anything under it is showing, so a live manager keeps its branch.
    const shown = all.filter((s) => s.kind === "you" || s.kind === "vp" || s.kind === "director" || s.live || spoke.has(s.id));
    const keep = new Set(shown.map((s) => s.id));
    for (const s of shown) { let c = s.parent; while (c) { keep.add(c); c = parentIn.get(c) ?? null; } }
    return all.filter((s) => keep.has(s.id));
  }, [flow, hideIdle, folded, hiddenDepts]);
  const byId = useMemo(() => new Map(seats.map((s) => [s.id, s])), [seats]);
  // Everyone's owner colour on this map, most tickets first, so no two people share one.
  const colors = useMemo(() => colorsFor((flow?.seats ?? []).flatMap((s) => (s.kind === "manager" && s.ticket && !s.ticket.done ? [s.ticket.owner] : []))), [flow]);
  const base = useMemo(() => layout(seats, sizeOf), [seats, sizeOf]);
  const pos = useCallback((id: string): Pt => moved[id] ?? base.get(id) ?? { x: 0, y: 0 }, [moved, base]);
  const parentOf = useCallback((id: string) => byId.get(id)?.parent ?? null, [byId]);
  const messages = useMemo(() => (flow?.messages ?? []).filter((m) => byId.has(m.from) && byId.has(m.to)), [flow, byId]);
  // A card's box, for the workshop's arrows pinned to it; and the card under a map point.
  const seatBox = useCallback((id: string) => { const s = byId.get(id); if (!s) return null; const p = pos(id), c = sizeOf(id, s.kind); return { x: p.x - c.w / 2, y: p.y - c.h / 2, w: c.w, h: c.h }; }, [byId, pos, sizeOf]);
  // What a sticky connected to a card is tied to (#128), for every card, hidden ones too, so a
  // sticky keeps its tie and its label while its branch is off the map: a director → its
  // department's doc; a project manager (or No project) → its project's doc; a task lead, builder,
  // reviewer, session or issue leaf → its ticket's project doc, else its department's.
  const ties = useMemo((): Ties => {
    const all = flow?.seats ?? [], seatOf = new Map(all.map((s) => [s.id, s]));
    const epicUp = (s: Seat) => { for (let x: Seat | undefined = s, i = 0; x && i < 8; x = x.parent ? seatOf.get(x.parent) : undefined, i++) if (x.kind === "project") return x.project?.epic ?? null; return null; };
    const tagOf = (id: string): Tag | null => { const s = seatOf.get(id); if (!s?.dept || s.kind === "you" || s.kind === "vp") return null; return { dept: s.dept, project: s.kind === "director" ? null : epicUp(s), seat: id }; };
    const projName = new Map(all.flatMap((s) => (s.kind === "project" && s.project?.epic ? [[s.project.epic, s.title.split(":")[0].trim()] as const] : [])));
    const nameOf = (t: Tag) => [deptName(t.dept) || t.dept, t.project ? projName.get(t.project) ?? t.project : ""].filter(Boolean).join(" · ");
    const sendName = (t: Tag) => {
      const s = t.seat ? seatOf.get(t.seat) : undefined;
      if (!s) return t.project ? projName.get(t.project) ?? t.project : `the ${deptName(t.dept) || t.dept} director`;
      if (s.kind === "director") return s.dept === "mc" ? "Mission Control" : `the ${s.title}`;
      if (s.epic) return `the ${s.task} project`;
      if (s.kind === "project") return s.project?.epic ? s.title.split(":")[0].trim() : `${deptName(s.dept) || s.dept} (no project)`;
      if (s.kind === "manager") return `${s.title} task lead`;
      if (s.kind === "issue") return `issue ${s.title}`;
      const lead = s.parent ? seatOf.get(s.parent) : undefined;
      return lead?.kind === "manager" ? `${lead.title} ${s.title.toLowerCase()}` : s.title;
    };
    // "Add note" is offered on a selected director or project manager card.
    const picked = sel ? seatOf.get(sel) : undefined, box = picked ? seatBox(picked.id) : null, tag = picked && (picked.kind === "director" || picked.kind === "project") ? tagOf(picked.id) : null;
    return { tagOf, nameOf, sendName, selCard: box && tag ? { id: picked!.id, box, tag } : null };
  }, [flow, sel, seatBox]);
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
  const fit = useCallback(() => {
    const el = wrap.current; if (!el || !seats.length) return;
    const xs = seats.flatMap((s) => { const p = pos(s.id), c = sizeOf(s.id, s.kind); return [p.x - c.w / 2, p.x + c.w / 2]; });
    const ys = seats.flatMap((s) => { const p = pos(s.id), c = sizeOf(s.id, s.kind); return [p.y - c.h / 2, p.y + c.h / 2]; });
    // Room for the bars floating over the top and bottom of the board.
    const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + 40, minY = Math.min(...ys) - 24, maxY = Math.max(...ys) + 70;
    const TOP = 52; // the strip across the top of the board
    const H = el.clientHeight - TOP;
    const k = clamp(Math.min(el.clientWidth / (maxX - minX), H / (maxY - minY)), 0.2, 1.2);
    setView({ k, x: (el.clientWidth - (maxX - minX) * k) / 2 - minX * k, y: TOP + (H - (maxY - minY) * k) / 2 - minY * k });
  }, [seats, pos, sizeOf]);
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
  const zoomAt = (f: number, sx: number, sy: number) => setView((v) => { const k = clamp(v.k * f, 0.15, 2.5); return { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k }; });
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    // Safari: a two-finger pinch arrives as gesture events with a running scale.
    let lastScale = 1;
    const onGestureStart = (e: Event) => { e.preventDefault(); lastScale = 1; };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      const r = el.getBoundingClientRect();
      zoomAt(g.scale / lastScale, g.clientX - r.left, g.clientY - r.top);
      lastScale = g.scale;
    };
    el.addEventListener("gesturestart", onGestureStart, { passive: false });
    el.addEventListener("gesturechange", onGestureChange, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); el.removeEventListener("gesturestart", onGestureStart); el.removeEventListener("gesturechange", onGestureChange); };
    // Re-run once the board exists: on first render the map shows "Reading…" and wrap is
    // null, so an effect that ran only on mount never attached (zoom was dead until now).
  }, [!!flow]); // eslint-disable-line react-hooks/exhaustive-deps
  const drag = useRef<{ kind: "pan" | "card" | "size"; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean; sub?: { id: string; p: Pt }[]; size?: Size } | null>(null);
  // The corner handle: drag it to resize the card; the card's centre stays where its
  // top-left was, so it grows down and to the right.
  const sizeDown = (e: React.PointerEvent, id: string, kind: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const p = pos(id), z = sizeOf(id, kind);
    drag.current = { kind: "size", id, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, size: z };
  };
  const down = (e: React.PointerEvent, id?: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (id) {
      const p = pos(id);
      // Dragging a card with ⌥ held brings everything under it along.
      const sub = e.altKey ? seats.filter((s) => isUnder(s.id, id, parentOf)).map((s) => ({ id: s.id, p: pos(s.id) })) : undefined;
      drag.current = { kind: "card", id, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, sub };
    } else drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.kind === "pan") setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (d.kind === "size" && d.moved) {
      const w = clamp(d.size!.w + dx / view.k, MIN_CARD.w, MAX_CARD.w), h = clamp(d.size!.h + dy / view.k, MIN_CARD.h, MAX_CARD.h);
      setResized((r) => ({ ...r, [d.id!]: { w, h } }));
      setMoved((m) => ({ ...m, [d.id!]: { x: d.ox - d.size!.w / 2 + w / 2, y: d.oy - d.size!.h / 2 + h / 2 } }));
    }
    else if (d.moved) setMoved((m) => {
      const n = { ...m, [d.id!]: { x: d.ox + dx / view.k, y: d.oy + dy / view.k } };
      for (const s of d.sub ?? []) n[s.id] = { x: s.p.x + dx / view.k, y: s.p.y + dy / view.k };
      return n;
    });
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (peek.tookPress()) return;
    if (d && !d.moved && d.kind !== "size") { pick(d.kind === "card" ? (sel === d.id ? null : d.id!) : null); if (d.kind === "card" && sel !== d.id) setSide("feed"); if (d.kind === "pan") setFocus(null); }
  };

  // ── pulses: live arrivals, or a replay ────────────────────────────────────
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const seen = useRef<Set<string> | null>(null);
  const [replay, setReplay] = useState<{ from: number; to: number; t: number; speed: number; playing: boolean } | null>(null);
  const fired = useRef(0);
  const fire = useCallback((list: Message[], dur = 1600) => {
    const t0 = performance.now();
    setPulses((p) => [...p.filter((x) => performance.now() - x.t0 < x.dur), ...list.map((m, i) => ({ id: `p${++fired.current}`, m, path: route(m.from, m.to, parentOf), t0: t0 + i * 90, dur }))]);
  }, [parentOf]);
  // Live: a message the map hasn't seen yet travels its wire.
  useEffect(() => {
    if (!flow || replay) return;
    const ids = new Set(flow.messages.map((m) => m.id));
    if (seen.current === null) { seen.current = ids; return; }
    const fresh = messages.filter((m) => !seen.current!.has(m.id));
    seen.current = ids;
    if (fresh.length) fire(fresh.slice(-40));
  }, [flow, messages, replay, fire]);
  // Replay: walk a clock across the window; every message whose time passes fires.
  useEffect(() => {
    if (!replay?.playing) return;
    let raf = 0, last = performance.now();
    const tick = (t: number) => {
      const dt = t - last; last = t;
      setReplay((r) => {
        if (!r || !r.playing) return r;
        const next = Math.min(r.to, r.t + dt * r.speed);
        const due = messages.filter((m) => { const ms = Date.parse(m.ts); return ms > r.t && ms <= next; });
        if (due.length) fire(due.slice(-30), 1400);
        return { ...r, t: next, playing: next < r.to };
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [replay?.playing, messages, fire]); // eslint-disable-line react-hooks/exhaustive-deps
  const startReplay = () => {
    if (!messages.length) return;
    const from = Date.parse(messages[0].ts) - 1000, to = Date.parse(messages.at(-1)!.ts) + 1000;
    setReplay({ from, to, t: from, speed: Math.max(60, (to - from) / 45_000), playing: true }); // the window in ~45s
  };
  // Animation clock for pulses.
  const [, setFrame] = useState(0);
  useEffect(() => {
    if (!pulses.length) return;
    let raf = 0;
    const tick = () => {
      const t = performance.now();
      setPulses((p) => { const keep = p.filter((x) => t - x.t0 < x.dur); return keep.length === p.length ? p : keep; });
      setFrame((f) => f + 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pulses.length]);

  // ── what's lit: the selected card's traffic, or a message picked in the feed ──
  const lastMsgBetween = useMemo(() => {
    const m = new Map<string, Message>();
    for (const x of messages) { const p = route(x.from, x.to, parentOf); for (let i = 1; i < p.length; i++) m.set(edgeKey(p[i - 1], p[i]), x); }
    return m;
  }, [messages, parentOf]);
  const focused = focus ? messages.find((m) => m.id === focus) ?? null : null;
  const litPath = useMemo(() => (focused ? new Set(route(focused.from, focused.to, parentOf)) : null), [focused, parentOf]);
  // Every wire, routed together (gh#380): elbows round the cards, one bus per parent. Pulses ride the same points.
  const routed = useMemo(() => wires(seats, pos, sizeOf), [seats, pos, sizeOf]);
  // A picked message lights its route; else the card under the mouse (or the picked one) lights its path to the root and its children, and the rest fade.
  const near = hover ?? sel;
  const litWire = useMemo(() => {
    if (litPath) return (p: string, c: string) => litPath.has(p) && litPath.has(c);
    if (!near) return null;
    const up = new Set<string>();
    for (let c: string | null = near; c; c = parentOf(c)) up.add(c);
    return (p: string, c: string) => p === near || (up.has(p) && up.has(c));
  }, [litPath, near, parentOf]);

  const feed = useMemo(() => {
    const list = sel ? messages.filter((m) => m.from === sel || m.to === sel) : messages;
    const upto = replay ? messages.filter((m) => Date.parse(m.ts) <= replay.t) : null;
    return (upto ? list.filter((m) => upto.includes(m)) : list).slice(-120).reverse();
  }, [messages, sel, replay]);

  // The plan under a chat (gh#174): the Planner's, or a planned ticket's task lead's, so it sits beside "Shall I begin?".
  const planOfChat = (c: NonNullable<typeof chat>) => {
    const s = flow?.seats.find((x) => x.chat?.segmentId === c.chat.segmentId && x.chat.ticketId === c.chat.ticketId && (x.kind === "planner" || x.kind === "manager" || x.kind === "issue" || x.kind === "builder"));
    // A Mission Control issue's chat is its Builder's (gh#248): the plan is on its task lead.
    const p = s?.plan ?? (s?.kind === "builder" ? flow?.seats.find((x) => x.id === s.parent && x.issue)?.plan : undefined);
    return p ? { key: p.key, approved: p.status === "approved", onToast: setToast } : undefined;
  };
  // The slot's Workshop tab (gh#353): a task lead's plan, else its kick-off, on the loop too; an issue's chat is its Builder's.
  const workshopOfChat = (c: NonNullable<typeof chat>) => {
    const s = flow?.seats.find((x) => x.chat?.segmentId === c.chat.segmentId && x.chat.ticketId === c.chat.ticketId && (x.kind === "planner" || x.kind === "manager" || x.kind === "issue" || x.kind === "builder"));
    const lead = s?.kind === "builder" && !s.plan ? flow?.seats.find((x) => x.id === s.parent && x.issue) : s;
    return lead ? leadDoor(lead) : null;
  };
  // The map's seat whose conversation the slot shows: its live window and state, for the terminal.
  const seatOf = (c: NonNullable<typeof chat>) => flow?.seats.find((x) => x.chat?.segmentId === c.chat.segmentId && x.chat.ticketId === c.chat.ticketId) ?? null;
  // What the slot shows, recorded for the Recent tab (gh#382) each time it changes.
  const recent = useRecent();
  const inSlotNow = flow ? inSlot({ roadmapKey, directorWs, planKey, chat, terminal: slot === "terminal" && termFor, seats: flow.seats }) : null;
  useEffect(() => { if (inSlotNow) recent.open(inSlotNow); }, [inSlotNow?.id, inSlotNow?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!flow) return <div className="fm"><p className="fm-loading">{err || "Reading every seat in the org…"}</p></div>;
  const counts = headerCounts(flow.seats);
  const lighting = lit && counts[lit] ? lit : null;
  // One header bucket: its LED and number, a toggle that lights its cards.
  const bucket = (l: Lit, word: string, className?: string) => counts[l] > 0 ? (
    <button type="button" className={`fm-lit${lighting === l ? " on" : ""}${className ? ` ${className}` : ""}`} aria-pressed={lighting === l} onClick={() => setLit((v) => (v === l ? null : l))} title={lighting === l ? "Show every card again (Esc)" : `Light the ${word} cards on the map`}>
      <StatusDot dot={l} /><b>{counts[l]}</b> {word}
    </button>
  ) : null;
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
  // Each wire's look, in its parent's colour (one bus, one colour): solid for a running seat, dashed for one not running yet, lit on focus; drawn quiet first, so a solid wire covers the dashed one it shares a bus with.
  const edges = seats.filter((s) => s.parent && byId.has(s.parent)).map((s) => {
    const p = byId.get(s.parent!)!, lit = !!litWire?.(p.id, s.id), live = !!(s.live && p.live);
    const busy = lastMsgBetween.has(edgeKey(p.id, s.id)) || lastMsgBetween.has(edgeKey(s.id, p.id));
    return { s, p, lit, live, busy, fade: !!litWire && !lit, order: lit ? 9 : (litWire ? 0 : 2) + (live ? 3 : 0) + (busy ? 1 : 0) };
  }).sort((a, b) => a.order - b.order);

  return (
    <Colors.Provider value={colors}>
    <div className="fm">
      <div className="fm-board @container" ref={wrap} onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (drag.current = null)}
        onPointerOver={(e) => { if (e.pointerType !== "mouse") return; const id = (e.target as Element).closest("[data-seat]")?.getAttribute("data-seat") ?? null; setHover((h) => (h === id ? h : id)); }} onPointerLeave={() => setHover(null)}>
        <svg className="fm-svg" width="100%" height="100%">
          <defs>
            <pattern id="fm-dots" width={22 * view.k} height={22 * view.k} patternUnits="userSpaceOnUse" x={view.x % (22 * view.k)} y={view.y % (22 * view.k)}>
              <circle cx={1} cy={1} r={1} className="fm-dot" />
            </pattern>
            <filter id="fm-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.5" /></filter>
          </defs>
          <rect width="100%" height="100%" fill="url(#fm-dots)" />
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {edges.map(({ s, p, lit, live, busy, fade }) => (
              <path key={wireKey(p.id, s.id)} d={pathOf(routed.get(wireKey(p.id, s.id)) ?? [])} className={`fm-wire${lit ? " lit" : ""}${fade ? " fade" : ""}${busy ? " used" : ""}${live ? "" : " cold"}`} style={{ "--c": colorOf(p) } as React.CSSProperties} />
            ))}
            {pulses.map((p) => <PulseDot key={p.id} p={p} routed={routed} byId={byId} />)}
          </g>
        </svg>

        <SketchLayer part="under" view={view} wrap={wrap} tool={tool} setTool={setTool} seatBox={seatBox} seatAt={seatAt} sketch={sketch} ties={ties} controls={!drawOn} />
        <div className="fm-cards" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          {seats.map((s) => {
            const p = pos(s.id), c = sizeOf(s.id, s.kind);
            const hot = pulses.some((x) => x.m.to === s.id && performance.now() - x.t0 > x.dur * 0.85 && performance.now() - x.t0 < x.dur + 400);
            const dim = (!!litPath && !litPath.has(s.id)) || (!!lighting && seatLit(s) !== lighting);
            return (
              <div key={s.id} data-seat={s.id} className={`fm-card k-${s.kind} s-${planWaits(s) ? "waiting" : s.state}${s.stuck ? " stuck" : ""}${sel === s.id ? " sel" : ""}${hot ? " hot" : ""}${dim ? " dim" : ""}${resized[s.id] ? " sized" : ""}`}
                style={{ left: p.x - c.w / 2, top: p.y - c.h / 2, width: c.w, height: c.h, "--c": colorOf(s) } as React.CSSProperties}
                onPointerDown={(e) => down(e, s.id)} {...peek.bind(s.id)}
                onDoubleClick={(e) => { e.stopPropagation(); if (s.kind === "project" && !resized[s.id]) { foldOf(s); setTimeout(fit, 0); return; } setResized((r) => { const n = { ...r }; delete n[s.id]; return n; }); }}
                title={resized[s.id] ? "Double-click to snap back to its text" : s.kind === "project" ? (folded.has(s.id) ? "Double-click to show its task leads" : "Double-click to fold its task leads away") : undefined}>
                <Measured id={s.id} onHeight={(h) => setMeasured((m) => (m[s.id] === h ? m : { ...m, [s.id]: h }))} fixed={false}>
                  {s.epic ? <EpicCard s={s} folded={shut(s)} onFold={() => foldOf(s)} pr={s.pr && <PrChip pr={s.pr} />} /> : <Card s={s} folded={folded.has(s.id)} />}
                </Measured>
                <span className="fm-grip" onPointerDown={(e) => sizeDown(e, s.id, s.kind)} aria-label="Resize" title="Drag to resize · double-click the card to snap back" />
              </div>
            );
          })}
        </div>

        {peek.node}
        {drawOn && <SketchLayer part="over" view={view} wrap={wrap} tool={tool} setTool={setTool} seatBox={seatBox} seatAt={seatAt} sketch={sketch} ties={ties} />}
        <header className="fm-top" onPointerDown={(e) => e.stopPropagation()}>
          <div className="fm-sum">
            {counts.working ? bucket("working", "working", "@max-6xl:hidden") : <span className="@max-6xl:hidden">none working</span>}
            {bucket("waiting", "asking you")}
            {bucket("stuck", "stuck", "fm-stuck")}
            {bucket("done", "ready to merge", "@max-6xl:hidden")}
            {bucket("idle", "idle", "@max-6xl:hidden")}
            <span className="quiet @max-7xl:hidden">{messages.length} msgs · {RANGES.find((r) => r.id === range)!.id}</span>
          </div>
          <div className="fm-ctl">
            <div className="fm-seg" role="group" aria-label="Window">
              {RANGES.map((r) => <button key={r.id} type="button" className={range === r.id ? "on" : ""} onClick={() => { setRange(r.id); setReplay(null); seen.current = null; }}>{r.id}</button>)}
            </div>
            {replay ? (
              <div className="fm-replay">
                <button type="button" onClick={() => setReplay((r) => (r ? { ...r, playing: !r.playing, t: r.t >= r.to ? r.from : r.t } : r))}>{replay.playing ? "Pause" : "Play"}</button>
                <input type="range" min={replay.from} max={replay.to} value={replay.t} onChange={(e) => setReplay((r) => (r ? { ...r, t: +e.target.value, playing: false } : r))} aria-label="Replay time" />
                <span className="fm-clock">{day(new Date(replay.t).toISOString())} {hhmm(new Date(replay.t).toISOString())}</span>
                <select value={replay.speed} onChange={(e) => setReplay((r) => (r ? { ...r, speed: +e.target.value } : r))} aria-label="Speed">
                  {[...new Set([Math.round(replay.speed), 600, 3600, 14400])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v >= 3600 ? `${v / 3600}h/s` : `${Math.round(v / 60)}m/s`}</option>)}
                </select>
                <button type="button" onClick={() => setReplay(null)}>Back to live</button>
              </div>
            ) : (
              <button type="button" className="fm-pri" onClick={startReplay} disabled={!messages.length} title={`Play the last ${RANGES.find((r) => r.id === range)!.label} back in about 45 seconds`} aria-label="Replay">▶<span className="@max-4xl:hidden"> Replay</span></button>
            )}
            <BranchFilter depts={flow.depts} hidden={hiddenDepts} onChange={(h) => { setHiddenDepts(h); setTimeout(fit, 0); }} />
            <button type="button" className={`fm-draw-b${drawOn ? " on" : ""}`} onClick={() => { setDrawOn((v) => !v); setTool("select"); }} title="Your own notes on the map: stickies, shapes, text, a pen and arrows (pin one to a card)" aria-pressed={drawOn} aria-label="Draw">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3" /></svg><span className="@max-4xl:hidden">Draw</span>{sketch.shapes.length > 0 && <em>{sketch.shapes.length}</em>}
            </button>
            <MeetingStart sketch={sketch} onStart={() => { setDrawOn(true); setTool("select"); }} />
            <label className="fm-check" title="Hide seats that are off and haven't spoken in this window"><input type="checkbox" checked={hideIdle} onChange={(e) => { setHideIdle(e.target.checked); setTimeout(fit, 0); }} />Active only</label>
            <button type="button" className="fm-ask-b" onClick={() => setAsk((v) => !v)}>Ask<kbd className="@max-5xl:hidden">⌘K</kbd></button>

          </div>
        </header>

        <div className="fm-tools" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => { const r = wrap.current!.getBoundingClientRect(); zoomAt(1.2, r.width / 2, r.height / 2); }} aria-label="Zoom in">+</button>
          <span>{Math.round(view.k * 100)}%</span>
          <button type="button" onClick={() => { const r = wrap.current!.getBoundingClientRect(); zoomAt(1 / 1.2, r.width / 2, r.height / 2); }} aria-label="Zoom out">−</button>
          <button type="button" onClick={fit} title="Fit everything on screen">Fit</button>
          {(Object.keys(moved).length > 0 || Object.keys(resized).length > 0) && <button type="button" onClick={() => { setMoved({}); setResized({}); setTimeout(fit, 0); }} title="Put every card back where it belongs, at its own size, and fit">Reset layout</button>}
        </div>
        <ul className="fm-legend" onPointerDown={(e) => e.stopPropagation()}>
          <li><i className="fm-lg down" />down: asks, orders, hand-offs</li>
          <li><i className="fm-lg up" />up: reports, answers, work done</li>
          <li className="quiet" title="Pinch or ⌘-scroll to zoom · two fingers to pan · drag a card · ⌥-drag moves a branch · double-click a card to snap its size back">?</li>
        </ul>
        {err && <div className="fm-err">{err}</div>}
        <MeetingBanner sketch={sketch} nameOf={(s) => (s.tag ? ties.sendName(s.tag) : "")} onEnded={setToast} />
        <AskBar open={ask} onClose={() => setAsk(false)} onToast={setToast} targets={[
          { to: "vp", scope: "all", label: "VP" },
          ...flow.seats.filter((s) => s.kind === "director" && s.dept && !hiddenDepts.includes(s.dept)).map((s) => ({ to: "director" as const, scope: s.dept!, label: s.title })),
          ...flow.seats.filter((s) => s.kind === "project" && s.live && s.project?.epic).map((s) => ({ to: "pm" as const, scope: s.project!.epic!, label: `${s.project!.epic} project manager` })),
          ...flow.seats.filter((s) => s.kind === "manager" && s.live).map((s) => ({ to: "manager" as const, scope: s.title, label: `${s.task.split(/[:.]\s/)[0].slice(0, 40)} task lead` })),
        ]} />
      </div>

      <Drawer id="flow" name="fm" room={360} tab={side} onTab={(t) => setSide(t as typeof side)}
        toggle={{ label: docOpen ? "Close the running doc" : "Open the running doc beside the map", icon: "doc", on: docOpen, onClick: () => setDocOpen((v) => !v) }}
        doc={docOpen && <DocPanel dept={picked?.dept ?? null} epic={picked ? epicOf(picked) : null} draft={docDraft} onDraftDone={draftDone} onClose={closeDoc} />}
        tabs={[{ id: "inbox", label: "Needs you", icon: "inbox", n: flow.inbox }, { id: "feed", label: "Messages", icon: "feed" }, { id: "gantt", label: "Gantt", icon: "gantt" }, { id: "windows", label: "Windows", icon: "windows" }, { id: "recent", label: "Recent", icon: "recent", n: recentNeeds(recent.list, flow.seats) }]}
        chat={roadmapKey ? <PmWorkshop key={roadmapKey} size="panel" epicKey={roadmapKey} title={picked?.kind === "project" && picked.project?.epic === roadmapKey ? picked.title : undefined} href={picked?.dept && !picked.epic ? `/t/${picked.dept}/${roadmapKey}` : undefined} color={deptColor(picked?.dept ?? null)} onChat={chat ? () => setRoadmapKey(null) : undefined} onClose={() => setRoadmapKey(null)} onTicket={(k) => { setRoadmapKey(null); setPlanKey(k); }} />
          : directorWs ? <DirectorWorkshop size="panel" seats={byId} color={deptColor("mc")} onChat={chat ? () => setDirectorWs(false) : undefined} onClose={() => setDirectorWs(false)} onTicket={(k) => { setDirectorWs(false); setPlanKey(k); }} onPm={(id) => { setSide("feed"); pick(id); }} />
          : planKey ? <WorkshopSlot ticketKey={planKey} lead={flow.seats.find((x) => x.id === `mgr:${planKey}`)} title={flow.seats.find((x) => x.issue && `gh#${x.issue.number}` === planKey)?.issue?.title} onToast={setToast} onChat={chat ? () => { setPlanKey(null); setSlot("chat"); } : undefined} onTerminal={chat && termFor ? () => { setPlanKey(null); setSlot("terminal"); } : undefined} onClose={() => setPlanKey(null)} /> : chat && (slot === "terminal" && termFor
          ? <TerminalPane key={`t-${chat.chat.segmentId}`} label={chat.title} ticketId={chat.chat.ticketId} segmentId={chat.chat.segmentId} color={deptColor(chat.dept)} seat={seatOf(chat)} onChat={() => setSlot("chat")} onClose={() => setChat(null)} onPlan={workshopOfChat(chat) ? () => setPlanKey(workshopOfChat(chat)) : undefined} />
          : <Conversation key={chat.chat.segmentId} onPlan={workshopOfChat(chat) ? () => setPlanKey(workshopOfChat(chat)) : undefined} onTerminal={termFor ? () => setSlot("terminal") : undefined} label={chat.title} ticketId={chat.chat.ticketId} segmentId={chat.chat.segmentId} station={chat.task ? `${LEVEL[chat.kind]} · ${chat.task}` : chat.title} onClose={() => setChat(null)} color={deptColor(chat.dept)} toDoc={docOpen ? toDoc : undefined} plan={planOfChat(chat)} seat={seatOf(chat)} />)}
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

const edgeKey = (a: string, b: string) => `${a}>${b}`;
function isUnder(id: string, top: string, parentOf: (id: string) => string | null) { let c = parentOf(id); while (c) { if (c === top) return true; c = parentOf(c); } return false; }

// Reports how tall a card's words are, so the card can grow to fit them. Off while the
// card is hand-sized (then the words wrap or clip to the size you chose).
function Measured({ id, onHeight, fixed, children }: { id: string; onHeight: (h: number) => void; fixed: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // The latest onHeight, read by the observer: the map hands a fresh one every frame while
  // pulses animate, and re-observing on each one looped setState (gh#127).
  const cb = useRef(onHeight);
  useEffect(() => { cb.current = onHeight; });
  useEffect(() => {
    const el = ref.current; if (!el || fixed) return;
    // offsetHeight is unscaled (the canvas zoom is a CSS transform), so no correction needed.
    const report = () => cb.current(el.offsetHeight + 22); // + the card's padding
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id, fixed]);
  return <div ref={ref} className="fm-c-body">{children}</div>;
}

// What a card says, in one glance: who it is, whether it's working, waiting on you or
// stuck, what it's on. A task lead leads with its ticket's title and shows its sub-tasks as a
// strip of boxes (done, in progress, to do) and a due badge; an agent leads with the
// sub-task it holds.
function Card({ s, folded }: { s: Seat; folded: boolean }) {
  if (s.kind === "project" && s.project) return <ProjectCard s={s} folded={folded} />;
  if (s.issue) return <IssueCard s={s} />;
  if (s.kind === "director" && s.dept === "mc") return <McCard s={s} />;
  if ((s.kind === "builder" || s.kind === "reviewer") && s.seat) return <SeatCard s={s} />;
  if (s.kind === "planner") return <PlannerCard s={s} />;
  const crew = s.kind === "worker" || s.kind === "session";
  const subs = s.subtasks?.filter((x) => !x.requirement) ?? [];
  const done = subs.filter((x) => x.status === "done").length;
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">{LEVEL[s.kind]}</span>
        <span className={`fm-c-st s-${s.stuck ? "stuck" : planWaits(s) ? "waiting" : s.state}`}>{s.kind !== "you" && (planWaits(s) ? <><StatusDot dot="waiting" />needs you</> : <St s={s} />)}</span>
      </div>
      {s.kind === "manager" ? (
        <>
          {s.verify && <VerifyMark v={s.verify} rev />}
          <div className="fm-c-name wrap">{s.ticket && <Owner name={s.ticket.owner} />}{s.task}</div>
          <div className="fm-c-key">{s.order && <Step o={s.order} />}{s.title}{s.auto && <span className="fm-c-auto" title="Auto mode: it runs to PRs ready without stopping for Lannon">Auto</span>}{s.ticket?.done && <span className="fm-c-done">✓ done</span>}{s.ticket && !s.ticket.done && <DueBadge t={s.ticket} />}</div>
          {s.order && s.order.by === "links" && s.order.waitsOn.length > 0 && <div className="fm-c-after">after {s.order.waitsOn.join(", ")}</div>}
        </>
      ) : crew && s.subtask ? (
        <>
          <div className="fm-c-name wrap">{s.subtask.title}</div>
          <div className="fm-c-key">{s.title} · <span className={`fm-sub s-${s.subtask.status}`}>{s.subtask.key}</span></div>
        </>
      ) : (
        <>
          <div className="fm-c-name">{s.title}</div>
          <div className={`fm-c-task${crew ? " one" : ""}`}>{s.task}</div>
        </>
      )}
      {s.pr && <PrChip pr={s.pr} />}
      {s.kind === "manager" && s.plan && <div className="fm-c-plan" title={`${s.plan.summary || "Its plan"} · click for the plan`}><PlanStrip plan={s.plan} /><span className={`fm-c-pl s-${s.plan.status}`}>{planLine(s.plan)}</span></div>}
      {s.kind === "manager" && s.loop && <div className="fm-c-loop" title={s.loop.onLoop ? "Its build loop: what has shipped, and what waits" : "Its agents, read as a build loop (they still run the old commands)"}>{[`${s.loop.merged} merged`, `${s.loop.closed} closed`, s.loop.queued.length ? `${s.loop.queued.length} queued` : null].filter(Boolean).join(" · ")}</div>}
      {s.kind === "manager" && subs.length > 0 && (
        <div className="fm-c-subs" title={`${done} of ${subs.length} sub-tasks done`}>
          {subs.map((x) => <i key={x.key} className={`s-${x.status}`} />)}
          <span>{done}/{subs.length}</span>
        </div>
      )}
      {s.kind !== "manager" && s.state === "working" && !s.stuck && <div className="fm-c-doing">{s.doing}</div>}
      {s.kind !== "manager" && s.state === "waiting" && s.ask && <div className="fm-c-ask">“{s.ask}”</div>}
    </>
  );
}

// A project (a Jira epic) is its project manager's seat: PROJECT MANAGER and its state (not
// running until Lannon starts one), the epic's name and dates, how many of its tickets are
// open, and the worst of them. "No project" is a group, not an agent: no state line.
function ProjectCard({ s, folded }: { s: Seat; folded: boolean }) {
  const p = s.project!;
  const worst = [p.blocked && `${p.blocked} blocked`, p.late && `${p.late} late${p.lateDays ? ` · worst ${p.lateDays}d` : ""}`, p.waiting && `${p.waiting} waiting`].filter(Boolean).join(" · ") || (p.open ? "on time" : "");
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">{p.epic ? "Project manager" : "No project"}</span>
        {p.epic && <span className={`fm-c-st s-${s.stuck ? "stuck" : s.state}`}><St s={s} /></span>}
        {folded && <span className="fm-c-fold">folded</span>}
      </div>
      <div className="fm-c-name wrap">{p.epic ? s.title : s.task}</div>
      <div className="fm-c-key">
        {p.epic && <>{p.epic} · </>}{p.planEnd ? `${p.planStart ? `${shortDay(p.planStart)} – ` : "due "}${shortDay(p.planEnd)}` : p.epic ? "no end date" : ""}
      </div>
      <div className="fm-c-proj">
        <b>{p.open} open</b>{worst && <span className={p.blocked ? "bad" : p.late ? "late" : p.waiting ? "wait" : undefined}>{worst}</span>}
      </div>
      {p.owners.length > 0 && <People owners={p.owners} />}
    </>
  );
}

// A leaf's open pull request, one line: its number, and who it waits on (the PRs page's lanes).
function PrChip({ pr }: { pr: NonNullable<Seat["pr"]> }) {
  const mark = pr.waits.on === "you" ? "→ you" : pr.waits.on === "ci" ? "● checks" : pr.ci === "failure" ? "✕ checks" : pr.review === "changes" ? "changes" : pr.draft ? "draft" : "agent";
  return <div className={`fm-c-pr on-${pr.waits.on}`} title={`PR #${pr.number} · ${pr.waits.why} · +${pr.size.add} −${pr.size.del} lines`}><b>PR #{pr.number}</b><span>{mark}</span>{pr.size.over && <em className="fm-c-big">over 600 lines</em>}</div>;
}

// Mission Control's own branch head: its project manager (ops lead mc), over the app's
// GitHub issues. Not running until Lannon starts it, like a director.
function McCard({ s }: { s: Seat }) {
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">Director · Mission Control</span>
        <span className={`fm-c-st s-${s.stuck ? "stuck" : s.state}`} title={s.stuck ?? STATE_TIP[s.chat ? s.state : "none"]}><St s={s} /></span>
      </div>
      <div className="fm-c-name">{s.title}</div>
      <div className="fm-c-task one">{s.task}</div>
      {s.state === "working" && !s.stuck && <div className="fm-c-doing">{s.doing}</div>}
      {s.state === "waiting" && s.ask && <div className="fm-c-ask">“{s.ask}”</div>}
      {/* The master blueprint (gh#261): its version, opened in a tab of its own. */}
      {s.blueprint && <a className="fm-c-bp" href="/blueprint" target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} title={`Read at ${s.blueprint.commit}${s.blueprint.at ? `, ${s.blueprint.at}` : ""}`}>Blueprint v{s.blueprint.version} ↗</a>}
    </>
  );
}

// One of Mission Control's GitHub issues in the task lead's slot (gh#248), to hand to an agent:
// its number and title, its labels, and its Builder's state once a session has worked on it.
function IssueCard({ s }: { s: Seat }) {
  const i = s.issue!;
  const b = i.builder ?? null;
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">Task lead · #{i.number}</span>
        <span className={`fm-c-st s-${b ?? "off"}`}><StatusDot state={b === "stuck" ? "working" : b} stuck={b === "stuck"} ready={prReady(s.pr)} />{b ? `Builder ${dotWord(b === "stuck" ? "working" : b, b === "stuck", prReady(s.pr))}` : dotWord(null)}</span>
      </div>
      {s.verify && <VerifyMark v={s.verify} />}
      <div className="fm-c-name wrap">{i.assignee ? <Owner name={i.assignee} /> : null}{i.title}</div>
      {i.labels.length > 0 && <div className="fm-c-labels">{i.labels.slice(0, 3).map((l) => <span key={l}>{l}</span>)}</div>}
      {s.pr && <PrChip pr={s.pr} />}
      {s.plan && <div className="fm-c-plan" title={`${s.plan.summary || "Its plan"} · click for the plan`}><PlanStrip plan={s.plan} /><span className={`fm-c-pl s-${s.plan.status}`}>{planLine(s.plan)}</span></div>}
      {s.state === "working" && !s.stuck && <div className="fm-c-doing">{s.doing}</div>}
      {s.state === "waiting" && s.ask && <div className="fm-c-ask">“{s.ask}”</div>}
    </>
  );
}

// Where a ticket falls in its project's order: a small step number before its key (tickets
// that can run side by side share one). From Jira's Blocks links: green when it can start
// now; muted when the project has no links yet and the number is only its planned-date order.
// The detail (what it waits on, what it unblocks) is in the tooltip and the project's panel.
function Step({ o }: { o: NonNullable<Seat["order"]> }) {
  const tip = o.by === "dates" ? `Step ${o.step} by planned date: no Blocks links between this project's tickets in Jira yet`
    : `Step ${o.step}${o.ready ? ": can start now" : `: after ${o.waitsOn.join(", ")}`}${o.unblocks.length ? ` · unblocks ${o.unblocks.join(", ")}` : ""}`;
  return <i className={`fm-step${o.by === "dates" ? " guess" : o.ready ? " ready" : ""}`} title={tip}>{o.step}</i>;
}

// Who a ticket belongs to: its Jira assignee, as initials on that person's colour (the same
// colour on every card). An unassigned ticket shows an empty dashed circle, so it stands out.
function Owner({ name, size }: { name: string; size?: "s" }) {
  const who = name.trim();
  const colors = React.useContext(Colors);
  return who
    ? <i className={`fm-who${size ? ` ${size}` : ""}`} style={{ "--who": personColor(who, colors) } as React.CSSProperties} title={`${who}'s ticket`} aria-label={`Owner: ${who}`}>{initials(who)}</i>
    : <i className={`fm-who none${size ? ` ${size}` : ""}`} title="No one owns this ticket in Jira yet" aria-label="Unassigned">?</i>;
}

// A project's people: a circle each, most tickets first, with how many they hold.
function People({ owners }: { owners: string[] }) {
  const ps = peopleOf(owners);
  const shown = ps.slice(0, 4), more = ps.length - shown.length;
  return (
    <div className="fm-c-people" title={ps.map((x) => `${x.name || "Unassigned"}: ${x.n}`).join("\n")}>
      {shown.map((x) => <span key={x.name || "-"}><Owner name={x.name} size="s" />{x.n > 1 && <b>{x.n}</b>}</span>)}
      {more > 0 && <em>+{more}</em>}
    </div>
  );
}
const shortDay = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// The side panel for a project: what it is, its task leads (worst first), and the way to its group on the Gantt.
// A project with a live project manager is that agent too: the panel shows its state and
// report, opens its chat, or starts it (Lannon's call: `ops lead pm <EPIC>` behind the app).
function ProjectPanel({ s, now, byId, folded, onFold, onClose, onPick, onGantt, talking, onTalk, toast, onNote, onLand, onWorkshop }: { onWorkshop?: () => void; onNote?: () => void; onLand: (r: unknown) => void; s: Seat; now: number; byId: Map<string, Seat>; folded: boolean; onFold: () => void; onClose: () => void; onPick: (id: string) => void; onGantt: () => void; talking: boolean; onTalk: () => void; toast: (t: string) => void }) {
  const p = s.project!;
  const r = s.report;
  const [busy, setBusy] = useState("");
  const rank = (m: Seat) => (m.report?.health === "blocked" ? 0 : m.state === "waiting" ? 1 : (m.ticket?.lateDays ?? 0) > 0 ? 2 : (m.report?.blocked?.length ?? 0) > 0 ? 3 : m.live ? 4 : 5);
  // In the project's order (its Blocks links, else planned dates); within a step, worst first.
  const mgrs = [...byId.values()].filter((m) => m.parent === s.id && m.kind === "manager").sort((a, b) => (a.order?.step ?? 99) - (b.order?.step ?? 99) || rank(a) - rank(b));
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try { await fn(); toast(label); } catch (e) { toast(`Couldn't: ${(e as Error).message}`); }
    setBusy("");
  };
  const sess = s.chat;
  return (
    <div className="fm-panel" style={{ "--c": colorOf(s) } as React.CSSProperties}>
      <button type="button" className="sm-x" onClick={onClose} aria-label="Close">×</button>
      <div className="fm-p-k">{p.epic ? "Project manager" : "No project"} · under the {byId.get(s.parent ?? "")?.title ?? "director"}</div>
      <h2>{p.epic ? s.title : "Tickets with no project"}</h2>
      <p className="fm-p-task">{p.epic ? <span className="mono">{p.epic}</span> : s.task}{p.planEnd ? ` · ${p.planStart ? `${shortDay(p.planStart)} – ` : "due "}${shortDay(p.planEnd)}` : ""}</p>
      <p className="fm-p-st">{p.open} open{p.blocked ? ` · ${p.blocked} blocked` : ""}{p.late ? ` · ${p.late} late` : ""}{p.waiting ? ` · ${p.waiting} waiting` : ""}</p>
      {p.epic && p.open > 0 && <p className={`fm-p-order${p.orderBy === "dates" ? " guess" : ""}`}>{p.orderBy === "links" ? "In order: from the tickets' Blocks links in Jira" : "In planned-date order: no Blocks links between its tickets in Jira yet"}{p.loops?.length ? ` · ⚠ links go in a circle: ${p.loops.join(", ")}` : ""}</p>}
      {p.epic && <p className={`fm-p-st s-${s.stuck ? "stuck" : s.state}`}><St s={s} />{s.state === "working" && !s.stuck ? ` · ${s.doing}` : ""}{!s.live && !sess ? " · start it to talk to this project" : ""}</p>}
      {s.ask && <p className="fm-p-ask"><b>Asking you:</b> {s.ask}</p>}
      <div className="fm-p-acts">
        {p.epic && sess && !talking && <button type="button" className="fm-pri" onClick={onTalk}>{s.live ? "Talk to it" : "Read its chat"}</button>}
        {p.epic && !s.live && !sess && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Starting the ${p.epic} project manager`, () => post(`/api/lead/pm/${p.epic}`).then(onLand))} title="Open a project manager for this epic: it reads its tickets' reports and reports to the director">Start a project manager</button>}
        {p.epic && !s.live && sess && <button type="button" disabled={!!busy} onClick={() => void act(`Reopening the ${p.epic} project manager`, () => post("/api/resume", { ticket: sess.ticketId, segment: sess.segmentId }).then(onLand))}>Reopen it</button>}
        {s.live && sess && s.stuck && s.canAnswer && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Answered the prompt for ${s.title}`, () => post(`/api/session/${sess.ticketId}/${sess.segmentId}`, { answerPrompt: true }))}>Answer the prompt</button>}
        {s.live && sess && <button type="button" disabled={!!busy} onClick={() => void act("Showing its terminal", () => showTerm(sess, onLand))}>Show terminal</button>}
        {onWorkshop && <button type="button" onClick={onWorkshop} title="The epic's roadmap: its tickets in order, their dates, and the done ones kept">Its Workshop</button>}
        <button type="button" className={p.epic && (s.live || sess) ? undefined : "fm-pri"} onClick={onGantt}>On the Gantt →</button>
        {onNote && <button type="button" onClick={onNote} title="A sticky beside this card, connected to it: its send icon files it in this project's running doc">Add note</button>}
        <button type="button" onClick={onFold}>{folded ? "Show its task leads" : "Fold its task leads away"}</button>
        {p.epic && <ReportOn on={p.epic} name={s.title} />}
        {p.url && <a href={p.url} target="_blank" rel="noreferrer">Jira ↗</a>}
      </div>
      {p.owners.some((o) => o.trim()) && (
        <p className="fm-p-people">Report on{peopleOf(p.owners).filter((x) => x.name).map((x) => <ReportOn key={x.name} on={x.name} name={x.name} className="ro-person" label={x.name} />)}</p>
      )}
      {r && (
        <>
          <h4>Its report · {ago(r.at, now)}{r.by === "rollup" ? " · rolled up" : ""}</h4>
          <p><span className={`fm-h ${r.health}`}>{HEALTH[r.health]}</span> {r.headline}</p>
          {r.needsLannon.length > 0 && <><h5>Needs you</h5><ul>{r.needsLannon.map((n, i) => <li key={i}>{n}</li>)}</ul></>}
          {r.blocked.length > 0 && <><h5>Blocked</h5><ul>{r.blocked.map((b, i) => <li key={i}>{b.what} <span className="quiet">on {b.on}</span></li>)}</ul></>}
        </>
      )}
      {!folded && (
        <ul className="fm-p-mgrs">
          {mgrs.map((m) => (
            <li key={m.id}><button type="button" onClick={() => onPick(m.id)}>
              <b>{m.order && <Step o={m.order} />}{m.ticket && <Owner name={m.ticket.owner} size="s" />}{m.task}</b>
              <span>{m.title}{m.ticket ? ` · ${m.ticket.owner || "unassigned"}` : ""}{m.order?.waitsOn.length ? ` · after ${m.order.waitsOn.join(", ")}` : ""} · {m.report?.health === "blocked" ? "blocked" : m.state === "waiting" ? "asking you" : m.ticket && m.ticket.lateDays > 0 ? `${m.ticket.lateDays}d late` : (m.report?.blocked?.length ?? 0) > 0 ? `waiting on ${m.report!.blocked[0].on}` : dotWord(m.state, null, prReady(m.pr))}</span>
            </button></li>
          ))}
          {!mgrs.length && <li className="quiet">No open tickets in it.</li>}
        </ul>
      )}
    </div>
  );
}

// A seat, a leaf under its task lead: BUILDER or REVIEWER, its state (from its window and
// session, never from the card), the item it's on with its stage, who fills it, and for how
// long. Click → its chat (the card's pick opens it, like any card).
function SeatCard({ s }: { s: Seat }) {
  const v = s.seat!;
  const since = v.since ? agoShort(v.since) : null;
  const [key, ...rest] = s.task.split(" · ");
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">{LEVEL[s.kind]}</span>
        <span className={`fm-c-st s-${s.stuck ? "stuck" : s.state}`}><St s={s} none={v.state === "off" && !v.session} /></span>
      </div>
      <div className="fm-c-item">{s.subtask ? <><span className="mono">{key}</span>{rest.length > 0 && <span className="fm-c-stage">{rest.join(" · ")}</span>}</> : <span className="fm-c-free">{s.task}</span>}</div>
      <div className="fm-c-who">{v.agent ?? (v.session ? "its session" : "no session yet")}{since ? ` · ${since}` : ""}</div>
    </>
  );
}
// A planned ticket's Workshop in the drawer's slot (gh#193; it replaced gh#174's plan card): the agents, steps and design, Approve and Change, and the way to the seat's chat.
function WorkshopSlot({ ticketKey, lead, title, onToast, onChat, onTerminal, onClose }: { ticketKey: string; lead?: Seat; title?: string; onToast: (t: string) => void; onChat?: () => void; onTerminal?: () => void; onClose: () => void }) {
  return <Workshop key={ticketKey} size="panel" ticketKey={ticketKey} title={lead?.ticket?.title ?? title} due={lead?.ticket?.planEnd ?? null} href={lead?.dept ? `/t/${lead.dept}/${ticketKey}` : undefined} color={deptColor(lead?.dept ?? null)} onToast={onToast} onChat={onChat} onTerminal={onTerminal} onClose={onClose} />;
}

// A big ticket's Planner (gh#174): it draws the plan; Lannon approves it before any Builder exists.
function PlannerCard({ s }: { s: Seat }) {
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">Planner</span>
        <span className={`fm-c-st s-${s.stuck ? "stuck" : s.state}`}><St s={s} /></span>
      </div>
      <div className="fm-c-item"><span className="fm-c-free">{s.task}</span></div>
      {s.plan && s.plan.revision > 0 && <div className="fm-c-who">{s.plan.steps.length} step{s.plan.steps.length === 1 ? "" : "s"}{s.plan.warnings ? ` · ${s.plan.warnings} warning${s.plan.warnings === 1 ? "" : "s"}` : ""}</div>}
    </>
  );
}
const agoShort = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };

// The ticket's timing in two words, on the card: late is bold, due soon plain.
function DueBadge({ t }: { t: Ticket }) {
  if (!t.due) return <span className="fm-due none">no date</span>;
  const today = dayMs(new Date().toISOString()), d = Math.round((dayMs(t.due) - today) / DAY_MS);
  if (d < 0) return <span className="fm-due late">{-d}d late</span>;
  if (d === 0) return <span className="fm-due soon">due today</span>;
  if (d === 1) return <span className="fm-due soon">due tomorrow</span>;
  if (d <= 7) return <span className="fm-due">due {new Date(dayMs(t.due)).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span>;
  return <span className="fm-due">due {shortD(dayMs(t.due))}</span>;
}

const DAY_MS = 86_400_000;
const dayMs = (d: string) => Date.parse(d.slice(0, 10) + "T00:00:00Z");
const shortD = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** "Show terminal": its WezTerm window when one shows it; else (inApp) its terminal opens here, in the drawer (gh#164). */
async function showTerm(sess: { ticketId: string; segmentId: string }, onLand: (r: unknown) => void) {
  const b = await post(`/api/session/${sess.ticketId}/${sess.segmentId}`, { focus: true }) as { inApp?: boolean };
  if (b.inApp) onLand({ ticket_id: sess.ticketId, segment: sess.segmentId });
  return b;
}

async function post(url: string, body?: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
  return b;
}

// A Mission Control task lead's panel speaks for its Builder (the issue's session): its state and chat.
const withBuilder = (s: Seat, byId: Map<string, Seat>): Seat => { const b = byId.get(`seat:gh#${s.issue?.number}:builder`); return b ? { ...s, live: b.live, state: b.state, stuck: b.stuck, ask: b.ask, doing: b.doing, chat: b.chat } : s; };
// One of Mission Control's GitHub issues: what it asks, and one button to start a session on
// it (ops launch gh#N, in its own worktree, like a task lead) or to talk to the one that's on it.
// Plan first or Build now (gh#220): Plan first is pre-picked on a big issue; its plan then shows on the leaf and opens beside the map.
function IssuePanel({ s, onClose, talking, onTalk, toast, onLand, onPlan }: { s: Seat; onLand: (r: unknown) => void; onClose: () => void; talking: boolean; onTalk: () => void; toast: (t: string) => void; onPlan: (key: string) => void }) {
  const i = s.issue!, door = issueDoor(s)!;
  const [busy, setBusy] = useState(false);
  const start = async (plan?: boolean) => {
    setBusy(true);
    try { const r = await post("/api/launch", { issue: i.number, ...(plan === undefined ? {} : { plan }) }) as { already_open?: boolean; note?: string }; onLand(r); toast(r.already_open ? `#${i.number}'s session is already open: its terminal is here` : r.note ?? `Starting a session on #${i.number} · its terminal is here`); }
    catch (e) { toast(`Couldn't: ${(e as Error).message}`); }
    setBusy(false);
  };
  return (
    <div className="fm-panel" style={{ "--c": colorOf(s) } as React.CSSProperties}>
      <button type="button" className="sm-x" onClick={onClose} aria-label="Close">×</button>
      <div className="fm-p-k">Task lead · GitHub issue · Mission Control</div>
      <h2>{i.title}</h2>
      <p className="fm-p-task"><span className="mono">#{i.number}</span>{i.assignee ? ` · ${i.assignee}` : " · unassigned"}{i.milestone ? ` · ${i.milestone}` : ""} · opened {new Date(i.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</p>
      {i.labels.length > 0 && <div className="fm-c-labels">{i.labels.map((l) => <span key={l}>{l}</span>)}</div>}
      <p className={`fm-p-st s-${s.stuck ? "stuck" : s.state}`}>{s.chat || s.stuck ? <St s={s} /> : <><StatusDot state={null} />No session has worked on it yet</>}{s.state === "working" && !s.stuck ? ` · ${s.doing}` : ""}</p>
      {s.ask && <p className="fm-p-ask"><b>Asking you:</b> {s.ask}</p>}
      {s.question && <AskOptions ask={s.question.ask} ticketKey={s.question.key} subtask={s.question.subtask} agent={s.question.agent} onToast={toast} />}
      {s.pr && <a className={`fm-p-pr on-${s.pr.waits.on}`} href={s.pr.url} target="_blank" rel="noreferrer"><b>PR #{s.pr.number}</b> {s.pr.waits.why} ↗</a>}
      {s.plan && <p className="fm-p-plan">{planLine(s.plan)}</p>}
      <div className="fm-p-acts">
        {s.chat && !talking && <button type="button" className="fm-pri" onClick={onTalk}>{s.live ? "Talk to it" : "Read its chat"}</button>}
        {/* Its Workshop (gh#311): the plan once there is one, else the kick-off on gh#N. */}
        <button type="button" className={s.plan && !(s.chat && !talking) ? "fm-pri" : undefined} onClick={() => onPlan(door.key)} title={s.plan ? undefined : "Opens the Workshop on the kick-off: the brief its Planner will get, and the button that starts it (Plan first)"}>{door.label}</button>
        {!s.live && s.plan && s.plan.status !== "approved" && <button type="button" disabled={busy} onClick={() => void start()} title="Its Planner's window again, in its own conversation">Wake its Planner</button>}
        {!s.live && !s.plan && <>
          <button type="button" className={i.big && !(s.chat && !talking) ? "fm-pri" : undefined} disabled={busy} onClick={() => void start(true)} title="A Planner reads the issue and the code, and draws the steps and the design for you to approve before anything is built">Plan first</button>
          <button type="button" className={!i.big && !(s.chat && !talking) ? "fm-pri" : undefined} disabled={busy} onClick={() => void start(false)} title="Opens a session on this issue in its own worktree and branch, as today">{s.chat ? "Build now · another session" : "Build now"}</button>
        </>}
        <a href={i.url} target="_blank" rel="noreferrer">GitHub ↗</a>
      </div>
    </div>
  );
}

// Everything about one seat, and every control for it, in one place. Each button runs the
// same `ops` command a terminal would, so the crew log reads the same whoever pressed it.
function SeatPanel({ s, now, byId, onClose, talking, onTalk, toast, onGantt, gantts, onNote, onLand, onKickoff, onWorkshop }: { onKickoff?: () => void; onWorkshop?: () => void; onNote?: () => void; onLand: (r: unknown) => void; s: Seat; now: number; byId: Map<string, Seat>; onClose: () => void; talking: boolean; onTalk: () => void; toast: (t: string) => void; onGantt: (dept: string) => void; gantts: Flow["gantts"] }) {
  const r = s.report;
  const parent = s.parent ? byId.get(s.parent) : null;
  const [busy, setBusy] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null); // a sub-task key awaiting "yes, hand it out"
  const key = s.kind === "manager" ? s.title : parent?.kind === "manager" ? parent.title : null;
  const workerId = s.id.startsWith("agent:") ? s.id.slice(6) : null;
  const held = new Set([...byId.values()].filter((x) => x.parent === s.id && x.subtask && (x.kind === "worker") && x.live).map((x) => x.subtask!.key));
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try { const r = await fn() as { pr?: { url: string } } | undefined; toast(`${label}${r?.pr ? `: ${r.pr.url}` : ""}`); } catch (e) { toast(`Couldn't: ${(e as Error).message}`); }
    setBusy("");
  };
  const sess = s.chat;
  return (
    <div className="fm-panel" style={{ "--c": colorOf(s) } as React.CSSProperties}>
      <button type="button" className="sm-x" onClick={onClose} aria-label="Close">×</button>
      <div className="fm-p-k">{LEVEL[s.kind]}{parent ? ` · reports to ${parent.kind === "manager" ? `the ${parent.task.split(/[:.]/)[0].slice(0, 40)} task lead` : parent.title}` : ""}</div>
      {s.kind === "manager" ? <><h2>{s.task}</h2><p className="fm-p-task mono">{s.title}</p></>
        : s.subtask ? <><h2>{s.subtask.title}</h2><p className="fm-p-task">{s.title} · <span className="mono">{s.subtask.key}</span>{s.kind === "reviewer" ? " · reviewing" : ""}</p></>
        : <><h2>{s.title}</h2><p className="fm-p-task">{s.task}</p></>}
      <p className={`fm-p-st s-${s.stuck ? "stuck" : s.state}`}>{s.kind !== "you" && <St s={s} />}{s.state === "working" && !s.stuck ? ` · ${s.doing}` : ""}{s.workerState ? ` · ${s.workerState.replace("-", " ")}` : ""}{s.window ? ` · window ${s.window.split(":")[1]}` : ""}</p>
      {s.ask && <p className="fm-p-ask"><b>Asking you:</b> {s.ask}</p>}
      {s.question && <AskOptions ask={s.question.ask} ticketKey={s.question.key} subtask={s.question.subtask} agent={s.question.agent} onToast={toast} />}
      {s.pr && <a className={`fm-p-pr on-${s.pr.waits.on}`} href={s.pr.url} target="_blank" rel="noreferrer"><b>PR #{s.pr.number}</b> {s.pr.waits.why} ↗</a>}
      {(() => {
        // The ticket's timing in one line, with the way to its row on the Gantt tab.
        const m = s.kind === "manager" ? s : parent?.kind === "manager" ? parent : null;
        const g = m?.dept ? gantts.find((x) => x.dept === m.dept) : null;
        const row = g?.rows.find((r) => r.key === m?.title);
        if (!m || !g || !row) return null;
        return (
          <button type="button" className={`fm-p-when${row.lateDays > 0 ? " late" : ""}`} onClick={() => onGantt(m.dept!)} title="Show this ticket on the Gantt tab">
            <span>{timing(row, g.today)}</span><em>On the Gantt →</em>
          </button>
        );
      })()}
      <div className="fm-p-acts">
        {sess && s.kind !== "you" && !talking && <button type="button" className="fm-pri" onClick={onTalk}>{s.live ? "Talk to it" : "Read its chat"}</button>}
        {!s.live && s.kind === "vp" && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act("Starting the VP", () => post("/api/lead/vp/all").then(onLand))}>Start it</button>}
        {!s.live && s.kind === "director" && s.dept && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Starting the ${s.title} · its chat opens here once it's up`, () => post(`/api/lead/director/${s.dept}`).then(onLand))}>{sess ? "Start a new one" : "Start it"}</button>}
        {s.kind === "manager" && !s.plan && onKickoff && <button type="button" className={sess ? undefined : "fm-pri"} onClick={onKickoff} title="Opens the Workshop on the kick-off: the payload the Planner will get from the project manager's records, and the button that starts it (gh#193)">Kick off…</button>}
        {!s.live && s.kind === "manager" && !sess && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Starting the ${s.title} task lead`, () => post("/api/launch", { key: s.title, manager: true }).then(onLand))}>Start a task lead</button>}
        {!s.live && sess && s.kind !== "you" && <button type="button" disabled={!!busy} onClick={() => void act(`Reopening ${s.title}`, () => post("/api/resume", { ticket: sess.ticketId, segment: sess.segmentId }).then(onLand))}>Reopen it</button>}
        {s.live && sess && s.stuck && s.canAnswer && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Answered the prompt for ${s.title}`, () => post(`/api/session/${sess.ticketId}/${sess.segmentId}`, { answerPrompt: true }))} title="Press the keys that answer the startup prompt it's stopped at">Answer the prompt</button>}
        {s.live && sess && s.state === "working" && <button type="button" disabled={!!busy} onClick={() => void act(`Interrupted ${s.title}`, () => post(`/api/session/${sess.ticketId}/${sess.segmentId}`, { interrupt: true }))} title="Press Esc in its terminal: it stops this step and waits">Interrupt</button>}
        {s.live && sess && <button type="button" disabled={!!busy} onClick={() => void act("Showing its terminal", () => showTerm(sess, onLand))}>Show terminal</button>}
        {workerId && key && s.workerState === "needs-you" && <button type="button" className="fm-pri" onClick={() => setAnswer(answer === null ? "" : null)}>Answer</button>}
        {workerId && key && s.workerState === "approved" && s.kind === "worker" && <><button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act("Pull request opened", () => post(`/api/crew/${key}`, { action: "merge", agent: workerId }))}>Open a pull request</button><button type="button" disabled={!!busy} onClick={() => void act("Merged locally", () => post(`/api/crew/${key}`, { action: "merge-local", agent: workerId }))}>Merge locally</button></>}
        {workerId && key && s.live && s.workerState && ["working", "needs-you", "review", "changes", "approved"].includes(s.workerState) && <button type="button" disabled={!!busy} onClick={() => void act(`Stopped ${s.title}`, () => post(`/api/crew/${key}`, { action: "stop", agent: workerId }))} title="Closes its window; its branch keeps whatever it committed">Stop</button>}
        {onNote && <button type="button" onClick={onNote} title="A sticky beside this card, connected to it: its send icon files it in this department's running doc">Add note</button>}
        {s.ticket && <a href={s.ticket.url} target="_blank" rel="noreferrer">Jira ↗</a>}
        {s.kind === "manager" && s.dept && <a href={`/t/${s.dept}/${s.title}${s.loop ? "?tab=loop" : ""}`}>{s.loop ? "Its workspace →" : "Its map →"}</a>}
        {(s.kind === "builder" || s.kind === "reviewer") && parent?.dept && !parent.issue && <a href={`/t/${parent.dept}/${parent.title}?tab=loop`}>The ticket’s workspace →</a>}
        {s.kind === "director" && s.dept && s.dept !== "mc" && <a href={s.dept === "legal" ? "/" : `/d/${s.dept}`}>Its Gantt →</a>}
        {onWorkshop && <button type="button" onClick={onWorkshop} title="Every epic's lanes on one Gantt, the links between them, and the PMs waiting on you">Its Workshop</button>}
        {s.kind === "director" && s.dept === "mc" && <a href="https://github.com/lkhau-hadrian/ops-journal/issues" target="_blank" rel="noreferrer">Its issues ↗</a>}
      </div>
      {answer !== null && workerId && key && (
        <form className="ib-answer" onSubmit={(e) => { e.preventDefault(); const t = answer.trim(); if (!t) return; void act(`Sent to ${s.title}`, () => post(`/api/crew/${key}`, { action: "tell", agent: workerId, text: t })).then(() => setAnswer(null)); }}>
          <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={3} placeholder={`Your answer to ${s.title}…`} autoFocus onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }} />
          <div><button type="submit" className="pri" disabled={!answer.trim() || !!busy}>Send</button><button type="button" onClick={() => setAnswer(null)}>Cancel</button><span className="quiet">⌘↵ sends</span></div>
        </form>
      )}
      {(s.kind === "manager" || s.kind === "planner") && s.plan && <p className="fm-p-plan">{planLine(s.plan)} · it&apos;s open beside the map</p>}
      {s.subtasks && s.subtasks.length > 0 && !s.plan && (
        <>
          <h4>Sub-tasks · {s.subtasks.filter((x) => x.status === "done").length} of {s.subtasks.length} done</h4>
          <ol className="fm-p-subs">{s.subtasks.map((x) => (
            <li key={x.key} className={`s-${x.status}`}>
              <b>{x.key}</b> {x.title}{x.requirement ? <em> · requirement</em> : null}
              {held.has(x.key) && <em> · an agent has it</em>}
              {x.status !== "done" && !x.requirement && !held.has(x.key) && key && (
                confirm === x.key
                  ? <span className="fm-hand"><button type="button" className="pri" disabled={!!busy} onClick={() => { setConfirm(null); void act(`Handed ${x.key} to an agent`, () => post(`/api/crew/${key}`, { action: "hand", subtask: x.key })); }}>Yes, hand it out</button><button type="button" onClick={() => setConfirm(null)}>No</button></span>
                  : <button type="button" className="fm-hand-b" onClick={() => setConfirm(x.key)}>Hand to an agent</button>
              )}
            </li>
          ))}</ol>
        </>
      )}
      {s.lastSaid.length > 3 && <><h4>Last said</h4><p className="fm-p-said">“{s.lastSaid}”</p></>}
      {r && (
        <>
          <h4>Its report · {ago(r.at, now)}{r.by === "rollup" ? " · rolled up" : ""}</h4>
          <p><span className={`fm-h ${r.health}`}>{HEALTH[r.health]}</span> {r.headline}</p>
          {r.needsLannon.length > 0 && <><h5>Needs you</h5><ul>{r.needsLannon.map((n, i) => <li key={i}>{n}</li>)}</ul></>}
          {r.blocked.length > 0 && <><h5>Blocked</h5><ul>{r.blocked.map((b, i) => <li key={i}>{b.what} <span className="quiet">on {b.on}</span></li>)}</ul></>}
        </>
      )}
      <h4>Its messages</h4>
    </div>
  );
}

// One message travelling its wires: a dot along each hop of the tree path, with a short
// glowing tail. Down is the seat's own colour; up is drawn hollow, so the two read apart
// without a second hue.
function PulseDot({ p, routed, byId }: { p: Pulse; routed: Map<string, Pt[]>; byId: Map<string, Seat> }) {
  const t = (performance.now() - p.t0) / p.dur;
  if (t < 0 || t > 1 || p.path.length < 2) return null;
  const hops = p.path.length - 1;
  const h = Math.min(hops - 1, Math.floor(t * hops));
  const u = t * hops - h;
  const a = p.path[h], b = p.path[h + 1];
  const A = byId.get(a), B = byId.get(b);
  if (!A || !B) return null;
  // Walk the same path the wire draws: parent → child, reversed when travelling up.
  const parentFirst = B.parent === a;
  const [P, C] = parentFirst ? [A, B] : [B, A];
  const d = pathOf(routed.get(wireKey(P.id, C.id)) ?? []);
  if (!d) return null;
  const pt = onCurve(d, parentFirst ? u : 1 - u);
  const tail = onCurve(d, clamp(parentFirst ? u - 0.12 : 1 - u + 0.12, 0, 1));
  const c = colorOf(byId.get(p.m.from)?.dept ? byId.get(p.m.from) : byId.get(p.m.to));
  return (
    <g className={`fm-pulse ${p.m.dir}`} style={{ "--c": c } as React.CSSProperties}>
      <line x1={tail.x} y1={tail.y} x2={pt.x} y2={pt.y} className="fm-p-tail" />
      <circle cx={pt.x} cy={pt.y} r={9} className="fm-p-glow" filter="url(#fm-glow)" />
      <circle cx={pt.x} cy={pt.y} r={5.5} className="fm-p-core" />
    </g>
  );
}

// A point a fraction u along a wire, measured on the wire's own path.
const probe = new Map<string, SVGPathElement>();
function onCurve(d: string, u: number): Pt {
  let el = probe.get(d);
  if (!el) {
    if (probe.size > 400) { for (const x of probe.values()) x.remove(); probe.clear(); }
    let host = document.getElementById("fm-probe");
    if (!host) { host = document.createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as HTMLElement; host.id = "fm-probe"; host.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden"); document.body.append(host); }
    el = document.createElementNS("http://www.w3.org/2000/svg", "path");
    el.setAttribute("d", d);
    host.append(el);
    probe.set(d, el);
  }
  const p = el.getPointAtLength(el.getTotalLength() * clamp(u, 0, 1));
  return { x: p.x, y: p.y };
}
