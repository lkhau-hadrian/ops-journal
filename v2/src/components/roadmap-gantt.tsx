"use client";
// The PM's Workshop (gh#195 195-3, docs/pm-workshop.md §7): one epic's roadmap as a Gantt, in the
// blueprint look of docs/ticket-workshop-wireframes.html. A row per ticket under the epic, in the
// roadmap's order: done ones stay green at their real dates with what was planned outlined under
// them, in progress solid to today and hatched to its end, planned hatched, blocked outlined red;
// arrows for what waits on what, today in red, and the due date. The progress line under the header,
// and an inspector for the row picked. It sits in the Workshop shell (#208's frame and section heads,
// VerifyMark) and lays itself out by its own width. 195-4: the same tickets as a tree beside it, what
// moved against the last approved revision (ghost bars at the old dates, the shift at the new bar),
// and Approve r<n> and Change… in the header (the shell's Proposal). The classes mirror the ticket
// timeline's and #272's coming bp-*, to move onto it. gh#326: the epic's north star under the roadmap,
// its inspector beside it (northstar-view.tsx), and "North star to verify" in the header while a version waits on him.
// gh#400: every task lead on the epic, however it was started, with its state and its claims.
// gh#450: a roadmap with phases draws its rows under phase bands (blueprint.ts's bp-band, bp-ph), A first.
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { diffOf, fmt, ganttRows, layoutGantt, movedLine, progressOf, treeSteps, type GLaid, type GPhase, type GRow, type RoadmapData } from "@v2/lib/roadmap-gantt";
import { isIssueKey, issueOf } from "@/lib/plan";
import { phaseLabel, phasesOf, workdays } from "@/lib/roadmap";
import { hasLevels, NorthStarDetail, NorthStarPicture, starName, StarPartDetail } from "./northstar-view";
import { PlanGraph } from "./plan-view";
import { ProposalActions, roadmapProposal } from "./proposal";
import { VerifyMark } from "./verify-mark";
import { Frame, Sec, useCols } from "./workshop";

/** /api/roadmap/<EPIC>, asked again 8 s after each answer, never while one is out or the tab is hidden. */
function useRoadmap(epic: string) {
  const [d, setD] = useState<RoadmapData | null>(null);
  const [err, setErr] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true, timer = 0;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        const r = await fetch(`/api/roadmap/${encodeURIComponent(epic)}`, { cache: "no-store" }).catch(() => null);
        const b = r ? await r.json().catch(() => null) : null;
        if (!alive) return;
        if (r?.ok && b) { setD(b); setErr(""); } else setErr(b?.error ?? "Couldn't reach Mission Control");
      }
      if (alive) timer = window.setTimeout(tick, 8000);
    };
    void tick();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [epic, n]);
  return { d, err, reload: () => setN((x) => x + 1) };
}

/**
 * `size` "panel" is the map's middle slot; "page" sits under /t/<dept>/<EPIC>'s header. A row's key
 * opens that ticket's Workshop: `onTicket` (the map's slot) for a planned one, else its page.
 */
