// A fake ticket for designing the ticket map, never sent to Jira. It has the shapes a
// real ticket has: parallel work, a requirement gating a step, several steps done the
// same day, a session that drifted across two steps, a late step, and a note.
// Dates are relative to today, so the map always shows a ticket in flight. Client-safe.

export type Status = "todo" | "inprogress" | "done";

export type Line = { id: string; name: string; color: string }; // a lane of work that rides together

export type Station = {
  id: string;
  key: string;
  title: string;
  kind: "subtask" | "requirement";
  line: string;
  status: Status;
  start: number; // day offset from today
  end: number; // day offset: finished, or target
  needs?: string[]; // stations that must finish first
  crew?: Crew; // who is on it right now, when agents are in play
  files?: { name: string; url: string; at: string; kind: "note" | "image" | "data" }[]; // what sessions on it made: notes, drafts, results
  reports?: { id: string; title: string; outcome: string; agent: string; at: string; url: string; conversation?: { ticketId: string; segmentId: string } }[]; // delivery reports, newest first
};

/** Who is on a station: you, or a worker agent in its own worktree branch. */
export type Crew = {
  who: "you" | "agent";
  name: string; // "You", "Agent 1"
  // review = a reviewer agent is looking; changes = sent back with notes; approved = the
  // manager's verdict is in, waiting for you to merge
  state: "working" | "review" | "waiting" | "needs-you" | "changes" | "approved";
  branch?: string; // the worker's worktree branch
  note?: string; // one line from the manager: what it's doing or waiting on
  tokens?: number; // running cost, in thousands of weighted tokens
  id?: string; // the real agent (lib/crew.ts), so the map can talk to it, stop or merge it
  question?: string; // what it's asking you, when it needs you
  verdict?: { ready: boolean; why: string; evidence: string[] };
};

export type Dot = {
  id: string;
  kind: "session" | "note";
  label: string;
  text: string;
  day: number; // day offset
  hour: number; // 0-24, where in the day
  minutes?: number; // active time, sessions only
  live?: boolean;
  touches: string[]; // station ids
  home?: string | null; // the one station it shows on; "general" = the General strip; null = the manager hasn't placed it yet
  why?: string; // the manager agent's reason, when it placed the session
  ticketId?: string; // the Mission Control ticket the session ran under (real sessions only)
  who?: { name: string; role: "you" | "worker" | "reviewer"; doing: string; active: boolean }; // who ran it, and what it's doing now
};

// shipped: the ticket's pull requests (merged on the day they merged; open ones on the day they opened)
export type Ship = { number: number; title: string; url: string; state: "merged" | "open"; day: number; key: string };
export type LabTicket = { key: string; title: string; due: number; started: number; lines: Line[]; stations: Station[]; dots: Dot[]; history?: { ts: string; text: string; subtask?: string }[]; shipped?: Ship[] };

