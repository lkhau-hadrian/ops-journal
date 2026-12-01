"use client";
// The flow map's header (gh#389): the counts (each a bucket that lights its cards, gh#310), the
// window, Replay and its controls, Branches, Draw, Meeting, Active only and Ask. The map keeps the state.
import type { Flow } from "@v2/lib/flow";
import type { Lit } from "@v2/lib/status-dot";
import { day, hhmm, RANGES, type Replay } from "@v2/lib/flow-ui";
import { floorLine } from "@/lib/outside";
import { BranchFilter } from "./branch-filter";
import { MeetingStart } from "./meeting-end";
import type { useSketch } from "./sketch-layer";
import { StatusDot } from "./status-dot";

export function FlowHeader({ floor, counts, lighting, onLit, msgs, range, onRange, replay, setReplay, startReplay, depts, hidden, onHidden, drawOn, onDraw, sketch, onMeeting, hideIdle, onHideIdle, onAsk }: {
  floor?: Flow["floor"]; counts: Record<Lit, number>; lighting: Lit | null; onLit: (l: Lit) => void; msgs: number; range: string; onRange: (id: string) => void;
  replay: Replay | null; setReplay: React.Dispatch<React.SetStateAction<Replay | null>>; startReplay: () => void;
  depts: Flow["depts"]; hidden: string[]; onHidden: (h: string[]) => void; drawOn: boolean; onDraw: () => void; sketch: ReturnType<typeof useSketch>; onMeeting: () => void;
  hideIdle: boolean; onHideIdle: (on: boolean) => void; onAsk: () => void;
}) {
  // One header bucket: its LED and number, a toggle that lights its cards.
  const bucket = (l: Lit, word: string, className?: string) => counts[l] > 0 ? (
    <button type="button" className={`fm-lit${lighting === l ? " on" : ""}${className ? ` ${className}` : ""}`} aria-pressed={lighting === l} onClick={() => onLit(l)} title={lighting === l ? "Show every card again (Esc)" : `Light the ${word} cards on the map`}>
      <StatusDot dot={l} /><b>{counts[l]}</b> {word}
    </button>
  ) : null;
  return (
    <header className="fm-top" onPointerDown={(e) => e.stopPropagation()}>
      {/* The floor in one line (gh#399): task leads running in Mission Control, and tickets built outside it today. */}
      <div className="fm-sum" title={floor ? floorLine(floor.leads, floor.outsideToday) : undefined}>
        {counts.working ? bucket("working", "working", "@max-6xl:hidden") : <span className="@max-6xl:hidden">none working</span>}
        {bucket("waiting", "asking you")}
        {bucket("stuck", "stuck", "fm-stuck")}
        {bucket("done", "ready to merge", "@max-6xl:hidden")}
        {bucket("idle", "idle", "@max-6xl:hidden")}
        {floor && floor.outsideToday > 0 && <span className="fm-floor @max-5xl:hidden"><b>{floor.outsideToday}</b> built outside today</span>}
        <span className="quiet @max-7xl:hidden">{msgs} msgs · {RANGES.find((r) => r.id === range)!.id}</span>
      </div>
      <div className="fm-ctl">
        <div className="fm-seg" role="group" aria-label="Window">
          {RANGES.map((r) => <button key={r.id} type="button" className={range === r.id ? "on" : ""} onClick={() => onRange(r.id)}>{r.id}</button>)}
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
          <button type="button" className="fm-pri" onClick={startReplay} disabled={!msgs} title={`Play the last ${RANGES.find((r) => r.id === range)!.label} back in about 45 seconds`} aria-label="Replay">▶<span className="@max-4xl:hidden"> Replay</span></button>
        )}
        <BranchFilter depts={depts} hidden={hidden} onChange={onHidden} />
        <button type="button" className={`fm-draw-b${drawOn ? " on" : ""}`} onClick={onDraw} title="Your own notes on the map: stickies, shapes, text, a pen and arrows (pin one to a card)" aria-pressed={drawOn} aria-label="Draw">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3" /></svg><span className="@max-4xl:hidden">Draw</span>{sketch.shapes.length > 0 && <em>{sketch.shapes.length}</em>}
        </button>
        <MeetingStart sketch={sketch} onStart={onMeeting} />
        <label className="fm-check" title="Hide seats that are off and haven't spoken in this window"><input type="checkbox" checked={hideIdle} onChange={(e) => onHideIdle(e.target.checked)} />Active only</label>
        <button type="button" className="fm-ask-b" onClick={onAsk}>Ask<kbd className="@max-5xl:hidden">⌘K</kbd></button>
      </div>
    </header>
  );
}
