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
// Never while the seat is working, at a dialog, or has ended its turn on a question for Lannon.
// Pure: the step (lifeStep) and the beat over every seat (reviveAll) take the panes and the
// transcripts as read, and do everything through ReviveIo; revive-beat.ts wires the real ones.
import type { Life, LifeFile, TroubleKind } from "./life.ts";
import { promptLine, promptOn } from "./surface.ts";

/** Typed into a seat whose last turn ended on an API error (the issue's words). */
export const CARRY_ON = "Picking up after a dropped connection. Carry on exactly where you stopped.";
export const RETRY_MIN = 10, MAX_TRIES = 2;
/** A wake younger than this isn't judged yet: the beat may run seconds after it. */
export const GRACE_MIN = 3;
export const SIGNED_OUT = "Claude is signed out; run /login in any window";
/** Rung once more into a woken seat that hasn't answered, when it has nothing unread to be rung for. */
export const RING_TEXT = "[Mission Control · not Lannon] Checking you're there: you were woken and haven't answered. Carry on with what you were last given.";

/** The seat's transcript, as agents-live reads it: its newest real turn, and its last word. */
export type TxLife = { lastLive: string | null; lastAt: string | null; apiError: string | null; waitingOnLannon: boolean };

export type LifeAct =
  | { act: "carry-on"; try: number; kind: TroubleKind }
  | { act: "ring" }
  | { act: "ping"; why: "api" | "dead" | "woke-api" | "fatal"; text: string }
  | { act: "signed-out"; text: string };

const LOGIN = /Please run \/login|Not logged in|Failed to authenticate|OAuth token (has )?expired|^40[13]\b|API Error: 40[13]\b|Invalid API key/i;
/** An API error a carry-on can't fix: typing "carry on" only spends another request on the same refusal. */
const FATAL = /\b40[02]\b|budget exceeded|usage policy|safeguards flagged|invalid.request|prompt is too long/i;
const kindOf = (error: string): TroubleKind => (LOGIN.test(error) ? "login" : FATAL.test(error) ? "fatal" : "api");
/** Claude's own error line on screen: a reply (⏺) that is the error, not a tool's output that mentions one. */
const ERROR_LINE = /^\s*[⏺●]\s+(API Error|Please run \/login|Not logged in|Failed to authenticate|Request timed out|Repeated 529|Prompt is too long)/;
const WORKING = /esc to interrupt|^\s*\S\s+\S+…\s*\(\d/m;
const NOISE = /^\s*$|Update available|^\s*[✻✳✶✢✽·*]\s+\S+ for \d|^\s*⎿\s+Tip:|^\s*⏵⏵/;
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

/**
 * One beat for one seat. `screen` is its pane (null when it couldn't be read), `tx` its transcript.
 * Returns what to keep and what to do; signedOut says Lannon already has the shared line.
 */
export function lifeStep(prev: Life | undefined, screen: string | null, tx: TxLife | null, at: string, signedOut = false): { life: Life; acts: LifeAct[] } {
  const life: Life = { ...prev };
  const acts: LifeAct[] = [];
  const live = tx?.lastLive ?? "";
  // A real turn since: alive. Whatever was waited on or wrong is over.
  if (life.awaitingLife && live > life.awaitingLife.at) life.awaitingLife = undefined;
  if (life.dead && live > life.dead) life.dead = undefined;
  if (life.trouble && live > (life.trouble.tries.at(-1) ?? life.trouble.since)) life.trouble = undefined;
  if (!screen) return { life, acts };
  // Its turn, a dialog's, or Lannon's: never acted on.
  const recent = !!tx?.lastAt && Date.parse(at) - Date.parse(tx.lastAt) < 90_000;
  if (WORKING.test(screen.split("\n").slice(-12).join("\n")) || recent) return { life, acts };
  const dialog = promptOn(screen);
  if (dialog && dialog.kind !== "login") return { life, acts };
  if (promptLine(screen) !== "" && !dialog) return { life, acts }; // text in the box (or no box): nothing can be typed
  if (tx?.waitingOnLannon) { life.awaitingLife = undefined; return { life, acts }; } // ended on a question for him
  const seen = troubleOn(screen, tx);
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
  ping: (seat: Seat, title: string, body: string) => void;
  signedOut: (seats: Seat[], text: string) => void;
  note: (seat: Seat, text: string) => void;
};

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });

/** Every live seat, one beat: the file's state in, its state out. A window not in `seats` has closed (or
 *  its seat ended): its entry goes. The caller lists a woken window that hasn't bound yet too, from its
 *  awaitingLife, since a seat that never got past Claude's login never binds. */
export function reviveAll(f: LifeFile, seats: Seat[], io: ReviveIo, at: string): { file: LifeFile; done: string[] } {
  const out: LifeFile = { seats: {}, ...(f.signedOut ? { signedOut: f.signedOut } : {}) };
  const done: string[] = [], signedOutNow: { seat: Seat; text: string }[] = [];
  for (const s of seats) {
    const had = f.seats[s.surface];
    const prev = s.blind && had ? { ...had, awaitingLife: undefined } : had;
    const { life, acts } = lifeStep(prev, s.screen, s.tx, at, !!out.signedOut?.pinged);
    for (const a of acts) {
      if (a.act === "carry-on") {
        const typed = io.type(s, CARRY_ON);
        const why = a.kind === "login" ? "a sign-in screen" : "an API error";
        io.note(s, `${s.name}'s last turn ended on ${why}: Mission Control typed a carry-on (try ${a.try}${a.kind === "api" ? ` of ${MAX_TRIES}` : ", the only one for a sign-in"})${typed ? "" : ", but it couldn't be typed"}.`);
        done.push(`${s.name}: carry-on ${a.try}${typed ? "" : " (not typed)"}`); // a try either way, so a window that won't take one still ends in a ping
      } else if (a.act === "ring") {
        const rang = io.ring(s);
        io.note(s, `${s.name} was woken at ${hhmm(life.awaitingLife!.at)} and hasn't answered: Mission Control rang once more${rang ? "" : ", but it couldn't be typed"}.`);
        done.push(`${s.name}: rang again`);
      } else if (a.act === "ping") {
        const title = a.why === "dead" ? `${s.name} was woken and never answered` : a.why === "woke-api" ? `${s.name} was woken into an API error` : a.why === "fatal" ? `${s.name} hit an API error a carry-on can't fix` : `${s.name} can't reach the model`;
        const body = a.why === "dead" ? `Woken, rung once more, and no turn since. Its window shows:\n${a.text}`
          : a.why === "fatal" ? `Nothing was typed: retrying gets the same answer. Its window shows:\n${a.text}`
          : a.why === "woke-api" ? `Its window, just after the wake:\n${a.text}\nMission Control types a carry-on now and once more in ${RETRY_MIN} minutes.`
          : `${MAX_TRIES} carry-ons ${RETRY_MIN} minutes apart didn't take. Its window shows:\n${a.text}`;
        io.ping(s, title, body);
        io.note(s, `${title}. Lannon has been told.`);
        done.push(`${s.name}: pinged (${a.why})`);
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
