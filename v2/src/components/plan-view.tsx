"use client";
// A big ticket's plan, drawn (gh#174, docs/plans-on-the-map.md §7): the step graph (a box per
// step, an arrow for "waits on", each box's state from stepState), the design beside it (the parts
// and how they connect, a strip per state machine), and the card that holds them in the chat, on
// the map's panel and on the ticket page, with Approve and Change. Inline SVG from plan-layout's
// positions; no layout library. Hovering a step lights the parts it changes, and the reverse.
// Client component: types and pure helpers only (plan.ts, plan-layout.ts).
import { useCallback, useEffect, useState } from "react";
import type { Ask } from "@/lib/ask";
import { planLine, type Box, type BoxState, type Finding, type Plan, type PlanSummary } from "@/lib/plan";
import { layoutDesign, layoutMachine, layoutSteps, STEP_BOX, type LBox } from "@v2/lib/plan-layout";
import { AskOptions } from "./ask-options";

const WORD: Record<BoxState, string> = { waiting: "Waiting", ready: "Ready", building: "Building", "in review": "In review", approved: "Approved", done: "Done", stuck: "Stuck" };
const KIND: Record<string, string> = { file: "file", module: "module", route: "route", ui: "screen", store: "store", cli: "command", seat: "seat", external: "outside" };
/** Two lines of a title in a box: split at a word near the middle, each cut to fit. */
function twoLines(t: string, max: number): [string, string] {
  if (t.length <= max) return [t, ""];
  const cut = t.lastIndexOf(" ", max);
  const a = t.slice(0, cut > 8 ? cut : max), b = t.slice(a.length).trim();
  return [a, b.length > max ? `${b.slice(0, max - 1)}…` : b];
}

type Step = { id: string; title: string; subtask: string | null; depends_on: string[]; box?: Box };

