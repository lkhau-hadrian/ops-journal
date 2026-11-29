// A seat that can't reach the model says so at once (gh#114, Trailboss TP-85; G76, G93). Two
// Builders sat dead for 13 hours on 24 Nov, one on "API Error: Connection lost mid-response",
// one on "Please run /login · API Error: 403 Forbidden", and both carried on the moment they
// were typed "carry on" next morning. Every beat reads each live seat's pane and transcript:
//
//   woken, no turn since   a wake or doorbell went in (life.ts awaitingLife) and the seat hasn't
//                          answered: rung once more, and a second miss pings Lannon.
//   API error              its last turn ended on one, at an idle prompt: a carry-on is typed at
//                          once and again 10 minutes later, each logged; still failing, one ping.
//   one a carry-on can't   a budget (402), the usage policy or safeguards, a bad request (400) or a
//   fix                    prompt too long: one ping at once, nothing typed.
//   signed out             one carry-on first (last night's 403 cleared by morning); still there,
//                          one Needs you line for every signed-out seat together.
//   woken into either      Lannon hears in the same beat; the carry-ons still go in.
//
// And from gh#199, the three the 28 Nov night missed (the laptop slept, three Builders stalled):
//
//   one a new Claude can   it can't read its managed policy settings (#193): one carry-on; still
//   fix                    failing, its Claude restarted in its own window (claude --resume, the
//                          same flags) and the carry-on typed, at most once an hour; still failing,
//                          one ping.
//   stuck thinking         a spinner with nothing new in its transcript for 45 minutes (#191 sat
//                          at "Mustering…" ten hours): Escape and the carry-on; a second hang within
//                          the hour, one ping. A tool still running (tests, a build) never counts.
//   after sleep            the first look after the machine wakes judges every seat then: a
//                          spinner with nothing written since before the sleep is stuck now.
//
// Never while the seat is working, at a dialog, or has ended its turn on a question for Lannon; on
// an API error it says why it held back, once a reason (gh#297), so a miss can be read in the log.
// Pure: the step (lifeStep) and the beat over every seat (reviveAll) take the panes and the
// transcripts as read, and do everything through ReviveIo; revive-beat.ts wires the real ones.
import type { Life, LifeFile, TroubleKind } from "./life.ts";
import { promptLine, promptOn } from "./surface.ts";

/** Typed into a seat whose last turn ended on an API error (the issue's words). */
export const CARRY_ON = "Picking up after a dropped connection. Carry on exactly where you stopped.";
export const RETRY_MIN = 10, MAX_TRIES = 2;
/** A spinner this long with nothing written is hung; a Claude restarts at most once an hour; a clock jump this long is a sleep. */
export const HUNG_MIN = 45, HOUR_MIN = 60, SLEPT_MIN = 15;
/** A wake younger than this isn't judged yet: the beat may run seconds after it. */
export const GRACE_MIN = 3;
export const SIGNED_OUT = "Claude is signed out; run /login in any window";
/** Rung once more into a woken seat that hasn't answered, when it has nothing unread to be rung for. */
export const RING_TEXT = "[Mission Control · not Lannon] Checking you're there: you were woken and haven't answered. Carry on with what you were last given.";

/** The seat's transcript, as agents-live reads it: its newest real turn, and its last word. wroteAt
 *  and toolOpen (gh#199) judge a hang, so a transcript read without them is never judged hung. */
export type TxLife = { lastLive: string | null; lastAt: string | null; wroteAt?: string | null; toolOpen?: boolean; apiError: string | null; waitingOnLannon: boolean };

export type LifeAct =
  | { act: "carry-on"; try: number; kind: TroubleKind }
  | { act: "ring" }
  | { act: "restart" }
  | { act: "unstick"; minutes: number }
  | { act: "ping"; why: "api" | "dead" | "woke-api" | "fatal" | "restart" | "hung"; text: string }
  | { act: "signed-out"; text: string }
  | { act: "held"; why: string; text: string };

