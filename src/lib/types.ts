// Mission Control — data model. Everything is a plain JSON file under OPS_HOME
// (default ~/.ops). No database: the inputs (Claude transcripts, git, gh,
// screenshots) already live on disk; this store is the index over them.

export type Project = {
  id: string;
  name: string;
  color: string; // hex, drives the timeline bar color
  repo?: string; // absolute path, optional
  // Jira binding: issues in this project (optionally scoped to one board's filter)
  // assigned to the token's user become tickets with a "KEY-123" alias.
  jira?: { project: string; board?: number; jql?: string };
  created_at: string;
  // Working agreements: the rules the outside reader checks the builder against
  // ("never commit without review", "two terminals", "CI green before merge").
  agreements: string[];
  // Glossary: how someone who did not live the project reads the journal.
  glossary: { term: string; def: string; added_by?: "user" | "model" }[];
};

export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
  turns: number; // assistant messages
  tool_calls: Record<string, number>; // tool name → count
  by_model: Record<string, { input: number; output: number; cache_write: number; cache_read: number; turns: number }>;
};

export type Segment = {
  id: string;
  started_at: string;
  ended_at: string | null;
  session_id: string | null;
  // TERM_SESSION_ID of the terminal, for the record. Not identity: nested Claude sessions
  // inherit it, so two windows can share one.
  term_id: string | null;
  // Ghostty's UUID for the window this segment runs in, named by the terminal itself at
  // start (surface.ts). This is the segment's identity: focus target, same-seat key, and
  // liveness check.
  surface_id: string | null;
  session_ref: string | null; // absolute path to the transcript .jsonl
  cwd: string | null;
  git_branch: string | null;
  git_start_sha: string | null;
  git_end_sha: string | null;
  commits: { sha: string; subject: string; at: string }[];
  usage: Usage | null; // filled at stop (and refreshed by heartbeat while running)
  stop_reason: "command" | "app" | "close" | "idle" | null; // "idle" = heartbeat closed it at last real activity
  // The Jira ticket this session was for, when it differs from the MC ticket's own alias
  // (set by `ops start ENTAPPS-172`: key = the parent, subtask = 172). Absent on older segments.
  jira_key?: string;
  jira_subtask?: string;
  // The crew agent this session is (lib/crew.ts), when the window was opened by `ops agent`.
  worker_id?: string;
  // The loop seat this window fills (lib/build-loop.ts): seat:<KEY>:builder or :reviewer.
  seat_id?: string;
  // "manager": the ticket's manager window, opened with `ops launch <KEY> --manager`.
  // "director" / "vp": the reporting chain above managers (lib/chain.ts), on their office ticket.
  // "pm": a project manager, one per Jira epic; its chain_scope is the epic key.
  role?: "manager" | "pm" | "director" | "vp";
  // The director's department, or "all" for the VP.
  chain_scope?: string;
  // True when the terminal ran as a Claude child session (inherited CLAUDE_CODE_CHILD_SESSION),
  // so Claude Code saves no transcript for it. The panel says so instead of "nothing said yet".
  no_transcript?: boolean;
};

export type JournalEntry = {
  id: string;
  ts: string;
  segment_id: string | null;
  headline: string;
  body: string; // what happened, concretely
  loop_step: string | null; // ticket → branch → work → commit → PR → review → merge
  lessons: string[];
  watch_for: string | null;
  waiting_on: string | null;
  resolved: string | null; // points back to an earlier flag
  provenance: "model" | "git" | "transcript" | "user";
  usage_delta: Partial<Usage> | null; // tokens spent since the previous entry
  // What changed in the code this window and what it means, one line per file.
  // Paths and counts come from git; the `why` is the model's.
  code_notes?: { path: string; added: number; removed: number; why: string }[];
  files_touched?: string[]; // repo-relative paths seen in the transcript this window (facts)
};

// Where a noted piece came from, kept with it: the ticket and what it set out to
// do, the question you asked, and the reply and section the piece is from.
export type NoteTrail = {
  ticket: string; goal: string | null;
  asked: { id: string; ts: string; text: string } | null;
  reply: { id: string; ts: string; summary: string | null } | null;
  section: string | null; noted_at: string;
  title?: string; // three words or fewer, written by claude -p (see note-titles.ts)
};

