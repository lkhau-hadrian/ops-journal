// The tracker's wire types, shared by the API routes and the page. Ported from
// LITT pm/frontend/src/types.ts (Hadrian-MTV/litt @ 19d4b1c). Client-safe.
export type StatusCategory = 'todo' | 'inprogress' | 'done';

export interface Task {
  key: string;
  url: string;
  title: string;
  theme: string;
  epic: string; // the Jira epic (the project) it belongs to; '' when none
  isEpic: boolean; // the ticket is itself an epic: a project, drawn as its group's header
  project: string;
  projectSource: 'jira' | 'derived';
  status: string;
  statusCategory: StatusCategory;
  priority: '' | 'P1' | 'P2' | 'P3' | 'P4';
  jiraPriority: string;
  owner: string;
  requester: string;
  start: string; // YYYY-MM-DD
  startSource: string;
  end: string;
  endSource: string;
  scheduled: boolean;
  actualStart: string; // first left To Do; '' if not started
  actualEnd: string; // moved to Done; '' while open
  planStart: string; // Target start; '' when unset
  planEnd: string; // Target end, else Due date; '' when unset
  rank: string;
  children: number;
  childrenDone: number;
  /** Jira comments on the ticket, and how many this viewer hasn't read (filled per request, never cached). */
  comments: number;
  unread: number;
  /** The ticket's dated sub-tasks, drawn as diamonds on its row (ENTAPPS-398). */
  milestones: Milestone[];
  /** The ticket's sub-task keys, for the milestones lookup. Server-side only. */
  subtaskKeys?: string[];
  /** When each comment was posted (RFC 3339); what unread counts against a viewer's read mark. Server-side only. */
  commentTimes?: string[];
  /** Tickets this one waits on (Jira "is blocked by"), open or not. Absent on old payloads. */
  blockedBy?: string[];
  missing: string[] | null;
  created?: string; // RFC 3339; sent by the API, unused by the page
  updated?: string;
}

export interface Theme {
  id: string;
  name: string;
  summary: string;
}

export interface Board {
  tasks: Task[];
  themes: Theme[];
  /** The projects: every epic a ticket links to, in Jira's rank order. Ones the board's
   *  own search doesn't return are fetched by key and are read-only here. */
  epics: Task[];
  projects: string[];
  fetchedAt: string;
  stale: boolean;
  canPlan: { start: boolean; end: boolean };
  canCreate: boolean;
  people: Person[];
  error?: string;
}

export interface PlanResult {
  saved: ('start' | 'end')[];
  skipped?: Partial<Record<'start' | 'end', string>>;
  /** The dates went on the description's Planned line: a target field isn't on the edit screen. */
  line?: true;
}

export interface Person {
  name: string; // Jira username
  display: string;
}

export interface CreateRequest {
  title: string;
  description: string;
  theme: string;
  epic?: string; // the project (an epic's key) it goes in; '' or absent for none
  priority: '' | 'P1' | 'P2' | 'P3' | 'P4';
  owner: string;
  start: string;
  end: string;
}

/** A new project: a Jira epic, with an optional planned span. */
export interface ProjectRequest {
  title: string;
  description: string;
  start: string;
  end: string;
}

export interface CreateResult {
  key: string;
  url: string;
  task?: Task;
  partial?: string[];
}

/** Who actually said a comment, when it isn't the Jira account that posted it. */
export interface Speaker {
  name: string; // Jira username
  display: string;
  setBy?: string;
  setAt?: string;
}

/** One emoji on a comment and everyone who chose it. */
export interface Reaction {
  emoji: string;
  by: { name: string; display: string }[];
}

export interface Comment {
  id: string;
  /** Emoji people chose on it, in the picker's order; empty when none. */
  reactions: Reaction[];
  author: string; // who said it: the speaker when set, else the posting account
  email: string;
  /** The Jira account that posted it, present only when the speaker is someone else. */
  postedBy?: string;
  speaker?: Speaker;
  html: string; // Jira's own rendering; sanitised before display
  text: string;
  created: string;
  updated: string;
  edited: boolean;
}

export interface Child {
  key: string;
  url: string;
  title: string;
  status: string;
  statusCategory: StatusCategory;
  requirement: boolean;
  owner: string;
  files: number;
  /** Milestone day (Target end, else Due), "" when none. Set from the panel. */
  date: string;
}

/** A sub-task with a date: a point on the parent's row, not a bar. */
export interface Milestone {
  key: string;
  url: string;
  title: string;
  date: string; // YYYY-MM-DD: Target end, else Due
  statusCategory: StatusCategory;
  owner: string;
}

export interface FileRec {
  id: string;
  name: string;
  size: number;
  mime: string;
  by: string;
  created: string;
  download: string;
}

export interface Detail {
  children: Child[];
  files: FileRec[];
  met: number;
  total: number;
}