const LOGIN = /Please run \/login|Not logged in|Failed to authenticate|OAuth token (has )?expired|^40[13]\b|API Error: 40[13]\b|Invalid API key/i;
/** An API error a carry-on can't fix: typing "carry on" only spends another request on the same refusal. */
const FATAL = /\b40[02]\b|budget exceeded|usage policy|safeguards flagged|invalid.request|prompt is too long/i;
/** An API error a new Claude process fixes where a carry-on doesn't (gh#199: #193's, cleared by /exit and claude --resume). */
const RESTART = /Unable to read managed policy settings/i;
const kindOf = (error: string): TroubleKind => (RESTART.test(error) ? "restart" : LOGIN.test(error) ? "login" : FATAL.test(error) ? "fatal" : "api");
/** Claude's own error line on screen: a reply (⏺) that is the error, not a tool's output that mentions one. */
const ERROR_LINE = /^\s*[⏺●]\s+(API Error|Please run \/login|Not logged in|Failed to authenticate|Request timed out|Repeated 529|Prompt is too long)/;
const WORKING = /esc to interrupt|^\s*\S\s+\S+…\s*\(\d/m;
const NOISE = /^\s*$|Update available|^\s*[✻✳✶✢✽·*]\s+\S+ for \d|^\s*⎿\s+Tip:|^\s*⏵⏵/;
/** Claude's spinner ("✻ Mustering… (thinking with high effort)"), and a tool of its still running under it. */
const SPIN = /^\s*[✻✳✶✢✽·*]\s+\S+…/m;
const RUNNING = /^\s*⎿\s+Running|Running…/m;
const min = (at: string, from: string) => (Date.parse(at) - Date.parse(from)) / 60_000;

/** The lines above a Claude window's input box, noise dropped, from its last reply or message on: what its last turn left on screen. */
export function lastTurn(screen: string): string[] {
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  const rule = (l: string) => /^\s*─{3,}/.test(l);
  const bottom = lines.findLastIndex(rule);
  let top = bottom > 0 ? lines.slice(0, bottom).findLastIndex(rule) : -1;
  if (top < 0) top = lines.length;
  const above = lines.slice(0, top).filter((l) => !NOISE.test(l));
  const start = above.findLastIndex((l) => /^\s*[⏺●❯]\s/.test(l));
  return start < 0 ? above.slice(-6) : above.slice(start);
}

/** What the seat's last turn ended on: a sign-in screen, an API error, or neither. The transcript
 *  is the word on an API error (Claude marks it); the screen adds a sign-in dialog, and stands in
 *  for a seat with no transcript yet (a fresh window at Claude's login). */
export function troubleOn(screen: string, tx: TxLife | null): { kind: TroubleKind; text: string } | null {
  const text = lastTurn(screen).join("\n").trim().slice(-600);
  if (tx?.apiError) return { kind: kindOf(tx.apiError), text: text || tx.apiError };
  if (promptOn(screen)?.kind === "login") return { kind: "login", text: text || "Needs a login" };
  if (tx) return null;
  const line = lastTurn(screen).find((l) => ERROR_LINE.test(l));
  return line ? { kind: kindOf(line), text } : null;
}

/** The last write a seat is stuck after, or null: its spinner on screen, nothing typed in its box, no
 *  tool of its running (by its transcript or its screen), and nothing written for HUNG_MIN, or (woke,
 *  when the machine went to sleep) since before the sleep. */
export function hungSince(screen: string, tx: TxLife | null, at: string, woke: string | null = null): string | null {
  const turn = lastTurn(screen).join("\n");
  if (!tx?.wroteAt || tx.toolOpen || !SPIN.test(turn) || RUNNING.test(turn) || promptLine(screen) !== "") return null;
  return min(at, tx.wroteAt) >= HUNG_MIN || (!!woke && tx.wroteAt <= woke) ? tx.wroteAt : null;
}

/** When the machine went to sleep, if it did since `prev` (gh#199): the wall clock ran on more than
 *  SLEPT_MIN past the process's own clock, which stands still while it sleeps. Else null. */
export function sleptFrom(prev: { wall: number; mono: number }, now: { wall: number; mono: number }): string | null {
  const awake = now.mono - prev.mono;
  return now.wall - prev.wall - awake > SLEPT_MIN * 60_000 ? new Date(prev.wall + awake).toISOString() : null;
}

/**
 * One beat for one seat. `screen` is its pane (null when it couldn't be read), `tx` its transcript.
 * Returns what to keep and what to do; signedOut says Lannon already has the shared line; woke,
 * when the machine went to sleep, on the first look after it wakes.
 */
export function lifeStep(prev: Life | undefined, screen: string | null, tx: TxLife | null, at: string, signedOut = false, woke: string | null = null): { life: Life; acts: LifeAct[] } {
  const life: Life = { ...prev };
  const acts: LifeAct[] = [];
  const live = tx?.lastLive ?? "";
  // A real turn since: alive. Whatever was waited on or wrong is over.
  if (life.awaitingLife && live > life.awaitingLife.at) life.awaitingLife = undefined;
  if (life.dead && live > life.dead) life.dead = undefined;
  if (life.trouble && live > (life.trouble.tries.at(-1) ?? life.trouble.since)) life.trouble = undefined;
  if (!screen) return { life, acts };
  // Stuck thinking: it looks busy, so this comes before the working check. Escape and a carry-on
  // once; nothing written since they went in, or a second hang within the hour: one ping.
  const stall = hungSince(screen, tx, at, woke);
  const h = life.hang;
  if (stall) {
    const text = lastTurn(screen).join("\n").slice(-600);
    if (h?.stall === stall) { if (!h.pinged && min(at, h.at) >= RETRY_MIN) { acts.push({ act: "ping", why: "hung", text }); life.hang = { ...h, pinged: at }; } }
    else if (h && min(at, h.at) < HOUR_MIN) { if (!h.pinged) acts.push({ act: "ping", why: "hung", text }); life.hang = { ...h, stall, pinged: h.pinged ?? at }; }
    else { acts.push({ act: "unstick", minutes: Math.round(min(at, stall)) }); life.hang = { at, stall }; }
    return { life, acts };
  }
  if (h && min(at, h.at) >= HOUR_MIN) life.hang = undefined;
  // Its turn, a dialog's, or Lannon's: never acted on. On an API error its screen still says why not, once a reason (gh#297).
  const hold = (why: string) => {
    const t = tx?.apiError ? troubleOn(screen, tx) : null;
    if (t && life.held?.why !== why) { acts.push({ act: "held", why, text: t.text }); life.held = { why, at }; }
    return { life, acts };
  };
  const recent = !!tx?.lastAt && Date.parse(at) - Date.parse(tx.lastAt) < 90_000;
  if (recent) return { life, acts };
  if (WORKING.test(screen.split("\n").slice(-12).join("\n"))) return hold("its screen looks busy (a spinner or \"esc to interrupt\")");
  const dialog = promptOn(screen);
  if (dialog && dialog.kind !== "login") return hold(`a ${dialog.kind} dialog is open`);
  const box = promptLine(screen);
  if (box !== "" && !dialog) return hold(box === null ? "no input box was found on its screen" : "there's text in its input box"); // nothing can be typed
  if (tx?.waitingOnLannon) { life.awaitingLife = undefined; return { life, acts }; } // ended on a question for him
  const seen = troubleOn(screen, tx);
  life.held = undefined;
  if (!seen) {
    life.trouble = undefined;
    const w = life.awaitingLife;
    if (w && min(at, w.rang ?? w.at) >= GRACE_MIN) {
      if (!w.rang) { acts.push({ act: "ring" }); life.awaitingLife = { ...w, rang: at }; }
      else if (!life.dead) {
        acts.push({ act: "ping", why: "dead", text: lastTurn(screen).join("\n").slice(-600) });
        life.dead = at; life.awaitingLife = undefined;
      }
    }
    return { life, acts };
  }
  const woken = !!life.awaitingLife && min(at, life.awaitingLife.at) >= 0;
  life.awaitingLife = undefined;
  const t = life.trouble && life.trouble.kind === seen.kind ? { ...life.trouble, text: seen.text } : { kind: seen.kind, text: seen.text, since: at, tries: [] as string[] };
  const last = t.tries.at(-1);
  // Woken straight into an API error: Lannon hears in this beat, with what the pane says. A
  // sign-in is the one shared line below, after its carry-on, however the seat got there.
  if (woken && seen.kind === "api" && !t.woke) { acts.push({ act: "ping", why: "woke-api", text: seen.text }); t.woke = at; }
  if (seen.kind === "fatal") {
    if (!t.pinged) { acts.push({ act: "ping", why: "fatal", text: seen.text }); t.pinged = at; }
  } else if (seen.kind === "restart") {
    // One carry-on; still failing, a new Claude in its window (once an hour at most); still failing after that, or no restart left, one ping.
    if (!t.tries.length) { t.tries = [at]; acts.push({ act: "carry-on", try: 1, kind: "restart" }); }
    else if (!t.pinged && !t.restarted && min(at, t.tries[0]) >= GRACE_MIN) {
      if (!life.restarted || min(at, life.restarted) >= HOUR_MIN) { t.restarted = life.restarted = at; acts.push({ act: "restart" }); }
      else { acts.push({ act: "ping", why: "restart", text: seen.text }); t.pinged = at; }
    } else if (!t.pinged && t.restarted && min(at, t.restarted) >= GRACE_MIN) { acts.push({ act: "ping", why: "restart", text: seen.text }); t.pinged = at; }
  } else if (seen.kind === "api") {
    if (t.tries.length < MAX_TRIES && (!last || min(at, last) >= RETRY_MIN)) { t.tries = [...t.tries, at]; acts.push({ act: "carry-on", try: t.tries.length, kind: "api" }); }
    else if (t.tries.length >= MAX_TRIES && min(at, last!) >= RETRY_MIN && !t.pinged) { acts.push({ act: "ping", why: "api", text: seen.text }); t.pinged = at; }
  } else {
    // Signed out: one carry-on, never more; still there a beat later, the one shared line. Claude's
    // login menu has no input box to type into: the line at once.
    const box = promptLine(screen) === "";
    if (!t.tries.length && box) { t.tries = [at]; acts.push({ act: "carry-on", try: 1, kind: "login" }); }
    else if (!t.pinged && (!box || min(at, t.tries[0]) >= GRACE_MIN)) { if (!signedOut) acts.push({ act: "signed-out", text: seen.text }); t.pinged = at; }
  }
  life.trouble = t;
  return { life, acts };
}

/** What the beat hands in per seat, and the effects it uses. Injected so the wiring is testable too. */
/** blind: a session Claude keeps no transcript for (Segment.no_transcript), so "no turn since the wake" can't be told. */
export type Seat = { surface: string; name: string; screen: string | null; tx: TxLife | null; blind?: boolean };
export type ReviveIo = {
  type: (seat: Seat, text: string) => boolean;
  ring: (seat: Seat) => boolean;
  /** Its Claude ended and resumed in its window, the carry-on typed (restartClaude): why not, when it couldn't be. */
  restart: (seat: Seat) => { ok: boolean; why?: string };
  /** Escape, then the carry-on. */
  unstick: (seat: Seat) => boolean;
  ping: (seat: Seat, title: string, body: string) => void;
  signedOut: (seats: Seat[], text: string) => void;
  note: (seat: Seat, text: string) => void;
};

const long = (m: number) => (m < 120 ? `${m} minutes` : `${Math.floor(m / 60)}h ${m % 60}m`);
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });

