// A plan's pictures as SVG strings (#192, 192-3): the step graph and design for a doc section's
// page, at PlanGraph's positions, each box keyed for ink and coloured by its state.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import type { Box, Design } from "../../../../src/lib/plan.ts";
import { layoutDesign, layoutSteps, STEP_BOX } from "../plan-layout.ts";
import { BP_CSS, BP_DRAW_CSS } from "../blueprint.ts";
import { designSvg, LIVE_CSS, stepsSvg } from "../plan-svg.ts";

const step = (id: string, depends_on: string[] = [], title = `Step ${id}`) => ({ id, title, subtask: null, depends_on });
const THREE = [step("S1"), step("S2", ["S1"]), step("S3", ["S1"])];
const box = (state: Box["state"]): Box => ({ state, word: state });
const groups = (svg: string) => [...svg.matchAll(/<g data-ink="step:(S\d+)" class="([^"]+)" transform="translate\(([\d.]+) ([\d.]+)\)">/g)].map((m) => ({ id: m[1], cls: m[2], x: Number(m[3]), y: Number(m[4]) }));

test("a 3-step plan draws 3 inked step boxes and 2 arrows, S2→S1 and S3→S1", () => {
  const svg = stepsSvg(THREE, { S1: box("ready"), S2: box("waiting"), S3: box("waiting") });
  assert.deepEqual(groups(svg).map((g) => g.id), ["S1", "S2", "S3"]);
  assert.equal(svg.match(/marker-end=/g)!.length, 2);
  assert.match(svg, /^<figure class="mc-live"/);
  assert.doesNotMatch(svg, /<div/i, "what fills a placeholder never holds a div, so collapseLive finds its end");
});

test("the boxes sit where PlanGraph puts them: both read layoutSteps with STEP_BOX", () => {
  const steps = [...THREE, step("S4", ["S2", "S3"]), step("S5", ["S4"])];
  const want = layoutSteps(steps, STEP_BOX).boxes.map((b) => ({ id: b.id, x: b.x, y: b.y }));
  assert.deepEqual(groups(stepsSvg(steps, null)).map(({ id, x, y }) => ({ id, x, y })), want);
  const view = fs.readFileSync(path.join(import.meta.dirname, "../../components/plan-view.tsx"), "utf8");
  assert.match(view, /layoutSteps\(sized, wrap \? \{ \.\.\.STEP_BOX, wrap \} : STEP_BOX\)/, "PlanGraph still lays out with STEP_BOX (no wrap in a doc)");
  assert.match(view, /layoutDesign\(design\.parts, design\.links, wrap\)/);
});

