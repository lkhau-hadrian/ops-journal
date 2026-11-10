// The manager agent: one per Jira ticket, keeping the ticket map honest. Its judgements
// live in ~/.ops/manager/<KEY>.json, never in Jira:
//
//   stages      which row each sub-task belongs on (Build, Check or Ship; requirements are
//               always Needs). Guessed from the title, so it works before any AI runs.
//   placements  where a general session went: an existing sub-task, a proposed new
//               requirement or sub-task, or "general" (it stays exploratory).
//   proposals   new requirements/sub-tasks it suggests; shown dashed until accepted.
//
// `ops manager <KEY>` (and the heartbeat, later) reads each unplaced session's transcript
// and asks headless Claude where it belongs. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME, listTickets } from "./store.ts";
import { transcriptTurns } from "./harvest.ts";
import { askClaude, extractJson } from "./claude.ts";

export type Stage = "needs" | "build" | "check" | "ship";
export type Proposal = { id: string; title: string; kind: "requirement" | "subtask"; stage: Stage; from: string; why: string; at: string };
export type Placement = { segmentId: string; home: string | "general" | `proposal:${string}`; why: string; at: string };
export type ManagerState = { key: string; stages: Record<string, Stage>; placements: Placement[]; proposals: Proposal[]; dismissed: string[]; updated: string };

const DIR = path.join(OPS_HOME, "manager");
const file = (key: string) => path.join(DIR, `${key}.json`);

export function readManager(key: string): ManagerState {
  try { return JSON.parse(fs.readFileSync(file(key), "utf8")) as ManagerState; } catch { return { key, stages: {}, placements: [], proposals: [], dismissed: [], updated: "" }; }
}
export function saveManager(m: ManagerState) {
  fs.mkdirSync(DIR, { recursive: true });
  m.updated = new Date().toISOString();
  writeJson(file(m.key), m);
}

/** Row for a sub-task from its title alone; the agent can override it. */
export function guessStage(title: string, requirement: boolean): Stage {
  if (requirement) return "needs";
  // Judge by how the title starts: "Tests: …", "Pilot with …", "Turn it on …". A word deep
  // in the title ("one access check for every page") says nothing about the step's kind.
  const t = title.toLowerCase().replace(/^[\s"'“]+/, "");
  if (/^(tests?\b|test:|verify|check|confirm|review|pilot|walk ?through|walk the|qa\b|reconcile|validate|try it|\w+ tests the)/.test(t)) return "check";
  if (/^(ship|launch|roll ?out|go live|turn (it )?on|announce|tell|handover|hand over|close|enable for|send all|add the rest|deploy)/.test(t)) return "ship";
  return "build";
}

type Seg = { id: string; session_id: string | null; started_at: string; ended_at: string | null; session_ref: string | null };

/**
 * Sessions grouped into conversations (windows that share Claude's session id are one
 * conversation, oldest window first), keeping only those still to judge: some window has
 * no placement yet, or its windows were placed in different places.
 */
export function unsettled<S extends Seg>(segs: S[], placements: Placement[]): S[][] {
  const home = new Map(placements.map((p) => [p.segmentId, p.home]));
  const groups = new Map<string, S[]>();
  for (const s of [...segs].sort((a, b) => a.started_at.localeCompare(b.started_at))) {
    const k = s.session_id ?? s.id;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return [...groups.values()].filter((g) => g.some((s) => !home.has(s.id)) || new Set(g.map((s) => home.get(s.id))).size > 1);
}

export type StepIn = { key: string; title: string; requirement: boolean };

/**
 * One pass of the manager agent for a ticket: settle every sub-task's row, then place
 * each unplaced conversation it can. A conversation is judged once, as a whole, across
 * every window it was opened in. `ask` is injectable so tests don't call Claude.
 */
export function runManager(key: string, steps: StepIn[], ask: (prompt: string) => string | null = (p) => askClaude(p, 120_000)): { placed: Placement[]; proposed: Proposal[] } {
  const m = readManager(key);
  for (const s of steps) m.stages[s.key] ??= guessStage(s.title, s.requirement);

  const segs = listTickets().flatMap((t) => t.segments.filter((s) => (s.jira_key ?? t.aliases.find((a) => a.toUpperCase() === key)) && !s.jira_subtask && s.role !== "manager").map((s) => ({ t, s })))
    .filter(({ t, s }) => (s.jira_key ?? (t.aliases.includes(key) ? key : null)) === key).map(({ s }) => s);
  const placed: Placement[] = [], proposed: Proposal[] = [];
  for (const group of unsettled(segs, m.placements)) {
    const ref = group.find((s) => s.session_ref && fs.existsSync(s.session_ref))?.session_ref;
    if (!ref) continue;
    // The whole conversation, every window it was opened in: from its first start to its
    // last end (open while any window is live).
    const from = group[0].started_at, to = group.some((s) => s.ended_at === null) ? null : group.map((s) => s.ended_at!).sort().at(-1)!;
    const turns = transcriptTurns(ref, from, to).filter((x) => x.text.trim());
    if (turns.length < 2) continue; // too early to tell; stays "placing…"
    const said = turns.slice(-40).map((x) => `${x.role === "user" ? "Me" : "Claude"}: ${x.text.replace(/\s+/g, " ").slice(0, 400)}`).join("\n");
    const prompt = [
      `You are the manager agent for Jira ticket ${key}. A terminal conversation on this ticket was started without picking a sub-task.`,
      `Decide where it belongs. Sub-tasks and requirements:`,
      ...steps.map((x) => `- ${x.key} [${x.requirement ? "requirement" : m.stages[x.key]}] ${x.title}`),
      ``, `What was said in the conversation (latest last):`, said, ``,
      `Answer with JSON only: {"home": "<sub-task key>" | "general" | "new", "why": "<one short sentence>", "new": {"title": "<short title>", "kind": "requirement"|"subtask", "stage": "needs"|"build"|"check"|"ship"}}`,
      `Judge the conversation as a whole: if real work went into one step, place it there, even if it later asked about the ticket in general.`,
      `Use "new" only if the work clearly needs a step the ticket doesn't have yet. Use "general" only if it's exploration that fits no step.`,
    ].join("\n");
    const ans = extractJson(ask(prompt) ?? "");
    if (!ans) continue;
    const why = String(ans.why ?? "").slice(0, 200);
    const at = new Date().toISOString();
    let home: Placement["home"] = "general";
    if (ans.home === "new" && ans.new && typeof ans.new === "object") {
      const n = ans.new as Record<string, unknown>;
      const p: Proposal = { id: `p${Date.now().toString(36)}${proposed.length}`, title: String(n.title ?? "").slice(0, 120), kind: n.kind === "subtask" ? "subtask" : "requirement", stage: (["needs", "build", "check", "ship"].includes(String(n.stage)) ? n.stage : "needs") as Stage, from: group.at(-1)!.id, why, at };
      if (p.title) { m.proposals.push(p); proposed.push(p); home = `proposal:${p.id}`; }
    } else if (typeof ans.home === "string" && steps.some((x) => x.key === ans.home)) home = ans.home;
    // One answer for the conversation, written to each of its windows.
    const ids = new Set(group.map((s) => s.id));
    m.placements = m.placements.filter((p) => !ids.has(p.segmentId));
    for (const s of group) { const pl: Placement = { segmentId: s.id, home, why, at }; m.placements.push(pl); placed.push(pl); }
  }
  saveManager(m);
  return { placed, proposed };
}