export function PmWorkshop({ epicKey, title, size, href, color, onClose, onChat, onTicket }: { epicKey: string; title?: string; size: "panel" | "page"; href?: string; color?: string | null; onClose?: () => void; onChat?: () => void; onTicket?: (key: string) => void }) {
  const { d, err, reload } = useRoadmap(epicKey);
  const [msg, setMsg] = useState("");
  const [ref, cols] = useCols();
  const [lit, setLit] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [part, setPart] = useState<string | null>(null);
  const frame = (body: React.ReactNode) => <Frame size={size} kicker="The PM's Workshop" title={title ?? d?.epic.title} ticketKey={epicKey} href={href} color={color} onClose={onClose} onChat={onChat}>{body}</Frame>;
  if (!d) return frame(<p className={err ? "pc-err" : "pc-wait"}>{err || "Reading the roadmap…"}</p>);
  const lines = ganttRows(d), p = progressOf(d, lines), r = d.roadmap, moved = movedLine(d);
  const row = picked ? lines.find((x): x is GRow => "key" in x && x.key === picked) ?? null : null;
  // A gh#N epic (gh#317): its sub-issues open at /t/mc/<n>, GitHub is where they live, and nothing is written there.
  const gh = isIssueKey(epicKey), ticketHref = (k: string) => `/t/${d.epic.dept}/${issueOf(k) ?? k}`;
  const ns = d.northstar ?? null, nsBase = d.northstarBase ?? null;
  const head = (
    <div className={`wk-h s-${r?.status ?? "none"}`}>
      {d.verify && <VerifyMark v={d.verify} />}
      {d.northstarVerify && <VerifyMark v={d.northstarVerify} />}
      <span className="wk-line">{r ? `roadmap r${r.revision} · ${r.status}${r.approved && r.approved.revision !== r.revision ? ` · r${r.approved.revision} approved` : ""} · ${r.wip} at once` : "no roadmap yet"}</span>
      {ns && <span className="wk-line">{gh ? `north star: the blueprint v${ns.version}` : `north star v${ns.version} · ${ns.status}${nsBase ? ` · v${nsBase.version} approved` : ""}`}</span>}
      {d.findings.some((f) => f.level === "error") && <span className="wk-bad">no longer passes the check</span>}
      <span className="wk-sp" />
      {r && <ProposalActions p={roadmapProposal(epicKey, r)} hint={moved && r.status === "proposed" ? (gh ? "Approve keeps the new dates in Mission Control; GitHub isn't written" : "Approve writes what moved to Jira; Due date stays") : undefined} onToast={setMsg} onDone={reload} />}
      {size === "panel" && d.epic.url && <a href={d.epic.url} target="_blank" rel="noreferrer" className="wk-link">{gh ? "GitHub" : "Jira"} ↗</a>}
    </div>
  );
  const progress = (
    <div className={`rg-prog${p.late ? " late" : ""}`}>
      <b>{p.count}</b><span className="rg-verdict">{p.verdict}</span>{p.finish && p.due && !p.late && <span className="quiet">finishing {fmt(p.finish)}</span>}
      {moved && <span className="rg-moved">{moved}</span>}
      {msg && <span className="rg-msg" role="status">{msg}</span>}
    </div>
  );
  const gantt = <Sec h="Roadmap" note={r ? `solid: what happened · hatched: planned${diffOf(d) ? ` · dashed: r${d.base!.revision}, ${gh ? "the last approved" : "what Jira has"}` : ""} · click a row for its details` : "the board as it is: the PM hasn't proposed a roadmap"}><Gantt d={d} lines={lines} compact={cols === 1} lit={lit} picked={picked} onLight={setLit} onPick={(k) => setPicked(k === picked ? null : k)} onTicket={onTicket} ticketHref={ticketHref} /></Sec>;
  const steps = treeSteps(lines, gh ? "GitHub" : "Jira");
  const tree = <Sec h="Tree" note={`the same tickets: what waits on what · status from ${gh ? "GitHub" : "Jira"}, not the agents`}><PlanGraph steps={steps} words lit={lit} onLight={setLit} onStep={(s) => setPicked(s.id === picked ? null : s.id)} wrap={cols === 1 ? 3 : undefined} maxRows={Math.max(4, Math.ceil(steps.length / (cols === 2 ? 5 : 3)))} /></Sec>;
  const star = <Sec h="North star" note={ns ? hasLevels(ns) ? `${ns.containers!.length} containers · ${ns.design.parts.length} parts, a level at a time` : `${ns.design.parts.length} parts, one sentence each` : "none yet"}>{ns ? <NorthStarPicture ns={ns} base={nsBase} picked={part} onPick={(k) => setPart(k === part ? null : k)} />
    : <p className="wk-small">No north star yet. The project manager draws the epic&apos;s design from its repo, its parts and how they connect, and proposes it here for your word. Plans under the epic are drawn against it once you approve.</p>}</Sec>;
  const partName = part && ns ? starName(ns, nsBase, part) : null;
  const starInsp = !ns ? null : part ? <Sec h={partName!} note="picked" onClear={() => setPart(null)}><StarPartDetail ns={ns} base={nsBase} id={part} /></Sec>
    : <Sec h={`North star · ${gh ? "the master blueprint" : epicKey}`} note={`v${ns.version} · ${ns.status}`}><NorthStarDetail epic={epicKey} ns={ns} base={nsBase} gh={gh} onToast={setMsg} onDone={reload} /></Sec>;
  const leads = <Sec h="Task leads" note={`${(d.leads ?? []).filter((l) => l.state === "live").length} live · ${(d.claims ?? []).length} claim${(d.claims ?? []).length === 1 ? "" : "s"} held`}><LeadsDetail d={d} gh={gh} ticketHref={ticketHref} /></Sec>;
  const detail = row ? <Sec h={row.key} note="picked" onClear={() => setPicked(null)}><RowDetail d={d} gh={gh} row={row} lines={lines} onTicket={onTicket} ticketHref={ticketHref} /></Sec> : <Sec h="The roadmap"><RoadmapDetail d={d} gh={gh} /></Sec>;
  return frame(
    <div ref={ref} className={`wk rg c${cols}`}>
      {head}{progress}
      {cols === 3 ? <div className="rg-three"><div className="wk-col">{gantt}{star}</div><div className="wk-col wk-insp">{tree}{leads}{detail}{starInsp}</div></div>
        : cols === 2 ? <><div className="wk-full">{gantt}</div><div className="rg-two"><div className="wk-col">{tree}</div><div className="wk-col wk-insp">{leads}{detail}{starInsp}</div></div><div className="wk-full">{star}</div></>
        : <div className="wk-one">{gantt}{leads}{tree}{detail}{star}{starInsp}</div>}
    </div>,
  );
}

