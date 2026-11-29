// A plan's pictures as SVG strings (#192, 192-3), for a doc section's page: filled into its live
// placeholder when the section is served (src/lib/plan-live.ts), never stored. The same positions
// as the app's PlanGraph and DesignPicture (plan-view.tsx), both from plan-layout.ts, and the same
// blueprint look (gh#272): a doc page is its own frame, so each figure inlines lib/blueprint.ts's
// drawing rules with the app's tokens scoped to it: light, and dark only on a page in the
// running-doc look that is showing dark (doc-kit.ts's own rule). Each box is keyed for ink
// (step:S<n>, part:<id>, state:<machine>/<state>, ink note §8.3). Pure and client-safe.
import type { Box, BoxState, Design, PlanStep } from "@/lib/plan";
import { BP_DRAW_CSS } from "./blueprint.ts";
import { layoutDesign, layoutMachine, layoutSteps, STEP_BOX, STEP_LINE, stepLines, type Laid, type LMachine } from "./plan-layout.ts";

export type SvgStep = Pick<PlanStep, "id" | "title" | "subtask" | "subtasks" | "depends_on">;

const WORD: Record<BoxState, string> = { waiting: "Waiting", ready: "Ready", building: "Building", "in review": "In review", approved: "Approved", done: "Done", stuck: "Stuck" };
const KIND: Record<string, string> = { file: "file", module: "module", route: "route", ui: "screen", store: "store", cli: "command", seat: "seat", external: "outside" };
const BODY = `"DM Sans","Inter Tight",ui-sans-serif,system-ui,sans-serif`, MONO = `"JetBrains Mono","SF Mono",ui-monospace,Menlo,monospace`;
// globals.css's light and dark tokens, under the app's own names, so the blueprint rules read them as they do in the app.
const LIGHT = `--sheet:#fff;--sheet-2:#f7f8fa;--ink:#172033;--ink-2:#536075;--ink-3:#8a94a4;--rule:#dce1e9;--rule-soft:#e8ebf0;--bar:#5b73dc;--bar-soft:#dfe6ff;--ok:#398d68;--ok-soft:#e7f6ef;--late:#c84a3f;--late-soft:#fbe9e7;--warn:#b8860b;--now:#3456d1;--sess:#9b4dff;--sess-soft:#f2e9ff;--f-body:${BODY};--f-mono:${MONO}`;
const DARK = "--sheet:#161c27;--sheet-2:#1b2230;--ink:#e6ebf3;--ink-2:#aeb8c8;--ink-3:#7f8a9c;--rule:#2a3344;--rule-soft:#222a39;--bar:#7b93f2;--bar-soft:#273252;--ok:#4fb286;--ok-soft:#173126;--late:#f08a82;--late-soft:#3a1f1d;--warn:#e8c04f;--now:#7b93f2;--sess:#b98aff;--sess-soft:#2a1f3f";
export const LIVE_CSS = `.mc-live{${LIGHT};margin:0;overflow-x:auto;max-width:100%}`
  + `@media (prefers-color-scheme:dark){:root:has(style[data-mc-kit]):not([data-theme="light"]) .mc-live{${DARK}}}`
  + `.mc-live figcaption{font-size:13px;color:var(--ink-2)}.mc-live .bp-h{margin:12px 0 6px}`
  + BP_DRAW_CSS;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slug = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, "-");
