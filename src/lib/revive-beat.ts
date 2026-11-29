// The woken-seat check on the heartbeat (revive.ts has the rules): every live seat's pane and
// transcript read once a beat, and what the rules say done for real. A carry-on is typed with a
// receipt (deliver), a ping goes to the bell, and each try is a line on the seat's ticket (and
// on its loop item, for a Builder or Reviewer, so the task lead hears). A Claude that needs a new
// process is restarted in its own tmux window, and a hung one gets Escape (gh#199). Server only.
import path from "node:path";
import { transcriptLife } from "./agents-live.ts";
import { sleepSync } from "./atomic.ts";
import { approved, current } from "./build-loop.ts";
import { log, readCrew, saveCrew } from "./crew.ts";
import { deptOfProject } from "./departments.ts";
import { findTranscript } from "./harvest.ts";
import { ringNow, seatAt, unread } from "./inbox.ts";
import { readLife, updateLife } from "./life.ts";
import { addPing } from "./pings.ts";
import { addChange } from "./repo.ts";
import { SEAT_DENY } from "./loop-cli.ts";
import { CARRY_ON, RING_TEXT, SIGNED_OUT, restartClaude, resumeLine, reviveAll, type Seat } from "./revive.ts";
import { getTicket, listProjects, listTickets, now, saveTicket } from "./store.ts";
import { interruptPane, isPaneSurface, promptLine, screenOf, tmuxNameOf, typeIntoPane } from "./surface.ts";
import { paneCommand, pasteText, sendBytes } from "./tmux.ts";
import { deliver, went } from "./undelivered.ts";
import { seatOf as windowSeat } from "./windows.ts";
import type { Segment, Ticket } from "./types.ts";

type Where = { t: Ticket; g: Segment } | null;

const SHELL = /^-?(zsh|bash|fish|sh|dash|ksh|tcsh)$/;

/** The line that brings a seat's conversation back in its window, as ops launched it: the env its
 *  SessionStart hook binds by (ops.ts launchEnv), and a loop seat's denies (as ops resume gives them). */
export function resumeOf(w: { t: Ticket; g: Segment }): string {
  const g = w.g;
  const env = { OPS_BIN: path.join(import.meta.dirname, "../../bin/ops"), OPS_LAUNCH_TICKET: w.t.id, OPS_LAUNCH_JIRA: g.jira_key ?? "", OPS_LAUNCH_SUB: g.jira_subtask ?? "", OPS_ROLE: g.role ?? "", OPS_CHAIN_SCOPE: g.chain_scope ?? "", OPS_WORKER: g.worker_id ?? "", OPS_SEAT: g.seat_id ?? "", OPS_RESUMED_FROM: "" };
  return resumeLine({ cwd: g.cwd, session: g.session_id!, env, deny: g.seat_id || g.worker_id ? SEAT_DENY : null });
}

/** Every open window with a live seat in it (its newest open segment), plus woken windows not bound yet. */
function liveSeats(open: Set<string>): { seat: Seat; at: Where }[] {
  const by = new Map<string, { t: Ticket; g: Segment }>();
  for (const t of listTickets()) for (const g of t.segments) {
    if (g.ended_at !== null || !isPaneSurface(g.surface_id) || !open.has(g.surface_id)) continue;
    const prev = by.get(g.surface_id);
    if (!prev || g.started_at > prev.g.started_at) by.set(g.surface_id, { t, g });
  }
  const out: { seat: Seat; at: Where }[] = [];
  for (const [surface, { t, g }] of by) {
    const ref = g.session_ref ?? (g.session_id ? findTranscript(g.session_id) : null);
    const from = t.segments.filter((x) => x.session_id && x.session_id === g.session_id).map((x) => x.started_at).sort()[0] ?? g.started_at;
    const tx = ref ? transcriptLife(ref, from) : null;
    // A loop seat whose item waits on Lannon (a question, an approval) is his turn, whatever its last words.
    if (tx && g.seat_id && g.jira_key) { const cur = readCrew(g.jira_key).loop; const i = cur ? current(cur) : undefined; if (i && (i.question || approved(i))) tx.waitingOnLannon = true; }
    const loop = g.seat_id?.match(/^seat:([^:]+):(builder|reviewer)$/);
    const name = loop ? `${loop[1]} ${loop[2] === "builder" ? "Builder" : "Reviewer"}` : windowSeat(t, g, () => null).title;
    // A session Claude keeps no transcript for: whether it answered a wake can't be told, so only its screen is judged.
    out.push({ seat: { surface, name, screen: screenOf(surface, 40), tx, ...(g.no_transcript ? { blind: true } : {}) }, at: { t, g } });
  }
  for (const [surface, l] of Object.entries(readLife().seats)) {
    if (by.has(surface) || !l.awaitingLife || !open.has(surface)) continue;
    out.push({ seat: { surface, name: l.awaitingLife.name ?? surface, screen: screenOf(surface, 40), tx: null }, at: null });
  }
  return out;
}

