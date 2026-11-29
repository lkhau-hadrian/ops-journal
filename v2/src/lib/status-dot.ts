// A seat's state as its LED shows it (gh#200, Lannon's table of 29 Nov), and the word beside it.
// Pure, so the map's cards, the panels, the chat and terminal headers and the Windows tab all read the same table.
export type SeatState = "working" | "waiting" | "idle" | "off";
export type Dot = SeatState | "stuck" | "done" | "none";
/** The bit of a seat's open PR the LED reads (flow.ts Seat["pr"]). */
export type PrLike = { draft: boolean; ci: "success" | "failure" | "pending" | null; review: "approved" | "changes" | "required" | null; waits: { on: string | null } };

/** Only the final merge is left: not a draft, checks green, nothing holding it, and no review still owed. */
export const prReady = (pr: PrLike | null | undefined): boolean =>
  !!pr && !pr.draft && pr.waits.on === "you" && pr.ci === "success" && (pr.review === "approved" || pr.review === null);

/** Which LED: stuck wins; a quiet seat whose PR waits only on the merge is done; no state (no session yet) is an empty slot. */
export const dotOf = (state: SeatState | null | undefined, stuck?: string | boolean | null, ready?: boolean): Dot =>
  stuck ? "stuck" : ready && (state === "idle" || state === "off") ? "done" : state ?? "none";

const WORD: Record<Exclude<Dot, "stuck">, string> = { working: "working", waiting: "needs you", idle: "idle", off: "not running", done: "PR ready to merge", none: "no session yet" };

/** The word beside the dot, with no arrows or symbols: the dot is never the only signal. */
export const dotWord = (state: SeatState | null | undefined, stuck?: string | boolean | null, ready?: boolean): string => {
  const d = dotOf(state, stuck, ready);
  return d !== "stuck" ? WORD[d] : typeof stuck === "string" ? `stuck: ${stuck}` : "stuck";
};

/** The chat's status line (gh#149) read as a seat: a step under way is working, done and quiet are idle. */
export const chatDot = (state: "thinking" | "running" | "writing" | "done" | "stuck" | "quiet" | "starting"): Dot =>
  state === "stuck" ? "stuck" : state === "done" || state === "quiet" ? "idle" : "working";

/** The map header's buckets (gh#310): open windows by the LED they show, so each number matches the cards. */
export type Lit = "working" | "waiting" | "idle" | "stuck" | "done";
type SeatLike = { kind: string; live: boolean; state: SeatState; stuck?: string | null; pr?: PrLike | null };

/** Which bucket a seat's card falls in: none for you or a closed window; an open window closing reads as idle. */
export const seatLit = (s: SeatLike): Lit | null => {
  if (!s.live || s.kind === "you") return null;
  const d = dotOf(s.state, s.stuck, prReady(s.pr));
  return d === "off" || d === "none" ? "idle" : d;
};

/** How many open windows sit in each bucket; they add up to every open window but yours. */
export const headerCounts = (seats: SeatLike[]): Record<Lit, number> => {
  const n: Record<Lit, number> = { working: 0, waiting: 0, idle: 0, stuck: 0, done: 0 };
  for (const s of seats) { const l = seatLit(s); if (l) n[l]++; }
  return n;
};
