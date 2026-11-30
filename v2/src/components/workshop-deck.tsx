"use client";
// The task lead's lower deck (gh#328, docs/task-lead-workshop.md §3): the plan's change sets twice,
// in the template's look. Boxes drawn like the step graph (its id and name, its sub-tasks a line each,
// what it waits on), and under them the PM's Gantt fed change sets: a row each with its sub-task keys
// in the label, solid for done, hatched for planned, a red today line, framed by the PM's row for the
// ticket. One lit state, keyed by the change set: hovering a box lights its row, and the reverse.
// Clicking either picks the step for the inspector. Client component: pure helpers only.
import { boxFoot, boxLines, boxWord, deckLine, deckNote, deckRows, shortKey, unowned } from "@/lib/plan-deck";
import type { WorkshopData } from "@v2/lib/workshop";
import { PlanGraph } from "./plan-view";
import { Gantt } from "./roadmap-gantt";
import { Sec } from "./workshop";

export function LowerDeck({ d, cols, lit, picked, onLight, onPick }: { d: WorkshopData; cols: number; lit: string | null; picked: string | null; onLight: (id: string | null) => void; onPick: (id: string) => void }) {
  const deck = d.deck!, p = d.plan, approved = p.status === "approved";
  const steps = p.steps.map((s) => ({ ...s, box: d.states[s.id] && { ...d.states[s.id], word: boxWord(d.states[s.id], deck.dates[s.id], approved) } }));
  const lines = Object.fromEntries(p.steps.map((s) => [s.id, boxLines(s, deck.subs)]));
  const foot = Object.fromEntries(p.steps.map((s) => [s.id, boxFoot(s)]));
  const rows = deckRows(p, d.states, deck), { done, left } = unowned(p, deck.subs), line = deckLine(p, d.states, deck);
  const isStep = (k: string) => p.steps.some((s) => s.id === k);
  const light = (k: string | null) => onLight(k && isStep(k) ? k : null);
  return (
    <>
      <Sec h="Lower deck" note={deckNote(deck)}>
        <div className="wk-deck-prog">
          <b>{line.count}</b>{line.ready && <span>{line.ready}</span>}{line.late && <span className="late">{line.late}</span>}
          {deck.from === "kickoff" && <span className="quiet">sub-tasks as the kick-off read them: Jira can&apos;t be read now</span>}
        </div>
        <PlanGraph steps={steps} words lines={lines} foot={foot} lit={lit} onLight={light} onStep={(s) => onPick(s.id)} wrap={cols === 1 ? 2 : undefined} label={`The lower deck: a box per change set of ${d.key}, with its sub-tasks and what it waits on`} />
        <p className="wk-deck-left">
          {done.length > 0 && <>Done before the plan: {done.map((s, i) => <span key={s.key}>{i ? ", " : ""}<span className="mono">{shortKey(s.key)}</span> {s.title}</span>)} · </>}
          {left.length > 0 && <>Not in the plan: {left.map((s, i) => <span key={s.key}>{i ? ", " : ""}<span className="mono">{shortKey(s.key)}</span> {s.title}</span>)} · </>}
          an arrow: waits on · click a box for its dates and what Approve writes
        </p>
      </Sec>
      <Sec h="Lower deck · Gantt" note="a row per change set, its sub-tasks in the label">
        <Gantt d={{ today: deck.today, roadmap: null, epic: { key: d.key, title: "", dept: "", url: "", planStart: "", planEnd: "" } }} lines={rows} compact={cols === 1} lit={lit} picked={picked} onLight={light} onPick={(k) => { if (isStep(k)) onPick(k); }} ticketHref={() => ""}
          frame={deck.frame} finish={deck.ready} arrows={false} label={`The lower deck's Gantt: a row per change set of ${d.key}, framed by the PM's row`} />
        <p className="wk-deck-left">green: done · solid blue: at work · hatched: planned · ◇ the date Legal asked for · red line: today{deck.frame ? " · tinted: past the PM's row" : ""} · hover a row to light its box</p>
      </Sec>
    </>
  );
}
