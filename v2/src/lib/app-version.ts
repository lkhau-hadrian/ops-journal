// Whether a newer Mission Control is ready (gh#189), pure so the header and the tests agree.
// Client-safe.

export type AppStatus = {
  mode: "release" | "dev"; release: string | null; sha: string; head: string | null; ahead: number;
  update: { pid: number; state: "building" | "swapping" | "done" | "failed"; id?: string; why?: string; at: string; from: string } | null;
};
export type Chip = { show: false } | { show: true; state: "ready" | "updating" | "failed" | "reload"; why?: string };

/**
 * The header chip, from the server's answer and the version this page's code came from:
 * - main is ahead of what's serving → Update (build, swap, reload);
 * - an update is running → Updating…;
 * - the server already moved on (an `ops app update` from a terminal) → Update just reloads;
 * - the last update failed → its reason, and Update tries again.
 */
export function chipOf(s: AppStatus | null, mine: string | undefined): Chip {
  if (!s || s.mode !== "release") return { show: false };
  const u = s.update;
  if (u && (u.state === "building" || u.state === "swapping")) return { show: true, state: "updating" };
  const behind = !!mine && !!s.release && mine !== s.release;
  if (u?.state === "failed" && s.ahead > 0) return { show: true, state: "failed", why: u.why };
  if (s.ahead > 0) return { show: true, state: "ready" };
  if (behind) return { show: true, state: "reload" };
  return { show: false };
}

/** Whether this page's code is older than what's serving: a soft refresh would turn into a full reload. */
export const isStale = (s: AppStatus | null, mine: string | undefined) => !!s && s.mode === "release" && !!mine && !!s.release && mine !== s.release;

// Set by the header while it watches the server: true once what's serving is newer than this
// page's code. A soft refresh (router.refresh) then becomes a full reload in Next, so pages that
// refresh on a timer hold off until he presses Update.
let stale = false;
export const pageIsStale = () => stale;
export const setPageStale = (v: boolean) => { stale = v; };
