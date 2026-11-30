// The Workshop's one read (gh#193 §6, docs/ticket-workshop.md): what /api/workshop/<KEY> returns
// for a planned ticket, in one answer: the plan and its boxes, what the check says of it now, the
// revisions it replaced, the Planner's open question, each started step's loop in brief, and its
// agents (193-2). And the pure pieces the agents are drawn from, tested without a server:
//
//   seatsOf  which session each agent node opens in place: the task lead's, the Planner's, the
//            Builder of the step in each lane now, the Reviewer on the step it's on
//   nodeLook each box's look on the template (gh#346): its state's tint, its two plain lines, and the
//            needs-you dot (the plan waiting on him, or a question in its window); a stuck seat reads stuck;
//            a plan's checks are the Reviewer's third line (gh#356), never boxes of their own
//   headLine the header's plan line
//   pollMs   how soon the Workshop asks again (gh#395): often while something is at work, seldom while it waits
//
// Client-safe: types and pure helpers only.
import type { Ask } from "@/lib/ask";
import type { AutoMode, HeldPing } from "@/lib/auto";
import type { Loop } from "@/lib/build-loop";
import type { AgentEdge, AgentNode, AgentState } from "@/lib/plan-agents";
import type { Box, Finding, NorthHold, Plan, StepId } from "@/lib/plan";
import type { Deck } from "@/lib/plan-deck";
import type { Forecast } from "@/lib/plan-time";
import type { PlanScore } from "@/lib/plan-score";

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
  /** The lower deck (gh#328): the sub-tasks, the PM's row for the ticket and each change set's days; absent on an issue's plan. */
  deck?: Deck;
  /** The north star its parts build on (gh#327): the epic, the approved version, each part's label by id, and the asks holding steps. */
  north?: { epic: string; version: number | null; labels: Record<string, string>; waits: NorthHold["waits"] };
  /** An approved plan's scoreboard (gh#174 piece 7) and the boxes /api/plan gives it, read here so the page's
   *  scoreboard needs no poll of its own (gh#395). */
  score?: { of: PlanScore; boxes: Record<StepId, Box> } | null;
};

/** The clock the forecast and the deck are read on (gh#395): five-minute ticks, so an answer stays the same answer, and
 *  its ETag with it, while nothing else changes. The timeline's now moves a tick at a time. */
export const CLOCK_MS = 5 * 60_000;
export const clockAt = (ms: number) => new Date(Math.floor(ms / CLOCK_MS) * CLOCK_MS).toISOString();

export const POLL_BUSY_MS = 4000, POLL_IDLE_MS = 15_000;
/** How soon the Workshop asks again (gh#395): every 4 s while the Planner draws, a step builds or is in review, or a
 *  seat is at work (or there's no plan to read yet); every 15 s while it waits on him or nothing moves. */
export function pollMs(d: Pick<WorkshopData, "plan" | "states" | "seats"> | null): number {
  if (!d) return POLL_BUSY_MS;
  const busy = d.plan.status === "drafting" || d.plan.status === "changes"
    || Object.values(d.states).some((b) => b.state === "building" || b.state === "in review")
    || Object.values(d.seats).some((s) => s.live && s.state === "working");
  return busy ? POLL_BUSY_MS : POLL_IDLE_MS;
}

/** A step's north star in words (gh#327, §2.2): what its design parts build on, and the ask holding it, if any. */
export function northWords(d: Pick<WorkshopData, "plan" | "north">, step: StepId): { builds: string | null; waits: string | null } {
  if (!d.north) return { builds: null, waits: null };
  const parts = d.plan.design.parts.filter((p) => p.steps?.includes(step)), on = [...new Set(parts.flatMap((p) => p.builds_on ?? []))];
  const w = d.north.waits.find((x) => x.steps.includes(step));
  return {
    builds: on.length ? `Builds on ${on.map((x) => d.north!.labels[x] ?? x).join(", ")}` : null,
    waits: w ? (w.refused ? `Lannon refused the north-star part ${w.label}: "${w.refused.words}". The Planner redraws it.` : `Waits on the north-star change: ${w.label}${w.version ? `, in ${d.north.epic} v${w.version}` : ""}, until Lannon approves it.`) : null,
  };
}

/** /api/workshop/<KEY>'s 404 (no plan yet, the kick-off): the auto switch, which can be set before a plan. */
export type NoPlan = { auto: { allowed: boolean; mode: AutoMode | null } | null };

