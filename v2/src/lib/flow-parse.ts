// How a line of the org's paperwork becomes one message on the flow map: who sent it, who
// it went to, and whether it travelled down the chain (an ask, a hand-off) or up it (a
// report, an answer, work finished). Pure and client-safe; flow.ts feeds it the crew logs
// and the leads' transcripts. A line that isn't a message between two seats returns null.

export type Dir = "down" | "up";
export type Kind = "ask" | "answer" | "order" | "handoff" | "done" | "review" | "report" | "read" | "nudge" | "action";
export type Parsed = { from: string; to: string; dir: Dir; kind: Kind; text: string };

/** Seat ids on the map. */
import { DEPARTMENTS, slug } from "../../../src/lib/departments.ts";
import { northHeld, type Plan, type PlanCrew, type PlanRun } from "../../../src/lib/plan.ts";
export const YOU = "you", VP = "vp";
export const dirId = (dept: string) => `dir:${dept}`;
export const mgrId = (key: string) => `mgr:${key}`;
/** A project under a director: `proj:<EPIC-KEY>` for a Jira epic, `proj:none:<dept>` for a
 *  department's "No project". An epic's id is its key alone, the way `mgr:<KEY>` is a
 *  ticket's, so a project manager agent can take that seat later (a segment with
 *  role "project" and jira_key = the epic) with no change to the tree. */
export const projId = (dept: string, epic: string | null) => (epic ? `proj:${epic}` : `proj:none:${dept}`);
export const agentId = (workerId: string) => `agent:${workerId}`;
/** A planned ticket's or issue's Planner or step seat (gh#174, gh#191): seat:ENTAPPS-221:planner, seat:gh#191:S2:builder. */
/** The run a plan's pictures draw from, out of its crew record: each started step's loop, what's stuck, and the one Reviewer. */
export const planRunOf = (c: PlanCrew | undefined): PlanRun => ({ steps: c?.steps ?? {}, stuck: c?.stuck, ...(c?.north?.waits.length ? { north: northHeld(c) } : {}), ...(c?.checks ? { checks: c.checks } : {}), ...(c?.desk ? { desk: { on: c.desk.on, line: c.desk.line } } : {}) });
/** What a Planner's leaf says it's doing, a Jira ticket's or an issue's (gh#220). */
export const plannerTask = (p: Pick<Plan, "status" | "revision">, asking: boolean) => p.status === "proposed" ? `r${p.revision} proposed · waits on you` : p.status === "changes" ? `redrawing after your change to r${p.revision}` : asking ? "asking you" : p.revision ? `redrawing r${p.revision + 1}` : "reading and drawing";
export const PLAN_SEAT = /^seat:[^:]+:(planner|S[1-9]\d*:(builder|reviewer)|C[1-9]\d*:check)$/; // a check's seat too (gh#193 193-6)
/** The seat a Mission Control segment sits in: the VP, a director (by department), a project
 *  manager (its epic's project seat, so the project lights up as that agent), a manager (its
 *  ticket) or an agent. Null for Lannon's own sessions, which are labelled elsewhere. */
export function chainSeatOf(g: { role?: string; chain_scope?: string; worker_id?: string }, key: string | null): string | null {
  if (g.role === "vp") return VP;
  if (g.role === "director" && g.chain_scope) return dirId(g.chain_scope);
  if (g.role === "pm" && g.chain_scope) return projId("", g.chain_scope);
  if (g.role === "manager" && key) return mgrId(key);
  if (g.worker_id) return agentId(g.worker_id);
  return null;
}
/** A build-loop seat: the Builder or Reviewer of a ticket (build-loop.ts's seatId). */
export const seatId = (key: string, role: "builder" | "reviewer") => `seat:${key}:${role}`;

/**
 * A line the build loop wrote (loop-cli.ts), as a message between the task lead and one of
 * its two seats, or between the seats. The sender is the seat id, so the map draws it along
 * the ring between the two chips, never as a card. Null for a line that isn't a message.
 */