export const LAB: LabTicket = {
  key: "LAB-1",
  title: "Manager view: each manager sees only their own team",
  started: -5,
  due: 5,
  lines: [
    { id: "access", name: "Access", color: "#5b73dc" },
    { id: "app", name: "App", color: "#2f9e8f" },
    { id: "ship", name: "Ship", color: "#d08a2c" },
  ],
  stations: [
    { id: "s1", key: "LAB-2", title: "Okta manager group on the LMS app", kind: "subtask", line: "access", status: "done", start: -5, end: -5 },
    { id: "s2", key: "LAB-3", title: "Decide how the group is filled", kind: "subtask", line: "access", status: "done", start: -4, end: -4, needs: ["s1"] },
    { id: "r1", key: "LAB-4", title: "Monica OKs: managers see only direct reports", kind: "requirement", line: "access", status: "done", start: -3, end: -3 },
    { id: "s3", key: "LAB-5", title: "One access check for every page and export", kind: "subtask", line: "app", status: "done", start: -4, end: -3 },
    { id: "s4", key: "LAB-6", title: "Manager landing page: their own preview", kind: "subtask", line: "app", status: "inprogress", start: -2, end: 0, needs: ["s3"] },
    { id: "s5", key: "LAB-7", title: "Tests: no way into another team", kind: "subtask", line: "app", status: "todo", start: 1, end: 1, needs: ["s4"] },
    { id: "r2", key: "LAB-8", title: "Franklin: can managers send their own email?", kind: "requirement", line: "ship", status: "todo", start: -1, end: 0 },
    { id: "s6", key: "LAB-9", title: "Pilot with 3 managers", kind: "subtask", line: "ship", status: "todo", start: 2, end: 3, needs: ["s5", "r2", "r1"] },
    { id: "s7", key: "LAB-10", title: "Add the rest of the managers", kind: "subtask", line: "ship", status: "todo", start: 4, end: 5, needs: ["s6"] },
  ],
  dots: [
    { id: "d1", kind: "session", label: "LAB-1-A", text: "Okta group + who fills it", day: -5, hour: 14, minutes: 95, touches: ["s1", "s2"] },
    { id: "d2", kind: "session", label: "LAB-1-B", text: "Access check, all routes", day: -3, hour: 10, minutes: 140, touches: ["s3"] },
    { id: "d3", kind: "session", label: "LAB-1-C", text: "Landing page, then drifted into tests", day: -1, hour: 15, minutes: 80, touches: ["s4", "s5"] },
    { id: "d4", kind: "session", label: "LAB-1-D", text: "Landing page polish", day: 0, hour: 11, minutes: 25, live: true, touches: ["s4"] },
    { id: "n1", kind: "note", label: "Note", text: "Idea: split the pilot into its own ticket if Franklin says no", day: -1, hour: 9, touches: ["s6", "r2"] },
  ],
};

// A bigger fake ticket: 12 sub-tasks and 3 requirements across four lines, to see how the
// map holds up when a ticket has real breadth. Same rules as LAB-1.
export const LAB_BIG: LabTicket = {
  key: "LAB-20",
  title: "Monthly manager email, safe to send to every manager",
  started: -7,
  due: 7,
  lines: [
    { id: "data", name: "Data", color: "#5b73dc" },
    { id: "email", name: "Email", color: "#2f9e8f" },
    { id: "safety", name: "Safety", color: "#c0563f" },
    { id: "ship", name: "Ship", color: "#d08a2c" },
  ],
  stations: [
    { id: "a1", key: "LAB-21", title: "Sync manager emails from Rippling", kind: "subtask", line: "data", status: "done", start: -7, end: -6 },
    { id: "a2", key: "LAB-22", title: "Departments as a dimension", kind: "subtask", line: "data", status: "done", start: -5, end: -5, needs: ["a1"] },
    { id: "a3", key: "LAB-23", title: "Hide retired courses everywhere", kind: "subtask", line: "data", status: "done", start: -4, end: -4 },
    { id: "a4", key: "LAB-24", title: "Count overdue only after a full day", kind: "subtask", line: "data", status: "inprogress", start: -1, end: 1, needs: ["a3"] },
    { id: "rq1", key: "LAB-25", title: "Sonya confirms the 0d rows are gone", kind: "requirement", line: "data", status: "todo", start: 2, end: 2, needs: ["a4"] },
    { id: "b1", key: "LAB-26", title: "Email template: counts per manager", kind: "subtask", line: "email", status: "done", start: -6, end: -5 },
    { id: "b2", key: "LAB-27", title: "Send now on the preview", kind: "subtask", line: "email", status: "done", start: -4, end: -3, needs: ["b1"] },
    { id: "b3", key: "LAB-28", title: "Summary + link for big reporting lines", kind: "subtask", line: "email", status: "inprogress", start: -2, end: 1, needs: ["b2"] },
    { id: "b4", key: "LAB-29", title: "Pick the send date on the dashboard", kind: "subtask", line: "email", status: "todo", start: 2, end: 3, needs: ["b3"] },
    { id: "c1", key: "LAB-30", title: "Reconcile counts against Rippling", kind: "subtask", line: "safety", status: "inprogress", start: -3, end: 0 },
    { id: "c2", key: "LAB-31", title: "Block the send on a mismatch, alert Lannon", kind: "subtask", line: "safety", status: "todo", start: 1, end: 2, needs: ["c1"] },
    { id: "rq2", key: "LAB-32", title: "IT: no external-sender warning on training mail", kind: "requirement", line: "safety", status: "todo", start: -3, end: 3 },
    { id: "d1", key: "LAB-33", title: "First real send to Kylie and Baker", kind: "subtask", line: "ship", status: "todo", start: 4, end: 4, needs: ["b4", "c2", "rq2", "rq1"] },
    { id: "rq3", key: "LAB-34", title: "Kylie approves the first send", kind: "requirement", line: "ship", status: "todo", start: 5, end: 5, needs: ["d1"] },
    { id: "d2", key: "LAB-35", title: "Send all managers, month end", kind: "subtask", line: "ship", status: "todo", start: 6, end: 7, needs: ["rq3"] },
  ],
  dots: [
    { id: "e1", kind: "session", label: "LAB-20-A", text: "Rippling manager emails + departments", day: -6, hour: 13, minutes: 150, touches: ["a1", "a2"] },
    { id: "e2", kind: "session", label: "LAB-20-B", text: "Email template", day: -5, hour: 16, minutes: 70, touches: ["b1"] },
    { id: "e3", kind: "session", label: "LAB-20-C", text: "Send now, retired courses", day: -4, hour: 11, minutes: 110, touches: ["b2", "a3"] },
    { id: "e4", kind: "session", label: "LAB-20-D", text: "Reconcile first pass", day: -3, hour: 14, minutes: 90, touches: ["c1"] },
    { id: "e5", kind: "session", label: "LAB-20-E", text: "Big-line summary, then reconcile again", day: -1, hour: 10, minutes: 130, touches: ["b3", "c1"] },
    { id: "e6", kind: "session", label: "LAB-20-F", text: "Overdue after a full day", day: 0, hour: 9, minutes: 40, live: true, touches: ["a4"] },
    { id: "m1", kind: "note", label: "Note", text: "Baker's email would be 400 rows; summary must come first", day: -2, hour: 15, touches: ["b3"] },
    { id: "m2", kind: "note", label: "Note", text: "If IT is slow, send from the existing Nexus sender", day: -1, hour: 17, touches: ["rq2"] },
  ],
};