/** A node's session: the conversation it opens, whether its window is open now, and what agents-live reads in it. */
export type NodeSeat = { ticketId: string; segmentId: string; live: boolean; seat: string; state?: "working" | "waiting" | "idle" | "closed"; stuck?: string | null };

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

/** A node's look on the template (docs/ticket-workshop-wireframes.html): its state's tint, its two plain lines, and the needs-you dot on its corner. */
export type NodeLook = { st: "off" | "work" | "review" | "ok" | "done" | "new" | "you" | "verify" | "stuck"; s: string; s2: string; dot: boolean; verify?: string };
type LookPlan = Pick<Plan, "status" | "revision" | "steps" | "agents"> & { key?: string };
type LookCtx = { key?: string; plan: LookPlan | null; boxes: Record<StepId, Box>; seat?: Pick<NodeSeat, "live" | "state" | "stuck">; auto?: Pick<AutoMode, "on" | "at" | "by"> | null; verify?: string | null; editing?: boolean; fresh?: boolean };
const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hour12: false });
const AT_WORK = ["building", "in review", "stuck"];

/**
 * What each box says, in the template's words: dashed ("off") until it starts, blue at work, purple in
 * review, green when its part is done, ink for You; the task lead carries Plan to verify and the dot
 * while a plan waits. With no plan yet (the kick-off), only the task lead and the Planner. A seat whose
 * window waits on him gets the dot too, and a stuck one reads stuck.
 */