/** The Gantt: HTML labels (the key, its plan's mark, the title) beside one SVG of bars, arrows and lines.
 *  The Director's Workshop (gh#260) draws every epic on one: `group` draws each lane's head, `cross` marks a link between lanes.
 *  The task lead's lower deck (gh#328) draws a change set per row: a row's `keys` stand at the right of its label in place of
 *  its own key, `frame` is the PM's row for the ticket (a band over the rows, its ends carried down, the days past it tinted),
 *  `finish` the day every PR is ready, and a row's `ask` a ◇ at Legal's Due date. */
export function Gantt({ d, lines, compact, lit, picked, onLight, onPick, onTicket, ticketHref, group, cross, groupH = 20, pending, frame, finish, label, arrows = true }: { d: Pick<RoadmapData, "today" | "roadmap" | "epic"> & { base?: RoadmapData["base"] }; lines: ReturnType<typeof ganttRows>; compact: boolean; lit: string | null; picked: string | null; onLight: (k: string | null) => void; onPick: (k: string) => void; onTicket?: (k: string) => void; ticketHref: (k: string) => string; group?: (label: string) => React.ReactNode; cross?: (from: string, to: string) => boolean; groupH?: number; pending?: boolean; frame?: { start: string; end: string } | null; finish?: string | null; label?: string; arrows?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const id = useId().replace(/[^A-Za-z0-9_-]/g, ""), hatch = `rg-h-${id}`, head = `rg-a-${id}`;
  const L = compact ? 172 : 300, rowH = compact ? 24 : 26, track = Math.max(compact ? 300 : 420, width - L);
  // Laid out again only when what it's laid out from changes (gh#395), not on every hover.
  const l = useMemo(() => (width ? layoutGantt(lines, { width: track, today: d.today, due: d.roadmap?.window.due ?? (d.epic.planEnd || null), wasDue: diffOf({ roadmap: d.roadmap, base: d.base ?? null })?.window?.from ?? null, rowH, groupH, pending, frame, finish, ...(frame ? { top: 48 } : {}) }) : null), [width, lines, track, d.today, d.roadmap, d.epic.planEnd, d.base, rowH, groupH, pending, frame, finish]);
  const on = (k: string) => k === lit || k === picked;
  const keyList = (ks: string[]) => (ks.length > 3 ? `${ks.slice(0, 3).join(" ")} +${ks.length - 3}` : ks.join(" "));
  return (
    <div ref={box} className={`rg-g${compact ? " s" : ""}`}>
      {l && (
        <div className="rg-in" style={{ height: l.h, gridTemplateColumns: `${L}px ${track}px` }}>
          <div className="rg-labels">
            {l.frame && <div className="rg-fl" style={{ top: 20, height: 16 }}>the PM&apos;s row for this ticket</div>}
            {l.lines.map((x, i) => x.row?.keys ? (
              <div key={x.row.key} className={`rg-l rg-cs st-${x.row.state}${on(x.row.key) ? " lit" : ""}`} style={{ top: x.y, height: x.h }} onMouseEnter={() => onLight(x.row!.key)} onMouseLeave={() => onLight(null)}>
                <button type="button" className="rg-t" onClick={() => onPick(x.row!.key)} onFocus={() => onLight(x.row!.key)} onBlur={() => onLight(null)} aria-pressed={picked === x.row.key}>{x.row.title}</button>
                <span className="rg-keys" title={x.row.keys.join(", ")}>{keyList(x.row.keys)}</span>
              </div>
            ) : x.row ? (
              <div key={x.row.key} className={`rg-l st-${x.row.state}${on(x.row.key) ? " lit" : ""}`} style={{ top: x.y, height: x.h }} onMouseEnter={() => onLight(x.row!.key)} onMouseLeave={() => onLight(null)}>
                {x.row.plan && onTicket ? <button type="button" className="rg-k" onClick={() => onTicket(x.row!.key)} title={`Open ${x.row.key}'s Workshop`}>{x.row.key.replace(/^([A-Z]+-|gh)/, "")}</button>
                  : <Link className="rg-k" href={ticketHref(x.row.key)} title={`Open ${x.row.key}${x.row.plan ? "'s Workshop" : ""}`}>{x.row.key.replace(/^([A-Z]+-|gh)/, "")}</Link>}
                {x.row.dot && <VerifyMark v={x.row.dot} compact />}
                <button type="button" className="rg-t" onClick={() => onPick(x.row!.key)} onFocus={() => onLight(x.row!.key)} onBlur={() => onLight(null)} aria-pressed={picked === x.row.key}>{x.row.title}</button>
              </div>
            ) : (lines[i] as GGroup).band ? <PhaseHead key={`g${i}`} band={(lines[i] as GGroup).band!} y={x.y} h={x.h} />
              : <div key={`g${i}`} className="rg-grp" style={{ top: x.y, height: x.h }}>{group ? group((lines[i] as GGroup).group) : (lines[i] as GGroup).group}</div>)}
          </div>
          <svg className="rg-svg" width={l.w} height={l.h} viewBox={`0 0 ${l.w} ${l.h}`} role="img" aria-label={`${label ?? "The epic's tickets"} from ${fmt(new Date(l.range.from).toISOString().slice(0, 10))}: each bar from its start to its end, today${l.due ? ` and ${l.due.label}` : ""}`}>
            <defs>
              <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" className="hatch" /></pattern>
              <marker id={head} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="ahead" /></marker>
            </defs>
            {l.days.map((w) => <rect key={w.x} className="wkend" x={w.x} y={18} width={w.w} height={l.h - 36} />)}
            {l.frame && <>
              {l.frame.x2 < l.w && <rect className="past" x={l.frame.x2} y={40} width={l.w - l.frame.x2} height={l.h - 58} />}
              <rect className="frame" x={l.frame.x1} y={22} width={Math.max(2, l.frame.x2 - l.frame.x1)} height={14} />
              <text className="frame-l" x={l.frame.x1 + 5} y={33}>{l.frame.label}</text>
              {l.frame.x2 < l.w - 90 && <text className="past-l" x={l.frame.x2 + 5} y={33}>past the PM&apos;s row</text>}
              <line className="frame-e" x1={l.frame.x1} x2={l.frame.x1} y1={36} y2={l.h - 18} /><line className="frame-e" x1={l.frame.x2} x2={l.frame.x2} y1={36} y2={l.h - 18} />
            </>}
            {l.ticks.map((t) => <g key={t.x}><line className="grid" x1={t.x} x2={t.x} y1={18} y2={l.h - 18} /><text className="tick" x={t.x + 3} y={14}>{t.label}</text></g>)}
            {l.bands.map((b) => <Band key={b.y} b={b} w={l.w} />)}
            {l.lines.map((x) => x.row && (
              <g key={x.row.key} className={on(x.row.key) ? "lit" : undefined} onMouseEnter={() => onLight(x.row!.key)} onMouseLeave={() => onLight(null)} onClick={() => onPick(x.row!.key)}>
                <title>{`${x.row.keys ? x.row.keys.join(", ") : x.row.key} · ${x.row.title}${x.row.start && x.row.end ? ` · ${fmt(x.row.start)} – ${fmt(x.row.end)}` : ""}${x.row.word ? ` · ${x.row.word}` : ""}${x.row.est ? ` · ${x.row.est.text}` : ""}`}</title>
                <rect className="row-bg" x={0} y={x.y} width={l.w} height={x.h} />
                {x.bars.map((b, i) => <rect key={i} className={`b-${b.cls}${b.cls === "est" && x.row!.tag === "new" ? " new" : ""}`} x={b.x} y={x.y + (b.cls === "plan" ? 4 : 7)} width={b.w} height={x.h - (b.cls === "plan" ? 8 : 14)} fill={b.cls === "est" ? `url(#${hatch})` : undefined} />)}
                {x.ask !== null && <path className="rg-ask" d={`M${x.ask},${x.y + 4} l5,${x.h / 2 - 4} l-5,${x.h / 2 - 4} l-5,${-(x.h / 2 - 4)} z`}><title>{`Legal asked for ${fmt(x.row.ask!, true)}`}</title></path>}
                {x.row.word && <Word x={x.bars.length ? x.labelX : 8} y={x.y + x.h / 2 + 4} w={l.w} left={x.bars.length ? Math.min(...x.bars.map((b) => b.x)) - 5 : 8} cls={x.row.tag ?? x.row.state} text={x.row.word.replace(/^done · /, "")} />}
              </g>
            ))}
            {arrows && l.arrows.map((a) => <path key={`${a.from}-${a.to}`} className={`arrow${on(a.from) || on(a.to) ? " lit" : ""}${cross?.(a.from, a.to) ? " cross" : ""}`} d={a.d} markerEnd={`url(#${head})`} />)}
            {l.was && <><line className="due was" x1={l.was.x} x2={l.was.x} y1={18} y2={l.h - 18} /><text className="due-l was" x={l.was.x + 3} y={34}>{l.was.label}</text></>}
            {l.due && <><line className="due" x1={l.due.x} x2={l.due.x} y1={18} y2={l.h - 18} /><text className="due-l" x={l.due.x - 3} y={l.h - 5} textAnchor="end">{l.due.label}</text></>}
            {/* The finish's words sit left of its line, or right of it when today's would run into them. */}
            {l.finish && (() => { const w = l.finish.label.length * 5.9, clear = l.finish.x - 3 - w > l.today.x + 3 + l.today.label.length * 5.9 + 8, right = !clear && l.finish.x + 3 + w <= l.w;
              return <><line className="finish" x1={l.finish.x} x2={l.finish.x} y1={18} y2={l.h - 18} /><text className="finish-l" x={right ? l.finish.x + 3 : l.finish.x - 3} y={clear || right ? l.h - 5 : l.h - 19} textAnchor={right ? "start" : "end"}>{l.finish.label}</text></>; })()}
            <line className="today" x1={l.today.x} x2={l.today.x} y1={18} y2={l.h - 18} /><text className="today-l" x={l.today.x + 3} y={l.h - 5}>{l.today.label}</text>
          </svg>
        </div>
      )}
    </div>
  );
}

type GGroup = { group: string; band?: GPhase };

/** A phase band's head in the label column (gh#450): its id boxed, its name, and how many tickets it has. */
function PhaseHead({ band, y, h }: { band: GPhase; y: number; h: number }) {
  return (
    <div className={`rg-ph bp-ph${band.phase ? "" : " none"}`} style={{ top: y, height: h }} title={`${phaseLabel(band.phase)} · ${band.n} ticket${band.n === 1 ? "" : "s"}${band.start && band.end ? ` · ${fmt(band.start)} – ${fmt(band.end)}` : ""}`}>
      {band.phase && <span className="bp-ph-id">{band.phase.id}</span>}
      <span className="bp-ph-n">{band.phase?.name ?? "Unphased"}</span>
      <span className="bp-ph-c">{band.n}</span>
    </div>
  );
}

/** A phase band on the track: the head strip and its rule, the span as a dimension line with its dates, extension lines down its rows. */
function Band({ b, w }: { b: GLaid["bands"][number]; w: number }) {
  const mid = b.y + b.headH / 2 + 1, foot = b.y + b.h, has = b.x1 !== null && b.x2 !== null;
  const tw = b.label.length * 6.3, right = has && b.x2! + 6 + tw <= w, left = has && !right && b.x1! - 6 - tw >= 0;
  return (
    <g className={`bp-band${b.none ? " none" : ""}`} aria-hidden="true">
      <rect className="bp-band-h" x={0} y={b.y} width={w} height={b.headH} />
      <line className="bp-band-r" x1={0} x2={w} y1={b.y + 0.5} y2={b.y + 0.5} />
      {has && <>
        <line className="bp-ext" x1={b.x1!} x2={b.x1!} y1={b.y + b.headH} y2={foot} /><line className="bp-ext" x1={b.x2!} x2={b.x2!} y1={b.y + b.headH} y2={foot} />
        <line className="bp-dim" x1={b.x1!} x2={b.x2!} y1={mid} y2={mid} />
        <line className="bp-dim" x1={b.x1!} x2={b.x1!} y1={mid - 4} y2={mid + 4} /><line className="bp-dim" x1={b.x2!} x2={b.x2!} y1={mid - 4} y2={mid + 4} />
      </>}
      {/* No room either side: the words sit on the line's middle, the strip behind them. */}
      {has && !right && !left && <rect className="bp-band-h" x={(b.x1! + b.x2!) / 2 - tw / 2 - 4} y={mid - 6} width={tw + 8} height={12} />}
      <text className="bp-dim-l" x={!has ? 8 : right ? b.x2! + 6 : left ? b.x1! - 6 : (b.x1! + b.x2!) / 2} y={mid + 3.5} textAnchor={!has || right ? "start" : left ? "end" : "middle"}>{b.label}</text>
    </g>
  );
}

/** A bar's word: right of it, or left of it when it would run off the edge. */
function Word({ x, y, w, left, cls, text }: { x: number; y: number; w: number; left: number; cls: string; text: string }) {
  const fits = x + text.length * 5.7 <= w, back = !fits && left - text.length * 5.7 >= 0;
  return <text className={`bl w-${cls}`} x={fits || !back ? x : left} y={y} textAnchor={fits || !back ? "start" : "end"}>{text}</text>;
}

/** The row picked: its place and why, its dates and where they came from, what Jira has, and what it waits on. */
function RowDetail({ d, gh, row, lines, onTicket, ticketHref }: { d: RoadmapData; gh: boolean; row: GRow; lines: ReturnType<typeof ganttRows>; onTicket?: (k: string) => void; ticketHref: (k: string) => string }) {
  const t = d.tickets.find((x) => x.key === row.key), kept = d.kept[row.key];
  const waitedOn = lines.filter((x): x is GRow => "key" in x && x.after.includes(row.key)).map((x) => x.key);
  const span = row.start && row.end ? `${fmt(row.start, true)} – ${fmt(row.end, true)} · ${workdays(row.start, row.end)} working day${workdays(row.start, row.end) === 1 ? "" : "s"}` : null;
  return (
    <div className="wk-detail">
      <p><b>{row.title}</b></p>
      <p className="wk-small"><b className={`rg-st st-${row.state}`}>{row.state === "doing" ? "in progress" : row.state}</b>{row.word && !row.word.startsWith("done") ? ` · ${row.word}` : row.word.startsWith("done · ") ? ` · ${row.word.slice(7)}` : ""}</p>
      {row.phase && <><h5>Phase</h5><p>{phaseLabel(row.phase)}</p></>}
      {row.why && <><h5>Its place</h5><p>{row.why}</p></>}
      {span && <><h5>{row.state === "done" ? "Done" : "Dates"}</h5><p>{span}</p></>}
      {row.planned && <p className="wk-small">planned {fmt(row.planned.start)} – {fmt(row.planned.end)}</p>}
      {row.est && <p className="wk-small quiet">{row.word === "set by the PM" ? `set by the PM; the rule said ${row.est.text}` : row.est.text}</p>}
      {!gh && row.state !== "done" && row.state !== "dropped" && t && <><h5>Jira</h5><p className="wk-small">{t.planEnd ? `has ${t.planStart ? `${fmt(t.planStart)} – ` : "an end of "}${fmt(t.planEnd)}` : "has no target dates yet"}{row.start && t.planStart === row.start && t.planEnd === row.end ? ", the same as the roadmap" : ""}</p>
        {row.jira ? <p className="wk-small">written with r{row.jira.revision} · {new Date(row.jira.at).toLocaleString("en-GB", { timeZone: "America/Los_Angeles", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {row.jira.how === "line" ? "the Planned line (no target fields on its screen)" : "Target start and Target end"} · Due date left alone</p>
          : d.roadmap?.status === "approved" ? null : <p className="wk-small quiet">Approve writes its Target start and Target end; Due date stays as it is.</p>}</>}
      {gh && row.state !== "done" && row.state !== "dropped" && d.roadmap?.status !== "approved" && <p className="wk-small quiet">GitHub has no dates: Approve keeps these in Mission Control.</p>}
      {kept && !t && <p className="wk-small quiet">The board no longer lists it (its 90 days are up); kept since {fmt(kept.seen.slice(0, 10))}.</p>}
      {(row.after.length > 0 || waitedOn.length > 0) && <><h5>Waits on · waited on by</h5><p className="wk-small">{row.after.length ? row.after.join(", ") : "nothing"} · {waitedOn.length ? waitedOn.join(", ") : "nothing"}</p></>}
      <div className="rg-acts">
        {row.plan && onTicket ? <button type="button" className="pri" onClick={() => onTicket(row.key)}>Open its Workshop ↗</button> : <Link className="wk-link" href={ticketHref(row.key)}>Open {row.plan ? "its Workshop" : "the ticket"} ↗</Link>}
        {row.url && <a className="wk-link" href={row.url} target="_blank" rel="noreferrer">{gh ? "GitHub" : "Jira"} ↗</a>}
      </div>
    </div>
  );
}

const LEAD_BY_WORD: Record<string, string> = { floor: "the floor's Start", workshop: "the Workshop's Kick off", pm: "the PM's kick-off", terminal: "a terminal" };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "America/Los_Angeles", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Every task lead on the epic (gh#400), however it was started: its state, who started it, what it holds; then the claims no lead here holds. */
function LeadsDetail({ d, gh, ticketHref }: { d: RoadmapData; gh: boolean; ticketHref: (k: string) => string }) {
  const leads = d.leads ?? [], claims = d.claims ?? [], loose = claims.filter((c) => !leads.some((l) => l.key === c.key));
  const title = (k: string) => d.tickets.find((t) => t.key === k)?.title ?? d.kept[k]?.title ?? "";
  const chip = (c: { kind: string; value: string; ref?: string; key: string }, i: number, whose = false) => <span key={i} className={`ld-claim k-${c.kind}`} title={`${c.key}'s${c.ref ? `, for ${c.ref}` : ""}`}>{whose ? `${c.key} · ` : ""}{c.kind} {c.value}{c.ref ? ` ${c.ref}` : ""}</span>;
  if (!leads.length && !claims.length) return <div className="wk-detail"><p className="wk-small">No task lead on {gh ? "this epic's issues" : "this project"} yet. However one starts (the floor&apos;s Start, a Kick off, your kick-off or a terminal), it shows here, and its check-in comes to your inbox.</p></div>;
  return (
    <div className="wk-detail">
      {leads.length > 0 && <div className="ld-tab"><table>
        <thead><tr><th>Ticket</th><th>Lead</th><th>Started</th><th>Holds</th></tr></thead>
        <tbody>{leads.map((l) => (
          <tr key={l.key} className={`st-${l.state}`}>
            <td><Link className="mono" href={ticketHref(l.key)} title={title(l.key)}>{l.key}</Link></td>
            <td><span className={`ld-st st-${l.state}`}>{l.state === "live" ? "live" : l.state === "open" ? "window closed" : "ended"}</span></td>
            <td className="wk-small"><span className="ld-when">{when(l.since)}</span><br /><span className="quiet">{l.by ? `by ${LEAD_BY_WORD[l.by] ?? l.by}` : "before one start"}</span></td>
            <td>{l.claims.length ? <span className="ld-claims">{l.claims.map((c, i) => chip(c, i))}</span> : <span className="quiet wk-small">nothing</span>}</td>
          </tr>
        ))}</tbody>
      </table></div>}
      {loose.length > 0 && <><h5>Held with no lead here</h5><p className="ld-claims">{loose.map((c, i) => chip(c, i, true))}</p></>}
      <p className="quiet wk-small">A second claim of a held value is refused, naming its holder. A claim is released when the PR carrying it merges. <span className="mono">ops claim list {d.epic.key}</span></p>
    </div>
  );
}

/** Nothing picked: the roadmap as the PM proposed it, what the check says today, and his words. */
function RoadmapDetail({ d, gh }: { d: RoadmapData; gh: boolean }) {
  const r = d.roadmap, errs = d.findings.filter((f) => f.level === "error"), warns = d.findings.filter((f) => f.level === "warn"), kept = Object.keys(d.kept).filter((k) => !d.tickets.some((t) => t.key === k)).length;
  const phases = phasesOf(r?.rows ?? []);
  if (!r) return <div className="wk-detail"><p>No roadmap yet. Ask the project manager to propose one: it reads the epic&apos;s {gh ? "sub-issues, their “Depends on” lines" : "tickets, their Blocks links"} and how long past tickets took, then puts an order and dates here for you to approve.</p></div>;
  return (
    <div className="wk-detail">
      {r.summary && <p className="pc-sum">{r.summary}</p>}
      {d.verify && <p className="wk-small">r{r.revision} waits on your approval. {gh ? "Approving keeps its dates in Mission Control; nothing is written to GitHub." : "Until you approve, nothing is written to Jira."}</p>}
      {phases.length > 0 && <><h5>Phases, in order</h5><ul className="wk-small">{phases.map((p) => <li key={p.phase?.id ?? ""}><b>{phaseLabel(p.phase)}</b> · {p.start && p.end ? `${fmt(p.start)} – ${fmt(p.end)}` : "no dates"} · {p.rows.length} ticket{p.rows.length === 1 ? "" : "s"}</li>)}</ul></>}
      {errs.length > 0 && <ul className="pc-warn">{errs.map((f, i) => <li key={i}><b>Refused now</b> {f.text}</li>)}</ul>}
      {warns.length > 0 && <ul className="pc-warn">{warns.map((w, i) => <li key={i}><b>Warning</b> {w.text}</li>)}</ul>}
      <p className="wk-small">Due {r.window.due ? fmt(r.window.due, true) : "date not set"}{r.window.from === "lannon" ? `, in your words: “${r.window.words ?? "changed by you"}”` : gh ? ", none on GitHub" : ", from the epic in Jira"} · {r.wip} ticket{r.wip === 1 ? "" : "s"} at once</p>
      {r.changes.length > 0 && <p className="pc-changes">Your changes so far: {r.changes.map((c) => `r${c.revision}: “${c.because ?? c.note}”`).join(" · ")}</p>}
      {kept > 0 && <p className="wk-small quiet">{kept} done ticket{kept === 1 ? "" : "s"} kept here after the board stopped listing {kept === 1 ? "it" : "them"}.</p>}
    </div>
  );
}