/** The step graph: each step a box with its id, title and state; an arrow from each step it waits on. */
export function PlanGraph({ steps, lit, onLight, onStep, wrap }: { steps: Step[]; lit?: string | null; onLight?: (id: string | null) => void; onStep?: (s: Step) => void; wrap?: number }) {
  const l = layoutSteps(steps, wrap ? { ...STEP_BOX, wrap } : STEP_BOX);
  const at = new Map(l.boxes.map((b) => [b.id, b]));
  const by = new Map(steps.map((s) => [s.id, s]));
  return (
    <div className="pv-frame" role="img" aria-label={`The plan's ${steps.length} steps and what each waits on`}>
      <svg className="pv-svg" viewBox={`0 0 ${l.w} ${l.h}`} style={{ maxWidth: l.w, minWidth: Math.round(l.w * 0.6) }}>
        <defs>
          <marker id="pv-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="pv-head" /></marker>
        </defs>
        {l.edges.map((e) => <path key={`${e.from}>${e.to}`} d={e.d} className={`pv-wire${e.back ? " back" : ""}${lit && (lit === e.from || lit === e.to) ? " lit" : ""}`} markerEnd="url(#pv-arrow)" />)}
        {steps.map((s) => {
          const b = at.get(s.id)!;
          const st = s.box?.state ?? "waiting";
          const [t1, t2] = twoLines(s.title, 24);
          const tip = `${s.id} · ${s.title}${s.subtask ? ` (${s.subtask})` : ""}\n${s.box?.word ?? ""}${s.box?.why ? `\n${s.box.why}` : ""}${s.depends_on.length ? `\nWaits on ${s.depends_on.join(", ")}` : ""}`;
          return (
            <g key={s.id} className={`pv-step st-${st.replace(" ", "-")}${lit === s.id ? " lit" : ""}${onStep ? " click" : ""}`} transform={`translate(${b.x} ${b.y})`}
              onMouseEnter={() => onLight?.(s.id)} onMouseLeave={() => onLight?.(null)} onClick={onStep ? () => onStep(by.get(s.id)!) : undefined}
              tabIndex={onStep ? 0 : undefined} onKeyDown={onStep ? (e) => { if (e.key === "Enter") onStep(by.get(s.id)!); } : undefined}>
              <title>{tip}</title>
              <rect width={b.w} height={b.h} className="pv-box" />
              <text x={8} y={15} className="pv-id">{s.id}{s.subtask ? <tspan className="pv-sub"> · {s.subtask}</tspan> : null}</text>
              <text x={8} y={30} className="pv-t">{t1}</text>
              {t2 && <text x={8} y={43} className="pv-t">{t2}</text>}
              {s.box && <text x={8} y={b.h - 7} className="pv-st">{WORD[st]}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** The design: parts in columns by their links (a verb on each), cycles as dashed return arcs, and a strip per state machine. */
export function DesignPicture({ design, lit, onLight, wrap }: { design: Plan["design"]; lit?: string | null; onLight?: (step: string | null) => void; wrap?: number }) {
  const l = layoutDesign(design.parts, design.links, wrap);
  const at = new Map(l.boxes.map((b) => [b.id, b]));
  const litParts = new Set(design.parts.filter((p) => lit && p.steps?.includes(lit)).map((p) => p.id));
  if (!design.parts.length && !design.machines.length) return <p className="pv-none">The Planner drew no design for this plan.</p>;
  return (
    <div className="pv-design">
      {design.parts.length > 0 && (
        <div className="pv-frame" role="img" aria-label="The parts the plan touches and how they connect">
          <svg className="pv-svg" viewBox={`0 0 ${l.w} ${l.h}`} style={{ maxWidth: l.w, minWidth: Math.round(l.w * 0.6) }}>
            <defs><marker id="pv-arrow-d" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="pv-head" /></marker></defs>
            {l.edges.map((e) => (
              <g key={`${e.from}>${e.to}`}>
                <path d={e.d} className={`pv-wire${e.back ? " back" : ""}`} markerEnd="url(#pv-arrow-d)" />
                {e.label && e.at && <text x={e.at.x} y={e.at.y - 4} textAnchor="middle" className="pv-verb">{e.label}</text>}
              </g>
            ))}
            {design.parts.map((p) => {
              const b = at.get(p.id) as LBox;
              const [t1, t2] = twoLines(p.label, 20);
              return (
                <g key={p.id} className={`pv-part${litParts.has(p.id) ? " lit" : ""}`} transform={`translate(${b.x} ${b.y})`} onMouseEnter={() => onLight?.(p.steps?.[0] ?? null)} onMouseLeave={() => onLight?.(null)}>
                  <title>{`${p.label} · ${KIND[p.kind] ?? p.kind}${p.steps?.length ? ` · changed by ${p.steps.join(", ")}` : ""}`}</title>
                  <rect width={b.w} height={b.h} className="pv-box" />
                  <text x={8} y={t2 ? 15 : 20} className="pv-t">{t1}</text>
                  {t2 && <text x={8} y={27} className="pv-t">{t2}</text>}
                  <text x={b.w - 6} y={b.h - 5} textAnchor="end" className="pv-kind">{KIND[p.kind] ?? p.kind}</text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
      {design.machines.map((m) => {
        const ml = layoutMachine(m);
        return (
          <figure key={m.of} className="pv-machine">
            <figcaption>How {m.of} moves</figcaption>
            <div className="pv-frame" role="img" aria-label={`The states ${m.of} moves through`}>
              <svg className="pv-svg" viewBox={`0 0 ${ml.w} ${ml.h}`} style={{ maxWidth: ml.w, minWidth: Math.round(ml.w * 0.6) }}>
                <defs><marker id={`pv-arrow-m-${m.of.replace(/\W+/g, "")}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="pv-head" /></marker></defs>
                {ml.moves.map((v, i) => (
                  <g key={i}>
                    <path d={v.d} className={`pv-wire${v.back ? " back" : ""}`} markerEnd={`url(#pv-arrow-m-${m.of.replace(/\W+/g, "")})`} />
                    <text x={v.at.x} y={v.at.y} textAnchor="middle" className="pv-verb">{v.on}</text>
                  </g>
                ))}
                {ml.states.map((b) => (
                  <g key={b.id} className={`pv-state${b.id === m.start ? " start" : ""}`} transform={`translate(${b.x} ${b.y})`}>
                    <rect width={b.w} height={b.h} className="pv-box" />
                    <text x={b.w / 2} y={b.h / 2 + 4} textAnchor="middle" className="pv-t">{b.id}</text>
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

async function post(key: string, body: unknown) {
  const r = await fetch(`/api/plan/${encodeURIComponent(key)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
  return b;
}

/**
 * The plan in one card: its line, the step graph and the design side by side (stacked when the
 * card is narrow), the check's warnings, the Planner's open question with its options, and
 * Approve / Change while it's proposed. `compact` folds an approved plan to one line that opens.
 */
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
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  if (!got) return err ? <div className="pc pc-err">{err}</div> : <div className="pc pc-wait">Reading the plan…</div>;
  const p = got.plan;
  const steps: Step[] = p.steps.map((s) => ({ ...s, box: got.states[s.id] }));
  const line = planLine({ key: p.key, revision: p.revision, status: p.status, steps: steps.map((s) => ({ ...s, box: s.box! })), asking: !!got.planner?.ask });
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try { await fn(); onToast?.(label); await reload(); } catch (e) { onToast?.(`Couldn't: ${(e as Error).message}`); }
    setBusy("");
  };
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
          <div className="pc-body">
            <div className="pc-col"><h5>Steps · what waits on what</h5><PlanGraph steps={steps} lit={lit} onLight={setLit} onStep={onStep} wrap={narrow ? 3 : undefined} /></div>
            <div className="pc-col"><h5>The design</h5><DesignPicture design={p.design} lit={lit} onLight={setLit} wrap={narrow ? 3 : undefined} /></div>
          </div>
          {warns.length > 0 && <ul className="pc-warn">{warns.map((w, i) => <li key={i}><b>Warning</b> {w.text}</li>)}</ul>}
          {p.changes.length > 0 && <p className="pc-changes">Your changes so far: {p.changes.map((c) => `r${c.revision}: “${c.note}”`).join(" · ")}</p>}
          {got.planner?.ask && <AskOptions ask={got.planner.ask} ticketKey={ticketKey} planner onToast={onToast} onDone={() => void reload()} />}
        </>
      )}
      {p.status === "proposed" && (
        <div className="pc-acts">
          <button type="button" className="pri" disabled={!!busy || note !== null} onClick={() => void act(`Approved plan r${p.revision}. Nothing is built yet: steps start once the scheduler runs them`, () => post(ticketKey, { action: "approve", revision: p.revision }))}>Approve r{p.revision}</button>
          <button type="button" disabled={!!busy} onClick={() => setNote(note === null ? "" : null)} aria-expanded={note !== null}>Change…</button>
          <span className="quiet">Nothing is built until you approve.</span>
        </div>
      )}
      {note !== null && (
        <form className="pc-note" onSubmit={(e) => { e.preventDefault(); const t = note.trim(); if (t) void act("Sent to the Planner: it redraws, and the next revision replaces this one", () => post(ticketKey, { action: "change", note: t })).then(() => setNote(null)); }}>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="What to change in the plan…" autoFocus onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }} />
          <div><button type="submit" className="pri" disabled={!note.trim() || !!busy}>Send to the Planner</button><button type="button" onClick={() => setNote(null)}>Cancel</button><span className="quiet">⌘↵ sends</span></div>
        </form>
      )}
    </section>
  );
}
