"use client";
// A big ticket's plan, drawn (gh#174, docs/plans-on-the-map.md §7): the step graph (a box per
// step, an arrow for "waits on", each box's state from stepState), the design beside it (the parts
// and how they connect, a strip per state machine), and the card that holds them in the chat, on
// the map's panel and on the ticket page, with Approve and Change. Inline SVG from plan-layout's
// positions; no layout library, drawn in the blueprint look (gh#272, lib/blueprint.ts). Hovering a step
// lights the parts it changes, and the reverse.
// Client component: types and pure helpers only (plan.ts, plan-layout.ts).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Ask } from "@/lib/ask";
import { planLine, type Box, type BoxState, type Finding, type Plan, type PlanSummary } from "@/lib/plan";
import { layoutDesign, layoutMachine, layoutSteps, STEP_BOX, STEP_LINE, stepLines, type LBox } from "@v2/lib/plan-layout";
import { AskOptions } from "./ask-options";
import { planProposal, ProposalActions } from "./proposal";
import { Inked, planInk } from "./ink-layer";
import { BpDefs, bpId, bpRefs } from "./blueprint";
import { changeLine, type Change } from "@/lib/blueprint";

/** A lower-deck box's width (gh#328): room for a sub-task's key and title on one line. */
const DECK_W = 248, DECK_H = 48;
const WORD: Record<BoxState, string> = { waiting: "Waiting", ready: "Ready", building: "Building", "in review": "In review", approved: "Approved", done: "Done", stuck: "Stuck" };
const KIND: Record<string, string> = { file: "file", module: "module", route: "route", ui: "screen", store: "store", cli: "command", seat: "seat", external: "outside" };
/** Two lines of a title in a box: split at a word near the middle, each cut to fit. */
function twoLines(t: string, max: number): [string, string] {
  if (t.length <= max) return [t, ""];
  const cut = t.lastIndexOf(" ", max);
  const a = t.slice(0, cut > 8 ? cut : max), b = t.slice(a.length).trim();
  return [a, b.length > max ? `${b.slice(0, max - 1)}…` : b];
}

type Step = { id: string; title: string; subtask: string | null; subtasks?: string[]; depends_on: string[]; box?: Box };

