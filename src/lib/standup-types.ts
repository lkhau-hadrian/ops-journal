// Shapes shared by the Standup page (client) and the generator (server). No imports.
export type StandupProject = { project: string; color: string | null; said: string[] };
// One ticket's standup, built from the notes you saved or edited that day (and the
// journal when you didn't note it): what you did, where it stands, what is next.
// `from` names the note numbers each line came from, so a line can open its note.
export type StandupLine = { text: string; from: number[] };
export type StandupTicket = {
  ticket: string; title: string; project: string | null; color: string | null;
  source: "notes" | "journal"; notes: number;
  did: StandupLine[]; where: StandupLine | null; next: StandupLine[];
};
export type Standup = {
  date: string;              // YYYY-MM-DD, local
  generated_at: string;      // ISO
  hidden_projects: string[]; // project ids hidden by the Today filter when generated
  built_from: { entries: number; tickets: number; closed: number; prs_merged: number; commits: number; notes?: number };
  projects: StandupProject[];
  blocked: string[];         // waiting on someone, or flagged
  next: string[];            // what tomorrow starts with
  // Built from the day's notes (newer standups): one block per ticket. Older
  // standups have only `projects`, and the page shows those as before.
  tickets?: StandupTicket[];
  also?: { ticket: string; title: string; line: string }[]; // worked on, nothing noted: one line each
  // The standup as a notes document (same format as a ticket's notes): one piece
  // per ticket block, plus your own cells between them. Regenerate rewrites the
  // pieces and keeps your cells in their places.
  notes?: { text: string; updated_at: string };
  notes_trash?: { text: string; removed_at: string }[];
};
// One row of the standup history: a saved day and what it held.
export type StandupDay = { date: string; generated_at: string; tickets: number; notes: number; also: number; projects: { name: string; color: string | null }[]; first: string | null };
