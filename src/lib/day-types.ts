// Shapes shared by Today v2 (client) and its builder (server). No imports.
//
// A day is measured first and written second. Measured, in code: when you were in each
// ticket's terminal (from the times of your messages and Claude's replies, not the
// ticket clock), how many entries and messages, which PRs moved. Written, by the model,
// once per Generate: each ticket's short name, before and after, and its steps typed as
// decisions, dead ends and wins. Starred replies are copied in as you starred them.

export type DayStep = { time: string; tag: string; text: string; why?: string; dead?: boolean; big?: boolean; star?: boolean };
export type DayTicket = {
  id: string; name: string; title: string; project: string | null; color: string | null;
  minutes: number; span: string;   // active time and first–last activity, measured
  entries: number; messages: number;
  what: string; status: string; result: string; before: string; after: string;
  starred: { at: string; text: string }[];
  steps: DayStep[];
  next: string | null; waiting: string | null; people: string[];
};
export type DayProject = { id: string; name: string; color: string; minutes: number; hours: number[] };
export type DayWait = { who: string; what: string; ticket: string | null; owe: boolean };
export type DayLink = { ticket: string; person: string; kind: "worked" | "owes" | "owed" };
export type Day = {
  date: string; generated_at: string;
  minutes: number; prsMerged: number; closed: number;
  firstHour: number; lastHour: number;          // the heat map's span, in hours of the day
  hours: number[];                              // whole-day minutes per hour, firstHour..lastHour
  projects: DayProject[];
  tickets: DayTicket[];                         // biggest first
  around: string | null;                        // others' work on your tickets, not your time
  waiting: DayWait[];
  links: DayLink[];
};