/** Every live seat, one beat: the file's state in, its state out. A window not in `seats` has closed (or
 *  its seat ended): its entry goes. The caller lists a woken window that hasn't bound yet too, from its
 *  awaitingLife, since a seat that never got past Claude's login never binds. */
export function reviveAll(f: LifeFile, seats: Seat[], io: ReviveIo, at: string, woke: string | null = null): { file: LifeFile; done: string[] } {
  const out: LifeFile = { seats: {}, ...(f.signedOut ? { signedOut: f.signedOut } : {}) };
  const done: string[] = [], signedOutNow: { seat: Seat; text: string }[] = [];
  // Woken from sleep: every seat is judged in this one look, and the first line says so.
  if (woke) done.push(`woke after ${long(Math.round(min(at, woke)))} asleep: checking all ${seats.length} seats now`);
  for (const s of seats) {
    const had = f.seats[s.surface];
    const prev = s.blind && had ? { ...had, awaitingLife: undefined } : had;
    const { life, acts } = lifeStep(prev, s.screen, s.tx, at, !!out.signedOut?.pinged, woke);
    for (const a of acts) {
      if (a.act === "carry-on") {
        const typed = io.type(s, CARRY_ON);
        const why = a.kind === "login" ? "a sign-in screen" : a.kind === "restart" ? "an API error only a new Claude clears (it couldn't read its managed policy settings)" : "an API error";
        const of = a.kind === "api" ? ` of ${MAX_TRIES}` : a.kind === "restart" ? `; still failing in ${GRACE_MIN} minutes, its Claude is restarted` : ", the only one for a sign-in";
        io.note(s, `${s.name}'s last turn ended on ${why}: Mission Control typed a carry-on (try ${a.try}${of})${typed ? "" : ", but it couldn't be typed"}.`);
        done.push(`${s.name}: carry-on ${a.try}${typed ? "" : " (not typed)"}`); // a try either way, so a window that won't take one still ends in a ping
      } else if (a.act === "restart") {
        const r = io.restart(s);
        if (r.ok) {
          io.note(s, `${s.name}'s Claude still couldn't read its managed policy settings after a carry-on: Mission Control restarted it in its window (/exit, then claude --resume on the same conversation and flags) and typed a carry-on. The next restart can come in an hour at the soonest.`);
          done.push(`${s.name}: Claude restarted`);
        } else {
          // Its window may be at a shell now, with no Claude in it: Lannon hears at once.
          const title = `${s.name}'s Claude couldn't be restarted`;
          io.ping(s, title, `It couldn't read its managed policy settings, a carry-on didn't help, and the restart stopped: ${r.why ?? "no reason given"}. Its window showed:\n${life.trouble?.text ?? ""}`);
          io.note(s, `${title} (${r.why ?? "no reason given"}). Lannon has been told.`);
          if (life.trouble) life.trouble = { ...life.trouble, pinged: at };
          done.push(`${s.name}: restart failed, pinged`);
        }
      } else if (a.act === "unstick") {
        const ok = io.unstick(s);
        io.note(s, `${s.name} showed its spinner with nothing new in its transcript for ${long(a.minutes)}${woke ? " (the machine slept)" : ""}: Mission Control pressed Escape and typed a carry-on${ok ? "" : ", but it couldn't be typed"}.`);
        done.push(`${s.name}: hung ${long(a.minutes)}, Escape and carry-on${ok ? "" : " (not typed)"}`);
      } else if (a.act === "ring") {
        const rang = io.ring(s);
        io.note(s, `${s.name} was woken at ${hhmm(life.awaitingLife!.at)} and hasn't answered: Mission Control rang once more${rang ? "" : ", but it couldn't be typed"}.`);
        done.push(`${s.name}: rang again`);
      } else if (a.act === "ping") {
        const title = a.why === "dead" ? `${s.name} was woken and never answered` : a.why === "woke-api" ? `${s.name} was woken into an API error` : a.why === "fatal" ? `${s.name} hit an API error a carry-on can't fix`
          : a.why === "restart" ? `${s.name}'s Claude still can't read its managed policy settings` : a.why === "hung" ? `${s.name} is stuck thinking again` : `${s.name} can't reach the model`;
        const body = a.why === "dead" ? `Woken, rung once more, and no turn since. Its window shows:\n${a.text}`
          : a.why === "restart" ? `${life.trouble?.restarted ? `A carry-on, then a restart of its Claude at ${hhmm(life.trouble.restarted)}, didn't clear it.` : `A carry-on didn't clear it, and its Claude was already restarted at ${hhmm(life.restarted!)} (once an hour at most).`} Its window shows:\n${a.text}`
          : a.why === "hung" ? `Its spinner is up with nothing new in its transcript, after Escape and a carry-on at ${hhmm(life.hang!.at)}. Its window shows:\n${a.text}`
          : a.why === "fatal" ? `Nothing was typed: retrying gets the same answer. Its window shows:\n${a.text}`
          : a.why === "woke-api" ? `Its window, just after the wake:\n${a.text}\nMission Control types a carry-on now and once more in ${RETRY_MIN} minutes.`
          : `${MAX_TRIES} carry-ons ${RETRY_MIN} minutes apart didn't take. Its window shows:\n${a.text}`;
        io.ping(s, title, body);
        io.note(s, `${title}. Lannon has been told.`);
        done.push(`${s.name}: pinged (${a.why})`);
      } else if (a.act === "held") {
        io.note(s, `${s.name}'s last turn ended on an API error, but Mission Control didn't type a carry-on: ${a.why}. It looks again each beat.`);
        done.push(`${s.name}: API error, held back (${a.why})`);
      } else signedOutNow.push({ seat: s, text: a.text });
    }
    if (Object.keys(life).some((k) => life[k as keyof Life] !== undefined)) out.seats[s.surface] = life;
  }
  if (signedOutNow.length && !out.signedOut?.pinged) {
    io.signedOut(signedOutNow.map((x) => x.seat), signedOutNow[0].text);
    for (const x of signedOutNow) io.note(x.seat, `${x.seat.name} is still at a sign-in screen after a carry-on: Lannon has the one line, "${SIGNED_OUT}".`);
    out.signedOut = { since: out.signedOut?.since ?? at, pinged: at };
    done.push(`signed out: ${signedOutNow.map((x) => x.seat.name).join(", ")}`);
  }
  // Signed in again everywhere: a later sign-out is news again.
  if (!Object.values(out.seats).some((l) => l.trouble?.kind === "login")) delete out.signedOut;
  return { file: out, done };
}

