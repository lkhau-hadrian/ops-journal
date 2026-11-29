// Running docs (#108): shapes shared by the Docs tab (client) and the store (server). No
// imports, so a client component can depend on this file without pulling node:fs.

/**
 * The five chapters every running doc has, always in this order (#124). They are not data: no
 * command or button can rename, reorder or remove one, and an empty one still shows.
 */
export const CHAPTERS = Object.freeze([
  { id: "stand", title: "Where things stand" },
  { id: "decisions", title: "Decisions" },
  { id: "changes", title: "What changed" },
  { id: "notes", title: "Meetings and notes" },
  { id: "open", title: "Open and next" },
] as const);
export type ChapterId = (typeof CHAPTERS)[number]["id"];

/** New text for a part of a write-up that is his (gh#228): the part's word, line and blocks, its text for a preview, who wrote it and when. */
export type Suggestion = { part: string; status?: string; line?: string; html?: string; text: string; hash: string; at: string; by: string };
/** Who last changed a write-up part's text (gh#227): "lannon", "lannon-word" (a seat on his word), a seat, or "facts". `hash` is its visible text's fingerprint. */
export type PartOwner = { hash: string; by: string };
/** One saved text of a section. Every save is kept; restoring one adds a new version. A write-up's version says who owns each part. */
export type SectionVersion = { n: number; at: string; by: string; note?: string; bytes: number; parts?: Record<string, PartOwner>; /** Thursday snapshots it stands for (gh#229): "as of Thu 26 Nov". A version unchanged for two weeks holds two. */ tags?: string[] };

export type Section = {
  id: string;
  title: string;
  /** log: appended once, never changed by an agent. living: updated in place, a version per update. */
  kind: "log" | "living";
  /** The one chapter it belongs to. Absent only on a section filed before chapters: doc-kit's chapterOf says where it reads. */
  chapter?: ChapterId;
  /** In a department's doc with several projects: the project it is filed under, a sub-heading in its chapter. */
  project?: string;
  added: string;
  by: string;
  /** The Jira key or ticket it came from, so a ticket page can link to what it added. */
  key?: string;
  /** One line on what it says, for the summary's timeline. */
  line?: string;
  /** A write-up (gh#227): whom it is about, "ticket:<KEY>", "project:<EPIC>" or "dept:<id>". One living section per subject, in chapter stand. */
  subject?: string;
  /** A write-up's suggested updates (gh#228): an agent's or the facts' new text for a part that is Lannon's, one per part, the newest kept. Accept or Dismiss is his. */
  suggested?: Suggestion[];
  /** The text he dismissed, by part (its hash), so the same suggestion isn't made again. */
  dismissed?: Record<string, string>;
  versions: SectionVersion[];
  /** Lannon deleted it: hidden from the doc, kept on disk with every version. */
  deleted?: string;
};

/** How its owner says it is going: one word a leader can scan, with why when it isn't on track. */
export const OUTLOOKS = ["on track", "at risk", "blocked"] as const;
export type Outlook = (typeof OUTLOOKS)[number];
/** Something its owner said is waiting: a decision only Lannon can make, or work blocked on someone (named in `on`). */
export type Waiting = { what: string; on: string };
/**
 * Who last wrote "where things stand", when, and their outlook; the words themselves are on the
 * summary page. `waiting` is what they said is waiting as of then: it replaces the last list
 * whole, so an item that is no longer waiting leaves by not being said again.
 */
export type Standing = { at: string; by: string; outlook?: Outlook; why?: string; waiting?: Waiting[] };
/**
 * Something Lannon marked done from the doc's Needs you (#163): off the list at once, whatever its
 * owner's reports still say (matched by its text), until he undoes it. `said` is when the report
 * he cleared it from was written; `seat` is whose inbox heard.
 */
export type Cleared = { what: string; on: string; at: string; by: string; note?: string; said: string; seat: string };
/** One waiting item with the doc it came from, for the view across every doc. */
export type WaitingRow = Waiting & { dept: string; doc: string; title: string; project?: string; by: string; at: string; lannon: boolean };

/** A line of Jira's board: a project (epic) or a ticket, as the board had it. */
export type BoardLine = { key: string; title: string; status: string; owner?: string; due?: string; /** a project: its tickets still open */ open?: number };

