// Shapes shared by the Standup page (client) and the generator (server). No imports.
export type StandupProject = { project: string; color: string | null; said: string[] };
export type Standup = {
  date: string;              // YYYY-MM-DD, local
  generated_at: string;      // ISO
  hidden_projects: string[]; // project ids hidden by the Today filter when generated
  built_from: { entries: number; tickets: number; closed: number; prs_merged: number; commits: number };
  projects: StandupProject[];
  blocked: string[];         // waiting on someone, or flagged
  next: string[];            // what tomorrow starts with
};