/** Two lines of a title in a box: split at a word near the middle, each cut to fit (plan-view.tsx's rule). */
function twoLines(t: string, max: number): [string, string] {
  if (t.length <= max) return [t, ""];
  const cut = t.lastIndexOf(" ", max);
  const a = t.slice(0, cut > 8 ? cut : max), b = t.slice(a.length).trim();
  return [a, b.length > max ? `${b.slice(0, max - 1)}…` : b];
}
const text = (x: number, y: number, cls: string, s: string, extra = "") => `<text x="${x}" y="${y}" class="${cls}"${extra}>${s}</text>`;
// <BpDefs>' arrowhead, as text.
const marker = (id: string) => `<defs><marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" class="bp-head"/></marker></defs>`;
const wire = (d: string, back: boolean | undefined, head: string) => `<path d="${d}" class="bp-wire${back ? " back" : ""}" marker-end="url(#${head})"/>`;
const verb = (x: number, y: number, s: string) => text(x, y, "bp-wl", esc(s), ` text-anchor="middle"`);
const frame = (l: { w: number; h: number }, label: string, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" class="bp-svg bp-ground" viewBox="0 0 ${l.w} ${l.h}" width="100%" role="img" aria-label="${esc(label)}" style="max-width:${l.w}px;min-width:${Math.round(l.w * 0.6)}px">${inner}</svg>`;
const figure = (inner: string, caption = "") => `<figure class="mc-live"><style>${LIVE_CSS}</style>${inner}${caption ? `<figcaption>${esc(caption)}</figcaption>` : ""}</figure>`;

/** The step graph's boxes, laid out exactly as PlanGraph lays them out. */
export const stepsLayout = (steps: SvgStep[]): Laid => layoutSteps(steps.map((s) => ({ ...s, lines: stepLines(s).length })), STEP_BOX);

/** The step graph: a box per step in its state (plain outlines when `states` is null), an arrow from each step it waits on. */
export function stepsSvg(steps: SvgStep[], states: Record<string, Box> | null, uid = "p", caption = ""): string {
  const l = stepsLayout(steps), at = new Map(l.boxes.map((b) => [b.id, b])), head = `mc-arrow-${slug(uid)}`;
  const boxes = steps.map((s) => {
    const b = at.get(s.id)!, box = states?.[s.id], st = states ? (box?.state ?? "waiting").replace(" ", "-") : "none";
    const [t1, t2] = twoLines(s.title, 24);
    const subs = stepLines(s);
    const tip = `${s.id} · ${s.title}${s.subtask ? ` (${subs.length ? subs.join(", ") : s.subtask})` : ""}${box?.word ? `\n${box.word}` : ""}${box?.why ? `\n${box.why}` : ""}${s.depends_on.length ? `\nWaits on ${s.depends_on.join(", ")}` : ""}`;
    return `<g data-ink="step:${esc(s.id)}" class="pv-step bp-part st-${st}" transform="translate(${b.x} ${b.y})"><title>${esc(tip)}</title><rect width="${b.w}" height="${b.h}"/>`
      + text(8, 15, "bp-id", `${esc(s.id)}${s.subtask ? ` · ${subs.length ? `${subs.length} sub-tasks, one PR` : esc(s.subtask)}` : ""}`)
      + text(8, 30, "bp-s", esc(t1)) + (t2 ? text(8, 43, "bp-s", esc(t2)) : "")
      + subs.map((k, i) => text(8, 57 + i * STEP_LINE, "bp-kind", esc(k))).join("")
      + (box ? text(8, b.h - 7, "bp-st", WORD[box.state]) : "") + `</g>`;
  });
  return figure(frame(l, `The plan's ${steps.length} steps and what each waits on`, marker(head) + l.edges.map((e) => wire(e.d, e.back, head)).join("") + boxes.join("")), caption);
}

/** One state machine as a strip: its states in a row, a move forward arcs over, a move back under. */
function machineSvg(m: Design["machines"][number], ml: LMachine, head: string): string {
  const moves = ml.moves.map((v) => wire(v.d, v.back, head) + verb(v.at.x, v.at.y, v.on)).join("");
  const states = ml.states.map((b) => `<g data-ink="state:${esc(m.of)}/${esc(b.id)}" class="pv-state bp-part is-thing${b.id === m.start ? " is-start" : ""}" transform="translate(${b.x} ${b.y})"><rect width="${b.w}" height="${b.h}"/>${text(b.w / 2, b.h / 2 + 4, "bp-l", esc(b.id), ` text-anchor="middle"`)}</g>`).join("");
  return frame(ml, `The states ${m.of} moves through`, marker(head) + moves + states);
}

/** The design: its parts in columns by their links (a verb on each, cycles dashed), then a strip per state machine. */
export function designSvg(design: Design, uid = "d", caption = ""): string {
  if (!design.parts.length && !design.machines.length) return `<p class="lede">The Planner drew no design for this plan.</p>`;
  const l = layoutDesign(design.parts, design.links), at = new Map(l.boxes.map((b) => [b.id, b])), head = `mc-arrow-${slug(uid)}`;
  const links = l.edges.map((e) => wire(e.d, e.back, head) + (e.label && e.at ? verb(e.at.x, e.at.y - 4, e.label) : "")).join("");
  const parts = design.parts.map((p) => {
    const b = at.get(p.id)!, [t1, t2] = twoLines(p.label, 20), kind = KIND[p.kind] ?? p.kind;
    return `<g data-ink="part:${esc(p.id)}" class="pv-part bp-part is-thing" transform="translate(${b.x} ${b.y})"><title>${esc(`${p.label} · ${kind}${p.steps?.length ? ` · changed by ${p.steps.join(", ")}` : ""}`)}</title><rect width="${b.w}" height="${b.h}"/>`
      + text(7, 13, "bp-k", esc(kind)) + text(7, t2 ? 26 : 29, "bp-l", esc(t1)) + (t2 ? text(7, 37, "bp-l", esc(t2)) : "") + `</g>`;
  }).join("");
  const machines = design.machines.map((m, i) => `<p class="bp-h">How ${esc(m.of)} moves</p>${machineSvg(m, layoutMachine(m), `${head}-m${i}`)}`).join("");
  return figure((design.parts.length ? frame(l, "The parts the plan touches and how they connect", marker(head) + links + parts) : "") + machines, caption);
}
