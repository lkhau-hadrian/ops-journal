// Project managers know each other's plans (gh#259, 257-2): every live roadmap, each row as it
// stands today (done, now, next, later), and who holds the hot files. `ops roadmap all` prints it;
// each PM's brief and report ask carry the others' current steps, so no PM plans blind of the
// ones beside it. The rules take their reads; livePeers reads the store. Nothing here writes. Server only.
import path from "node:path";
import type { Kept, Roadmap } from "./roadmap.ts";
import { holdsOf, mcPlans, mcRebaseHolds, readBoard, type Hold, type Wait } from "./hot-files.ts";
import { readKept, readRoadmapFile, roadmapKeys } from "./roadmap-store.ts";

export type PeerRow = { key: string; start: string; end: string; after: string[]; now: "done" | "now" | "next" | "later" };
export type PeerPlan = { epic: string; dept: string; status: Roadmap["status"]; revision: number; approved: number | null; summary: string; rows: PeerRow[] };
export type PeerReads = { keys: () => string[]; read: (epic: string) => Roadmap | null; kept: (epic: string) => Kept };

/** Every live roadmap (drafting ones aren't plans yet), each row placed against `today` (YYYY-MM-DD). */
export function peerPlans(r: PeerReads, today: string): PeerPlan[] {
  return r.keys().flatMap((epic) => {
    const m = r.read(epic);
    if (!m || m.status === "drafting") return [];
    const done = r.kept(epic);
    let next = false;
    const rows = m.rows.map((x): PeerRow => {
      const now = done[x.key] ? "done" : x.start <= today ? "now" : !next ? ((next = true), "next") : "later";
      return { key: x.key, start: x.start, end: x.end, after: x.after, now };
    });
    return [{ epic: m.epic, dept: m.dept, status: m.status, revision: m.revision, approved: m.approved?.revision ?? null, summary: m.summary, rows }];
  }).sort((a, b) => a.epic.localeCompare(b.epic));
}

/** The other PMs' current steps and the hot files, as lines for a PM's brief or report ask. */
export function peersText(plans: PeerPlan[], holds: Hold[], waits: Wait[], except?: string): string[] {
  const others = plans.filter((p) => p.epic !== except);
  const L = others.length ? [] : ["(No other project has a roadmap yet.)"];
  for (const p of others) {
    const cur = p.rows.filter((x) => x.now === "now"), nxt = p.rows.find((x) => x.now === "next");
    L.push(`- ${p.epic} (${p.dept}), r${p.revision} ${p.status}${p.approved && p.approved !== p.revision ? `, r${p.approved} approved` : ""}: ${cur.length ? `now ${cur.map((x) => `${x.key} (to ${x.end})`).join(", ")}` : "nothing in flight"}${nxt ? `; next ${nxt.key} from ${nxt.start}` : ""}`);
  }
  L.push("", "Hot files (one ticket builds on each at a time; `ops hot` for the board):");
  for (const f of [...new Set([...holds.map((h) => h.file), ...waits.map((w) => w.file)])]) {
    const h = holds.filter((x) => x.file === f), w = waits.filter((x) => x.file === f);
    L.push(`- ${path.basename(f)}: ${h.length ? `held by ${h.map((x) => `${x.key} ${x.step}`).join(", ")}` : "free"}${w.length ? `; waiting: ${w.map((x) => `${x.key} ${x.step}`).join(", ")}` : ""}`);
  }
  if (!holds.length && !waits.length) L.push("- all free");
  return L;
}

const ptToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
/** The live picture: every roadmap on disk, Mission Control's hot files (`home`, its repo), today in Pacific time. */
export function livePeers(home: string, today = ptToday()): { plans: PeerPlan[]; holds: Hold[]; waits: Wait[] } {
  return { plans: peerPlans({ keys: roadmapKeys, read: readRoadmapFile, kept: readKept }, today), holds: [...holdsOf(mcPlans(home)), ...mcRebaseHolds(home)], waits: readBoard().waits };
}