export type Saved = {
  turn_id: string; // the transcript turn id (u_<ts> / a_<msg id>), stable across reloads
  role: "you" | "claude";
  ts: string; // when it was said
  text: string; // the full text at the time it was starred
  images?: string[]; // artifact file names, for a message that carried screenshots
  saved_at: string;
};

export type Artifact = {
  id: string;
  kind: "screenshot" | "file" | "link" | "note";
  path?: string; // relative to OPS_HOME/artifacts/<ticket>/
  url?: string;
  text?: string;
  added_at: string;
  label?: string;
};

export type PR = {
  number: number;
  title: string;
  state: "open" | "merged" | "closed";
  url: string;
  branch: string;
  ci: "success" | "failure" | "pending" | null;
  created_at: string;
  merged_at: string | null;
  last_change: string;
};

// The changelog is the raw ledger under the narrative: only facts from git,
// gh, and the lifecycle commands. Never written by the model.
export type ChangeEvent = {
  id: string;
  ts: string;
  kind: "start" | "stop" | "close" | "reopen" | "commit" | "pr.open" | "pr.merged" | "pr.closed" | "ci.pass" | "ci.fail" | "entry" | "docs" | "seat" | "move";
  text: string;
  ref?: string; // sha, PR number, entry id, file path
  url?: string;
  segment_id?: string | null;
};

// A "watch for" raised by an entry stays open until a later entry resolves it.
export type Flag = { id: string; ts: string; text: string; entry_id: string; resolved_by: string | null; resolved_at: string | null };

export type Star = {
  situation: string; // what was going on and who asked, in one or two sentences
  task: string; // what we set out to change, in one sentence
  action: string; // what we actually did, in plain words, no file paths
  result: string; // how it ended: what works now, what still does not, where it lives
  status: "draft" | "final";
  updated_at: string;
};

export type LoopStep = "ticket" | "branch" | "work" | "commit" | "PR" | "review" | "merge" | "done";

export type Ticket = {
  id: string; // app-assigned, zero-padded ("049")
  title: string;
  aliases: string[]; // e.g. ["PROJ-123", "gh#42"] — ingestion fills these
  source: "self" | "jira" | "github";
  project_id: string | null;
  status: "open" | "closed";
  priority: "P0" | "P1" | "P2" | "P3" | null;
  urgency: "now" | "today" | "week" | "later" | null;
  context: {
    situation: string; // what's going on, who asked, where it came from, when due
    notes: string[];
    resources: string[]; // urls or paths
  };
  artifacts: Artifact[];
  segments: Segment[];
  journal: JournalEntry[];
  prs: PR[];
  changelog: ChangeEvent[];
  flags: Flag[];
  where_we_are: string | null; // rolling one-paragraph state, rewritten by heartbeat
  waiting_on: string[]; // open items only Lannon can do
  // Plain-language story of the ticket for a human reader (a Teams reply, a
  // review). Written by the start skill as a draft and finalised by close; the
  // heartbeat never touches it, so it reads as a finished story, not a feed.
  star: Star | null;
  // Lines starred on the desk, yours or Claude's, kept as a copy so they survive
  // a moved or pruned transcript. Order is the order they were starred; the
  // Saved view and the digest read them from here.
  saved?: Saved[];
  // The ticket's notes page: free text you type and edit, with pieces of
  // Claude's replies dropped in from the Stream Deck's Note key. Plain markdown.
  // Each noted piece is "> where · when" with a hidden trail on the next line,
  // <!--trail {...}-->, holding a NoteTrail: the breadcrumb back to the goal.
  notes?: { text: string; updated_at: string };
  // Entries removed from the notes, newest last (at most 50), to restore by hand.
  notes_trash?: { text: string; removed_at: string }[];
  created_at: string;
  closed_at: string | null;
  last_heartbeat_at: string | null;
};

export type OpsEvent = {
  ts: string;
  type: "ticket.create" | "ticket.start" | "ticket.stop" | "ticket.close" | "ticket.reopen" | "ticket.resume" | "ticket.move" | "project.create" | "project.repoint" | "journal.append" | "artifact.add" | "session.message" | "session.interrupt" | "window.close" | "request.start" | "request.ask" | "request.answer" | "request.done" | "lead.start";
  ticket_id?: string;
  project_id?: string;
  data?: Record<string, unknown>;
};
