// A section's live pictures, filled in when it's served (#192, 192-3; docs/one-reporting-framework.md
// §5): each `data-mc-live` placeholder becomes the plan's step graph or design as SVG
// (v2/src/lib/plan-svg.ts). The newest version shows the plan as it is now, each box in its state;
// an older one shows the revision it was written against, as outlines, since step states aren't
// kept. The section route, Save as PDF and the Report on… preview use this one expansion, and
// `liveStamp` changes whenever what it would draw does. Stored HTML is never touched. Server only.
import { createHash } from "node:crypto";
import { readJson } from "./atomic.ts";
import { readCrew } from "./crew.ts";
import { esc, liveRefs, withLive, type LiveRef } from "./doc-kit.ts";
import { readDoc, sectionHtml } from "./docs.ts";
import { DEFAULT_CAP, isIssueKey, northHeld, planKeyOf, stepState, type Box, type Plan } from "./plan.ts";
import { issueBoxes, prsByBranch } from "./plan-issue.ts";
import { MC_REPO } from "./gh-issues.ts";
import { readPrs } from "./prs.ts";
import { STARTS_ON } from "./plan-run.ts";
import { readPlanFile, revisionFile } from "./plan-store.ts";
import { designSvg, stepsSvg } from "../../v2/src/lib/plan-svg.ts";

const KINDS = new Set(["plan", "design"]);
const line = (s: string) => `<p class="lede">${esc(s)}</p>`;

/** Every step's box now, the one reading /api/plan/<KEY> gives the app's PlanGraph: an issue's from its steps' PRs (plan-issue.ts), a ticket's from its crew's run. */
export function planBoxes(key: string, plan: Plan): Record<string, Box> {
  const c = readCrew(key), desk = c.plan?.desk;
  if (isIssueKey(key)) return issueBoxes(plan, c.plan, prsByBranch(readPrs(MC_REPO).prs));
  return stepState(plan, { steps: c.plan?.steps ?? {}, stuck: c.plan?.stuck, north: northHeld(c.plan), ...(desk ? { desk: { on: desk.on, line: desk.line } } : {}) }, DEFAULT_CAP, STARTS_ON);
}

/** One placeholder's picture: null for a kind this doesn't draw (left as it is). */
function fill(r: LiveRef, i: number, newest: boolean): string | null {
  if (!KINDS.has(r.kind)) return null;
  const key = planKeyOf(r.key), cur = readPlanFile(key);
  if (!cur) return line(`No plan for ${key} yet.`);
  let plan: Plan | null = cur;
  if (!newest && r.rev != null && r.rev !== cur.revision) { try { plan = readJson<Plan>(revisionFile(key, r.rev)); } catch { plan = null; } }
  if (!plan) return line(`Plan r${r.rev} for ${key} isn't kept.`);
  const was = newest ? "" : `Plan r${plan.revision}, as it was; step states aren't kept.`;
  if (r.kind === "design") return designSvg(plan.design, `${r.kind}-${i}`, was);
  if (!plan.steps.length) return line(`The plan for ${key} has no steps yet (${plan.status}).`);
  return stepsSvg(plan.steps, newest ? planBoxes(key, plan) : null, `${r.kind}-${i}`, was || `Plan r${plan.revision} · ${plan.status} · as it is now`);
}

/** A page with its live pictures filled: the plan now for the newest version, the revision it was written against for an older one. A plan that can't be read shows why, never breaks the page. */
export const expandLive = (html: string, newest = true) => withLive(html, (r, i) => { try { return fill(r, i, newest); } catch (e) { return line(`The plan for ${planKeyOf(r.key)} can't be read: ${(e as Error).message}`); } });

const keysOf = (html: string) => [...new Set(liveRefs(html).filter((r) => KINDS.has(r.kind)).map((r) => planKeyOf(r.key)))];
/** What these plans' pictures show now, as a short token: it changes with a plan's revision, status or any box. */
function revOf(keys: string[]): string {
  const now = keys.map((key) => {
    try {
      const p = readPlanFile(key);
      return p ? `${key}:r${p.revision}:${p.status}:${Object.entries(planBoxes(key, p)).map(([id, b]) => `${id}=${b.state}${b.pr ? `#${b.pr}` : ""}`).join(",")}` : `${key}:none`;
    } catch (e) { return `${key}:unread:${(e as Error).message}`; }
  });
  return createHash("sha1").update(now.join("|")).digest("hex").slice(0, 10);
}
/** A page's live token ("" when it has no live picture). */
export const liveRev = (html: string) => { const keys = keysOf(html); return keys.length ? revOf(keys) : ""; };

const keysSeen = new Map<string, string[]>(); // dept/doc/sid/vN → the plans its live pictures draw; a version's text never changes
/** For each section whose newest version holds a live picture, its token: what the doc's stamp carries, so that section's frame reloads when the plan moves. */
export function liveStamp(dept: string, doc: string): Record<string, string> {
  const m = readDoc(dept, doc), out: Record<string, string> = {};
  for (const s of m?.sections ?? []) {
    const n = s.versions.at(-1)?.n, at = `${dept}/${doc}/${s.id}/v${n}`;
    if (s.deleted || !n) continue;
    if (!keysSeen.has(at)) keysSeen.set(at, keysOf(sectionHtml(dept, doc, s.id, n) ?? ""));
    const keys = keysSeen.get(at)!;
    if (keys.length) out[s.id] = revOf(keys);
  }
  return out;
}
