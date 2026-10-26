// The departments V2 shows, in tab order. A department with a tracker source opens
// its Gantt; the rest are listed so the shape of V2 is visible, and switch on when
// their Jira source lands. Colours match the Feature Req board cards. Client-safe.
import type { SourceId } from "@/lib/pm/sources";

export type Dept = { id: string; name: string; color: string; source: SourceId | null };

export const DEPTS: Dept[] = [
  { id: "legal", name: "Legal", color: "#b400ff", source: "legal" },
  { id: "people-ops", name: "People Ops", color: "#00a86b", source: "people-ops" },
  { id: "entapps", name: "EntApps", color: "#dee858", source: "entapps" }, // the Feature Req board's EntApps yellow
  { id: "nexus", name: "Nexus", color: "#ff4d00", source: null },
  { id: "recruiting", name: "Recruiting", color: "#2684ff", source: null },
];

export const deptById = (id: string) => DEPTS.find((d) => d.id === id) ?? null;
export const deptOfSource = (s: SourceId) => DEPTS.find((d) => d.source === s)!;
