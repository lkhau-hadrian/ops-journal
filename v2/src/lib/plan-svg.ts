// A plan's pictures as SVG strings (#192, 192-3), for a doc section's page: filled into its live
// placeholder when the section is served (src/lib/plan-live.ts), never stored. The same positions
// as the app's PlanGraph and DesignPicture (plan-view.tsx), both from plan-layout.ts, and the same
// box looks as globals.css's .pv-step rules, scoped to the figure: light, and dark only on a page
// in the running-doc look that is showing dark (doc-kit.ts's own rule). Each box is keyed for ink
// (step:S<n>, part:<id>, state:<machine>/<state>, ink note §8.3). Pure and client-safe.
import type { Box, BoxState, Design, PlanStep } from "@/lib/plan";
import { layoutDesign, layoutMachine, layoutSteps, STEP_BOX, type Laid, type LMachine } from "./plan-layout.ts";

export type SvgStep = Pick<PlanStep, "id" | "title" | "subtask" | "depends_on">;

const WORD: Record<BoxState, string> = { waiting: "Waiting", ready: "Ready", building: "Building", "in review": "In review", approved: "Approved", done: "Done", stuck: "Stuck" };
const KIND: Record<string, string> = { file: "file", module: "module", route: "route", ui: "screen", store: "store", cli: "command", seat: "seat", external: "outside" };
const BODY = `"DM Sans","Inter Tight",ui-sans-serif,system-ui,sans-serif`, MONO = `"JetBrains Mono","SF Mono",ui-monospace,Menlo,monospace`;
// globals.css's light and dark tokens, under short names.
const LIGHT = "--b:#fff;--b2:#f7f8fa;--i:#172033;--i2:#536075;--i3:#8a94a4;--r:#dce1e9;--bar:#5b73dc;--bars:#dfe6ff;--sess:#9b4dff;--sesss:#f2e9ff;--ok:#398d68;--oks:#e7f6ef;--late:#c84a3f;--lates:#fbe9e7";
const DARK = "--b:#161c27;--b2:#1b2230;--i:#e6ebf3;--i2:#aeb8c8;--i3:#7f8a9c;--r:#2a3344;--bar:#7b93f2;--bars:#273252;--sess:#b98aff;--sesss:#2a1f3f;--ok:#4fb286;--oks:#173126;--late:#f08a82;--lates:#3a1f1d";
export const LIVE_CSS = `.mc-live{${LIGHT};margin:0;overflow-x:auto;max-width:100%}`
  + `@media (prefers-color-scheme:dark){:root:has(style[data-mc-kit]):not([data-theme="light"]) .mc-live{${DARK}}}`
  + `.mc-live svg{display:block;height:auto;font-family:${BODY}}.mc-live figcaption{font-size:13px;color:var(--i2)}`
  + `.mcl-mh{margin:12px 0 6px;font:700 10.5px ${BODY};letter-spacing:.08em;text-transform:uppercase;color:var(--i3)}`
  + `.mcl-box{fill:var(--b);stroke:var(--r);stroke-width:1}.mcl-wire{fill:none;stroke:var(--i3);stroke-width:1.25}.mcl-wire.back{stroke-dasharray:4 3}.mcl-head{fill:var(--i3)}`
  + `.mcl-id{font:700 10.5px ${MONO};fill:var(--i)}.mcl-sub{font-weight:400;fill:var(--i3)}.mcl-t{font:500 11.5px ${BODY};fill:var(--i)}`
  + `.mcl-st{font:700 9.5px ${BODY};letter-spacing:.06em;fill:var(--i3)}.mcl-kind{font:600 9px ${MONO};letter-spacing:.04em;fill:var(--i3)}`
  + `.mcl-verb{font:italic 500 10.5px ${BODY};fill:var(--i2);paint-order:stroke;stroke:var(--page,var(--b));stroke-width:3px}`
  + `.st-waiting .mcl-box{stroke-dasharray:4 3}.st-waiting .mcl-t,.st-waiting .mcl-id{fill:var(--i3)}.st-ready .mcl-box{stroke:var(--i)}`
  + `.st-building .mcl-box{fill:var(--bars);stroke:var(--bar)}.st-building .mcl-st{fill:var(--bar)}`
  + `.st-in-review .mcl-box{fill:var(--sesss);stroke:var(--sess)}.st-in-review .mcl-st{fill:var(--sess)}`
  + `.st-approved .mcl-box{stroke:var(--ok);stroke-width:1.5}.st-approved .mcl-st,.st-done .mcl-st{fill:var(--ok)}.st-done .mcl-box{fill:var(--oks);stroke:var(--ok)}`
  + `.st-stuck .mcl-box{fill:var(--lates);stroke:var(--late);stroke-width:1.5}.st-stuck .mcl-st{fill:var(--late)}`
  + `.mcl-part .mcl-box,.mcl-state .mcl-box{fill:var(--b2)}.mcl-state.start .mcl-box{stroke:var(--i)}`;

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
const marker = (id: string) => `<defs><marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" class="mcl-head"/></marker></defs>`;
const wire = (d: string, back: boolean | undefined, head: string) => `<path d="${d}" class="mcl-wire${back ? " back" : ""}" marker-end="url(#${head})"/>`;
const verb = (x: number, y: number, s: string) => text(x, y, "mcl-verb", esc(s), ` text-anchor="middle"`);
const frame = (l: { w: number; h: number }, label: string, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${l.w} ${l.h}" width="100%" role="img" aria-label="${esc(label)}" style="max-width:${l.w}px;min-width:${Math.round(l.w * 0.6)}px">${inner}</svg>`;
const figure = (inner: string, caption = "") => `<figure class="mc-live"><style>${LIVE_CSS}</style>${inner}${caption ? `<figcaption>${esc(caption)}</figcaption>` : ""}</figure>`;

/** The step graph's boxes, laid out exactly as PlanGraph lays them out. */
export const stepsLayout = (steps: SvgStep[]): Laid => layoutSteps(steps, STEP_BOX);

/** The step graph: a box per step in its state (plain outlines when `states` is null), an arrow from each step it waits on. */
export function stepsSvg(steps: SvgStep[], states: Record<string, Box> | null, uid = "p", caption = ""): string {
  const l = stepsLayout(steps), at = new Map(l.boxes.map((b) => [b.id, b])), head = `mc-arrow-${slug(uid)}`;
  const boxes = steps.map((s) => {
    const b = at.get(s.id)!, box = states?.[s.id], st = states ? (box?.state ?? "waiting").replace(" ", "-") : "none";
    const [t1, t2] = twoLines(s.title, 24);
    const tip = `${s.id} · ${s.title}${s.subtask ? ` (${s.subtask})` : ""}${box?.word ? `\n${box.word}` : ""}${box?.why ? `\n${box.why}` : ""}${s.depends_on.length ? `\nWaits on ${s.depends_on.join(", ")}` : ""}`;
    return `<g data-ink="step:${esc(s.id)}" class="pv-step st-${st}" transform="translate(${b.x} ${b.y})"><title>${esc(tip)}</title><rect width="${b.w}" height="${b.h}" class="mcl-box"/>`
      + text(8, 15, "mcl-id", `${esc(s.id)}${s.subtask ? `<tspan class="mcl-sub"> · ${esc(s.subtask)}</tspan>` : ""}`)
      + text(8, 30, "mcl-t", esc(t1)) + (t2 ? text(8, 43, "mcl-t", esc(t2)) : "")
      + (box ? text(8, b.h - 7, "mcl-st", WORD[box.state].toUpperCase()) : "") + `</g>`;
  });
  return figure(frame(l, `The plan's ${steps.length} steps and what each waits on`, marker(head) + l.edges.map((e) => wire(e.d, e.back, head)).join("") + boxes.join("")), caption);
}

/** One state machine as a strip: its states in a row, a move forward arcs over, a move back under. */
function machineSvg(m: Design["machines"][number], ml: LMachine, head: string): string {
  const moves = ml.moves.map((v) => wire(v.d, v.back, head) + verb(v.at.x, v.at.y, v.on)).join("");
  const states = ml.states.map((b) => `<g data-ink="state:${esc(m.of)}/${esc(b.id)}" class="mcl-state${b.id === m.start ? " start" : ""}" transform="translate(${b.x} ${b.y})"><rect width="${b.w}" height="${b.h}" class="mcl-box"/>${text(b.w / 2, b.h / 2 + 4, "mcl-t", esc(b.id), ` text-anchor="middle"`)}</g>`).join("");
  return frame(ml, `The states ${m.of} moves through`, marker(head) + moves + states);
}

/** The design: its parts in columns by their links (a verb on each, cycles dashed), then a strip per state machine. */
export function designSvg(design: Design, uid = "d", caption = ""): string {
  if (!design.parts.length && !design.machines.length) return `<p class="lede">The Planner drew no design for this plan.</p>`;
  const l = layoutDesign(design.parts, design.links), at = new Map(l.boxes.map((b) => [b.id, b])), head = `mc-arrow-${slug(uid)}`;
  const links = l.edges.map((e) => wire(e.d, e.back, head) + (e.label && e.at ? verb(e.at.x, e.at.y - 4, e.label) : "")).join("");
  const parts = design.parts.map((p) => {
    const b = at.get(p.id)!, [t1, t2] = twoLines(p.label, 20), kind = KIND[p.kind] ?? p.kind;
    return `<g data-ink="part:${esc(p.id)}" class="mcl-part" transform="translate(${b.x} ${b.y})"><title>${esc(`${p.label} · ${kind}${p.steps?.length ? ` · changed by ${p.steps.join(", ")}` : ""}`)}</title><rect width="${b.w}" height="${b.h}" class="mcl-box"/>`
      + text(8, t2 ? 15 : 20, "mcl-t", esc(t1)) + (t2 ? text(8, 27, "mcl-t", esc(t2)) : "")
      + text(b.w - 6, b.h - 5, "mcl-kind", esc(kind), ` text-anchor="end"`) + `</g>`;
  }).join("");
  const machines = design.machines.map((m, i) => `<p class="mcl-mh">How ${esc(m.of)} moves</p>${machineSvg(m, layoutMachine(m), `${head}-m${i}`)}`).join("");
  return figure((design.parts.length ? frame(l, "The parts the plan touches and how they connect", marker(head) + links + parts) : "") + machines, caption);
}