/** The step graph: each step a box with its id, title and state, a change set's sub-tasks a line each (gh#344); an arrow from each step it waits on. */
/** The lower deck (gh#328) passes `lines` (each box's sub-tasks, key and title, a line each) and `foot` (its "waits on" line, the state word at its right); its boxes are wider. */
export function PlanGraph({ steps, lit, also, onLight, onStep, onLink, wrap, words, maxRows, lines, foot, label }: { steps: Step[]; lit?: string | null; also?: string[]; onLight?: (id: string | null) => void; onStep?: (s: Step) => void; onLink?: (from: string, to: string) => void; wrap?: number; words?: boolean; maxRows?: number; lines?: Record<string, string[]>; foot?: Record<string, string>; label?: string }) {
  // `onLink` (the Workshop's edit mode, gh#193): press on one step and let go on another, and the second waits on the first.
  const drag = useRef<string | null>(null);
  // `words`: each box shows its own word, not the state's; `maxRows`: a tall column splits (gh#195's roadmap tree). The plan card passes neither.
  const linesOf = (s: Step) => lines?.[s.id] ?? stepLines(s);
  const sized = steps.map((s) => ({ ...s, lines: linesOf(s).length }));
  const cut = lines ? 34 : 24, deck = { ...STEP_BOX, w: DECK_W, h: DECK_H, ...(wrap ? { wrap } : {}) };
  const l = lines ? layoutSteps(sized, deck) : maxRows ? layoutSteps(sized, { ...STEP_BOX, ...(wrap ? { wrap } : {}), maxRows }) : layoutSteps(sized, wrap ? { ...STEP_BOX, wrap } : STEP_BOX);
  // `also`: more steps lit at once (the Workshop lights a whole Builder lane, gh#193).
  const isLit = (id: string) => lit === id || !!also?.includes(id);
  const at = new Map(l.boxes.map((b) => [b.id, b]));
  const by = new Map(steps.map((s) => [s.id, s]));
  const id = bpId(useId()), ref = bpRefs(id);
  return (
    <div className="pv-frame bp-svgf bp-ground" role="img" aria-label={label ?? `The plan's ${steps.length} steps and what each waits on`}>
      <svg className="pv-svg bp-svg" viewBox={`0 0 ${l.w} ${l.h}`} style={{ maxWidth: l.w, minWidth: Math.round(l.w * 0.6) }}>
        <BpDefs id={id} />
        {l.edges.map((e) => <path key={`${e.from}>${e.to}`} d={e.d} className={`bp-wire${e.back ? " back" : ""}${isLit(e.from) || isLit(e.to) ? " lit" : ""}`} markerEnd={ref.arrow} />)}
        {steps.map((s) => {
          const b = at.get(s.id)!;
          const st = s.box?.state ?? "waiting";
          const [t1, t2] = twoLines(s.title, cut);
          const subs = linesOf(s), keys = stepLines(s);
          const tip = `${s.id} · ${s.title}${s.subtask ? ` (${keys.length ? keys.join(", ") : s.subtask})` : ""}\n${s.box?.word ?? ""}${s.box?.why ? `\n${s.box.why}` : ""}${s.depends_on.length ? `\nWaits on ${s.depends_on.join(", ")}` : ""}`;
          return (
            <g key={s.id} data-ink={`step:${s.id}`} className={`pv-step bp-part st-${st.replace(" ", "-")}${isLit(s.id) ? " lit" : ""}${onStep ? " click" : ""}${onLink ? " link" : ""}`} transform={`translate(${b.x} ${b.y})`}
              onMouseEnter={() => onLight?.(s.id)} onMouseLeave={() => onLight?.(null)} onClick={onStep ? () => onStep(by.get(s.id)!) : undefined}
              onPointerDown={onLink ? (e) => { e.preventDefault(); drag.current = s.id; } : undefined} onPointerUp={onLink ? () => { const from = drag.current; drag.current = null; if (from && from !== s.id) onLink(from, s.id); } : undefined}
              tabIndex={onStep ? 0 : undefined} onKeyDown={onStep ? (e) => { if (e.key === "Enter") onStep(by.get(s.id)!); } : undefined}>
              <title>{tip}</title>
              <rect width={b.w} height={b.h} />
              {lines ? <>
                {/* The deck's box, as the template draws it: its id and name, a line per sub-task, and what it waits on beside its state. */}
                <text x={8} y={18} className="bp-id">{s.id}</text><text x={30} y={18} className="bp-t">{s.title.length > 30 ? `${s.title.slice(0, 29)}…` : s.title}</text>
                {subs.map((k, i) => { const [key, ...t] = k.split("  "), rest = t.join("  "); return <text key={k} x={8} y={36 + i * STEP_LINE} className="bp-s2"><tspan className="bp-id">{key}</tspan>{rest && `  ${rest.length > 32 ? `${rest.slice(0, 31)}…` : rest}`}</text>; })}
                {foot?.[s.id] && <text x={8} y={b.h - 8} className="bp-s">{foot[s.id]}</text>}
                {s.box && <text x={b.w - 8} y={b.h - 8} textAnchor="end" className="bp-st">{s.box.word}</text>}
              </> : <>
              <text x={8} y={15} className="bp-id">{s.id}{s.subtask ? <tspan className="pv-sub"> · {keys.length ? `${keys.length} sub-tasks, one PR` : lines ? "one sub-task" : s.subtask}</tspan> : null}</text>
              <text x={8} y={30} className="bp-s">{t1}</text>
              {t2 && <text x={8} y={43} className="bp-s">{t2}</text>}
              {subs.map((k, i) => <text key={k} x={8} y={57 + i * STEP_LINE} className="bp-kind">{k}</text>)}
              {s.box && <text x={8} y={b.h - 7} className="bp-st">{words ? s.box.word : WORD[st]}</text>}
              </>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** The design: parts in columns by their links (a verb on each), cycles as dashed return arcs, and a strip per state machine. */
export function DesignPicture({ design, lit, also, onLight, wrap }: { design: Plan["design"]; lit?: string | null; also?: string[]; onLight?: (step: string | null) => void; wrap?: number }) {
  const l = layoutDesign(design.parts, design.links, wrap);
  const at = new Map(l.boxes.map((b) => [b.id, b]));
  const litParts = new Set(design.parts.filter((p) => p.steps?.some((x) => x === lit || also?.includes(x))).map((p) => p.id));
  const id = bpId(useId()), ref = bpRefs(id);
  if (!design.parts.length && !design.machines.length) return <p className="pv-none">The Planner drew no design for this plan.</p>;
  return (
    <div className="pv-design">
      {design.parts.length > 0 && (
        <div className="pv-frame bp-svgf bp-ground" role="img" aria-label="The parts the plan touches and how they connect">
          <svg className="pv-svg bp-svg" viewBox={`0 0 ${l.w} ${l.h}`} style={{ maxWidth: l.w, minWidth: Math.round(l.w * 0.6) }}>
            <BpDefs id={id} />
            {l.edges.map((e) => (
              <g key={`${e.from}>${e.to}`}>
                <path d={e.d} className={`bp-wire${e.back ? " back" : ""}`} markerEnd={ref.arrow} />
                {e.label && e.at && <text x={e.at.x} y={e.at.y - 4} textAnchor="middle" className="bp-wl">{e.label}</text>}
              </g>
            ))}
            {design.parts.map((p) => {
              const b = at.get(p.id) as LBox;
              const [t1, t2] = twoLines(p.label, 20);
              return (
                <g key={p.id} data-ink={`part:${p.id}`} className={`pv-part bp-part is-thing${litParts.has(p.id) ? " lit" : ""}`} transform={`translate(${b.x} ${b.y})`} onMouseEnter={() => onLight?.(p.steps?.[0] ?? null)} onMouseLeave={() => onLight?.(null)}>
                  <title>{`${p.label} · ${KIND[p.kind] ?? p.kind}${p.steps?.length ? ` · changed by ${p.steps.join(", ")}` : ""}`}</title>
                  <rect width={b.w} height={b.h} />
                  <text x={7} y={13} className="bp-k">{KIND[p.kind] ?? p.kind}</text>
                  <text x={7} y={t2 ? 26 : 29} className="bp-l">{t1}</text>
                  {t2 && <text x={7} y={37} className="bp-l">{t2}</text>}
                </g>
              );
            })}
          </svg>
        </div>
      )}
      {design.machines.map((m) => {
        const ml = layoutMachine(m), mid = `${id}-m${m.of.replace(/\W+/g, "")}`;
        return (
          <figure key={m.of} className="pv-machine">
            <figcaption className="bp-h">How {m.of} moves</figcaption>
            <div className="pv-frame bp-svgf bp-ground" role="img" aria-label={`The states ${m.of} moves through`}>
              <svg className="pv-svg bp-svg" viewBox={`0 0 ${ml.w} ${ml.h}`} style={{ maxWidth: ml.w, minWidth: Math.round(ml.w * 0.6) }}>
                <BpDefs id={mid} size={6} />
                {ml.moves.map((v, i) => (
                  <g key={i}>
                    <path d={v.d} className={`bp-wire${v.back ? " back" : ""}`} markerEnd={bpRefs(mid).arrow} />
                    <text x={v.at.x} y={v.at.y} textAnchor="middle" className="bp-wl">{v.on}</text>
                  </g>
                ))}
                {ml.states.map((b) => (
                  <g key={b.id} data-ink={`state:${m.of}/${b.id}`} className={`pv-state bp-part is-thing${b.id === m.start ? " is-start" : ""}`} transform={`translate(${b.x} ${b.y})`}>
                    <rect width={b.w} height={b.h} />
                    <text x={b.w / 2} y={b.h / 2 + 4} textAnchor="middle" className="bp-l">{b.id}</text>
                  </g>
                ))}
              </svg>
            </div>
          </figure>
        );
      })}
    </div>
  );
}

/** The step graph at the size of a map card: a small box per step, coloured by state, no text (each box's title in its tooltip). */
export function PlanStrip({ plan }: { plan: PlanSummary }) {
  const l = layoutSteps(plan.steps, { w: 18, h: 11, gapX: 10, gapY: 4, pad: 1 });
  const at = new Map(l.boxes.map((b) => [b.id, b]));
  if (!plan.steps.length) return null;
  return (
    <svg className="ps" viewBox={`0 0 ${l.w} ${l.h}`} width={Math.min(l.w, 220)} height={Math.min(l.h, 56)} preserveAspectRatio="xMinYMid meet" aria-label={`${plan.steps.length} steps`}>
      {l.edges.map((e) => { const a = at.get(e.from)!, c = at.get(e.to)!; return <path key={`${e.from}>${e.to}`} d={`M${a.x + a.w},${a.y + a.h / 2} L${c.x},${c.y + c.h / 2}`} className="ps-wire" />; })}
      {plan.steps.map((s) => { const b = at.get(s.id)!; return <rect key={s.id} x={b.x} y={b.y} width={b.w} height={b.h} className={`ps-box st-${s.box.state.replace(" ", "-")}`}><title>{`${s.id} · ${s.title} · ${s.box.word}`}</title></rect>; })}
    </svg>
  );
}

type Got = { plan: Plan; findings: Finding[]; revisions: { revision: number; status: string; written: string }[]; planner: { ask: Ask | null } | null; states: Record<string, Box> };
/** Reads /api/plan/<KEY> and keeps it fresh while it's shown. */
export function usePlan(key: string | null, every = 5000) {
  const [got, setGot] = useState<Got | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    if (!key) return;
    const r = await fetch(`/api/plan/${encodeURIComponent(key)}`, { cache: "no-store" }).catch(() => null);
    if (!r) { setErr("Couldn't reach Mission Control"); return; }
    const b = await r.json().catch(() => null);
    if (!r.ok) { setErr(b?.error ?? `HTTP ${r.status}`); return; }
    setErr(""); setGot(b as Got);
  }, [key]);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const tick = () => { if (alive && document.visibilityState === "visible") void load(); };
    const first = window.setTimeout(tick, 0), t = window.setInterval(tick, every);
    return () => { alive = false; window.clearTimeout(first); window.clearInterval(t); };
  }, [key, every, load]);
  return { got, err, reload: load };
}

/**
 * The plan in one card: its line, the step graph and the design side by side (stacked when the
 * card is narrow), the check's warnings, the Planner's open question with its options, and
 * Approve / Change while it's proposed. `compact` folds an approved plan to one line that opens.
 */
/** What the plan changes in Mission Control's blueprint (gh#261): one line, opening to the parts, files and links. */
export function BlueprintChange({ change: c }: { change: Change }) {
  const files = Object.entries({ ...c.files, ...c.moves });
  return (
    <details className="pc-bp">
      <summary>{changeLine(c)}{c.why ? <span className="bp-note"> · {c.why}</span> : null}</summary>
      <ul>
        {(c.parts ?? []).map((p) => <li key={p.id}><b>New part</b> {p.label} <code>{p.id}</code> · {p.layer}</li>)}
        {files.map(([f, p]) => <li key={f}><code>{f}</code> → <code>{p}</code>{c.moves?.[f] ? " (moved)" : ""}</li>)}
        {(c.links?.add ?? []).map((l) => <li key={`+${l.from}>${l.to}`}><code>{l.from}</code> {l.label} <code>{l.to}</code></li>)}
        {(c.links?.drop ?? []).map((l) => <li key={`-${l.from}>${l.to}`}><s><code>{l.from}</code> → <code>{l.to}</code></s> dropped</li>)}
      </ul>
    </details>
  );
}

export function PlanCard({ ticketKey, compact, onToast, onStep }: { ticketKey: string; compact?: boolean; onToast?: (t: string) => void; onStep?: (s: Step) => void }) {
  const { got, err, reload } = usePlan(ticketKey);
  const [lit, setLit] = useState<string | null>(null);
  // Its own width, so a narrow panel (the drawer, Needs you) wraps a long chain of steps instead of shrinking it.
  const [narrow, setNarrow] = useState(false);
  const [el, ref] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 760));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  const [open, setOpen] = useState(!compact);
  if (!got) return err ? <div className="pc pc-err">{err}</div> : <div className="pc pc-wait">Reading the plan…</div>;
  const p = got.plan;
  const steps: Step[] = p.steps.map((s) => ({ ...s, box: got.states[s.id] }));
  const line = planLine({ key: p.key, revision: p.revision, status: p.status, steps: steps.map((s) => ({ ...s, box: s.box! })), asking: !!got.planner?.ask });
  const warns = (p.warnings ?? []);
  if (!p.revision) {
    return (
      <section className="pc" aria-label="The plan">
        <header className="pc-h"><b>Plan</b><span>{got.planner?.ask ? "The Planner is asking you first" : "The Planner is reading and drawing it"}</span></header>
        {p.refused && <div className="pc-refused"><b>Its last draft was refused:</b><ul>{p.refused.findings.map((f, i) => <li key={i}>{f.text}</li>)}</ul></div>}
        {got.planner?.ask && <AskOptions ask={got.planner.ask} ticketKey={ticketKey} planner onToast={onToast} onDone={() => void reload()} />}
      </section>
    );
  }
  return (
    <section ref={ref} className={`pc s-${p.status}`} aria-label={`Plan r${p.revision}`}>
      <header className="pc-h">
        <b>Plan r{p.revision}</b>
        <span>{line.replace(/^plan r\d+ ?·? ?/, "")}</span>
        {compact && <button type="button" className="pc-fold" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? "Fold" : "Open the plan"}</button>}
      </header>
      {open && (
        <>
          {p.summary && <p className="pc-sum">{p.summary}</p>}
          {/* His ink on the plan (gh#216): a note on a step is on that step here and in the Workshop. */}
          <Inked view={planInk(ticketKey)} host="card" draws={["step:", "part:", "state:"]}>
            <div className="pc-body">
              <div className="pc-col bp-sec"><div className="bp-sec-h"><h4>Steps</h4><span className="bp-note">what waits on what</span></div><PlanGraph steps={steps} lit={lit} onLight={setLit} onStep={onStep} wrap={narrow ? 3 : undefined} /></div>
              <div className="pc-col bp-sec"><div className="bp-sec-h"><h4>Design</h4><span className="bp-note">the parts it touches and how they connect</span></div><DesignPicture design={p.design} lit={lit} onLight={setLit} wrap={narrow ? 3 : undefined} /></div>
            </div>
          </Inked>
          {warns.length > 0 && <ul className="pc-warn">{warns.map((w, i) => <li key={i}><b>Warning</b> {w.text}</li>)}</ul>}
          {p.blueprint && <BlueprintChange change={p.blueprint} />}
          {p.changes.length > 0 && <p className="pc-changes">Your changes so far: {p.changes.map((c) => `r${c.revision}: “${c.note}”`).join(" · ")}</p>}
          {got.planner?.ask && <AskOptions ask={got.planner.ask} ticketKey={ticketKey} planner onToast={onToast} onDone={() => void reload()} />}
        </>
      )}
      <ProposalActions p={planProposal(ticketKey, p)} hint="Nothing is built until you approve." onToast={onToast} onDone={() => void reload()} />
    </section>
  );
}
