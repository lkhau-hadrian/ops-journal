// The departments V2 shows, in tab order: the ones listed in lib/departments.ts that always
// show, then any department the Feature Request board names by a title tag (a tag no entry
// knows becomes a department of its own, e.g. "[QM]"). Every listed department has a
// tracker; a found one does too, from its tag. Colours match the Feature Req board cards.
// DEPTS (and deptById, deptName, deptColor) are client-safe; the live list is liveDepts()
// in depts-live.ts (server only).
import { DEPARTMENTS, deptOf } from "@/lib/departments";
import type { SourceId } from "@/lib/pm/sources";

export type Dept = { id: string; name: string; color: string; source: SourceId | null };

const asDept = (d: { id: string; name: string; color: string }): Dept => ({ id: d.id, name: d.name, color: d.color, source: d.id });

/** The departments that always show, before the board is read. */
export const DEPTS: Dept[] = DEPARTMENTS.filter((d) => d.always).map(asDept);

/** Any department by id: listed, or found on the board (named from its id). */
export const deptById = (id: string): Dept | null => (/^[a-z0-9][a-z0-9-]{0,29}$/.test(id) ? asDept(deptOf(id)) : null);
export const deptOfSource = (s: SourceId) => deptById(s)!;
/** Mission Control's own branch on the map: this app's work, from its GitHub issues, not Jira. */
export const MC = { id: "mc", name: "Mission Control", color: "#3159de" } as const;
export const deptName = (id: string | null) => (id === MC.id ? MC.name : id ? deptOf(id).name : "");
export const deptColor = (id: string | null | undefined) => (id === MC.id ? MC.color : id ? deptOf(id).color : null);
