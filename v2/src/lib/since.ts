// The fresh-start date for sessions, shared with V1's tracker (~/.ops/pm-sessions.json).
// Sessions before it stay in ~/.ops; they are only left out of the count. Server only.
import fs from "node:fs";
import path from "node:path";
import { OPS_HOME } from "@/lib/store";

const FILE = path.join(OPS_HOME, "pm-sessions.json");

export function readSince(): string | null {
  try { return (JSON.parse(fs.readFileSync(FILE, "utf8")) as { since?: string }).since ?? null; } catch { return null; }
}
