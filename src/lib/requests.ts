// A request from Lannon that travels the chain and comes back: "VP, where are we?" goes to
// the VP, which needs fresh director reports, which need fresh manager reports. Instead of
// the VP reading yesterday's files, Mission Control drives the request down to every live
// manager at once, waits for their reports, then asks each project manager (a ticket's epic,
// when Lannon has opened one; otherwise it's rolled up on the spot from its tickets' reports),
// then each director, then the VP, and hands Lannon the VP's answer. Every hop is logged, so the flow map draws the ask fanning out
// and the reports coming back up, and the request page shows where it stands.
//
// One file per request: ~/.ops/requests/<id>.json. The heartbeat advances them (see
// requests-beat.ts); the app reads them. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { listReports, readReport, type Level, type Report } from "./chain.ts";
import { OPS_HOME, logEvent, newId, now } from "./store.ts";
import { seatOf, type Msg } from "./inbox.ts";

export type Hop = {
  level: Level;
  scope: string; // ENTAPPS-99 · legal · all
  asked: string | null; // when it was told to report (null: no live window; rolled up instead)
  answered: string | null; // when a report newer than `asked` landed
  by: "agent" | "rollup" | null;
  headline: string | null;
};
export type Request = {
  id: string;
  ts: string;
  from: "you"; // only Lannon starts one
  to: Level; // the seat he asked: vp, a director, a project manager (by epic), or a manager
  scope: string; // all · legal · ENTAPPS-99
  question: string; // his words
  state: "fanning-out" | "gathering" | "answering" | "answered" | "timed-out";
  hops: Hop[]; // every seat the request reached, deepest first
  answer: { at: string; headline: string; needsLannon: string[]; blocked: { what: string; on: string }[] } | null;
  deadline: string; // when gathering gives up and rolls up what it has
  updated: string;
};

const DIR = () => path.join(OPS_HOME, "requests");
const file = (id: string) => path.join(DIR(), `${id}.json`);
const GATHER_MS = 6 * 60_000; // each level gets this long before the beat rolls up what's missing

export function readRequest(id: string): Request | null {
  try { return JSON.parse(fs.readFileSync(file(id), "utf8")) as Request; } catch { return null; }
}
export function saveRequest(r: Request) {
  fs.mkdirSync(DIR(), { recursive: true });
  r.updated = now();
  writeJson(file(r.id), r);
}
export function listRequests(): Request[] {
  if (!fs.existsSync(DIR())) return [];
  return fs.readdirSync(DIR()).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DIR(), f), "utf8")) as Request).sort((a, b) => b.ts.localeCompare(a.ts));
}
export const openRequests = () => listRequests().filter((r) => r.state !== "answered" && r.state !== "timed-out");

/** The seats a request has to reach, deepest first: the managers under the asked seat, its directors, then the seat itself. */
export function hopsFor(to: Level, scope: string, deptKeys: (dept: string) => string[], depts: string[], epicOf: (key: string) => string | null = () => null): Hop[] {
  const hop = (level: Level, s: string): Hop => ({ level, scope: s, asked: null, answered: null, by: null, headline: null });
  if (to === "manager") return [hop("manager", scope)];
  // A project manager's question goes to its own tickets' managers, then to it.
  if (to === "pm") return [...depts.flatMap((d) => deptKeys(d).filter((k) => epicOf(k) === scope).map((k) => hop("manager", k))), hop("pm", scope)];
  const ds = to === "vp" ? depts : [scope];
  const keys = ds.flatMap((d) => deptKeys(d));
  const mgrs = keys.map((k) => hop("manager", k));
  const pms = [...new Set(keys.map(epicOf).filter((e): e is string => !!e))].map((e) => hop("pm", e));
  const dirs = ds.map((d) => hop("director", d));
  return [...mgrs, ...pms, ...dirs, ...(to === "vp" ? [hop("vp", "all")] : [])];
}

/** Start a request: Lannon's question, the seat it's for, and every hop it will take. */
export function startRequest(to: Level, scope: string, question: string, deptKeys: (dept: string) => string[], depts: string[], epicOf?: (key: string) => string | null): Request {
  const t = now();
  const r: Request = { id: newId("rq_"), ts: t, from: "you", to, scope, question: question.trim(), state: "fanning-out", hops: hopsFor(to, scope, deptKeys, depts, epicOf), answer: null, deadline: new Date(Date.parse(t) + GATHER_MS * 3).toISOString(), updated: t };
  saveRequest(r);
  logEvent({ ts: t, type: "request.start", data: { id: r.id, to, scope, question: r.question, hops: r.hops.length } });
  return r;
}

export type RequestIO = {
  window: (level: Level, scope: string) => string | null;
  tell: (surface: string, text: string, msg?: Msg) => boolean; // with a Msg, to the seat's inbox (inbox.ts)
  ops: string; // the ops binary, for the command in the message
  at?: string;
};