export type DocMeta = {
  id: string;
  dept: string;
  /** A project's own doc sits in a folder under its department. */
  project?: string;
  title: string;
  status: "running" | "archived";
  /** Chapter 1's own page (lib/doc-kit.ts): where things stand, every ticket, the timeline. A living section kept apart from the rest, always first. */
  summary?: Section;
  /** Who last wrote where things stand, and how they say it's going. Absent: nobody has written it. */
  standing?: Standing;
  /** What Lannon marked done from Needs you (#163), newest last. */
  cleared?: Cleared[];
  /** What Jira's board said about this doc's scope when last asked (`ops doc board`): a department's projects and its tickets with no project, or a project's tickets. Facts only. */
  board?: { at: string; projects?: BoardLine[]; /** its open tickets */ tickets: BoardLine[]; /** how many more are done, and not listed */ done?: number };
  /** What its pages wear when shown or printed (lib/doc-skin.ts); absent is "own", as written. */
  look?: "hadrian" | "hadrian-navy" | "own";
  /** Where a new section lands. */
  order: "newest-top" | "newest-bottom";
  created: string;
  archived?: string;
  /** Imported once from ~/Documents/remarkable: the original file, never changed. */
  source?: string;
  sections: Section[];
  /** PDFs saved from it, newest last. */
  pdfs?: { at: string; path: string; sections: number }[];
};

/** Where a line of a doc's brief opens: another doc ("<dept>/<doc>"), and a section or chapter in it (#150). */
export type BriefTo = { doc?: string; section?: string; chapter?: ChapterId };
/** One line of a doc's brief: read in two seconds, its detail one click away. */
export type BriefItem = { id: string; text: string; sub?: string; when?: string; /** a board date, YYYY-MM-DD */ due?: string; tone?: "late" | "soon" | "risk" | "blocked" | "new" | "updated"; to?: BriefTo;
  /** A Needs you line he can mark done, or a cleared one he can undo: the doc it was said in ("<dept>/<doc>") and its words (#163). */ clear?: { doc: string; what: string; note?: string; /** its owner's report since still lists it: who */ still?: string } };
/**
 * A doc's brief (#150): what a leader asks of it first, in that order: what needs him, what's new
 * since he last looked, what's at risk and when, then everything else (folded). Worked out from
 * the doc and its projects' docs when shown; nothing is stored.
 */
export type Brief = {
  /** What "new" counts from; absent when he has never looked, and the last week is shown. */
  since?: string;
  needs: BriefItem[]; fresh: BriefItem[]; risks: BriefItem[];
  /** Waiting on someone else. */
  others: BriefItem[];
  /** What he marked done from Needs you, newest first (#163). */
  cleared: BriefItem[];
  /** Every open project and ticket on the board, and how many more are done. */
  tickets: BriefItem[]; ticketsAt?: string; done?: number;
  outlook?: Pick<Standing, "outlook" | "why" | "by" | "at">;
};

/** A doc as the rail lists it: no section bodies. */
export type DocRow = Pick<DocMeta, "id" | "dept" | "project" | "title" | "status" | "created" | "archived" | "source" | "look"> & { count: number; updated: string };

/** An agent's suggestion to start a new doc: Lannon answers Start or No. */
export type DocSuggestion = { id: string; dept: string; project?: string; title: string; why: string; by: string; at: string };

export type DocRef = { dept: string; doc: string };
/** How tall each section's page is in the reader (doc units) at version `n`: a doc lays out before its frames load. */
export type DocHeights = Record<string, { h: number; n: number }>;
/** A mark not yet hooked on a block (gh#213), on one section: the version of the page it was drawn on, and how that page was shown then. */
export type DrawnOn = { id: string; s: string; v: number; as: "read" | "written" };
/** Where he left a doc: the section in view and how far down the page. */
export type DocPlace = { section?: string; scroll: number; at: string };
/** His visits to a doc (#150): `at` his last look, `prev` the visit before this one, which "new since you last looked" counts from. */
export type DocSeen = { at: string; prev?: string };
export type DocsState = { recent: DocRef[]; pinned: DocRef[]; places: Record<string, DocPlace>; seen: Record<string, DocSeen>; /** when pages were first shown for reading (#150) */ readFrom?: string };

export type SearchHit = { dept: string; doc: string; docTitle: string; section?: string; sectionTitle?: string; where: "title" | "text" | "note"; snippet: string };
