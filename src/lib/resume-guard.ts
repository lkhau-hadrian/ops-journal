// gh#39: never two windows on one conversation. A second "Continue" or "Reopen its window"
// click lands while the first window is still starting: its pane isn't bound to a segment yet,
// so `ops resume` can't see it and would open another. The first resume claims the session
// here for a few seconds; a second one inside that time opens nothing. Two clicks run two
// `ops` processes at once, so the claim is read → check → write under the file's lock.
// Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME } from "./store.ts";

/** How long a resume holds its session: long enough for WezTerm to open and Claude to bind. */
export const RESUME_HOLD_MS = 5_000;

const FILE = () => path.join(OPS_HOME, "resuming.json");
type Claims = Record<string, number>; // session id → when its window was asked for (ms)

const read = (file: string): Claims => { try { return readJson<Claims>(file); } catch { return {}; } };

/** True if this resume may open the window; false if another opened one for the session under holdMs ago. */
export function claimResume(session: string, at = Date.now(), holdMs = RESUME_HOLD_MS, file = FILE()): boolean {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return withLock(file, () => {
    const all = read(file);
    for (const [k, ts] of Object.entries(all)) if (at - ts >= holdMs) delete all[k]; // old claims fall off
    if (session in all) return false;
    all[session] = at;
    writeJson(file, all);
    return true;
  });
}

/** Gives the session back when its window couldn't be opened, so the next click can try again. */
export function releaseResume(session: string, at: number, file = FILE()) {
  withLock(file, () => {
    const all = read(file);
    if (all[session] !== at) return; // someone else's claim by now
    delete all[session];
    writeJson(file, all);
  });
}