const keyOf = (w: Where) => w?.g.jira_key ?? w?.t.aliases[0] ?? w?.t.id ?? "Mission Control";
const deptOf = (w: Where) => {
  const name = w?.t.project_id ? listProjects().find((p) => p.id === w.t.project_id)?.name : null;
  return deptOfProject(name)?.id ?? null;
};

/** A line where the seat's work is kept: its ticket's changelog, and its loop item when it's a loop seat. */
function note(w: Where, text: string) {
  if (!w) { console.log(`[revive] ${text}`); return; }
  const t = getTicket(w.t.id);
  if (t) { addChange(t, { ts: now(), kind: "seat", text, segment_id: w.g.id }); saveTicket(t); }
  const key = w.g.jira_key;
  if (!key || !w.g.seat_id) return;
  const c = readCrew(key);
  const cur = c.loop ? current(c.loop) : undefined;
  log(c, text, null, cur?.key);
  saveCrew(c, { fileWins: true });
}

/** The heartbeat's step: every live seat checked, the file saved. Returns one line per thing done.
 *  The slow part (typing, pings) runs off the file's lock; then, locked, a wake marked meanwhile by
 *  `ops` (an awaitingLife newer than this beat) is kept over the beat's word on that window. */
export function reviveBeat(open: Set<string>, at = now(), woke: string | null = null): string[] {
  const seats = liveSeats(open);
  const where = new Map(seats.map((s) => [s.seat.surface, s.at]));
  const say = (s: Seat, text: string) => went(deliver(typeIntoPane, s.surface, text, { seat: s.name, via: "the heartbeat" }));
  const r = reviveAll(readLife(), seats.map((s) => s.seat), {
    type: say,
    // Its doorbell when it has something unread (stamped as rung, so the beat's doorbells below don't ring it twice), else a plain check.
    ring: (s) => { const seat = seatAt(s.surface); return seat && unread(seat).length ? ringNow(seat, s.surface, typeIntoPane, { seat: s.name, via: "the heartbeat" }, at) : say(s, RING_TEXT); },
    ping: (s, title, body) => { const w = where.get(s.surface) ?? null; addPing({ kind: "stuck", key: keyOf(w), dept: deptOf(w), subtask: w?.g.jira_subtask, title, body: body.slice(0, 900), ...(w ? { conversation: { ticketId: w.t.id, segmentId: w.g.id } } : {}) }); },
    signedOut: (list, text) => {
      const w = where.get(list[0].surface) ?? null;
      // One line however many seats (reviveAll sends it once a sign-out); it opens the first seat's ticket.
      addPing({ kind: "stuck", key: keyOf(w), dept: deptOf(w), subtask: "signed-out", title: SIGNED_OUT, body: `${list.length === 1 ? "One seat is" : `${list.length} seats are`} at a sign-in screen after a carry-on: ${list.map((s) => s.name).join(", ")}. One shows:\n${text}`.slice(0, 900) });
    },
    restart: (s) => {
      const w = where.get(s.surface) ?? null, name = tmuxNameOf(s.surface);
      if (!w || !name) return { ok: false, why: "it isn't a tmux seat Mission Control started" };
      if (!w.g.session_id) return { ok: false, why: "its conversation has no id to resume" };
      return restartClaude({
        keys: (b) => sendBytes(name, b),
        run: (line) => pasteText(name, line) && sendBytes(name, "\r"),
        atShell: () => { const c = paneCommand(name); return c === null ? null : SHELL.test(c); },
        screen: () => screenOf(s.surface, 40),
        type: (text) => say(s, text),
        wait: sleepSync,
      }, resumeOf(w));
    },
    unstick: (s) => {
      if (interruptPane(s.surface) !== "sent") return false;
      for (let i = 0; i < 10 && promptLine(screenOf(s.surface, 30)) !== ""; i++) sleepSync(500); // Claude's box back after the interrupt
      return say(s, CARRY_ON);
    },
    note: (s, text) => note(where.get(s.surface) ?? null, text),
  }, at, woke);
  updateLife((f) => {
    const seats = { ...r.file.seats };
    for (const [surface, l] of Object.entries(f.seats)) if (l.awaitingLife && l.awaitingLife.at > at) seats[surface] = { ...seats[surface], awaitingLife: l.awaitingLife };
    f.seats = seats;
    if (r.file.signedOut) f.signedOut = r.file.signedOut; else delete f.signedOut;
  });
  return r.done;
}
