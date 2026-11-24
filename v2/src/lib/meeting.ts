// Meeting mode on the flow map (#126 c): stickies written while a meeting is on carry its mark;
// ending it gathers them by the card each is tied to (one section per doc), lists the untied ones,
// and names the saved board after the meeting. Pure and client-safe.
import type { DocRef } from "@/lib/docs-types";
import { notesSection } from "./doc-add.ts";
import { tagKey, type Box, type Shape, type Tag } from "./sketch.ts";

/** A meeting in progress: its name as he typed it, and when it started (also the mark on its stickies). */
export type Meeting = { name: string; started: string };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const DEFAULT_NAME = "EntApps Intake Triage";
/** "EntApps Intake Triage, Thu 26 Nov": the name and the day it started, in local time. */
export function meetingTitle(m: Meeting): string {
  const d = new Date(m.started);
  return `${m.name.trim() || DEFAULT_NAME}, ${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
/** A clock time: "10:05am". */
export const clockOf = (d: Date) => { const h = d.getHours(); return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h < 12 ? "am" : "pm"}`; };
/** How long it ran: "47 min", "1 h 12 min". */
export function lasted(from: Date, to: Date): string {
  const min = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

/** A meeting read back from sketch.json, checked: null when there isn't one (or it's bad). */
export function cleanMeeting(raw: unknown): Meeting | null {
  const o = raw as Meeting | null;
  if (!o || typeof o.name !== "string" || typeof o.started !== "string" || Number.isNaN(Date.parse(o.started))) return null;
  return { name: o.name.slice(0, 80), started: o.started };
}

export type Sticky = Extract<Shape, { box: Box }> & { kind: "sticky" };
/** One card's notes from the meeting, the way they'll go into its doc. */
export type MeetingGroup = { key: string; tag: Tag; ids: string[]; texts: string[] };
/** What ending the meeting does with each of its stickies. */
export type MeetingPlan = { groups: MeetingGroup[]; untied: { id: string; text: string }[]; sent: { id: string; text: string }[] };

/**
 * The meeting's stickies (those with its mark and some text), top to bottom: tied ones grouped
 * by the doc they go to (department and project), one group each; untied ones listed apart (they
 * stay on the saved board, not sent); ones already sent from their icon during the meeting apart too.
 */
export function meetingPlan(shapes: Shape[], m: Meeting): MeetingPlan {
  const mine = shapes.filter((s): s is Sticky => s.kind === "sticky" && s.meet === m.started && !!s.text.trim())
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const groups = new Map<string, MeetingGroup>(), plan: MeetingPlan = { groups: [], untied: [], sent: [] };
  for (const s of mine) {
    if (s.doc) { plan.sent.push({ id: s.id, text: s.text }); continue; }
    if (!s.tag) { plan.untied.push({ id: s.id, text: s.text }); continue; }
    const k = tagKey(s.tag), g = groups.get(k) ?? { key: k, tag: s.tag, ids: [], texts: [] };
    g.ids.push(s.id); g.texts.push(s.text); groups.set(k, g);
  }
  plan.groups = [...groups.values()];
  return plan;
}

/** One doc's section from the meeting: the doc, the stickies in it, and the page as it will be added. */
export type MeetingPage = { ref: DocRef; ids: string[]; title: string; html: string; line: string };

/**
 * The meeting's pages, one per doc: each group goes to its card's doc (`refOf`), and two groups
 * that land in the same doc (two projects without their own, both falling back to the
 * department's) become one section. A group with no doc is returned in `missing`, so nothing is
 * sent until he starts that doc or reties its stickies.
 */
export function meetingPages(groups: Pick<MeetingGroup, "tag" | "ids" | "texts">[], refOf: (t: Tag) => DocRef | null, m: Meeting, ended: Date): { pages: MeetingPage[]; missing: Tag[] } {
  const by = new Map<string, { ref: DocRef; ids: string[]; texts: string[] }>(), missing: Tag[] = [];
  for (const g of groups) {
    const ref = refOf(g.tag);
    if (!ref) { missing.push(g.tag); continue; }
    const k = `${ref.dept}/${ref.doc}`, p = by.get(k) ?? { ref, ids: [], texts: [] };
    p.ids.push(...g.ids); p.texts.push(...g.texts); by.set(k, p);
  }
  const start = new Date(m.started), title = meetingTitle(m);
  const facts: [string, string][] = [["Meeting", `${clockOf(start)} to ${clockOf(ended)} (${lasted(start, ended)})`], ["From", "Sticky notes on the flow map"]];
  const pages = [...by.values()].map((p) => ({ ref: p.ref, ids: p.ids, ...notesSection(p.texts, title, ended, { title, facts }) }));
  return { pages, missing };
}
