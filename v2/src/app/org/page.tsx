import { service } from "@/lib/pm/service";
import type { Task } from "@/lib/pm/types";
import { liveDepts } from "@v2/lib/depts-live";
import { ControlRoom, type OrgDept } from "@v2/components/control-room";

// The org's control room: every agent working at once, VP → directors → managers → their
// agents, live. The tickets come from each department's Gantt (Jira); the agents and their
// reports are read live by the page itself.
export const dynamic = "force-dynamic";

export default async function OrgPage() {
  const depts: OrgDept[] = await Promise.all((await liveDepts()).filter((d) => d.source).map(async (d) => {
    const board = await service(d.source!)?.board().catch(() => null);
    const tasks = board?.tasks ?? [];
    const open = tasks.filter((t: Task) => t.statusCategory !== "done").sort((a, b) => (a.end ?? "9").localeCompare(b.end ?? "9"));
    return { id: d.id, name: d.name, color: d.color, done: tasks.length - open.length, tickets: open.map((t) => ({ key: t.key, title: t.title, status: t.status, owner: t.owner, end: t.end })) };
  }));
  return <ControlRoom depts={depts} />;
}
