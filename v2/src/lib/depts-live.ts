// The departments on the Feature Request board right now, in tab order: the listed ones
// that always show, then each department a title tag names (lib/departments.ts). Read
// from the board itself (one cached Jira search), so a new tag is a new tab and branch
// the next minute. Server only.
import { departmentsOnBoard } from "@/lib/pm/service";
import type { Dept } from "./depts";

export async function liveDepts(): Promise<Dept[]> {
  return (await departmentsOnBoard()).map((d) => ({ id: d.id, name: d.name, color: d.color, source: d.id }));
}