/** The message a seat gets when a request reaches it: who's asking, and what to do. */
export function askText(r: Request, h: Hop, io: RequestIO): string {
  const cmd = h.level === "vp" ? `${io.ops} report vp all --json '<report>'` : `${io.ops} report ${h.level === "manager" ? "task-lead" : h.level} ${h.scope} --json '<report>'`;
  const who = r.to === "vp" ? "the VP" : r.to === "director" ? `the ${r.scope} director` : r.to === "pm" ? `the ${r.scope} project manager` : "you";
  const why = h.level === r.to ? `Lannon asked ${who === "you" ? "you" : "you"} directly: "${r.question}".` : `Lannon asked ${who}: "${r.question}", and it needs your fresh report to answer him.`;
  const refresh = h.level === "manager" ? `${io.ops} brief ${h.scope}` : h.level === "vp" ? `${io.ops} chain vp` : `${io.ops} chain ${h.level} ${h.scope}`;
  const then = h.level === r.to ? ` Then answer him in the chat, in his words' terms: what he asked, first; a line per department or ticket; what needs him today.` : " No reply needed in the chat.";
  return `[From Mission Control · request ${r.id} · not Lannon] ${why} Refresh first (${refresh}), then write your report now: ${cmd}.${then}`;
}

/**
 * Advance every open request one step. Bottom-up: a level is asked when every level below
 * it has answered (or the clock ran out and the beat rolled it up). A seat with no live
 * window is rolled up by the chain's own roll-up, so a request never waits on an empty seat.
 */
export function beatRequests(io: RequestIO, rollup: (level: Exclude<Level, "manager">, scope: string) => Report | null): { id: string; asked: string[]; answered: string[]; done: boolean }[] {
  const at = io.at ?? now();
  const out: { id: string; asked: string[]; answered: string[]; done: boolean }[] = [];
  for (const r of openRequests()) {
    const asked: string[] = [], answered: string[] = [];
    // 1. Mark answered: a report newer than the ask, at any level.
    for (const h of r.hops) {
      if (h.answered || !h.asked) continue;
      const rep = h.level === "vp" ? readReport("vp", "all") : readReport(h.level, h.scope);
      if (rep && rep.at > h.asked) { h.answered = rep.at; h.by = rep.by; h.headline = rep.headline; answered.push(`${h.level} ${h.scope}`); logEvent({ ts: at, type: "request.answer", data: { id: r.id, level: h.level, scope: h.scope, by: rep.by } }); }
    }
    // 2. Ask the next level whose level below is complete.
    const levels: Level[] = ["manager", "pm", "director", "vp"];
    for (const level of levels) {
      const mine = r.hops.filter((h) => h.level === level);
      if (!mine.length || mine.every((h) => h.asked)) continue; // nothing left to ask here: look higher
      const below = r.hops.filter((h) => levels.indexOf(h.level) < levels.indexOf(level));
      const belowDone = below.every((h) => h.answered);
      const belowLate = below.length > 0 && below.some((h) => h.asked && !h.answered) && Date.parse(at) - Math.min(...below.filter((h) => h.asked).map((h) => Date.parse(h.asked!))) > GATHER_MS;
      if (!belowDone && !belowLate) break; // still gathering under this level
      // Late: roll up whatever's missing below, so this level can go.
      if (!belowDone) for (const h of below) if (!h.answered) { const rep = h.level === "manager" ? readReport("manager", h.scope) : rollup(h.level as Exclude<Level, "manager">, h.scope); h.answered = at; h.by = "rollup"; h.headline = rep?.headline ?? "No report"; }
      let askedHere = 0;
      for (const h of mine) {
        if (h.asked) continue;
        const win = io.window(h.level, h.scope);
        if (win && io.tell(win, askText(r, h, io), { kind: "request", key: `request:${r.id}:${h.level}:${h.scope}`, seat: seatOf({ role: h.level, key: h.scope, scope: h.scope }) })) { h.asked = at; askedHere++; asked.push(`${h.level} ${h.scope}`); logEvent({ ts: at, type: "request.ask", data: { id: r.id, level: h.level, scope: h.scope } }); }
        else {
          // No window: the chain's roll-up stands in, at once.
          const rep = h.level === "manager" ? readReport("manager", h.scope) : rollup(h.level as Exclude<Level, "manager">, h.scope);
          h.asked = at; h.answered = at; h.by = "rollup"; h.headline = rep?.headline ?? "No task lead and no report";
          logEvent({ ts: at, type: "request.answer", data: { id: r.id, level: h.level, scope: h.scope, by: "rollup" } });
        }
      }
      // One level per beat, unless nobody at this level could be asked (every hop rolled up):
      // then the next level goes now. The project manager level is usually that: most epics
      // have no project manager open, and a request shouldn't wait a beat for an empty slot.
      if (askedHere) break;
    }
    // 3. State.
    const top = r.hops.filter((h) => h.level === r.to);
    const all = r.hops.every((h) => h.answered);
    if (all && top.every((h) => h.answered)) {
      const rep = r.to === "vp" ? readReport("vp", "all") : readReport(r.to, r.scope);
      r.state = "answered";
      r.answer = rep ? { at: rep.at, headline: rep.headline, needsLannon: rep.needsLannon, blocked: rep.blocked } : { at, headline: "No report came back.", needsLannon: [], blocked: [] };
      logEvent({ ts: at, type: "request.done", data: { id: r.id, by: rep?.by ?? null } });
    } else if (at > r.deadline) {
      r.state = "timed-out";
      const rep = r.to === "vp" ? readReport("vp", "all") : readReport(r.to, r.scope);
      r.answer = rep ? { at: rep.at, headline: `(last report, the request timed out) ${rep.headline}`, needsLannon: rep.needsLannon, blocked: rep.blocked } : null;
    } else r.state = r.hops.some((h) => h.level === r.to && h.asked) ? "answering" : r.hops.some((h) => h.asked) ? "gathering" : "fanning-out";
    saveRequest(r);
    out.push({ id: r.id, asked, answered, done: r.state === "answered" || r.state === "timed-out" });
  }
  return out;
}

export { listReports };