export function nodeLook(n: Pick<AgentNode, "id" | "kind" | "steps" | "at">, a: { state: AgentState; word: string } | undefined, c: LookCtx): NodeLook {
  const p = c.plan, rev = p?.revision ?? 0, box = (s: StepId) => c.boxes[s];
  const approved = p?.status === "approved";
  const look = ((): NodeLook => {
    if (n.kind === "lead") {
      if (!p) return { st: "work", s: c.key ?? "no plan yet", s2: "from the PM, or Kick off here", dot: false };
      if (c.verify) return { st: "verify", s: c.editing ? `editing r${rev} → r${rev + 1}` : `plan r${rev}`, s2: "", dot: true, verify: c.verify };
      if (a?.state === "stuck") return { st: "stuck", s: "a step is stuck", s2: "triage with you", dot: false };
      if (a?.state === "done") return { st: "done", s: "every step merged", s2: `plan r${rev}`, dot: false };
      if (!approved) return { st: "work", s: p.status === "changes" ? `redrawing r${rev}` : "kicked off", s2: "the Planner is drawing", dot: false };
      if (c.auto?.on) return { st: "work", s: "auto mode on", s2: `since ${hm(c.auto.at)}, by ${c.auto.by === "Lannon" ? "you" : c.auto.by}`, dot: false };
      return { st: a?.state === "building" ? "work" : "off", s: a?.state === "building" ? "steps at work" : "waiting on steps", s2: `plan r${rev} approved`, dot: false };
    }
    if (n.kind === "planner") {
      if (!p) return { st: "off", s: "starts on Kick off", s2: "reads the payload, draws", dot: false };
      if (p.status === "proposed") return { st: "ok", s: `r${rev} proposed`, s2: c.editing ? "hears your edit" : "closes on approve", dot: false };
      if (approved) return { st: "off", s: `r${rev} approved`, s2: c.seat?.live ? "window open" : "window closed", dot: false };
      return { st: "work", s: p.status === "changes" ? `redrawing r${rev}` : "drawing the plan", s2: "reads the payload, draws", dot: false };
    }
    if (n.kind === "lane") {
      const chain = n.steps.join(" → ") || "no step for this slot";
      if (!approved || !p) {
        const first = p?.steps.find((s) => s.id === n.steps[0]);
        return { st: "off", s: chain, s2: !first ? "" : first.depends_on.length ? `starts after ${first.depends_on.join(", ")}` : "starts on approval", dot: false };
      }
      const now = n.steps.find((s) => AT_WORK.includes(box(s)?.state ?? "")), next = n.steps.find((s) => ["waiting", "ready"].includes(box(s)?.state ?? "") && s !== now);
      if (now) { const st = box(now).state; return { st: st === "building" ? "work" : st === "in review" ? "review" : "stuck", s: `${now} · ${st === "stuck" ? "stuck" : st}`, s2: next ? `next ${next}` : "its last step", dot: false }; }
      if (next) return { st: "off", s: `next ${next}`, s2: box(next).word, dot: false };
      return { st: "done", s: chain, s2: "every step approved", dot: false };
    }
    if (n.kind === "reviewer") {
      const on = Object.keys(c.boxes).find((s) => box(s).state === "in review" && box(s).word === "reviewing"), line = Object.values(c.boxes).filter((b) => b.line).length;
      // A plan's checks, in words on its third line (gh#356): the inspector and each step list them.
      const k = p?.agents?.checks.length ?? 0, checks = k ? `+ ${k} check${k === 1 ? "" : "s"}` : "";
      const and = (t: string) => (checks ? (t ? `${t} · ${checks}` : `${checks}, see the step`) : t);
      if (approved && on) return { st: "review", s: `${on} · reviewing`, s2: and(line ? `${line} in line` : "none in line"), dot: false };
      return { st: "off", s: "shared, one step at a time", s2: and(approved ? (line ? `${line} in line` : "free") : ""), dot: false };
    }
    if (n.kind === "check") {
      const s0 = n.steps[0], where = n.at === "end" ? "at the end" : n.at === "before" ? `before ${s0}` : `after ${s0}`;
      const runs = n.at === "end" ? "runs once every step is approved" : n.at === "before" ? `runs before ${s0} starts` : `runs once ${s0} is approved`;
      if (c.fresh) return { st: "new", s: where, s2: runs, dot: false };
      if (approved && a?.state === "building") return { st: "work", s: `${where} · running`, s2: a.word, dot: false };
      if (approved && a?.state === "done") return { st: "done", s: `${where} · passed`, s2: "", dot: false };
      if (approved && a?.word.startsWith("failed")) return { st: "stuck", s: `${where} · failed`, s2: a.word.replace(/^failed: /, ""), dot: false };
      if (approved && a?.state === "ready") return { st: "ok", s: `${where} · starts now`, s2: runs, dot: false };
      const waits = p?.steps.filter((s) => s.depends_on.includes(s0)).map((s) => s.id) ?? [];
      return { st: "off", s: approved ? `${where} · waiting` : `${where}${n.at === undefined && waits.length ? ` · ${waits.join(", ")} wait${waits.length === 1 ? "s" : ""}` : ""}`, s2: runs, dot: false };
    }
    const prs = (p?.steps ?? []).filter((s) => box(s.id)?.state === "approved" && box(s.id)?.pr);
    return prs.length ? { st: "you", s: `${prs.length} PR${prs.length === 1 ? "" : "s"} to merge`, s2: prs.map((s) => `#${box(s.id).pr} (${s.id})`).join(" · "), dot: false }
      : { st: "you", s: "merge each PR", s2: "always your word", dot: false };
  })();
  // His seat's own word wins: stuck reads stuck, a question in its window puts the dot on it.
  if (c.seat?.live && c.seat.stuck) return { ...look, st: "stuck", s2: `stuck: ${c.seat.stuck}` };
  if (c.seat?.live && c.seat.state === "waiting" && n.kind !== "you") return { ...look, dot: true };
  return look;
}

/** The header's plan line, in the template's words: "plan r2 · proposed", "plan r3 · approved 14:02 · 1 building · 1 in review · 1 PR open". */
export function headLine(p: (LookPlan & Pick<Plan, "approved">) | null, boxes: Record<StepId, Box>): string {
  if (!p) return "No plan yet";
  if (p.status === "proposed") return `plan r${p.revision} · proposed`;
  if (p.status === "changes") return `plan r${p.revision} · being redrawn`;
  if (p.status !== "approved") return "the Planner is drawing";
  const bs = p.steps.map((s) => boxes[s.id]).filter(Boolean), n = (f: (b: Box) => boolean) => bs.filter(f).length;
  const parts = [[n((b) => b.state === "building"), "building"], [n((b) => b.state === "in review"), "in review"], [n((b) => b.state === "approved" && !!b.pr), "PR open"],
    [n((b) => b.state === "approved" && !b.pr), "approved"], [n((b) => b.state === "done"), "merged"], [n((b) => b.state === "stuck"), "stuck"]] as const;
  const said = parts.filter(([k]) => k).map(([k, w]) => `${k} ${w}${w === "PR open" && k > 1 ? "s" : ""}`.replace("PR opens", "PRs open"));
  return `plan r${p.revision} · approved${p.approved ? ` ${hm(p.approved.at)}` : ""} · ${said.length ? said.join(" · ") : "none started"}`;
}