export const LAB_TICKETS = [LAB, LAB_BIG];

// The same rows on every ticket: stages, not topics. Requirements always sit in Needs;
// sub-tasks sort into Build, Check or Ship. A ticket reads the same whatever it's about.
export const STAGES: Line[] = [
  { id: "needs", name: "Needs", color: "#c99a2e" },
  { id: "build", name: "Build", color: "#5b73dc" },
  { id: "check", name: "Check", color: "#2f9e8f" },
  { id: "ship", name: "Ship", color: "#d0662c" },
];

// LAB-40: the NDA portal's coverage check, drawn on the fixed stage rows.
export const LAB_STAGES: LabTicket = {
  key: "LAB-40",
  title: "NDA Portal: coverage check for employees",
  started: -8,
  due: 6,
  lines: STAGES,
  stations: [
    // Needs: decisions and answers from people (diamonds, at the day they're due or met)
    { id: "n1", key: "LAB-41", title: "Christen confirms the warning-page wording", kind: "requirement", line: "needs", status: "done", start: -6, end: -6 },
    { id: "n2", key: "LAB-42", title: "Christen's new labelling text", kind: "requirement", line: "needs", status: "done", start: -4, end: -4 },
    { id: "n3", key: "LAB-43", title: "Albert: filter non-NDAs at the Box level?", kind: "requirement", line: "needs", status: "todo", start: 1, end: 1 },
    { id: "n4", key: "LAB-44", title: "Christen signs off the whole flow", kind: "requirement", line: "needs", status: "todo", start: 4, end: 4 },
    // Build: what gets made
    { id: "b1", key: "LAB-45", title: "Search every tracker entry, expired too", kind: "subtask", line: "build", status: "done", start: -8, end: -7 },
    { id: "b2", key: "LAB-46", title: "Filter uploads so non-NDAs can't be added", kind: "subtask", line: "build", status: "done", start: -8, end: -6 },
    { id: "b3", key: "LAB-47", title: "Go Back button at every stop", kind: "subtask", line: "build", status: "done", start: -6, end: -5 },
    { id: "b4", key: "LAB-48", title: "One warning page per flag", kind: "subtask", line: "build", status: "done", start: -5, end: -3, needs: ["n1"] },
    { id: "b5", key: "LAB-49", title: "Replace the labelling text", kind: "subtask", line: "build", status: "done", start: -3, end: -3, needs: ["n2"] },
    { id: "b6", key: "LAB-50", title: "NDA Portal gets its own tab", kind: "subtask", line: "build", status: "inprogress", start: -2, end: 0 },
    { id: "b7", key: "LAB-51", title: "Search needs 3 characters first", kind: "subtask", line: "build", status: "inprogress", start: -1, end: 1 },
    { id: "b8", key: "LAB-52", title: "Filter non-NDAs at the Box level", kind: "subtask", line: "build", status: "todo", start: 2, end: 3, needs: ["n3"] },
    // Check: how we know it works
    { id: "c1", key: "LAB-53", title: "No test names reach production", kind: "subtask", line: "check", status: "done", start: -4, end: -4 },
    { id: "c2", key: "LAB-54", title: "Walk the whole flow with Christen", kind: "subtask", line: "check", status: "todo", start: 3, end: 4, needs: ["b6", "b7", "b8"] },
    // Ship: how it lands
    { id: "s1", key: "LAB-55", title: "Turn it on for everyone", kind: "subtask", line: "ship", status: "todo", start: 5, end: 5, needs: ["c2", "n4"] },
    { id: "s2", key: "LAB-56", title: "Tell Legal it's live", kind: "subtask", line: "ship", status: "todo", start: 6, end: 6, needs: ["s1"] },
  ],
  dots: [
    { id: "x1", kind: "session", label: "LAB-40-A", text: "Search across every tracker entry, then the upload filter", day: -8, hour: 14, minutes: 160, touches: ["b1", "b2"], home: "b1" },
    { id: "x2", kind: "session", label: "LAB-40-B", text: "Go Back button at every stop", day: -6, hour: 10, minutes: 75, touches: ["b3"], home: "b3" },
    { id: "x3", kind: "session", label: "LAB-40-C", text: "Warning pages, then swapped in Christen's labelling text", day: -4, hour: 13, minutes: 140, touches: ["b4", "b5"], home: "b4" },
    { id: "x4", kind: "session", label: "LAB-40-D", text: "Scrubbed test names out of production", day: -4, hour: 17, minutes: 30, touches: ["c1"], home: "c1" },
    { id: "x5", kind: "session", label: "LAB-40-E", text: "Portal tab", day: -2, hour: 11, minutes: 95, touches: ["b6"], home: "b6" },
    { id: "x6", kind: "session", label: "LAB-40-F", text: "Portal tab, then the 3-character search", day: 0, hour: 10, minutes: 50, live: true, touches: ["b6", "b7"], home: "b6" },
    { id: "x7", kind: "session", label: "LAB-40-G", text: "Checking whether Box keeps deleted NDAs, and for how long", day: 0, hour: 14, minutes: 12, live: true, touches: [], home: null },
  ],
};

