// The live terminal pane's decisions (gh#152), pure and client-safe: what a closed connection
// means, how long to wait before trying again, and which tab this is. The pane (terminal.tsx)
// does what these say.

/** The terminal server's close codes (src/lib/term-server.ts CLOSE). */
export const CLOSE = { ended: 4000, taken: 4001, busy: 4002, detached: 4003, shutdown: 4004 } as const;

/**
 * After a connection closed that the pane didn't close itself: another tab has it (taken, or busy
 * when this one asked), or try again. "again" re-reads the seat first, so an ended session shows
 * as ended, a restarted app's new token is picked up, and a refusal shows why.
 */
export function afterClose(code: number): "taken" | "busy" | "again" {
  if (code === CLOSE.taken) return "taken";
  if (code === CLOSE.busy) return "busy";
  return "again";
}

/** Wait before try n (0-based): quick at first, never more than 8 s. */
export const backoff = (n: number) => Math.min(8000, 300 * 2 ** Math.max(0, n));
/** Tries before the pane stops by itself and offers Reconnect (about 30 s of trying). */
export const GIVE_UP = 7;

/** This tab's id: kept across a reload (sessionStorage is per tab), so a reload re-attaches as the same view. */
export function viewId(store: Pick<Storage, "getItem" | "setItem"> | null = safeSession()): string {
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const had = store?.getItem("mc-term-view");
    if (had && /^[a-z0-9]{8,40}$/.test(had)) return had;
    const id = fresh();
    store?.setItem("mc-term-view", id);
    return id;
  } catch { return (memo ??= fresh()); }
}
let memo: string | undefined;
function safeSession(): Storage | null { try { return typeof sessionStorage === "undefined" ? null : sessionStorage; } catch { return null; } }

/** OSC 52 from tmux (a selection copied in the session): the text to put on the clipboard, or null. Never a read request. */
export function osc52Text(data: string): string | null {
  const i = data.indexOf(";");
  const b64 = i < 0 ? "" : data.slice(i + 1);
  if (!b64 || b64 === "?" || !/^[A-Za-z0-9+/=]+$/.test(b64)) return null;
  try { return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); } catch { return null; }
}

/** The header's live state, from the seat as the flow map reads it. */
export function stateWord(seat: { state: string; stuck: string | null } | null | undefined): { cls: string; word: string } | null {
  if (!seat) return null;
  if (seat.stuck) return { cls: "stuck", word: seat.stuck };
  if (seat.state === "working") return { cls: "working", word: "Working" };
  if (seat.state === "waiting") return { cls: "waiting", word: "Waiting on you" };
  if (seat.state === "idle") return { cls: "idle", word: "Idle" };
  return null;
}

/** A folder as the header shows it: home as ~. */
export const shortPath = (p: string, home = "/Users/") => p.replace(new RegExp(`^${home}[^/]+`), "~");

/**
 * Links on the terminal's screen (gh#164): http and https only, so file:, javascript: and the rest
 * stay text. The addon joins a link that wraps across lines before matching, so a long one opens
 * whole. Its end drops trailing punctuation a sentence puts after a link.
 */
export const LINK_RE = /https?:\/\/[^\s"'<>`{}|\\^]*[^\s"'<>`{}|\\^.,:;!?)\]]/;

/** The URL a click opens: http(s) only, as the browser parses it; null for anything else. */
export function webLink(uri: string): string | null {
  try {
    const u = new URL(uri);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch { return null; }
}
