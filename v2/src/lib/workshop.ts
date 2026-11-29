// The Workshop's one read (gh#193 §6, docs/ticket-workshop.md): what /api/workshop/<KEY> returns
// for a planned ticket, in one answer: the plan and its boxes, what the check says of it now, the
// revisions it replaced, the Planner's open question, each started step's loop in brief, and its
// agents (193-2). And the two pure pieces the agents are made of, tested without a server:
//
//   seatsOf  which session each agent node opens in place: the task lead's, the Planner's, the
//            Builder of the step in each lane now, the Reviewer on the step it's on
//   nodeDot  each node's status LED (gh#200's Dot): its session's own state when it has one
//            (agents-live: working, needs you, stuck), else the plan's state for it
//
// Client-safe: types and pure helpers only.
import type { Ask } from "@/lib/ask";
import type { AutoMode, HeldPing } from "@/lib/auto";
import type { Loop } from "@/lib/build-loop";
import type { AgentEdge, AgentNode, AgentState, NodeKind } from "@/lib/plan-agents";
import type { Box, Finding, Plan, StepId } from "@/lib/plan";
import type { Forecast } from "@/lib/plan-time";
import type { Dot } from "./status-dot";

/** What the step inspector shows of a started step's loop (the Workspace tab's facts). */
export type StepFacts = { branch: string; worktree: string; state: string; started: string | null; pr: { number: number; url: string } | null; rounds: { verdict: string; at: string; notes: string }[] };
export type WorkshopData = {
  at: string;
  key: string;
  plan: Plan;
  states: Record<StepId, Box>;
  findings: Finding[];
  revisions: { revision: number; status: string; written: string }[];
  ask: Ask | null; // the Planner's open question
  /** Auto mode (193-7): the switch, whether this ticket may have it, and the pings it held back, newest first. */
  auto: { allowed: boolean; mode: AutoMode | null; held: HeldPing[] };
  steps: Record<StepId, StepFacts>;
  graph: { nodes: AgentNode[]; edges: AgentEdge[] };
  agents: Record<string, { state: AgentState; word: string }>;
  seats: Record<string, NodeSeat>;
  forecast: Forecast; // its Builder lanes are the graph's (piece 3 draws it as the timeline)
  /** The ticket's living write-up (gh#232), where it is and its newest version; null until one is written. */
  writeup: { dept: string; doc: string; section: string; n: number; title: string } | null;
};

/** A node's session: the conversation it opens, whether its window is open now, and what agents-live reads in it. */
export type NodeSeat = { ticketId: string; segmentId: string; live: boolean; seat: string; state?: "working" | "waiting" | "idle" | "closed"; stuck?: string | null };

/**
 * A node's LED, by Lannon's table (gh#200): stuck red; at work blue, breathing; needs him blue,
 * blinking (a question in its window, the Planner's proposal); only the merge left green (You, a PR
 * ready); idle yellow; at work with its window shut a hollow ring; no session yet, an empty slot.
 */
export function nodeDot(kind: NodeKind, state: AgentState, seat?: Pick<NodeSeat, "live" | "state" | "stuck">): Dot {
  if (state === "stuck" || (seat?.live && seat.stuck)) return "stuck";
  if (seat?.live && seat.state === "waiting") return "waiting";
  if (seat?.live && seat.state === "working") return "working";
  if (state === "building" || state === "in review") return seat && !seat.live ? "off" : "working";
  if (kind === "planner" && state === "waiting") return "waiting";
  if (kind === "you") return state === "waiting" ? "done" : "none";
  return seat ? (seat.live ? "idle" : "off") : "none";
}

type Seg = { id: string; seat_id?: string; role?: string; jira_key?: string; started_at: string; ended_at: string | null; surface_id?: string | null };
type Tk = { id: string; aliases: string[]; segments: Seg[] };

/**
 * Each node's session, from the ticket's segments: the newest live one for its seat, else the newest.
 * `live` says whether a segment's window is open (the route reads tmux and WezTerm for it).
 */
export function seatsOf(key: string, graph: { nodes: AgentNode[] }, boxes: Record<StepId, Box>, steps: Record<StepId, Pick<Loop, "seats">>, desk: { on: StepId | null } | undefined, tickets: Tk[], live: (g: Seg) => boolean): Record<string, NodeSeat> {
  const bySeat = new Map<string, { t: Tk; g: Seg; live: boolean }[]>();
  const put = (seat: string, t: Tk, g: Seg) => (bySeat.get(seat) ?? bySeat.set(seat, []).get(seat)!).push({ t, g, live: live(g) });
  for (const t of tickets) for (const g of t.segments) {
    const jira = g.jira_key ?? t.aliases.find((a) => /^[A-Z][A-Z0-9]+-\d+$/.test(a));
    if (g.role === "manager" && jira === key) put("lead", t, g);
    else if (g.seat_id?.startsWith(`seat:${key}:`)) put(g.seat_id, t, g);
  }
  const pick = (seat: string): NodeSeat | null => {
    const all = bySeat.get(seat);
    if (!all?.length) return null;
    const best = [...all].sort((a, b) => Number(b.live) - Number(a.live) || b.g.started_at.localeCompare(a.g.started_at))[0];
    return { ticketId: best.t.id, segmentId: best.g.id, live: best.live, seat };
  };
  const out: Record<string, NodeSeat> = {};
  const set = (node: string, s: NodeSeat | null) => { if (s) out[node] = s; };
  const builder = (s: StepId) => steps[s]?.seats.builder.id ?? `seat:${key}:${s}:builder`;
  for (const n of graph.nodes) {
    if (n.kind === "lead") set(n.id, pick("lead"));
    else if (n.kind === "planner") set(n.id, pick(`seat:${key}:planner`));
    else if (n.kind === "lane") {
      // The step in it now, else the last one in it that had a window.
      const now = n.steps.find((s) => ["building", "in review", "stuck"].includes(boxes[s]?.state ?? ""));
      set(n.id, (now && pick(builder(now))) || [...n.steps].reverse().map((s) => pick(builder(s))).find(Boolean) || null);
    } else if (n.kind === "check") set(n.id, pick(`seat:${key}:${n.id.slice("check:".length)}:check`));
    else if (n.kind === "reviewer") {
      const on = desk?.on ? pick(steps[desk.on]?.seats.reviewer.id ?? `seat:${key}:${desk.on}:reviewer`) : null;
      const any = [...bySeat.keys()].filter((s) => /:reviewer$/.test(s)).map(pick).filter((x): x is NodeSeat => !!x).sort((a, b) => Number(b.live) - Number(a.live))[0] ?? null;
      set(n.id, on ?? any);
    }
  }
  return out;
}