LAB_TICKETS.unshift(LAB_STAGES);

// LAB-41: LAB-40 with a crew on it — the same ticket, seen while agents work it.
export const LAB_CREW: LabTicket = {
  ...LAB_STAGES,
  key: "LAB-41",
  title: "NDA Portal: coverage check for employees (with agents)",
  stations: LAB_STAGES.stations.map((s) => {
    const crew: Record<string, Crew> = {
      b6: { who: "you", name: "You", state: "working", branch: "feat/LAB-40/50-portal-tab", note: "You're on this one" },
      b7: { who: "agent", name: "Agent 1", state: "working", branch: "feat/LAB-40/51-search-3-chars", note: "Writing the debounce, then tests", tokens: 84 },
      b8: { who: "agent", name: "Agent 2", state: "review", branch: "feat/LAB-40/52-box-filter", note: "Done · 6 tests pass · waiting for the manager's review", tokens: 132 },
      c2: { who: "agent", name: "Agent 3", state: "waiting", note: "Starts when Build is merged" },
      n4: { who: "you", name: "You", state: "needs-you", note: "Christen's sign-off: only you can get this" },
    };
    const st = { ...s, crew: crew[s.id] };
    if (s.id === "b8") return { ...st, status: "inprogress" as const, start: -1, end: 0 };
    return st;
  }),
};

LAB_TICKETS.splice(1, 0, LAB_CREW);
