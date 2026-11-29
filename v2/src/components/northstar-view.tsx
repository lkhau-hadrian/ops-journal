"use client";
// The epic's north star in the PM's Workshop (gh#326, docs/task-lead-workshop.md §1.5): the design as
// boxes, each its name and one plain sentence, wires with no words, laid out by layoutDesign in the
// blueprint look. A proposed version is drawn over the approved one: its new parts and links dashed in
// the accent, its dropped ones struck through. The inspector says the rest: the change to verify with
// Approve and Refuse, the history, where it was read from, and a clicked part's files, links and what builds on it.
import { useId } from "react";
import { diffNorthStar, noCode, partsLine, type NorthStar, type StarPart } from "@/lib/northstar";
import { layoutDesign, type LBox } from "@v2/lib/plan-layout";
import { BpDefs, bpId, bpRefs } from "./blueprint";
import { northStarProposal, ProposalActions } from "./proposal";
import { VerifyMark } from "./verify-mark";

const BOX = { w: 200, h: 66, pull: true }, CHARS = 31;
/** A sentence in lines that fit the box, the last one cut with … when it runs over. */
function lines(t: string, max = CHARS, n = 3): string[] {
  const out: string[] = [];
  let rest = t.trim();
  while (rest && out.length < n) {
    if (rest.length <= max) { out.push(rest); rest = ""; break; }
    const cut = rest.lastIndexOf(" ", max);
    out.push(rest.slice(0, cut > 8 ? cut : max)); rest = rest.slice(out.at(-1)!.length).trim();
  }
  if (rest) out[out.length - 1] = `${out.at(-1)!.slice(0, max - 1).trimEnd()}…`;
  return out;
}

type Drawn = { id: string; label: string; what: string; cls: string; tag?: string };
/** The parts and wires to draw: the current version's, and under a proposal the approved version's it drops. */
export function starDrawing(ns: NorthStar, base: NorthStar | null) {
  const d = base && ns.status === "proposed" ? diffNorthStar(base, ns) : null, isNew = new Set(d?.added.map((p) => p.id)), changed = new Set(d?.changed);
  const part = (p: StarPart, cls: string, tag?: string): Drawn => ({ id: p.id, label: p.label, what: p.what, cls, ...(tag ? { tag } : {}) });
  const parts: Drawn[] = [
    ...ns.design.parts.map((p) => isNew.has(p.id) ? part(p, "st-new", "proposed") : noCode(p) ? part(p, "st-waiting", "no code yet") : part(p, "", changed.has(p.id) ? "changed" : undefined)),
    ...(d?.dropped ?? []).map((p) => part(p, "st-gone", "dropped")),
    ...ns.outside.map((o) => ({ id: o.id, label: o.label, what: o.what ?? "Outside the epic.", cls: "is-out" })),
  ];
  const key = (l: { from: string; to: string }) => `${l.from} → ${l.to}`, added = new Set(d?.links.added), dropped = new Set(d?.links.dropped);
  const wires = [...ns.design.links.map((l) => ({ from: l.from, to: l.to, cls: added.has(key(l)) ? "new" : "" })),
    ...(base?.design.links ?? []).filter((l) => dropped.has(key(l))).map((l) => ({ from: l.from, to: l.to, cls: "gone" }))];
  return { parts, wires, diff: d };
}

/** The picture: a box per part, its name and sentence; no ids, no files, no wire words (§0.3). */
export function NorthStarPicture({ ns, base, picked, onPick, wrap }: { ns: NorthStar; base: NorthStar | null; picked: string | null; onPick: (id: string) => void; wrap?: number }) {
  const { parts, wires } = starDrawing(ns, base);
  const l = layoutDesign(parts, wires, wrap, BOX), at = new Map(l.boxes.map((b) => [b.id, b]));
  const id = bpId(useId()), ref = bpRefs(id);
  const cls = new Map(wires.map((w) => [`${w.from}>${w.to}`, w.cls]));
  return (
    <>
      <div className="pv-frame bp-svgf bp-ground" role="img" aria-label={`The north star v${ns.version}: ${ns.design.parts.length} parts and how they connect`}>
        <svg className="pv-svg bp-svg ns-svg" viewBox={`0 0 ${l.w} ${l.h}`} style={{ maxWidth: l.w, minWidth: Math.round(l.w * 0.6) }}>
          <BpDefs id={id} />
          {l.edges.map((e) => <path key={`${e.from}>${e.to}`} d={e.d} className={`bp-wire${e.back ? " back" : ""} ${cls.get(`${e.from}>${e.to}`) ?? ""}${picked === e.from || picked === e.to ? " lit" : ""}`} markerEnd={ref.arrow} />)}
          {parts.map((p) => {
            const b = at.get(p.id) as LBox;
            return (
              <g key={p.id} className={`bp-part is-thing ns-part ${p.cls}${picked === p.id ? " lit" : ""}`} transform={`translate(${b.x} ${b.y})`} tabIndex={0} role="button" aria-label={p.label} aria-pressed={picked === p.id}
                onClick={() => onPick(p.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(p.id); } }}>
                <title>{p.label}</title>
                <rect width={b.w} height={b.h} />
                <text x={9} y={17} className="bp-t">{lines(p.label, p.tag ? 20 : CHARS - 4, 1)[0]}</text>
                {p.tag && <text x={b.w - 8} y={17} textAnchor="end" className={p.cls === "st-new" ? "bp-new" : "bp-s2"}>{p.tag}</text>}
                {lines(p.what).map((t, i) => <text key={i} x={9} y={33 + i * 13} className="bp-s">{t}</text>)}
              </g>
            );
          })}
        </svg>
      </div>
      <p className="ns-legend">solid: has code · dashed: no code yet{base && ns.status === "proposed" ? " · dashed blue: proposed, waits on your word · struck: dropped" : ""} · click a part for its files and what builds on it</p>
    </>
  );
}

