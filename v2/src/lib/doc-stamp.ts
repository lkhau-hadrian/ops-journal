// A doc's stamp (#205, F3), client-safe: what the reader polls every 4 s to learn what changed
// without reloading anything (src/lib/doc-stamp.ts builds it), and what one stamp says against the last.

export type DocStamp = {
  /** A fingerprint of the doc's metadata: any section added, rewritten, moved, deleted, or a standing changed. */
  doc: string;
  inkRev: number;
  /** Each shown section's newest version, when it was written, and by whom (deleted ones left out). */
  sections: Record<string, number>; at: Record<string, string>; by: Record<string, string>;
  /** Each section with a live picture: a token that moves with its plan (plan-live.ts liveStamp). */
  live: Record<string, string>;
};
export type StampChange = { load: boolean; ink: boolean; live: boolean; updated: { id: string; by: string }[] };

/** What changed from one stamp to the next: reload the doc's metadata, fetch the ink, take new live tokens, and which sections got a new version. */
export function stampChange(prev: DocStamp | null, next: DocStamp): StampChange {
  if (!prev) return { load: false, ink: false, live: false, updated: [] };
  const updated = Object.keys(next.sections).filter((id) => prev.sections[id] !== undefined && (prev.sections[id] !== next.sections[id] || prev.at[id] !== next.at[id])).map((id) => ({ id, by: next.by[id] ?? "" }));
  return { load: prev.doc !== next.doc, ink: prev.inkRev !== next.inkRev, live: JSON.stringify(prev.live) !== JSON.stringify(next.live), updated };
}

/** How long "Updated · just now" stays on a section's band. */
export const JUST_NOW_MS = 2 * 60_000;
/** How often the reader asks while its tab is visible. */
export const POLL_MS = 4000;

export type Frame = { src: string; n: number };
/** A section's frame under the hold (#205): while he edits it or a pen is down on it, it keeps the page it has; let go, it takes the newest. `newer`: a version arrived meanwhile. */
export const heldFrame = (kept: Frame, want: Frame, hold: boolean): { show: Frame; newer: boolean } =>
  hold ? { show: kept, newer: want.n > kept.n } : { show: want, newer: false };