test("each box wears its state; with no states, every box is an outline with no state word", () => {
  const live = stepsSvg(THREE, { S1: box("building"), S2: box("in review"), S3: box("stuck") });
  assert.deepEqual(groups(live).map((g) => g.cls), ["pv-step bp-part st-building", "pv-step bp-part st-in-review", "pv-step bp-part st-stuck"]);
  assert.match(live, /\.bp-part\.st-building > rect, \.bp-part\.st-work > rect \{ fill: var\(--bar-soft\); stroke: var\(--bar\); \}/);
  assert.match(live, /prefers-color-scheme:dark\)\{:root:has\(style\[data-mc-kit\]\):not\(\[data-theme="light"\]\) \.mc-live/, "dark only on a kit page showing dark");
  assert.match(live, />Building</);
  const old = stepsSvg(THREE, null, "p", "Plan r1, as it was; step states aren't kept.");
  assert.deepEqual(groups(old).map((g) => g.cls), ["pv-step bp-part st-none", "pv-step bp-part st-none", "pv-step bp-part st-none"]);
  assert.doesNotMatch(old, />(Building|Waiting|Ready)</);
  assert.match(old, /<figcaption[^>]*>Plan r1, as it was; step states aren't kept\.<\/figcaption>/);
});

test("titles are escaped and two arrow markers on one page don't share an id", () => {
  const svg = stepsSvg([step("S1", [], `A <b> & "c"`)], null, "plan-0");
  assert.match(svg, /A &lt;b&gt; &amp; &quot;c&quot;/);
  assert.match(svg, /id="mc-arrow-plan-0"/);
  assert.match(stepsSvg(THREE, null, "plan-1"), /url\(#mc-arrow-plan-1\)/);
});

test("the design: each part keyed part:<id>, each state state:<machine>/<state>, laid out as DesignPicture lays it", () => {
  const d: Design = {
    parts: [{ id: "api", label: "The section route", kind: "route" }, { id: "svg", label: "plan-svg.ts", kind: "module", steps: ["S1"] }],
    links: [{ from: "api", to: "svg", label: "draws" }],
    machines: [{ of: "box", start: "waiting", states: ["waiting", "ready", "done"], moves: [{ from: "waiting", to: "ready", on: "deps done" }, { from: "ready", to: "done", on: "merged" }] }],
  };
  const svg = designSvg(d);
  assert.deepEqual([...svg.matchAll(/data-ink="(part:[^"]+)" class="pv-part bp-part is-thing" transform="translate\(([\d.]+) ([\d.]+)\)"/g)].map((m) => [m[1], Number(m[2]), Number(m[3])]), layoutDesign(d.parts, d.links).boxes.map((b) => [`part:${b.id}`, b.x, b.y]));
  assert.deepEqual([...svg.matchAll(/data-ink="(state:[^"]+)"/g)].map((m) => m[1]), ["state:box/waiting", "state:box/ready", "state:box/done"]);
  assert.match(svg, />draws</);
  assert.match(svg, /How box moves/);
  assert.match(designSvg({ parts: [], links: [], machines: [] }), /drew no design/);
});

test("a doc figure wears the app's blueprint look: the same drawing rules, inlined, on the app's token names", () => {
  assert.ok(BP_CSS.includes(BP_DRAW_CSS), "the app's rules hold the drawing rules a figure inlines");
  assert.ok(LIVE_CSS.endsWith(BP_DRAW_CSS), "inlined as they are, not a copy of its own");
  assert.match(LIVE_CSS, /^\.mc-live\{--sheet:#fff;[^}]*--f-mono:/, "the app's tokens, scoped to the figure");
  const svg = stepsSvg(THREE, { S1: box("ready"), S2: box("waiting"), S3: box("waiting") });
  assert.match(svg, /<svg [^>]*class="bp-svg bp-ground"/, "the dot-grid ground behind the drawing");
  assert.match(svg, /class="bp-id">S1</, "ids in mono");
  assert.doesNotMatch(LIVE_CSS + svg, /<div/i, "nothing in it ends a placeholder early");
});

test("gh#344: a change set's box lists its sub-tasks, a line each, at PlanGraph's place; one sub-task stays on the id line", () => {
  const STAGE3 = ["ENTAPPS-839", "ENTAPPS-840", "ENTAPPS-841", "ENTAPPS-842"];
  const steps = [{ ...step("S1"), subtask: "ENTAPPS-843" }, { ...step("S2", ["S1"], "Stages 3 and 4 read plainly"), subtask: STAGE3[0], subtasks: STAGE3 }];
  const svg = stepsSvg(steps, null);
  assert.match(svg, /S1 · ENTAPPS-843</);
  assert.match(svg, /S2 · 4 sub-tasks, one PR</);
  assert.deepEqual([...svg.matchAll(/<text x="8" y="(\d+)" class="bp-kind">([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`), ["57 ENTAPPS-839", "70 ENTAPPS-840", "83 ENTAPPS-841", "96 ENTAPPS-842"]);
  assert.match(svg, /<g data-ink="step:S2"[^>]*><title>S2 · Stages 3 and 4 read plainly \(ENTAPPS-839, ENTAPPS-840, ENTAPPS-841, ENTAPPS-842\)\nWaits on S1<\/title><rect width="164" height="116"\/>/);
});
