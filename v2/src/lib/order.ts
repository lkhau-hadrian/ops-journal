// The order a project's tickets should be done in, from Jira's own "Blocks" links (Lannon,
// 29 Oct: "we need to know the order in which tickets should be completed"; the links are
// the source because they're real, editable in Jira, and the same everywhere). A ticket's
// step is one more than the latest step of the open tickets it waits on, so tickets that can
// run side by side share a step. A project with no links falls back to its planned dates, and
// says so, so a guess never reads as a decision. Pure and client-safe.

export type OrderTicket = {
  key: string;
  /** Open tickets in the same project this one waits on (Jira: "is blocked by"). */
  blockedBy: string[];
  planStart: string | null;
  planEnd: string | null;
  done: boolean;
};

export type Step = {
  /** 1 for what can start now; tickets that can run side by side share a step. */
  step: number;
  /** The open tickets in the project this one waits on, from its links. */
  waitsOn: string[];
  /** Open tickets in the project waiting on this one. */
  unblocks: string[];
  /** Nothing it waits on is still open: it can be worked on now. */
  ready: boolean;
};

export type Order = {
  /** "links" when the project's tickets are linked in Jira; "dates" when it's only planned dates. */
  by: "links" | "dates";
  steps: Map<string, Step>;
  /** Keys whose links go round in a circle (A waits on B waits on A): a mistake in Jira to fix. */
  loops: string[];
};

const day = (d: string | null) => (d ? d.slice(0, 10) : "9999-12-31");

/** The order of one project's open tickets. */
export function orderOf(tickets: OrderTicket[]): Order {
  const open = tickets.filter((t) => !t.done);
  const keys = new Set(open.map((t) => t.key));
  const waits = new Map(open.map((t) => [t.key, [...new Set(t.blockedBy.filter((k) => keys.has(k) && k !== t.key))]]));
  const linked = [...waits.values()].some((w) => w.length > 0);
  const steps = new Map<string, Step>();
  const unblocks = new Map<string, string[]>(open.map((t) => [t.key, []]));
  for (const [k, w] of waits) for (const b of w) unblocks.get(b)!.push(k);

  if (!linked) {
    // No links: planned dates only, one step per distinct start (then end) date.
    const sorted = [...open].sort((a, b) => day(a.planStart ?? a.planEnd).localeCompare(day(b.planStart ?? b.planEnd)) || day(a.planEnd).localeCompare(day(b.planEnd)) || a.key.localeCompare(b.key, undefined, { numeric: true }));
    let n = 0, last = "";
    for (const t of sorted) {
      const at = day(t.planStart ?? t.planEnd);
      if (at !== last || n === 0) { n++; last = at; }
      steps.set(t.key, { step: n, waitsOn: [], unblocks: [], ready: true });
    }
    return { by: "dates", steps, loops: [] };
  }

  // Links: the longest chain of waits before each ticket. A loop is reported, not followed.
  const depth = new Map<string, number>();
  const loops = new Set<string>();
  const visit = (k: string, seen: Set<string>): number => {
    if (depth.has(k)) return depth.get(k)!;
    if (seen.has(k)) { for (const x of seen) loops.add(x); return 0; }
    seen.add(k);
    const d = Math.max(0, ...waits.get(k)!.map((b) => visit(b, seen) + 1));
    seen.delete(k);
    if (!loops.has(k)) depth.set(k, d);
    return d;
  };
  for (const k of keys) visit(k, new Set());
  for (const t of open) {
    const w = waits.get(t.key)!;
    steps.set(t.key, { step: (depth.get(t.key) ?? 0) + 1, waitsOn: w, unblocks: unblocks.get(t.key)!, ready: w.length === 0 });
  }
  return { by: "links", steps, loops: [...loops] };
}

/** "Step 2 · after ENTAPPS-365" / "Step 1 · can start now" / "Step 3 · by planned date". */
export function stepWords(s: Step, by: Order["by"]): string {
  if (by === "dates") return `Step ${s.step} · by planned date`;
  if (s.ready) return `Step ${s.step} · can start now`;
  return `Step ${s.step} · after ${s.waitsOn.join(", ")}`;
}