const when = (at: string) => new Date(at).toLocaleDateString("en-GB", { timeZone: "America/Los_Angeles", day: "numeric", month: "short" });

/** Nothing clicked: the change to verify with Approve and Refuse, the history, and where it was read from. */
export function NorthStarDetail({ epic, ns, base, gh, onToast, onDone }: { epic: string; ns: NorthStar; base: NorthStar | null; gh: boolean; onToast: (t: string) => void; onDone: () => void }) {
  const d = base && ns.status === "proposed" ? diffNorthStar(base, ns) : null;
  return (
    <div className="wk-detail">
      {ns.status === "proposed" && <>
        <h5>Change to verify · v{ns.version}</h5>
        <p>{d ? partsLine(d) : `The first north star: ${ns.design.parts.length} parts`}{ns.from?.length ? `, asked for by ${ns.from.join("; ")}` : ""}.</p>
        {d?.added.map((p) => <p key={p.id} className="wk-small">Adds <b>{p.label}</b>: {p.what}</p>)}
        {d?.dropped.map((p) => <p key={p.id} className="wk-small">Drops <b>{p.label}</b>.</p>)}
        <div className="ns-acts"><VerifyMark v={{ revision: ns.version, since: ns.written, words: "North star to verify" }} /><ProposalActions p={northStarProposal(epic, ns)} onToast={onToast} onDone={onDone} /></div>
        <p className="wk-small quiet">{base ? `Plans keep v${base.version} until you approve.` : "No plan is drawn against it until you approve."}</p>
      </>}
      {ns.status === "refused" && <p className="wk-small">v{ns.version} was refused; there is no approved north star yet.</p>}
      {gh && <p className="wk-small">Mission Control&apos;s north star is the master blueprint: it changes when a fold&apos;s PR merges.</p>}
      <h5>History</h5>
      <ul className="ns-hist">{[...ns.history].reverse().slice(0, 8).map((h, i) => <li key={i}><b>v{h.version} · {h.what}</b> · {h.by}{h.words ? `, “${h.words}”` : ""} · {when(h.at)}</li>)}</ul>
      <p className="wk-small quiet">Click a part for its files and what builds on it.</p>
      <p className="ns-src">read from {ns.repo} at {ns.read_from.commit} ({ns.read_from.date}){gh ? " · docs/blueprint/blueprint.json" : ` · ~/.ops/roadmaps/${epic}.northstar.json`}</p>
    </div>
  );
}

/** A clicked part: what it is, where it lives, how it connects (in words), and what builds on it. */
export function StarPartDetail({ ns, base, id }: { ns: NorthStar; base: NorthStar | null; id: string }) {
  const all = [...ns.design.parts, ...(base?.design.parts ?? [])], p = all.find((x) => x.id === id), o = ns.outside.find((x) => x.id === id);
  const name = (k: string) => all.find((x) => x.id === k)?.label ?? ns.outside.find((x) => x.id === k)?.label ?? k;
  const links = [...ns.design.links, ...(base?.design.links ?? [])].filter((l, i, xs) => (l.from === id || l.to === id) && xs.findIndex((y) => y.from === l.from && y.to === l.to) === i);
  if (!p && !o) return <div className="wk-detail"><p className="quiet">That part isn&apos;t in this version.</p></div>;
  return (
    <div className="wk-detail">
      <p>{p?.what ?? o?.what ?? "Outside the epic."}</p>
      {p && <><h5>Where it lives</h5>{p.files.length ? <ul className="ns-files">{p.files.slice(0, 24).map((f) => <li key={f}>{f}</li>)}{p.files.length > 24 && <li className="quiet">and {p.files.length - 24} more</li>}</ul> : <p className="wk-small quiet">No code yet: the first plan that builds it gives it its files.</p>}</>}
      <h5>How it connects</h5>
      {links.length ? <ul>{links.map((l) => <li key={`${l.from}>${l.to}`}>{name(l.from)} → {name(l.to)}{l.label ? `: ${l.label}` : ""}{ns.design.links.some((x) => x.from === l.from && x.to === l.to) ? "" : ` · dropped in v${ns.version}`}</li>)}</ul> : <p className="wk-small quiet">Nothing wired to it.</p>}
      {p && <><h5>What builds on it</h5>{p.lands.length ? <p className="wk-small">{p.lands.join(", ")}</p> : <p className="wk-small quiet">Nothing yet.</p>}</>}
      <p className="ns-src">{o ? "outside" : p?.kind} · id {id}</p>
    </div>
  );
}
