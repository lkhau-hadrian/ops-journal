"use client";
// The task lead's lower deck (gh#328, docs/task-lead-workshop.md §3): the plan's change sets twice,
// in the template's look. Boxes drawn like the step graph (its id and name, its sub-tasks a line each,
// what it waits on), and under them the PM's Gantt fed change sets: a row each with its sub-task keys
// in the label, solid for done, hatched for planned, a red today line, framed by the PM's row for the
// ticket. One lit state, keyed by the change set: hovering a box lights its row, and the reverse.
// Clicking either picks the step for the inspector. Memoized (gh#395): given only what it draws from, its boxes,
// rows and Gantt are worked out again only when those change. Client component: pure helpers only.
import { memo, useCallback, useMemo } from "react";
import type { Plan } from "@/lib/plan";
import { boxFoot, boxLines, boxWord, deckLine, deckNote, deckRows, shortKey, unowned } from "@/lib/plan-deck";
import type { WorkshopData } from "@v2/lib/workshop";
import { PlanGraph } from "./plan-view";
import { Gantt } from "./roadmap-gantt";
import { Sec } from "./workshop";

const Boxes = memo(PlanGraph), DeckGantt = memo(Gantt);
const noHref = () => "";

export const LowerDeck = memo(function LowerDeck({ deck, plan: p, states, ticketKey, cols, lit, picked, onLight, onPick }: { deck: NonNullable<WorkshopData["deck"]>; plan: Plan; states: WorkshopData["states"]; ticketKey: string; cols: number; lit: string | null; picked: string | null; onLight: (id: string | null) => void; onPick: (id: string) => void }) {
  const approved = p.status === "approved";
  const { steps, lines, foot, rows, done, left, line } = useMemo(() => ({
    steps: p.steps.map((s) => ({ ...s, box: states[s.id] && { ...states[s.id], word: boxWord(states[s.id], deck.dates[s.id], approved) } })),
    lines: Object.fromEntries(p.steps.map((s) => [s.id, boxLines(s, deck.subs)])),
    foot: Object.fromEntries(p.steps.map((s) => [s.id, boxFoot(s)])),
    rows: deckRows(p, states, deck), ...unowned(p, deck.subs), line: deckLine(p, states, deck),
  }), [p, states, deck, approved]);
  const gd = useMemo(() => ({ today: deck.today, roadmap: null, epic: { key: ticketKey, title: "", dept: "", url: "", planStart: "", planEnd: "" } }), [deck.today, ticketKey]);
  const light = useCallback((k: string | null) => onLight(k && p.steps.some((s) => s.id === k) ? k : null), [onLight, p]);
  const pickBox = useCallback((s: { id: string }) => onPick(s.id), [onPick]);
  const pickRow = useCallback((k: string) => { if (p.steps.some((s) => s.id === k)) onPick(k); }, [onPick, p]);
  return (
    <>
      <Sec h="Lower deck" note={deckNote(deck)}>
        <div className="wk-deck-prog">
          <b>{line.count}</b>{line.ready && <span>{line.ready}</span>}{line.late && <span className="late">{line.late}</span>}
          {deck.from === "kickoff" && <span className="quiet">sub-tasks as the kick-off read them: Jira can&apos;t be read now</span>}
        </div>
        <Boxes steps={steps} words lines={lines} foot={foot} lit={lit} onLight={light} onStep={pickBox} wrap={cols === 1 ? 2 : undefined} label={`The lower deck: a box per change set of ${ticketKey}, with its sub-tasks and what it waits on`} />
        <p className="wk-deck-left">
          {done.length > 0 && <>Done before the plan: {done.map((s, i) => <span key={s.key}>{i ? ", " : ""}<span className="mono">{shortKey(s.key)}</span> {s.title}</span>)} · </>}
          {left.length > 0 && <>Not in the plan: {left.map((s, i) => <span key={s.key}>{i ? ", " : ""}<span className="mono">{shortKey(s.key)}</span> {s.title}</span>)} · </>}
          an arrow: waits on · click a box for its dates and what Approve writes
        </p>
      </Sec>
      <Sec h="Lower deck · Gantt" note="a row per change set, its sub-tasks in the label">
        <DeckGantt d={gd} lines={rows} compact={cols === 1} lit={lit} picked={picked} onLight={light} onPick={pickRow} ticketHref={noHref}
          frame={deck.frame} finish={deck.ready} arrows={false} label={`The lower deck's Gantt: a row per change set of ${ticketKey}, framed by the PM's row`} />
        <p className="wk-deck-left">green: done · solid blue: at work · hatched: planned · ◇ the date Legal asked for · red line: today{deck.frame ? " · tinted: past the PM's row" : ""} · hover a row to light its box</p>
      </Sec>
    </>
  );
});
