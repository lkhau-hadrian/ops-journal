"use client";
// Reshaping the orchestration before he approves (gh#193 193-5, docs/ticket-workshop.md §5): add or
// remove a check (a verifier, a second reviewer, or any other role: the list is open) with a brief he edits, set how many Builders at once, and
// drag a step onto another to make it wait on it. Each edit is tried against checkPlan the moment
// he makes it: one that would refuse the plan (a circle, a check with no criteria) isn't applied,
// and its reason shows. Save sends them all as one revision (ops plan edit, through readPlan again);
// approving it stays his. Client component: pure rules from plan.ts and plan-agents.ts.
import { useMemo, useState } from "react";
import { applyEdits, checkWord, editWords, CHECK_KINDS, type Check, type Edit } from "@/lib/plan-agents";
import { checkPlan, isIssueKey, type Finding, type Plan, type PlanStep } from "@/lib/plan";

const errorsOf = (p: Plan) => checkPlan(p, isIssueKey(p.key) ? { issue: true } : {}).filter((f) => f.level === "error");
const sig = (f: Finding) => `${f.rule}|${f.text}`;

/** His edits on a plan: the draft they make, and the one that was just refused, with why. */
export function useEdits(plan: Plan | null) {
  const [on, setOn] = useState(false);
  const [edits, setEdits] = useState<Edit[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  const draft = useMemo(() => (plan ? applyEdits(plan, edits).plan : null), [plan, edits]);
  /** Keeps the edit only if it brings no new refusal; else says why, and the draft stays as it was. */
  const tryEdit = (e: Edit) => {
    if (!plan || !draft) return;
    const before = new Set(errorsOf(draft).map(sig));
    const next = applyEdits(plan, [...edits, e]);
    const fresh = [...next.problems, ...errorsOf(next.plan).filter((f) => !before.has(sig(f))).map((f) => f.text)];
    if (fresh.length) { setRefused(`Not applied: ${fresh.join("; ")}`); return; }
    setRefused(null);
    setEdits([...edits, e]);
  };
  const stop = () => { setOn(false); setEdits([]); setRefused(null); };
  return { on, start: () => setOn(true), stop, edits, draft, tryEdit, refused, drop: (i: number) => setEdits(edits.filter((_, n) => n !== i)) };
}
export type Edits = ReturnType<typeof useEdits>;

/** Toggles `from` among what `to` waits on: the drag's edit. */
export const linkEdit = (p: Pick<Plan, "steps">, from: string, to: string): Edit => {
  const deps = p.steps.find((s) => s.id === to)?.depends_on ?? [];
  return { op: "depends", step: to, depends_on: deps.includes(from) ? deps.filter((d) => d !== from) : [...deps, from] };
};

/** The bar under the header while editing: Builders at once, his edits in words, his note, Save as r+1. */
export function EditBar({ ed, plan, onSave }: { ed: Edits; plan: Plan; onSave: (note: string) => Promise<string | null> }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cap = ed.draft?.agents?.cap ?? 3, issue = isIssueKey(plan.key);
  const save = async () => { setBusy(true); setErr(await onSave(note)); setBusy(false); };
  return (
    <div className="wk-edit">
      <b>Editing r{plan.revision}</b>
      {!issue && <span className="wk-cap" role="group" aria-label="Builders at once">Builders at once {[1, 2, 3].map((n) => <button key={n} type="button" className={cap === n ? "on" : ""} aria-pressed={cap === n} onClick={() => ed.tryEdit({ op: "cap", cap: n })}>{n}</button>)}</span>}
      <input className="wk-note-in" value={note} onChange={(e) => setNote(e.target.value)} placeholder={ed.edits.length ? editWords(plan, ed.edits) : "Drag a step onto the one it should wait on, add a check, or set the cap"} aria-label="Your note on this edit" />
      <button type="button" className="pri" disabled={busy || !ed.edits.length} onClick={() => void save()}>{busy ? "Saving…" : `Save as r${plan.revision + 1}`}</button>
      <button type="button" onClick={ed.stop}>Cancel</button>
      {ed.edits.length > 0 && <ul className="wk-edits">{ed.edits.map((e, i) => <li key={i}>{editWords(plan, ed.edits.slice(0, i + 1)).split("; ").at(-1)}<button type="button" className="wk-x" aria-label="Undo this edit" onClick={() => ed.drop(i)}>×</button></li>)}</ul>}
      {(ed.refused || err) && <p className="wk-refused" role="alert">{err ?? ed.refused}</p>}
    </div>
  );
}

/** A check: add one after a step, or change or remove one already drawn. */
export function CheckForm({ steps, check, onAdd, onChange, onRemove }: { steps: PlanStep[]; check?: Check; onAdd?: (c: Pick<Check, "kind" | "after" | "brief" | "criteria" | "blocks">) => void; onChange?: (patch: Partial<Check>) => void; onRemove?: () => void }) {
  const known = Object.keys(CHECK_KINDS); // the kinds plan-agents.ts knows, whatever they are (gh#289 adds to them)
  const [kind, setKind] = useState<string>(check?.kind ?? known[0] ?? "");
  const [other, setOther] = useState(!known.includes(kind));
  const [after, setAfter] = useState(check?.after ?? steps[0]?.id ?? "S1");
  const [brief, setBrief] = useState(check?.brief ?? "");
  const [criteria, setCriteria] = useState((check?.criteria ?? []).join("\n"));
  const [blocks, setBlocks] = useState(check?.blocks ?? true);
  const out = { kind, after, brief: brief.trim(), criteria: criteria.split("\n").map((x) => x.trim()).filter(Boolean), blocks };
  return (
    <form className="wk-form" onSubmit={(e) => { e.preventDefault(); if (check) onChange?.(out); else onAdd?.(out); }}>
      <label>Role<select value={other ? "" : kind} onChange={(e) => { const v = e.target.value; setOther(!v); if (v) setKind(v); }}>{known.map((k) => <option key={k} value={k}>{checkWord(k)}</option>)}<option value="">Other role…</option></select></label>
      {other && <label>Its role, one name (researcher, architect, test-writer, security-review…)<input className="fld" value={kind} onChange={(e) => setKind(e.target.value.trim().toLowerCase().replace(/\s+/g, "-"))} placeholder="security-review" /></label>}
      <label>Runs after<select value={after} onChange={(e) => setAfter(e.target.value)}>{steps.map((s) => <option key={s.id} value={s.id}>{s.id} · {s.title}</option>)}</select></label>
      <label>Brief<textarea rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={CHECK_KINDS[kind]?.brief ?? "What this role does on the step's approved head, and what it hands back"} /></label>
      <label>Criteria, one a line (it passes on these)<textarea rows={3} value={criteria} onChange={(e) => setCriteria(e.target.value)} /></label>
      <label className="wk-row"><input type="checkbox" checked={blocks} onChange={(e) => setBlocks(e.target.checked)} /> What waits on {after} waits for it to pass</label>
      <div className="wk-row">
        <button type="submit" className="pri">{check ? `Change ${check.id}` : `Add the ${checkWord(kind || "check")}`}</button>
        {onRemove && <button type="button" onClick={onRemove}>Remove {check?.id}</button>}
      </div>
    </form>
  );
}

/** What a step waits on, as boxes to tick: the same edit a drag makes. */
export function WaitsOn({ step, steps, onSet }: { step: PlanStep; steps: PlanStep[]; onSet: (deps: string[]) => void }) {
  const others = steps.filter((s) => s.id !== step.id);
  return (
    <fieldset className="wk-form">
      <legend>{step.id} waits on</legend>
      {others.map((s) => <label key={s.id} className="wk-row"><input type="checkbox" checked={step.depends_on.includes(s.id)} onChange={(e) => onSet(e.target.checked ? [...step.depends_on, s.id] : step.depends_on.filter((d) => d !== s.id))} /> {s.id} · {s.title}</label>)}
    </fieldset>
  );
}