/** What restarting a seat's Claude uses, injected so it runs against a fake pane: keys pressed as
 *  bytes, a line run at the shell, whether the pane's foreground is a shell (null: couldn't tell),
 *  its screen, the carry-on typed into Claude's box, and a wait. */
export type RestartIo = { keys: (bytes: string) => boolean; run: (line: string) => boolean; atShell: () => boolean | null; screen: () => string | null; type: (text: string) => boolean; wait: (ms: number) => void };

/** A seat's Claude ended and started again on the same conversation in its own window (gh#199):
 *  /exit (Ctrl-C twice if that doesn't take), the shell prompt waited for, `line` run there, its
 *  input box waited for, then the carry-on. */
export function restartClaude(io: RestartIo, line: string): { ok: boolean; why?: string } {
  const until = (ok: () => boolean, ms: number) => { for (let t = 0; t < ms; t += 500) { if (ok()) return true; io.wait(500); } return ok(); };
  const shell = () => io.atShell() === true;
  io.keys("/exit"); io.wait(300); io.keys("\r");
  if (!until(shell, 15_000)) {
    io.keys("\x03"); io.wait(300); io.keys("\x03");
    if (!until(shell, 10_000)) return { ok: false, why: "Claude didn't exit to its shell after /exit and Ctrl-C" };
  }
  if (!io.run(line)) return { ok: false, why: "the resume command couldn't be typed at its shell" };
  const up = () => { const sc = io.screen(); return io.atShell() === false && promptLine(sc) === "" && !promptOn(sc); };
  if (!until(up, 60_000)) return { ok: false, why: "Claude didn't come back to its input box within a minute of claude --resume" };
  return io.type(CARRY_ON) ? { ok: true } : { ok: false, why: "Claude came back, but the carry-on couldn't be typed" };
}

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The shell line that resumes a seat's conversation as it was launched (ops.ts seatScript): its
 *  folder, the env its SessionStart hook binds by, and a loop seat's --disallowedTools, last. */
export function resumeLine(o: { cwd: string | null; session: string; env: Record<string, string>; deny: string[] | null }): string {
  const env = Object.entries(o.env).map(([k, v]) => `${k}=${sh(v)}`).join(" ");
  return `${o.cwd ? `cd ${sh(o.cwd)} && ` : ""}${env ? `${env} ` : ""}claude --resume ${sh(o.session)}${o.deny?.length ? ` --disallowedTools ${o.deny.map(sh).join(" ")}` : ""}`;
}
