// Whether a seat came alive after Mission Control woke it (gh#114, Trailboss TP-85). A wake or
// a doorbell only checks the input box emptied; a seat that hit an API error or a login screen
// then sat until the 90-minute nudge. Each one records awaitingLife here, and the next beat
// (revive.ts) looks for the seat's first turn after it. What the beat did about a seat that
// can't reach the model (its carry-on tries, its ping) is kept here too, one entry per window.
//
//   ~/.ops/revive.json   { seats: { <surface>: Life }, signedOut?: … }
//
// Written by the heartbeat and by `ops` (a wake, a doorbell), each under the file's lock. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, now } from "./store.ts";

/** api: a carry-on may fix it (a dropped connection, overload, a rate limit, a 5xx, a timeout); fatal: it can't (budget, policy, a bad request);
 *  restart: a new Claude process can (it couldn't read its managed policy settings, gh#199). */
export type TroubleKind = "api" | "fatal" | "login" | "restart";
export type Life = {
  /** A wake or doorbell went in at `at`; cleared by the seat's next turn. `rang`: when it was rung once more. */
  awaitingLife?: { at: string; surface: string; rang?: string; name?: string };
  /** Lannon was told it never answered: no second ping until it takes a turn. */
  dead?: string;
  /** The seat's last turn ended on an API error or a sign-in screen: since when, each carry-on typed,
   *  the ping when they didn't take, and `woke`, the ping for a seat woken straight into it. */
  trouble?: { kind: TroubleKind; text: string; since: string; tries: string[]; pinged?: string; woke?: string; restarted?: string };
  /** When its Claude was last restarted in its window (gh#199): at most once an hour. */
  restarted?: string;
  /** A spinner with nothing new in its transcript (gh#199): when Escape and a carry-on went in, the
   *  last write it was stuck after, and the ping for a second hang within the hour. */
  hang?: { at: string; stall: string; pinged?: string };
  /** Its last turn ended on an API error, but its screen said not to act (gh#297): why, logged once a reason, so a miss can be read later. */
  held?: { why: string; at: string };
};
/** signedOut: the one Needs you line for every seat at a sign-in screen at once (Claude's login is the machine's, not a seat's). */
export type LifeFile = { seats: Record<string, Life>; signedOut?: { since: string; pinged?: string } };

const FILE = () => path.join(OPS_HOME, "revive.json");

export function readLife(): LifeFile {
  try { const f = JSON.parse(fs.readFileSync(FILE(), "utf8")) as LifeFile; return { ...f, seats: f.seats ?? {} }; } catch { return { seats: {} }; }
}

/** Change the file under its lock: read again, apply, save. */
export function updateLife(fn: (f: LifeFile) => void) {
  fs.mkdirSync(OPS_HOME, { recursive: true });
  withLock(FILE(), () => { const f = readLife(); fn(f); writeJson(FILE(), f); });
}

/** A wake or a doorbell just went into this window: the next beat checks the seat answered. An
 *  earlier one still unanswered stands (a doorbell rung again mustn't restart the count); a seat
 *  already in trouble is the beat's own (its carry-ons), and one Lannon was told is dead isn't
 *  waited on again until it takes a turn. Never throws: a wake is never refused for this. */
export function expectLife(surface: string, at = now(), name?: string) {
  try { updateLife((f) => { const l = (f.seats[surface] ??= {}); if (!l.awaitingLife && !l.dead && !l.trouble) l.awaitingLife = { at, surface, ...(name ? { name } : {}) }; }); }
  catch (e) { console.error(`[revive] couldn't mark ${surface} as woken: ${e instanceof Error ? e.message : String(e)}`); }
}