export function parseLoopLine(key: string, text: string): Parsed | null {
  const mgr = mgrId(key), b = seatId(key, "builder"), r = seatId(key, "reviewer");
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^(?:Lannon|The task lead, on Lannon's word \("[^"]*"\),) handed (\S+) to the builder/))) return { from: mgr, to: b, dir: "down", kind: "handoff", text: `Hand ${m[1]} to the Builder` };
  if ((m = text.match(/^The builder finished (\S+?):\s*([\s\S]*)/))) return { from: b, to: r, dir: "down", kind: "done", text: `Finished ${m[1]}: ${m[2].split(" · ")[0].slice(0, 160)}` };
  if ((m = text.match(/^The builder closed (\S+?):\s*([\s\S]*)/))) return { from: b, to: mgr, dir: "up", kind: "done", text: `${m[1]} closed: ${m[2].slice(0, 160)}` };
  if ((m = text.match(/^The reviewer sent (\S+) back \(round (\d+)\):\s*([\s\S]*)/))) return { from: r, to: b, dir: "up", kind: "review", text: `Sent ${m[1]} back (round ${m[2]}): ${m[3].slice(0, 160)}` };
  if ((m = text.match(/^The reviewer approved (\S+?):\s*([\s\S]*)/))) return { from: r, to: mgr, dir: "up", kind: "review", text: `Approved ${m[1]}: ${m[2].slice(0, 160)}` };
  if ((m = text.match(/^The builder needs Lannon on (\S+?):\s*"?([\s\S]*?)"?$/))) return { from: b, to: mgr, dir: "up", kind: "ask", text: `Needs you on ${m[1]}: ${m[2].slice(0, 160)}` };
  if ((m = text.match(/^Lannon told the (builder|reviewer):\s*"?([\s\S]*?)"?$/))) return { from: YOU, to: seatId(key, m[1] as "builder" | "reviewer"), dir: "down", kind: "order", text: m[2].slice(0, 160) };
  if ((m = text.match(/^(?:Lannon|The task lead, on Lannon's word \("[^"]*"\),) opened PR #(\d+) for (\S+)/))) return { from: mgr, to: YOU, dir: "up", kind: "action", text: `Opened PR #${m[1]} for ${m[2]}` };
  if ((m = text.match(/^GitHub reports PR #(\d+) for (\S+) merged/))) return { from: mgr, to: YOU, dir: "up", kind: "action", text: `PR #${m[1]} for ${m[2]} merged` };
  return null;
}



/** A pasted message comes wrapped in <pasted_content> tags; what matters is inside. */
export function unwrap(text: string): string {
  return text.replace(/<pasted_content[^>]*>([\s\S]*?)<\/pasted_content>/g, "$1").trim();
}

/** One line of a ticket's crew log. Agents are found by name ("Agent 3"), unique per crew. */
export function parseCrewLine(key: string, text: string, workerByName: (name: string) => string | undefined): Parsed | null {
  const mgr = mgrId(key);
  const a = (name: string) => { const id = workerByName(name); return id ? agentId(id) : null; };
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^The (?:manager|task lead) handed (\S+) to (Agent \d+)/))) { const to = a(m[2]); return to ? { from: mgr, to, dir: "down", kind: "handoff", text: `Hand ${m[1]} to ${m[2]}` } : null; }
  if ((m = text.match(/^The (?:manager|task lead) assigned (Agent \d+) to review (Agent \d+)'s work on (\S+?)\.?$/))) { const to = a(m[1]); return to ? { from: mgr, to, dir: "down", kind: "handoff", text: `Review ${m[2]}'s work on ${m[3]}` } : null; }
  if ((m = text.match(/^(Agent \d+) (finished|closed) (\S+?):\s*([\s\S]*)/))) { const from = a(m[1]); return from ? { from, to: mgr, dir: "up", kind: "done", text: m[2] === "closed" ? `${m[3]} was already done. ${m[4]}` : `Finished ${m[3]}: ${m[4]}` } : null; }
  if ((m = text.match(/^(Agent \d+) resubmitted (\S+?);/))) { const from = a(m[1]); return from ? { from, to: mgr, dir: "up", kind: "done", text: `Resubmitted ${m[2]} after review` } : null; }
  if ((m = text.match(/^(Agent \d+) (approved|sent) (Agent \d+)'s work( back)?:\s*([\s\S]*)/))) { const from = a(m[1]); return from ? { from, to: mgr, dir: "up", kind: "review", text: `${m[2] === "approved" ? "Approved" : "Sent back"} ${m[3]}'s work: ${m[5]}` } : null; }
  if ((m = text.match(/^(Agent \d+) needs you:\s*([\s\S]*)/))) { const from = a(m[1]); return from ? { from, to: mgr, dir: "up", kind: "ask", text: `Needs you: ${m[2]}` } : null; }
  if ((m = text.match(/^Lannon told (Agent \d+):\s*([\s\S]*)/))) { const to = a(m[1]); return to ? { from: YOU, to, dir: "down", kind: "order", text: m[2] } : null; }
  if ((m = text.match(/^(?:Manager|Task lead)'s verdict on (\S+?):\s*([\s\S]*)/))) return { from: mgr, to: YOU, dir: "up", kind: "review", text: `Verdict on ${m[1]}: ${m[2]}` };
  if (/^The (?:manager|task lead)(, on Lannon's word.*?,)? opened PR/.test(text) || /^The (?:manager|task lead) moved \S+ from .+ in Jira/.test(text)) return { from: mgr, to: YOU, dir: "up", kind: "action", text: text.replace(/^The (?:manager|task lead),? ?/, "").replace(/^on Lannon's word \(".*?"\),? ?/, "") };
  return null;
}

/**
 * One turn typed into a lead's window (the VP, a director, a manager). Lannon's own words
 * are an ask from you; "From the <dept> director" or "From the VP" is an order from above;
 * Mission Control's report cadence is a nudge from the seat above. Everything else that
 * lands in the window (crew updates, briefs, images, tool chatter) is not a message here.
 */
export function parseLeadTurn(self: string, parent: string, raw: string): Parsed | null {
  const text = unwrap(raw);
  if (!text) return null;
  let m: RegExpMatchArray | null;
  // A request Lannon started from the app, travelling the chain: drawn from him, through
  // the seat above, so the map shows it fanning out.
  if (text.startsWith("[From Mission Control · request rq_")) {
    const q = text.match(/asked (?:you|the [^:]+?)(?: directly)?: "([^"]*)"/)?.[1] ?? "status";
    return { from: parent, to: self, dir: "down", kind: "ask", text: `Your fresh report, for Lannon's question: "${q}"` };
  }
  if (text.startsWith("[From Mission Control · the reporting chain")) {
    const why = text.match(/report is due \(([^)]*)\)/)?.[1];
    return { from: parent, to: self, dir: "down", kind: "nudge", text: `Report due${why ? `: ${why}` : ""}` };
  }
  if ((m = text.match(/^From the ([A-Z][A-Za-z&. ]{0,28}?) director[.,:]?\s*([\s\S]*)/))) {
    return { from: dirId(DEPARTMENTS.find((d) => d.name.toLowerCase() === m![1].toLowerCase())?.id ?? slug(m[1])), to: self, dir: "down", kind: "order", text: m[2] };
  }
  if ((m = text.match(/^From the VP[.,:]?\s*([\s\S]*)/))) return { from: VP, to: self, dir: "down", kind: "order", text: m[1] };
  if ((m = text.match(/^From the ([A-Z][A-Z0-9]+-\d+) project manager[.,:]?\s*([\s\S]*)/))) return { from: projId("", m[1]), to: self, dir: "down", kind: "order", text: m[2] };
  if ((m = text.match(/^\[From (ENTAPPS-\d+-[A-Z]+) · Lannon's session[^\]]*\]\s*([\s\S]*)/))) {
    return { from: `sesslabel:${m[1]}`, to: self, dir: "up", kind: "report", text: m[2] };
  }
  if (/^(\[|<|Crew update|Session update|Loop update|Base directory|You're |You are |Mission Control |Your instructions changed|Caveat:)/.test(text)) return null;
  return { from: YOU, to: self, dir: "down", kind: "ask", text };
}

/** A lead running one of the chain's read commands: the reports it gathered, from below. */
export function parseLeadRead(command: string): { level: "vp" } | { level: "director"; dept: string } | { level: "pm"; epic: string } | { level: "brief"; key: string } | null {
  let m: RegExpMatchArray | null;
  if (/\bops\b["']?\s+chain\s+vp\b/.test(command)) return { level: "vp" };
  if ((m = command.match(/\bops\b["']?\s+chain\s+director\s+([a-z-]+)/))) return { level: "director", dept: m[1] };
  if ((m = command.match(/\bops\b["']?\s+chain\s+pm\s+([A-Z][A-Z0-9]+-\d+)/))) return { level: "pm", epic: m[1] };
  if ((m = command.match(/\bops\b["']?\s+brief\s+(ENTAPPS-\d+)\b/))) return { level: "brief", key: m[1] };
  return null;
}

/** A Gantt row's Plan to verify (gh#207): joined through its seat, the task lead that carries it. */
export const rowVerify = <V>(row: { seat: string | null }, seats: Map<string, { verify?: V }>): V | null => (row.seat ? seats.get(row.seat)?.verify ?? null : null);
