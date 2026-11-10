// The branches Lannon has hidden under the VP: departments he isn't following today (QM,
// Nexus…). A hidden branch leaves the flow map, a question for the VP doesn't fan out to it,
// and the VP's report doesn't cover it. Its director and task leads keep reporting as before,
// so showing it again loses nothing. One file, ~/.ops/branches.json. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME } from "./store.ts";

const FILE = () => path.join(OPS_HOME, "branches.json");

/** The department ids hidden under the VP. */
export function hiddenBranches(file = FILE()): string[] {
  try {
    const b = JSON.parse(fs.readFileSync(file, "utf8")) as { hidden?: unknown };
    return Array.isArray(b.hidden) ? b.hidden.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

export function setHiddenBranches(ids: string[], file = FILE()): string[] {
  const hidden = [...new Set(ids.filter((x) => /^[a-z0-9][a-z0-9-]{0,29}$/.test(x)))].sort();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, { hidden });
  return hidden;
}

/** The departments the VP sees, of these: every one not hidden. */
export function shownBranches(depts: string[], hidden = hiddenBranches()): string[] {
  const h = new Set(hidden);
  return depts.filter((d) => !h.has(d));
}
